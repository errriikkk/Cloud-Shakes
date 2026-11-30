/**
 * SHAKES Deploy API.
 *
 * The API never talks to Docker. It validates, stores state and hands explicit jobs
 * to the deployer service (internal network, shared token), which reports back through
 * /internal/events. Git webhooks are verified with HMAC-SHA256.
 */
import express from 'express';
import crypto from 'crypto';
import dns from 'dns/promises';
import http from 'http';
import busboy from 'busboy';
import { z } from 'zod';
import prisma from '../config/db';
import { protect, AuthRequest } from '../middleware/authMiddleware';
import { encryptCredential, decryptCredential } from '../utils/encryption';
import { minioClient, BUCKET_NAME } from '../utils/storage';
import { createActivity } from './activity';
import { injectionFor } from './sitePlugins';

const router = express.Router();
export const publicDeployRouter = express.Router(); // webhooks + deployer callbacks (no session)

const DEPLOYER_URL = process.env.DEPLOYER_URL || 'http://deployer:7070';
const DEPLOYER_TOKEN = process.env.DEPLOYER_TOKEN || '';
const BASE_DOMAIN = process.env.DEPLOY_BASE_DOMAIN || 'shakes.es';
const SERVER_IP = process.env.SERVER_PUBLIC_IP || '';
const MAX_LOG = 400_000;
const ENVS = ['production', 'preview'] as const;
type Env = typeof ENVS[number];

const canDeploy = (u: any) => !!u?.isAdmin || (u?.permissions || []).includes('deploy_apis');
const requireDeploy = (req: AuthRequest, res: express.Response, next: express.NextFunction) =>
    canDeploy(req.user) ? next() : res.status(403).json({ message: 'You need the deploy permission' });

/** Streams a deployer response (database dumps) straight to the client. */
function deployerStream(path: string, res: express.Response, filename: string): Promise<void> {
    return new Promise((resolve, reject) => {
        if (!DEPLOYER_TOKEN) return reject(new Error('Deployer is not configured'));
        const req = http.request(`${DEPLOYER_URL}${path}`, { method: 'GET', headers: { Authorization: `Bearer ${DEPLOYER_TOKEN}` } }, up => {
            if ((up.statusCode || 500) >= 400) { up.resume(); return reject(Object.assign(new Error('Service not available'), { status: up.statusCode })); }
            res.setHeader('Content-Type', 'application/octet-stream');
            res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
            res.setHeader('Cache-Control', 'no-store');
            up.pipe(res);
            up.on('end', () => resolve());
            up.on('error', reject);
        });
        req.on('error', e => reject(new Error(`Deployer unreachable: ${e.message}`)));
        req.end();
    });
}

function deployer(method: string, path: string, body?: any, timeoutMs = 15000): Promise<any> {
    return new Promise((resolve, reject) => {
        if (!DEPLOYER_TOKEN) return reject(new Error('Deployer is not configured'));
        const data = body ? Buffer.from(JSON.stringify(body)) : undefined;
        const req = http.request(`${DEPLOYER_URL}${path}`, {
            method, timeout: timeoutMs,
            headers: { Authorization: `Bearer ${DEPLOYER_TOKEN}`, ...(data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {}) },
        }, res => {
            const chunks: Buffer[] = [];
            res.on('data', c => chunks.push(c));
            res.on('end', () => {
                const text = Buffer.concat(chunks).toString('utf8');
                let json: any = {};
                try { json = text ? JSON.parse(text) : {}; } catch { json = { message: text }; }
                (res.statusCode || 500) >= 400 ? reject(Object.assign(new Error(json.message || `Deployer ${res.statusCode}`), { status: res.statusCode })) : resolve(json);
            });
        });
        req.on('error', e => reject(new Error(`Deployer unreachable: ${e.message}`)));
        req.on('timeout', () => req.destroy(new Error('Deployer timeout')));
        if (data) req.write(data);
        req.end();
    });
}

const slugify = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'app';
const RESERVED = new Set(['www', 'api', 'cloud', 's3', 'hs', 'smr', 'status', 'mail', 'admin', 'app', 'deploy', 'ns1', 'ns2']);

