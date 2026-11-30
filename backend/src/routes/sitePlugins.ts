/**
 * Site plugins for SHAKES Deploy.
 *
 * When a project has injectable plugins enabled, the deployer puts a small proxy ("edge") in front of
 * the app that adds one <script> tag to every HTML page. That loader (GET /api/deploy/p/<id>.js) is
 * generated from the project's current plugin config, so changes apply without redeploying.
 *
 *  - analytics:    cookieless page views; visitor = daily-rotating salted hash of IP + user agent
 *  - announcement: dismissible bar rendered with textContent (no HTML injection)
 *  - custom_code:  owner-provided snippets for <head> and end of <body>
 *  - uptime:       server-side probe of the production domain through the real HTTPS edge
 */
import express from 'express';
import crypto from 'crypto';
import https from 'https';
import { z } from 'zod';
import prisma from '../config/db';
import { protect, AuthRequest } from '../middleware/authMiddleware';

const router = express.Router();
export const publicSitePluginsRouter = express.Router();

const BASE_DOMAIN = process.env.DEPLOY_BASE_DOMAIN || 'shakes.es';
const PUBLIC_API = (process.env.PUBLIC_API_URL || `https://api.${BASE_DOMAIN}`).replace(/\/$/, '');
const EDGE_HOST = process.env.DEPLOY_EDGE_HOST ?? 'host.docker.internal';
const SALT_SECRET = process.env.ANALYTICS_SALT || process.env.JWT_SECRET || process.env.DEPLOYER_TOKEN || 'shakes';

export const PLUGIN_KINDS = ['analytics', 'announcement', 'custom_code', 'uptime'] as const;
type Kind = typeof PLUGIN_KINDS[number];
const INJECTED: Kind[] = ['analytics', 'announcement', 'custom_code'];

const canDeploy = (u: any) => !!u?.isAdmin || (u?.permissions || []).includes('deploy_apis');
const requireDeploy = (req: AuthRequest, res: express.Response, next: express.NextFunction) =>
    canDeploy(req.user) ? next() : res.status(403).json({ message: 'You need the deploy permission' });