const projectSchema = z.object({
    name: z.string().min(1).max(80),
    slug: z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/).optional(),
    description: z.string().max(500).optional(),
    repoUrl: z.string().url().refine(u => u.startsWith('https://'), 'Only https Git URLs').nullable().optional(),
    branch: z.string().regex(/^[\w][\w./-]{0,100}$/).optional(),
    gitToken: z.string().max(500).nullable().optional(),
    runtime: z.enum(['static', 'spa', 'node', 'python']).optional(),
    runtimeVersion: z.enum(['', '18', '20', '22', '3.11', '3.12', '3.13']).optional(),
    healthCheckPath: z.string().regex(/^\/[\w./?=&%~-]{0,200}$/, 'Health check path must start with /').optional(),
    releaseCommand: z.string().max(1000).optional(),
    persistentStorage: z.boolean().optional(),
    rootDir: z.string().regex(/^(?!.*\.\.)[\w./-]*$/).max(200).optional(),
    installCommand: z.string().max(500).optional(),
    buildCommand: z.string().max(500).optional(),
    startCommand: z.string().max(500).optional(),
    outputDir: z.string().regex(/^(?!.*\.\.)[\w./-]*$/).max(200).optional(),
    appPort: z.number().int().min(1).max(65535).optional(),
    cpu: z.number().min(0.1).max(2).optional(),
    memoryMb: z.number().int().min(64).max(2048).optional(),
    autoDeploy: z.boolean().optional(),
});
const SERVICE_KINDS = ['postgres', 'redis'] as const;
const createSchema = projectSchema.extend({ services: z.array(z.enum(SERVICE_KINDS)).max(2).optional() });

const publicProject = (p: any) => ({ ...p, gitToken: p.gitToken ? '***' : null, webhookSecret: undefined });

async function hostnamesFor(projectId: string, environment: Env) {
    const d = await prisma.projectDomain.findMany({ where: { projectId, environment, verified: true } });
    return d.map(x => x.hostname);
}

async function envFor(projectId: string, environment: Env) {
    const vars = await prisma.projectEnvVar.findMany({ where: { projectId, environment } });
    return Object.fromEntries(vars.map(v => [v.key, decryptCredential(v.value)]));
}

const jobProject = (p: any) => ({
    id: p.id, slug: p.slug, runtime: p.runtime, rootDir: p.rootDir, installCommand: p.installCommand, buildCommand: p.buildCommand,
    startCommand: p.startCommand, outputDir: p.outputDir, appPort: p.appPort, cpu: p.cpu, memoryMb: p.memoryMb,
    runtimeVersion: p.runtimeVersion || '', healthCheckPath: p.healthCheckPath || '/', releaseCommand: p.releaseCommand || '',
    persistentStorage: !!p.persistentStorage,
});

async function servicesFor(projectId: string, environment: Env) {
    const rows = await prisma.projectService.findMany({ where: { projectId, environment } });
    return rows.map(r => ({ kind: r.kind, password: decryptCredential(r.password) }));
}
const newServicePassword = () => crypto.randomBytes(24).toString('base64').replace(/[^A-Za-z0-9]/g, '').slice(0, 32).padEnd(24, 'x');

async function verifyDns(hostname: string): Promise<{ ok: boolean; detail: string }> {
    try {
        const addrs = await dns.resolve4(hostname);
        if (!SERVER_IP) return { ok: addrs.length > 0, detail: `resolves to ${addrs.join(', ')}` };
        return addrs.includes(SERVER_IP)
            ? { ok: true, detail: `A → ${SERVER_IP}` }
            : { ok: false, detail: `Points to ${addrs.join(', ')}; expected ${SERVER_IP}` };
    } catch (e: any) {
        return { ok: false, detail: e.code === 'ENOTFOUND' || e.code === 'ENODATA' ? 'No A record yet' : e.message };
    }
}

/** Creates a deployment row and hands the job to the deployer. */
async function startDeployment(project: any, environment: Env, opts: { source: 'git' | 'zip'; trigger: string; userId?: string; commitSha?: string; commitMessage?: string; id?: string }) {
    if (opts.source === 'git' && !project.repoUrl) throw Object.assign(new Error('This project has no Git repository'), { status: 400 });
    const inject = await injectionFor(project.id);
    const dep = await prisma.deployment.create({
        data: {
            ...(opts.id ? { id: opts.id } : {}), injected: !!inject,
            projectId: project.id, environment, source: opts.source, trigger: opts.trigger, createdById: opts.userId,
            branch: opts.source === 'git' ? project.branch : null, commitSha: opts.commitSha, commitMessage: opts.commitMessage,
        },
    });
    try {
        await deployer('POST', '/jobs/deploy', {
            deploymentId: dep.id, environment, project: jobProject(project),
            env: await envFor(project.id, environment), hostnames: await hostnamesFor(project.id, environment),
            services: await servicesFor(project.id, environment), inject,
            source: opts.source === 'git'
                ? { type: 'git', url: project.repoUrl, branch: project.branch, token: project.gitToken ? decryptCredential(project.gitToken) : undefined }
                : { type: 'zip' },
        });
    } catch (e: any) {
        await prisma.deployment.update({ where: { id: dep.id }, data: { status: 'failed', error: e.message, finishedAt: new Date() } });
        throw e;
    }
    return dep;
}