const pathRe = /^\/[\w./?=&%~-]{0,200}$/;
const CONFIG: Record<Kind, z.ZodTypeAny> = {
    analytics: z.object({ respectDnt: z.boolean().default(true), excludePaths: z.array(z.string().regex(pathRe)).max(20).default([]) }),
    announcement: z.object({
        text: z.string().min(1).max(200),
        linkUrl: z.string().max(500).url().refine(u => /^https?:\/\//.test(u), 'Link must be http(s)').optional().or(z.literal('')),
        linkText: z.string().max(40).optional(),
        tone: z.enum(['info', 'success', 'warning', 'dark', 'brand']).default('info'),
        position: z.enum(['top', 'bottom']).default('top'),
        dismissible: z.boolean().default(true),
    }),
    custom_code: z.object({ head: z.string().max(20000).default(''), body: z.string().max(20000).default('') }),
    uptime: z.object({ path: z.string().regex(pathRe).default('/'), intervalMin: z.union([z.literal(1), z.literal(5), z.literal(15)]).default(5) }),
};
const DEFAULTS: Record<Kind, any> = {
    analytics: { respectDnt: true, excludePaths: [] },
    announcement: { text: '', linkUrl: '', linkText: '', tone: 'info', position: 'top', dismissible: true },
    custom_code: { head: '', body: '' },
    uptime: { path: '/', intervalMin: 5 },
};

/** The single tag the edge proxy adds to every HTML response (null = no proxy needed). */
export async function injectionFor(projectId: string): Promise<string | null> {
    const n = await prisma.sitePlugin.count({ where: { projectId, enabled: true, kind: { in: INJECTED } } });
    return n > 0 ? `<script defer src="${PUBLIC_API}/api/deploy/p/${projectId}.js"></script>` : null;
}

// ===================================================================== management API
router.get('/projects/:id/plugins', protect, requireDeploy, async (req: AuthRequest, res, next) => {
    try {
        const projectId = String(req.params.id);
        const rows = await prisma.sitePlugin.findMany({ where: { projectId } });
        const active = await prisma.deployment.findMany({ where: { projectId, active: true }, select: { environment: true, injected: true } });
        const wantsInjection = rows.some(r => r.enabled && INJECTED.includes(r.kind as Kind));
        res.json({
            plugins: PLUGIN_KINDS.map(kind => {
                const r = rows.find(x => x.kind === kind);
                return { kind, enabled: !!r?.enabled, configured: !!r, config: { ...DEFAULTS[kind], ...((r?.config as any) || {}) }, updatedAt: r?.updatedAt || null };
            }),
            injection: Object.fromEntries(active.map(a => [a.environment, a.injected])),
            // The proxy is added/removed at deploy time; content changes are live.
            needsRedeploy: active.some(a => a.injected !== wantsInjection),
            loaderUrl: `${PUBLIC_API}/api/deploy/p/${projectId}.js`,
        });
    } catch (err) { next(err); }
});

router.put('/projects/:id/plugins/:kind', protect, requireDeploy, async (req: AuthRequest, res, next) => {
    try {
        const projectId = String(req.params.id);
        const kind = z.enum(PLUGIN_KINDS).parse(req.params.kind);
        const { enabled, config } = z.object({ enabled: z.boolean(), config: z.any().optional() }).parse(req.body);
        const existing = await prisma.sitePlugin.findUnique({ where: { projectId_kind: { projectId, kind } } });
        const merged = { ...DEFAULTS[kind], ...((existing?.config as any) || {}), ...(config || {}) };
        const parsed = CONFIG[kind].safeParse(merged);
        if (!parsed.success) {
            if (enabled || config) return res.status(400).json({ message: parsed.error.errors[0]?.message ? `${parsed.error.errors[0].path.join('.')}: ${parsed.error.errors[0].message}` : 'Invalid configuration' });
        }
        const value = parsed.success ? parsed.data : merged;
        const row = await prisma.sitePlugin.upsert({
            where: { projectId_kind: { projectId, kind } },
            create: { projectId, kind, enabled, config: value },
            update: { enabled, config: value },
        });
        loaderCache.delete(projectId);
        res.json(row);
    } catch (err: any) {
        if (err instanceof z.ZodError) return res.status(400).json({ message: 'Invalid plugin' });
        if (err?.code === 'P2003') return res.status(404).json({ message: 'Project not found' });
        next(err);
    }
});

// ---- analytics report
router.get('/projects/:id/analytics', protect, requireDeploy, async (req: AuthRequest, res, next) => {
    try {
        const projectId = String(req.params.id);
        const days = Math.min(90, Math.max(1, parseInt(String(req.query.days || '7'), 10) || 7));
        const since = new Date(Date.now() - days * 86400000);
        const bucket = days <= 1 ? 'hour' : 'day';
        const [totals, series, pages, refs, devices, browsers, live] = await Promise.all([
            prisma.$queryRaw<any[]>`SELECT count(*)::int AS views, count(DISTINCT visitor)::int AS visitors FROM "SiteEvent" WHERE "projectId" = ${projectId} AND ts >= ${since}`,
            prisma.$queryRaw<any[]>`SELECT date_trunc(${bucket}, ts) AS t, count(*)::int AS views, count(DISTINCT visitor)::int AS visitors FROM "SiteEvent" WHERE "projectId" = ${projectId} AND ts >= ${since} GROUP BY 1 ORDER BY 1`,
            prisma.$queryRaw<any[]>`SELECT path AS key, count(*)::int AS views, count(DISTINCT visitor)::int AS visitors FROM "SiteEvent" WHERE "projectId" = ${projectId} AND ts >= ${since} GROUP BY 1 ORDER BY 2 DESC LIMIT 10`,
            prisma.$queryRaw<any[]>`SELECT coalesce(referrer, '') AS key, count(*)::int AS views FROM "SiteEvent" WHERE "projectId" = ${projectId} AND ts >= ${since} GROUP BY 1 ORDER BY 2 DESC LIMIT 10`,
            prisma.$queryRaw<any[]>`SELECT device AS key, count(*)::int AS views FROM "SiteEvent" WHERE "projectId" = ${projectId} AND ts >= ${since} GROUP BY 1 ORDER BY 2 DESC`,
            prisma.$queryRaw<any[]>`SELECT browser AS key, count(*)::int AS views FROM "SiteEvent" WHERE "projectId" = ${projectId} AND ts >= ${since} GROUP BY 1 ORDER BY 2 DESC LIMIT 8`,
            prisma.$queryRaw<any[]>`SELECT count(DISTINCT visitor)::int AS n FROM "SiteEvent" WHERE "projectId" = ${projectId} AND ts >= ${new Date(Date.now() - 5 * 60000)}`,
        ]);
        res.setHeader('Cache-Control', 'no-store');
        res.json({ days, bucket, totals: totals[0], series, pages, referrers: refs, devices, browsers, liveVisitors: live[0]?.n || 0 });
    } catch (err) { next(err); }
});

// ---- uptime report
router.get('/projects/:id/uptime', protect, requireDeploy, async (req: AuthRequest, res, next) => {
    try {
        const projectId = String(req.params.id);
        const hours = Math.min(720, Math.max(1, parseInt(String(req.query.hours || '24'), 10) || 24));
        const checks = await prisma.uptimeCheck.findMany({ where: { projectId, ts: { gte: new Date(Date.now() - hours * 3600000) } }, orderBy: { ts: 'asc' }, select: { ts: true, ok: true, status: true, latencyMs: true, error: true } });
        const ok = checks.filter(c => c.ok);
        const lat = ok.map(c => c.latencyMs || 0).sort((a, b) => a - b);
        const incidents: { from: Date; to: Date; reason: string }[] = [];
        for (const c of checks) {
            const last = incidents[incidents.length - 1];
            if (!c.ok) { if (last && !(last as any).closed) last.to = c.ts; else incidents.push({ from: c.ts, to: c.ts, reason: c.error || `HTTP ${c.status}` }); }
            else if (last && !(last as any).closed) (last as any).closed = true;
        }
        res.setHeader('Cache-Control', 'no-store');
        res.json({
            hours, count: checks.length,
            uptime: checks.length ? (ok.length / checks.length) * 100 : null,
            avgLatency: lat.length ? Math.round(lat.reduce((a, b) => a + b, 0) / lat.length) : null,
            p95Latency: lat.length ? lat[Math.min(lat.length - 1, Math.floor(lat.length * 0.95))] : null,
            last: checks[checks.length - 1] || null,
            checks: checks.slice(-288),
            incidents: incidents.slice(-20).reverse().map(i => ({ from: i.from, to: i.to, reason: i.reason })),
        });
    } catch (err) { next(err); }
});

// ===================================================================== public: loader + collector
const loaderCache = new Map<string, { at: number; js: string }>();
const LS = new RegExp(String.fromCharCode(0x2028), 'g');
const PS = new RegExp(String.fromCharCode(0x2029), 'g');
const json = (v: unknown) => JSON.stringify(v).replace(LS, '\\u2028').replace(PS, '\\u2029');

function buildLoader(projectId: string, plugins: { kind: string; config: any }[]) {
    const get = (k: Kind) => plugins.find(p => p.kind === k)?.config;
    const cfg = {
        id: projectId, api: `${PUBLIC_API}/api/deploy`,
        analytics: get('analytics') ? { dnt: !!get('analytics').respectDnt, exclude: get('analytics').excludePaths || [] } : null,
        announcement: get('announcement')?.text ? get('announcement') : null,
        custom: get('custom_code') && (get('custom_code').head || get('custom_code').body) ? get('custom_code') : null,
    };
    return `/* SHAKES site plugins */
(function(){"use strict";var C=${json(cfg)};if(window.__shakesPlugins)return;window.__shakesPlugins=1;
function ready(f){if(document.readyState!=="loading")f();else document.addEventListener("DOMContentLoaded",f);}
if(C.analytics){var dnt=navigator.doNotTrack==="1"||window.doNotTrack==="1";if(!(C.analytics.dnt&&dnt)){var last="";
var pv=function(){var p=location.pathname;if(p===last)return;last=p;for(var i=0;i<C.analytics.exclude.length;i++)if(p.indexOf(C.analytics.exclude[i])===0)return;
var r="";try{if(document.referrer){var u=new URL(document.referrer);if(u.host!==location.host)r=u.host;}}catch(e){}
var b=JSON.stringify({p:p,r:r,w:screen.width});var url=C.api+"/collect/"+C.id;
try{if(navigator.sendBeacon&&navigator.sendBeacon(url,b))return;}catch(e){}try{fetch(url,{method:"POST",body:b,keepalive:true,mode:"no-cors"});}catch(e){}};
pv();var ps=history.pushState;history.pushState=function(){var x=ps.apply(this,arguments);setTimeout(pv,0);return x;};addEventListener("popstate",pv);}}
if(C.announcement){ready(function(){var a=C.announcement,key="shakes-ann-"+C.id+"-"+(a.text.length+":"+a.text.slice(0,24));
try{if(a.dismissible&&localStorage.getItem(key))return;}catch(e){}
var tones={info:["#eff6ff","#1e3a8a"],success:["#ecfdf5","#065f46"],warning:["#fffbeb","#92400e"],dark:["#0f172a","#f8fafc"],brand:["#4f46e5","#ffffff"]};var t=tones[a.tone]||tones.info;
var bar=document.createElement("div");bar.setAttribute("role","region");bar.setAttribute("aria-label","Aviso");
bar.style.cssText="position:"+(a.position==="bottom"?"fixed;bottom:0":"relative;top:0")+";left:0;right:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;gap:12px;padding:10px 44px;font:500 14px/1.4 system-ui,-apple-system,Segoe UI,sans-serif;background:"+t[0]+";color:"+t[1]+";box-shadow:0 1px 0 rgba(0,0,0,.06);text-align:center";
var s=document.createElement("span");s.textContent=a.text;bar.appendChild(s);
if(a.linkUrl){var l=document.createElement("a");l.href=a.linkUrl;l.textContent=a.linkText||"Más información";l.rel="noopener";l.style.cssText="color:inherit;font-weight:600;text-decoration:underline;text-underline-offset:2px";bar.appendChild(l);}
if(a.dismissible){var x=document.createElement("button");x.type="button";x.setAttribute("aria-label","Cerrar");x.textContent="\\u00d7";x.style.cssText="position:absolute;right:10px;top:50%;transform:translateY(-50%);background:none;border:0;color:inherit;font-size:20px;line-height:1;cursor:pointer;opacity:.7";
x.onclick=function(){bar.remove();try{localStorage.setItem(key,"1");}catch(e){}};bar.appendChild(x);}
if(a.position==="bottom")document.body.appendChild(bar);else document.body.insertBefore(bar,document.body.firstChild);});}
if(C.custom){var add=function(html,parent){if(!html)return;var tpl=document.createElement("template");tpl.innerHTML=html;
Array.prototype.slice.call(tpl.content.childNodes).forEach(function(n){if(n.nodeName==="SCRIPT"){var s=document.createElement("script");for(var i=0;i<n.attributes.length;i++)s.setAttribute(n.attributes[i].name,n.attributes[i].value);s.text=n.textContent;parent.appendChild(s);}else parent.appendChild(n);});};
add(C.custom.head,document.head);ready(function(){add(C.custom.body,document.body);});}
})();`;
}

publicSitePluginsRouter.get('/p/:file', async (req, res) => {
    const m = /^([0-9a-f-]{36})\.js$/.exec(String(req.params.file));
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'public, max-age=60');
    if (!m) return res.status(404).send('/* not found */');
    const projectId = m[1];
    try {
        const cached = loaderCache.get(projectId);
        if (cached && Date.now() - cached.at < 30000) return res.send(cached.js);
        const rows = await prisma.sitePlugin.findMany({ where: { projectId, enabled: true, kind: { in: INJECTED } }, select: { kind: true, config: true } });
        const js = rows.length ? buildLoader(projectId, rows as any) : '/* no plugins enabled */';
        loaderCache.set(projectId, { at: Date.now(), js });
        res.send(js);
    } catch { res.status(500).send('/* error */'); }
});