// ===================================================================== projects
router.get('/projects', protect, requireDeploy, async (_req: AuthRequest, res, next) => {
    try {
        const projects = await prisma.project.findMany({
            orderBy: { updatedAt: 'desc' },
            include: {
                domains: { orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }] },
                services: { select: { kind: true, environment: true } },
                deployments: { orderBy: { createdAt: 'desc' }, take: 1, select: { id: true, status: true, environment: true, createdAt: true, finishedAt: true, commitMessage: true, source: true } },
            },
        });
        const active = await prisma.deployment.findMany({ where: { active: true }, select: { projectId: true, environment: true, id: true, finishedAt: true } });
        res.json(projects.map(p => ({ ...publicProject(p), active: active.filter(a => a.projectId === p.id) })));
    } catch (err) { next(err); }
});

router.post('/projects', protect, requireDeploy, async (req: AuthRequest, res, next) => {
    try {
        const { services, ...data } = createSchema.parse(req.body);
        let slug = data.slug || slugify(data.name);
        if (RESERVED.has(slug)) slug = `${slug}-app`;
        for (let i = 2; await prisma.project.findUnique({ where: { slug } }); i++) slug = `${slugify(data.name)}-${i}`;
        const project = await prisma.project.create({
            data: {
                ...data, slug,
                gitToken: data.gitToken ? encryptCredential(data.gitToken) : null,
                webhookSecret: crypto.randomBytes(24).toString('hex'),
                createdById: req.user.id,
            } as any,
        });
        // Automatic subdomains (wildcard DNS) — verified for real before they are routed
        for (const [environment, host] of [['production', `${slug}.${BASE_DOMAIN}`], ['preview', `${slug}-preview.${BASE_DOMAIN}`]] as const) {
            const check = await verifyDns(host);
            await prisma.projectDomain.create({ data: { projectId: project.id, environment, hostname: host, isDefault: true, verified: check.ok, verifiedAt: check.ok ? new Date() : null, lastCheck: check.detail } });
        }
        // Services requested at creation start with the first production deployment
        for (const kind of new Set(services || [])) {
            await prisma.projectService.create({ data: { projectId: project.id, environment: 'production', kind, password: encryptCredential(newServicePassword()) } });
        }
        createActivity(req.user.id, 'deploy', 'create', project.id, 'project', project.name).catch(() => {});
        res.status(201).json(publicProject(project));
    } catch (err: any) {
        if (err instanceof z.ZodError) return res.status(400).json({ message: err.errors[0]?.message || 'Invalid project' });
        next(err);
    }
});

router.get('/projects/:id', protect, requireDeploy, async (req: AuthRequest, res, next) => {
    try {
        const p = await prisma.project.findUnique({
            where: { id: String(req.params.id) },
            include: {
                domains: { orderBy: [{ environment: 'asc' }, { isDefault: 'desc' }] },
                envVars: { select: { id: true, environment: true, key: true } },
                services: { select: { id: true, environment: true, kind: true, createdAt: true } },
                deployments: { orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, environment: true, status: true, source: true, trigger: true, branch: true, commitSha: true, commitMessage: true, error: true, active: true, durationMs: true, createdAt: true, finishedAt: true, fromDeploymentId: true, injected: true } },
            },
        });
        if (!p) return res.status(404).json({ message: 'Project not found' });
        const proto = (req.headers['x-forwarded-proto'] as string) || 'https';
        res.json({ ...publicProject(p), webhookUrl: `${proto}://${req.get('host')}/api/deploy/hooks/github/${p.id}`, webhookSecret: p.webhookSecret });
    } catch (err) { next(err); }
});

router.patch('/projects/:id', protect, requireDeploy, async (req: AuthRequest, res, next) => {
    try {
        const data = projectSchema.partial().parse(req.body);
        delete (data as any).slug; // subdomains depend on it
        const update: any = { ...data };
        if (data.gitToken === '***') delete update.gitToken;
        else if (data.gitToken !== undefined) update.gitToken = data.gitToken ? encryptCredential(data.gitToken) : null;
        const p = await prisma.project.update({ where: { id: String(req.params.id) }, data: update });
        res.json(publicProject(p));
    } catch (err: any) {
        if (err instanceof z.ZodError) return res.status(400).json({ message: err.errors[0]?.message || 'Invalid data' });
        next(err);
    }
});