// ---- collector
const BOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|embedly|curl|wget|python-requests|headless|lighthouse|uptime/i;
const hits = new Map<string, { n: number; at: number }>();
const domainCache = new Map<string, { at: number; hosts: Set<string>; enabled: boolean }>();

async function projectHosts(projectId: string) {
    const c = domainCache.get(projectId);
    if (c && Date.now() - c.at < 60000) return c;
    const [domains, plugin] = await Promise.all([
        prisma.projectDomain.findMany({ where: { projectId, verified: true }, select: { hostname: true } }),
        prisma.sitePlugin.findUnique({ where: { projectId_kind: { projectId, kind: 'analytics' } }, select: { enabled: true } }),
    ]);
    const v = { at: Date.now(), hosts: new Set(domains.map(d => d.hostname)), enabled: !!plugin?.enabled };
    domainCache.set(projectId, v);
    return v;
}

const daySalt = () => crypto.createHmac('sha256', SALT_SECRET).update(new Date().toISOString().slice(0, 10)).digest('hex');
const device = (ua: string, w?: number) => (/ipad|tablet/i.test(ua) ? 'tablet' : /mobi|android|iphone/i.test(ua) ? 'mobile' : w && w < 768 ? 'mobile' : 'desktop');
const browser = (ua: string) => (/edg\//i.test(ua) ? 'Edge' : /opr\/|opera/i.test(ua) ? 'Opera' : /firefox\//i.test(ua) ? 'Firefox' : /chrome\//i.test(ua) ? 'Chrome' : /safari\//i.test(ua) ? 'Safari' : 'Otro');

publicSitePluginsRouter.post('/collect/:projectId', express.text({ type: () => true, limit: '4kb' }), async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.status(204);
    try {
        const projectId = String(req.params.projectId);
        if (!/^[0-9a-f-]{36}$/.test(projectId)) return res.end();
        const ua = String(req.headers['user-agent'] || '').slice(0, 400);
        if (!ua || BOT.test(ua)) return res.end();
        const ip = req.ip || '';
        const now = Date.now();
        const h = hits.get(ip);
        if (h && now - h.at < 60000) { if (++h.n > 120) return res.end(); } else hits.set(ip, { n: 1, at: now });
        if (hits.size > 50000) hits.clear();
        const p = await projectHosts(projectId);
        if (!p.enabled) return res.end();
        // Only count views sent from the project's own domains
        const from = String(req.headers.origin || req.headers.referer || '');
        let host = '';
        try { host = new URL(from).hostname; } catch { /* ignore */ }
        if (!p.hosts.has(host)) return res.end();
        let body: any = {};
        try { body = JSON.parse(typeof req.body === 'string' ? req.body : '{}'); } catch { return res.end(); }
        const path = String(body.p || '/').split(/[?#]/)[0].slice(0, 300) || '/';
        const ref = typeof body.r === 'string' && /^[a-z0-9.-]{1,253}$/i.test(body.r) && body.r !== host ? body.r.toLowerCase() : null;
        const visitor = crypto.createHash('sha256').update(`${daySalt()}|${projectId}|${ip}|${ua}`).digest('hex').slice(0, 20);
        await prisma.siteEvent.create({ data: { projectId, path, referrer: ref, visitor, device: device(ua, Number(body.w) || undefined), browser: browser(ua) } });
    } catch { /* never fail the visitor */ }
    res.end();
});

// ===================================================================== uptime job + retention
function probe(hostname: string, path: string): Promise<{ ok: boolean; status?: number; latencyMs?: number; error?: string }> {
    return new Promise(resolve => {
        const started = Date.now();
        const req = https.request({
            // Through this server's own HTTPS edge (Caddy), with the real hostname for SNI and routing
            host: EDGE_HOST || hostname, servername: hostname, port: 443, path, method: 'GET', timeout: 10000,
            headers: { Host: hostname, 'User-Agent': 'SHAKES-Uptime/1.0', Accept: 'text/html,*/*' },
        }, res => {
            res.resume();
            res.on('end', () => {
                const status = res.statusCode || 0;
                resolve({ ok: status > 0 && status < 500, status, latencyMs: Date.now() - started, error: status >= 500 ? `HTTP ${status}` : undefined });
            });
        });
        req.on('timeout', () => req.destroy(new Error('Timeout (10 s)')));
        req.on('error', e => resolve({ ok: false, latencyMs: Date.now() - started, error: e.message.slice(0, 200) }));
        req.end();
    });
}

export async function runUptimeChecks() {
    const plugins = await prisma.sitePlugin.findMany({ where: { kind: 'uptime', enabled: true } });
    for (const pl of plugins) {
        const cfg = { ...DEFAULTS.uptime, ...((pl.config as any) || {}) };
        const last = await prisma.uptimeCheck.findFirst({ where: { projectId: pl.projectId }, orderBy: { ts: 'desc' }, select: { ts: true } });
        if (last && Date.now() - last.ts.getTime() < cfg.intervalMin * 60000 - 5000) continue;
        const active = await prisma.deployment.findFirst({ where: { projectId: pl.projectId, environment: 'production', active: true }, select: { id: true } });
        if (!active) continue;
        const domain = await prisma.projectDomain.findFirst({ where: { projectId: pl.projectId, environment: 'production', verified: true }, orderBy: [{ isDefault: 'asc' }, { createdAt: 'asc' }] });
        if (!domain) continue;
        const r = await probe(domain.hostname, pathRe.test(cfg.path) ? cfg.path : '/');
        await prisma.uptimeCheck.create({ data: { projectId: pl.projectId, ok: r.ok, status: r.status ?? null, latencyMs: r.latencyMs ?? null, error: r.error ?? null } });
    }
}

export async function purgeSiteData() {
    await prisma.siteEvent.deleteMany({ where: { ts: { lt: new Date(Date.now() - 180 * 86400000) } } });
    await prisma.uptimeCheck.deleteMany({ where: { ts: { lt: new Date(Date.now() - 30 * 86400000) } } });
}

export default router;