router.delete('/projects/:id', protect, requireDeploy, async (req: AuthRequest, res, next) => {
    try {
        const p = await prisma.project.findUnique({ where: { id: String(req.params.id) } });
        if (!p) return res.status(404).json({ message: 'Project not found' });
        await deployer('DELETE', `/projects/${p.id}`, undefined, 120000);
        await prisma.project.delete({ where: { id: p.id } });
        createActivity(req.user.id, 'deploy', 'delete', p.id, 'project', p.name).catch(() => {});
        res.json({ deleted: true });
    } catch (err) { next(err); }
});

router.post('/projects/:id/webhook-secret', protect, requireDeploy, async (req: AuthRequest, res, next) => {
    try {
        const p = await prisma.project.update({ where: { id: String(req.params.id) }, data: { webhookSecret: crypto.randomBytes(24).toString('hex') } });
        res.json({ webhookSecret: p.webhookSecret });
    } catch (err) { next(err); }
});

// ===================================================================== environment variables
router.put('/projects/:id/env', protect, requireDeploy, async (req: AuthRequest, res, next) => {
    try {
        const { environment, vars } = z.object({
            environment: z.enum(ENVS),
            vars: z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,100}$/), z.string().max(10000).nullable()),
        }).parse(req.body);
        const projectId = String(req.params.id);
        for (const [key, value] of Object.entries(vars)) {
            if (value === null) await prisma.projectEnvVar.deleteMany({ where: { projectId, environment, key } });
            else if (value !== '***') await prisma.projectEnvVar.upsert({
                where: { projectId_environment_key: { projectId, environment, key } },
                create: { projectId, environment, key, value: encryptCredential(value) },
                update: { value: encryptCredential(value) },
            });
        }
        res.json({ saved: true, note: 'Redeploy to apply the new variables' });
    } catch (err: any) {
        if (err instanceof z.ZodError) return res.status(400).json({ message: 'Invalid variable names or values' });
        next(err);
    }
});

// ===================================================================== domains
async function syncRoutes(projectId: string, environment: Env) {
    const active = await prisma.deployment.findFirst({ where: { projectId, environment, active: true } });
    if (!active?.hostPort) return;
    await deployer('POST', `/projects/${projectId}/routes`, { environment, hostnames: await hostnamesFor(projectId, environment), hostPort: active.hostPort });
}

router.post('/projects/:id/domains', protect, requireDeploy, async (req: AuthRequest, res, next) => {
    try {
        const { hostname, environment } = z.object({
            hostname: z.string().toLowerCase().regex(/^(?=.{1,253}$)(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/),
            environment: z.enum(ENVS).default('production'),
        }).parse(req.body);
        const own = ['cloud', 'api', 's3', 'hs', 'smr', 'status', 'www', ''].map(s => (s ? `${s}.${BASE_DOMAIN}` : BASE_DOMAIN));
        if (own.includes(hostname) || /webmake\.es$/.test(hostname)) return res.status(400).json({ message: 'That hostname is reserved by this server' });
        const check = await verifyDns(hostname);
        const d = await prisma.projectDomain.create({ data: { projectId: String(req.params.id), environment, hostname, verified: check.ok, verifiedAt: check.ok ? new Date() : null, lastCheck: check.detail } });
        if (check.ok) await syncRoutes(d.projectId, environment);
        res.status(201).json({ ...d, instructions: SERVER_IP ? `Create an A record ${hostname} → ${SERVER_IP} (proxy disabled), then press Verify.` : undefined });
    } catch (err: any) {
        if (err instanceof z.ZodError) return res.status(400).json({ message: 'Invalid hostname' });
        if (err?.code === 'P2002') return res.status(409).json({ message: 'That hostname is already used by another project' });
        next(err);
    }
});

router.post('/domains/:id/verify', protect, requireDeploy, async (req: AuthRequest, res, next) => {
    try {
        const d = await prisma.projectDomain.findUnique({ where: { id: String(req.params.id) } });
        if (!d) return res.status(404).json({ message: 'Domain not found' });
        const check = await verifyDns(d.hostname);
        const updated = await prisma.projectDomain.update({ where: { id: d.id }, data: { verified: check.ok, verifiedAt: check.ok ? new Date() : d.verifiedAt, lastCheck: check.detail } });
        await syncRoutes(d.projectId, d.environment as Env).catch(() => {});
        res.json(updated);
    } catch (err) { next(err); }
});

router.delete('/domains/:id', protect, requireDeploy, async (req: AuthRequest, res, next) => {
    try {
        const d = await prisma.projectDomain.findUnique({ where: { id: String(req.params.id) } });
        if (!d) return res.status(404).json({ message: 'Domain not found' });
        if (d.isDefault) return res.status(400).json({ message: 'The default subdomain cannot be removed' });
        await prisma.projectDomain.delete({ where: { id: d.id } });
        await syncRoutes(d.projectId, d.environment as Env).catch(() => {});
        res.json({ deleted: true });
    } catch (err) { next(err); }
});

// ===================================================================== managed services
const SERVICE_VARS: Record<string, string[]> = {
    postgres: ['DATABASE_URL', 'PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE'],
    redis: ['REDIS_URL'],
};

router.get('/projects/:id/services', protect, requireDeploy, async (req: AuthRequest, res, next) => {
    try {
        const projectId = String(req.params.id);
        const rows = await prisma.projectService.findMany({ where: { projectId }, orderBy: { createdAt: 'asc' } });
        let live: any = { services: [], dataVolumes: {} };
        try { live = await deployer('GET', `/projects/${projectId}/services`); } catch (e: any) { live.error = e.message; }
        res.json({
            services: rows.map(r => ({
                id: r.id, environment: r.environment, kind: r.kind, createdAt: r.createdAt, variables: SERVICE_VARS[r.kind],
                host: r.kind, port: r.kind === 'postgres' ? 5432 : 6379,
                runtime: (live.services || []).find((x: any) => x.kind === r.kind && x.environment === r.environment) || null,
            })),
            dataVolumes: live.dataVolumes || {}, error: live.error,
        });
    } catch (err) { next(err); }
});

router.post('/projects/:id/services', protect, requireDeploy, async (req: AuthRequest, res, next) => {
    try {
        const { kind, environment } = z.object({ kind: z.enum(SERVICE_KINDS), environment: z.enum(ENVS).default('production') }).parse(req.body);
        const p = await prisma.project.findUnique({ where: { id: String(req.params.id) } });
        if (!p) return res.status(404).json({ message: 'Project not found' });
        if (p.runtime === 'static' || p.runtime === 'spa') return res.status(400).json({ message: 'Static sites cannot use databases; use a Node.js or Python runtime' });
        const row = await prisma.projectService.create({ data: { projectId: p.id, environment, kind, password: encryptCredential(newServicePassword()) } });
        try {
            await deployer('POST', `/projects/${p.id}/services`, { environment, project: { id: p.id, slug: p.slug }, services: await servicesFor(p.id, environment) }, 180000);
        } catch (e: any) {
            await prisma.projectService.delete({ where: { id: row.id } }).catch(() => {});
            throw e;
        }
        createActivity(req.user.id, 'deploy', 'service-create', p.id, 'project', `${p.name} · ${kind}`).catch(() => {});
        res.status(201).json({ id: row.id, kind, environment, note: 'Redeploy the app to receive the connection variables' });
    } catch (err: any) {
        if (err instanceof z.ZodError) return res.status(400).json({ message: 'Invalid service' });
        if (err?.code === 'P2002') return res.status(409).json({ message: 'That service already exists in this environment' });
        next(err);
    }
});

async function serviceRow(req: AuthRequest) {
    return prisma.projectService.findFirst({ where: { id: String(req.params.sid), projectId: String(req.params.id) }, include: { project: { select: { id: true, slug: true, name: true } } } });
}

/** Connection string for the project's own code/tools (only reachable inside the project network). */
router.get('/projects/:id/services/:sid/credentials', protect, requireDeploy, async (req: AuthRequest, res, next) => {
    try {
        const s = await serviceRow(req);
        if (!s) return res.status(404).json({ message: 'Service not found' });
        const pw = decryptCredential(s.password);
        createActivity(req.user.id, 'deploy', 'service-credentials', s.projectId, 'project', `${s.project.name} · ${s.kind}`).catch(() => {});
        res.setHeader('Cache-Control', 'no-store');
        res.json(s.kind === 'postgres'
            ? { url: `postgresql://app:${encodeURIComponent(pw)}@postgres:5432/app`, user: 'app', password: pw, database: 'app', host: 'postgres', port: 5432 }
            : { url: `redis://:${encodeURIComponent(pw)}@redis:6379/0`, password: pw, host: 'redis', port: 6379 });
    } catch (err) { next(err); }
});

router.post('/projects/:id/services/:sid/restart', protect, requireDeploy, async (req: AuthRequest, res, next) => {
    try {
        const s = await serviceRow(req);
        if (!s) return res.status(404).json({ message: 'Service not found' });
        await deployer('POST', `/projects/${s.projectId}/services/${s.environment}/${s.kind}/restart`, undefined, 60000);
        res.json({ ok: true });
    } catch (err) { next(err); }
});

router.get('/projects/:id/services/:sid/logs', protect, requireDeploy, async (req: AuthRequest, res, next) => {
    try {
        const s = await serviceRow(req);
        if (!s) return res.status(404).json({ message: 'Service not found' });
        res.json(await deployer('GET', `/projects/${s.projectId}/services/${s.environment}/${s.kind}/logs`));
    } catch (err: any) {
        if (err?.status === 404) return res.json({ logs: '', note: 'The service is not running' });
        next(err);
    }
});

router.get('/projects/:id/services/:sid/dump', protect, requireDeploy, async (req: AuthRequest, res, next) => {
    try {
        const s = await serviceRow(req);
        if (!s || s.kind !== 'postgres') return res.status(404).json({ message: 'Service not found' });
        createActivity(req.user.id, 'deploy', 'service-dump', s.projectId, 'project', `${s.project.name} · postgres`).catch(() => {});
        const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16);
        await deployerStream(`/projects/${s.projectId}/services/${s.environment}/postgres/dump`, res, `${s.project.slug}-${s.environment}-${stamp}.dump`);
    } catch (err: any) {
        if (res.headersSent) return res.end();
        if (err?.status === 404) return res.status(404).json({ message: 'The database is not running' });
        next(err);
    }
});

/** Deletes the service AND its data volume (the UI asks for explicit confirmation). */
router.delete('/projects/:id/services/:sid', protect, requireDeploy, async (req: AuthRequest, res, next) => {
    try {
        const s = await serviceRow(req);
        if (!s) return res.status(404).json({ message: 'Service not found' });
        if (req.body?.confirm !== s.project.slug) return res.status(400).json({ message: 'Type the project slug to confirm' });
        await deployer('DELETE', `/projects/${s.projectId}/services/${s.environment}/${s.kind}`, undefined, 90000);
        await prisma.projectService.delete({ where: { id: s.id } });
        createActivity(req.user.id, 'deploy', 'service-delete', s.projectId, 'project', `${s.project.name} · ${s.kind}`).catch(() => {});
        res.json({ deleted: true });
    } catch (err) { next(err); }
});

// ===================================================================== deployments
router.post('/projects/:id/deployments', protect, requireDeploy, async (req: AuthRequest, res, next) => {
    try {
        const environment = z.enum(ENVS).default('production').parse(req.body?.environment);
        const p = await prisma.project.findUnique({ where: { id: String(req.params.id) } });
        if (!p) return res.status(404).json({ message: 'Project not found' });
        const dep = await startDeployment(p, environment, { source: 'git', trigger: 'manual', userId: req.user.id });
        createActivity(req.user.id, 'deploy', 'deploy', p.id, 'project', p.name).catch(() => {});
        res.status(202).json(dep);
    } catch (err: any) {
        if (err?.status === 400) return res.status(400).json({ message: err.message });
        next(err);
    }
});

// ZIP upload → MinIO (deploy-sources/<id>.zip) → deployer fetches it through /internal/source
router.post('/projects/:id/deployments/zip', protect, requireDeploy, async (req: AuthRequest, res, next) => {
    const p = await prisma.project.findUnique({ where: { id: String(req.params.id) } }).catch(() => null);
    if (!p) return res.status(404).json({ message: 'Project not found' });
    const environment = (req.query.environment === 'preview' ? 'preview' : 'production') as Env;
    const id = crypto.randomUUID();
    let stored: Promise<void> | null = null;
    let bb: ReturnType<typeof busboy>;
    try { bb = busboy({ headers: req.headers, limits: { files: 1, fileSize: 200 * 1024 * 1024 } }); }
    catch { return res.status(400).json({ message: 'Expected multipart/form-data' }); }
    bb.on('file', (_n, file, info) => {
        if (!/\.zip$/i.test(info.filename || '')) { file.resume(); return; }
        let tooBig = false;
        file.on('limit', () => { tooBig = true; });
        stored = minioClient.putObject(BUCKET_NAME, `deploy-sources/${id}.zip`, file as any).then(() => { if (tooBig) throw new Error('Archive larger than 200 MB'); });
    });
    bb.on('close', async () => {
        try {
            if (!stored) return res.status(400).json({ message: 'Attach a .zip file' });
            await stored;
            const dep = await startDeployment(p, environment, { source: 'zip', trigger: 'manual', userId: req.user.id, id, commitMessage: 'ZIP upload' });
            res.status(202).json(dep);
        } catch (e) { next(e); }
    });
    req.pipe(bb);
});

// Large archives: the client uploads the ZIP in parts through /api/files/uploads (purpose "deploy")
// and then starts the deployment with the returned source id.
router.post('/projects/:id/deployments/source', protect, requireDeploy, async (req: AuthRequest, res, next) => {
    try {
        const { sourceId, environment } = z.object({ sourceId: z.string().uuid(), environment: z.enum(ENVS).default('production') }).parse(req.body);
        const p = await prisma.project.findUnique({ where: { id: String(req.params.id) } });
        if (!p) return res.status(404).json({ message: 'Project not found' });
        try { await minioClient.statObject(BUCKET_NAME, `deploy-sources/${sourceId}.zip`); }
        catch { return res.status(404).json({ message: 'Uploaded archive not found' }); }
        if (await prisma.deployment.findUnique({ where: { id: sourceId } })) return res.status(409).json({ message: 'Archive already used' });
        const dep = await startDeployment(p, environment, { source: 'zip', trigger: 'manual', userId: req.user.id, id: sourceId, commitMessage: 'ZIP upload' });
        createActivity(req.user.id, 'deploy', 'deploy', p.id, 'project', p.name).catch(() => {});
        res.status(202).json(dep);
    } catch (err: any) {
        if (err instanceof z.ZodError) return res.status(400).json({ message: 'Invalid request' });
        next(err);
    }
});

router.get('/deployments/:id', protect, requireDeploy, async (req: AuthRequest, res, next) => {
    try {
        const d = await prisma.deployment.findUnique({ where: { id: String(req.params.id) } });
        if (!d) return res.status(404).json({ message: 'Deployment not found' });
        res.setHeader('Cache-Control', 'no-store');
        res.json(d);
    } catch (err) { next(err); }
});

router.get('/deployments/:id/runtime-logs', protect, requireDeploy, async (req: AuthRequest, res, next) => {
    try {
        const tail = Math.min(2000, parseInt(String(req.query.tail || '300'), 10) || 300);
        res.json(await deployer('GET', `/deployments/${req.params.id}/logs?tail=${tail}`));
    } catch (err: any) {
        if (err?.status === 404) return res.json({ logs: '', note: 'This version is not running' });
        next(err);
    }
});

router.post('/deployments/:id/rollback', protect, requireDeploy, async (req: AuthRequest, res, next) => {
    try {
        const from = await prisma.deployment.findUnique({ where: { id: String(req.params.id) }, include: { project: true } });
        if (!from || from.status === 'failed' || !['ready', 'superseded'].includes(from.status)) return res.status(400).json({ message: 'Only successful deployments can be restored' });
        const env = from.environment as Env;
        const inject = await injectionFor(from.projectId);
        const dep = await prisma.deployment.create({
            data: { injected: !!inject, projectId: from.projectId, environment: env, source: 'rollback', trigger: 'rollback', fromDeploymentId: from.id, branch: from.branch, commitSha: from.commitSha, commitMessage: from.commitMessage, createdById: req.user.id },
        });
        try {
            await deployer('POST', '/jobs/activate', {
                deploymentId: dep.id, fromDeploymentId: from.id, environment: env, project: jobProject(from.project),
                env: await envFor(from.projectId, env), hostnames: await hostnamesFor(from.projectId, env),
                services: await servicesFor(from.projectId, env), inject,
            });
        } catch (e: any) {
            await prisma.deployment.update({ where: { id: dep.id }, data: { status: 'failed', error: e.message, finishedAt: new Date() } });
            throw e;
        }
        res.status(202).json(dep);
    } catch (err) { next(err); }
});

router.post('/projects/:id/:action(stop|restart)', protect, requireDeploy, async (req: AuthRequest, res, next) => {
    try {
        const environment = z.enum(ENVS).default('production').parse(req.body?.environment);
        const id = String(req.params.id);
        await deployer('POST', `/projects/${id}/${req.params.action}`, { environment });
        if (req.params.action === 'stop') await prisma.deployment.updateMany({ where: { projectId: id, environment, active: true }, data: { active: false, status: 'superseded' } });
        res.json({ ok: true });
    } catch (err) { next(err); }
});

router.get('/projects/:id/runtime', protect, requireDeploy, async (req: AuthRequest, res, next) => {
    try { res.json(await deployer('GET', `/projects/${req.params.id}/runtime`)); }
    catch (err: any) { res.json({ containers: [], error: err.message }); }
});

router.get('/status', protect, requireDeploy, async (_req, res) => {
    try { await deployer('GET', '/health'); res.json({ deployer: 'ok', baseDomain: BASE_DOMAIN, serverIp: SERVER_IP || null }); }
    catch (e: any) { res.json({ deployer: 'unavailable', error: e.message, baseDomain: BASE_DOMAIN, serverIp: SERVER_IP || null }); }
});

// ===================================================================== public: webhooks + deployer callbacks
const bearerOk = (req: express.Request) => {
    const given = Buffer.from(String(req.headers.authorization || '').replace(/^Bearer /, ''));
    const want = Buffer.from(DEPLOYER_TOKEN);
    return DEPLOYER_TOKEN.length >= 32 && given.length === want.length && crypto.timingSafeEqual(given, want);
};

publicDeployRouter.post('/internal/events', express.json({ limit: '2mb' }), async (req, res) => {
    if (!bearerOk(req)) return res.status(401).end();
    try {
        const { deploymentId, status, log, error, hostPort, containerId, durationMs } = req.body || {};
        const dep = await prisma.deployment.findUnique({ where: { id: String(deploymentId) } });
        if (!dep) return res.status(404).end();
        const data: any = {};
        if (log) {
            const next = dep.buildLog + String(log);
            data.buildLog = next.length > MAX_LOG ? `…(truncated)…\n${next.slice(-MAX_LOG)}` : next;
            const commit = /commit ([0-9a-f]{40}) (.*)/.exec(String(log));
            if (commit) { data.commitSha = commit[1]; data.commitMessage = commit[2].slice(0, 300); }
        }
        if (status && ['building', 'deploying', 'ready', 'failed'].includes(status)) data.status = status;
        if (error) data.error = String(error).slice(0, 2000);
        if (durationMs) data.durationMs = Math.round(durationMs);
        if (status === 'ready' || status === 'failed') data.finishedAt = new Date();
        if (status === 'ready') {
            data.active = true; data.hostPort = hostPort; data.containerId = containerId;
            await prisma.deployment.updateMany({ where: { projectId: dep.projectId, environment: dep.environment, active: true, NOT: { id: dep.id } }, data: { active: false, status: 'superseded' } });
            await prisma.project.update({ where: { id: dep.projectId }, data: { updatedAt: new Date() } });
        }
        if (status === 'ready' || status === 'failed') minioClient.removeObject(BUCKET_NAME, `deploy-sources/${dep.id}.zip`).catch(() => {});
        await prisma.deployment.update({ where: { id: dep.id }, data });
        res.json({ ok: true });
    } catch (e: any) {
        res.status(500).json({ message: e.message });
    }
});

publicDeployRouter.get('/internal/source/:id', async (req, res) => {
    if (!bearerOk(req)) return res.status(401).end();
    try {
        const s = await minioClient.getObject(BUCKET_NAME, `deploy-sources/${String(req.params.id).replace(/[^0-9a-f-]/g, '')}.zip`);
        res.setHeader('Content-Type', 'application/zip');
        (s as any).pipe(res);
    } catch { res.status(404).end(); }
});

// GitHub-compatible push webhook (X-Hub-Signature-256). Also works with Gitea/Forgejo.
publicDeployRouter.post('/hooks/github/:projectId', express.raw({ type: () => true, limit: '5mb' }), async (req, res) => {
    try {
        const p = await prisma.project.findUnique({ where: { id: String(req.params.projectId) } });
        const body: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        const sig = String(req.headers['x-hub-signature-256'] || req.headers['x-gitea-signature'] || '');
        if (!p || !sig) return res.status(404).json({ message: 'Not found' });
        const expected = crypto.createHmac('sha256', p.webhookSecret).update(body).digest('hex');
        const given = sig.replace(/^sha256=/, '');
        if (given.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected))) return res.status(401).json({ message: 'Bad signature' });
        const event = String(req.headers['x-github-event'] || req.headers['x-gitea-event'] || 'push');
        if (event === 'ping') return res.json({ ok: true, pong: true });
        if (event !== 'push') return res.json({ ignored: event });
        const payload = JSON.parse(body.toString('utf8'));
        const branch = String(payload.ref || '').replace('refs/heads/', '');
        if (!p.autoDeploy) return res.json({ ignored: 'auto-deploy disabled' });
        const environment: Env = branch === p.branch ? 'production' : 'preview';
        if (environment === 'preview') return res.json({ ignored: `branch ${branch} is not ${p.branch}` });
        const dep = await startDeployment(p, environment, {
            source: 'git', trigger: 'webhook',
            commitSha: payload.after, commitMessage: String(payload.head_commit?.message || '').split('\n')[0].slice(0, 300),
        });
        res.status(202).json({ deploymentId: dep.id });
    } catch (e: any) {
        res.status(500).json({ message: e.message });
    }
});

/** Removes uploaded deployment archives that were never used (older than 24 h). */
export async function cleanupDeploySources() {
    const cutoff = Date.now() - 24 * 3600 * 1000;
    const stale: string[] = [];
    await new Promise<void>((resolve, reject) => {
        const s = minioClient.listObjectsV2(BUCKET_NAME, 'deploy-sources/', true);
        s.on('data', (o: any) => { if (o.name && o.lastModified && new Date(o.lastModified).getTime() < cutoff) stale.push(o.name); });
        s.on('error', reject);
        s.on('end', () => resolve());
    });
    if (stale.length) { await minioClient.removeObjects(BUCKET_NAME, stale); console.log(`[DEPLOY] removed ${stale.length} unused source archives`); }
}

export default router;
