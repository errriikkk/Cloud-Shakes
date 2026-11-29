// SHAKES deployer — the only component with Docker access.
//
// Security model
//  * Reachable only on the internal compose network, authenticated with DEPLOYER_TOKEN.
//  * Exposes a fixed set of operations; never runs arbitrary commands on the host.
//  * Only touches containers labelled shakes.managed=true (never webmake/hs/smr/cloudshakes).
//  * Every untrusted step (git clone, unzip, install, build, the app itself) runs in a throw-away
//    container: non-root user, all capabilities dropped, no-new-privileges, CPU/RAM/PID limits,
//    on dedicated networks whose subnets the host firewall isolates from the host and other containers.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const docker = require('./docker');

const PORT = 7070;
const TOKEN = process.env.DEPLOYER_TOKEN || '';
const WORK = process.env.DEPLOY_WORK_DIR || '/opt/cloudshakes/deploy/work';   // same path on host and here
const CADDY_DIR = process.env.CADDY_SITES_DIR || '/caddy-sites';             // host: /etc/caddy/shakes.d
const CALLBACK = process.env.BACKEND_CALLBACK_URL || 'http://backend:5000/api/deploy/internal/events';
const SOURCE_URL = process.env.BACKEND_SOURCE_URL || 'http://backend:5000/api/deploy/internal/source';
const BUILD_NET = { name: 'shakes-build', subnet: '172.30.0.0/24' };
const RUN_NET = { name: 'shakes-run', subnet: '172.30.1.0/24' };
const PORT_RANGE = [21000, 21999];
const KEEP_BUILDS = 5;
const BUILD_TIMEOUT_MS = 15 * 60 * 1000;
const UID = '1000:1000';

const IMAGES = { node: 'node:20-alpine', git: 'alpine/git:latest', static: 'caddy:2-alpine', tools: 'alpine:3.20' };

if (!TOKEN || TOKEN.length < 32) { console.error('DEPLOYER_TOKEN missing or too short'); process.exit(1); }

// ------------------------------------------------------------------ helpers
const log = (...a) => console.log(new Date().toISOString(), ...a);
const slugOk = s => typeof s === 'string' && /^[a-z0-9](?:[a-z0-9-]{0,40}[a-z0-9])?$/.test(s);
const idOk = s => typeof s === 'string' && /^[0-9a-f-]{36}$/.test(s);
const envOk = s => s === 'production' || s === 'preview';
const hostOk = h => typeof h === 'string' && h.length < 254 && /^(?=.{1,253}$)(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/.test(h);
const relOk = p => typeof p === 'string' && !p.includes('..') && !path.isAbsolute(p) && /^[\w./-]*$/.test(p);
const mask = (text, secrets) => secrets.filter(Boolean).reduce((t, s) => t.split(s).join('***'), text);

function hardening(memoryMb, cpu) {
    return {
        Memory: memoryMb * 1024 * 1024,
        MemorySwap: memoryMb * 1024 * 1024,
        NanoCpus: Math.round(cpu * 1e9),
        PidsLimit: 512,
        CapDrop: ['ALL'],
        SecurityOpt: ['no-new-privileges'],
        LogConfig: { Type: 'json-file', Config: { 'max-size': '10m', 'max-file': '3' } },
    };
}

async function report(event) {
    const body = Buffer.from(JSON.stringify(event));
    await new Promise(resolve => {
        const req = http.request(CALLBACK, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': body.length, Authorization: `Bearer ${TOKEN}` }, timeout: 10000 }, res => { res.resume(); res.on('end', resolve); });
        req.on('error', e => { log('callback failed', e.message); resolve(); });
        req.on('timeout', () => req.destroy());
        req.end(body);
    });
}

/** Buffers log lines and flushes them to the backend at most once per second. */
function logger(deploymentId, secrets) {
    let buf = '';
    let timer = null;
    const flush = async () => { timer = null; if (!buf) return; const chunk = buf; buf = ''; await report({ deploymentId, log: chunk }); };
    return {
        line(text) { buf += mask(text.endsWith('\n') ? text : `${text}\n`, secrets); if (!timer) timer = setTimeout(flush, 1000); },
        raw(text) { buf += mask(text, secrets); if (!timer) timer = setTimeout(flush, 1000); },
        async done() { if (timer) clearTimeout(timer); await flush(); },
    };
}

/** Runs a command in a sandbox container and streams its output. Throws on non-zero exit. */
async function sandbox({ name, image, cmd, workDir, binds, env = {}, network, memoryMb = 1536, cpu = 1, out, timeoutMs = BUILD_TIMEOUT_MS }) {
    await docker.ensureImage(image);
    const c = await docker.create(name, {
        Image: image,
        Entrypoint: ['sh', '-c'],
        Cmd: [cmd],
        WorkingDir: workDir,
        User: UID,
        Env: Object.entries({ HOME: '/tmp', CI: '1', NPM_CONFIG_UPDATE_NOTIFIER: 'false', ...env }).map(([k, v]) => `${k}=${v}`),
        Labels: { 'shakes.managed': 'true', 'shakes.role': 'build' },
        HostConfig: { ...hardening(memoryMb, cpu), Binds: binds, NetworkMode: network, AutoRemove: false },
    });
    try {
        await docker.start(c.Id);
        const following = docker.follow(c.Id, t => out.raw(t)).catch(() => {});
        const result = await Promise.race([
            docker.wait(c.Id, timeoutMs + 5000),
            new Promise((_, r) => setTimeout(() => r(new Error(`Step timed out after ${Math.round(timeoutMs / 60000)} min`)), timeoutMs)),
        ]);
        await following;
        if (result.StatusCode !== 0) throw new Error(`Step "${name.split('-').slice(-1)[0]}" failed with exit code ${result.StatusCode}`);
    } finally {
        await docker.remove(c.Id);
    }
}

async function managed(filter = []) {
    return docker.list(['shakes.managed=true', 'shakes.role=app', ...filter]);
}

async function allocatePort() {
    const used = new Set((await managed()).map(c => parseInt(c.Labels['shakes.port'], 10)));
    for (let p = PORT_RANGE[0]; p <= PORT_RANGE[1]; p++) if (!used.has(p)) return p;
    throw new Error('No free ports left for deployments');
}

function writeCaddy(projectId, environment, hostnames, hostPort) {
    const file = path.join(CADDY_DIR, `${projectId}-${environment}.caddy`);
    const hosts = hostnames.filter(hostOk);
    if (!hosts.length || !hostPort) { fs.rmSync(file, { force: true }); return; }
    const site = `# Managed by SHAKES Deploy — project ${projectId} (${environment}). Do not edit.\n${hosts.join(', ')} {\n\tencode zstd gzip\n\theader -Server\n\treverse_proxy 127.0.0.1:${hostPort}\n}\n`;
    fs.writeFileSync(`${file}.tmp`, site);
    fs.renameSync(`${file}.tmp`, file); // the host's path watcher validates and reloads Caddy
}

async function healthCheck(containerId, appPort, out, timeoutMs = 60000) {
    const info = await docker.inspect(containerId);
    const ip = info.NetworkSettings.Networks[RUN_NET.name]?.IPAddress;
    if (!ip) throw new Error('Container has no address on the runtime network');
    const deadline = Date.now() + timeoutMs;
    let last = '';
    while (Date.now() < deadline) {
        const state = (await docker.inspect(containerId)).State;
        if (!state.Running) throw new Error(`App exited during start-up (exit code ${state.ExitCode})`);
        const status = await new Promise(resolve => {
            const req = http.get({ host: ip, port: appPort, path: '/', timeout: 3000 }, res => { res.resume(); resolve(res.statusCode); });
            req.on('error', e => { last = e.code || e.message; resolve(0); });
            req.on('timeout', () => { req.destroy(); resolve(0); });
        });
        if (status && status < 500) { out.line(`✓ Health check passed (HTTP ${status})`); return; }
        if (status) last = `HTTP ${status}`;
        await new Promise(r => setTimeout(r, 1500));
    }
    throw new Error(`Health check failed after ${timeoutMs / 1000}s (${last || 'no response'})`);
}

async function startRuntime(job, srcDir, out) {
    const p = job.project;
    const hostPort = await allocatePort();
    const name = `shakes-${p.slug}-${job.environment}-${job.deploymentId.slice(0, 8)}`;
    const labels = {
        'shakes.managed': 'true', 'shakes.role': 'app', 'shakes.project': p.id,
        'shakes.env': job.environment, 'shakes.deployment': job.deploymentId, 'shakes.port': String(hostPort),
    };
    let spec;
    if (p.runtime === 'node') {
        await docker.ensureImage(IMAGES.node);
        spec = {
            Image: IMAGES.node, User: UID, WorkingDir: '/app',
            Cmd: ['sh', '-c', p.startCommand || 'npm start'],
            Env: Object.entries({ NODE_ENV: 'production', PORT: String(p.appPort), HOST: '0.0.0.0', HOME: '/tmp', ...job.env }).map(([k, v]) => `${k}=${v}`),
            ExposedPorts: { [`${p.appPort}/tcp`]: {} },
            HostConfig: {
                ...hardening(p.memoryMb, p.cpu), ReadonlyRootfs: true, Tmpfs: { '/tmp': 'rw,size=64m' },
                // App dir is writable (frameworks write caches next to the build); the image itself is read-only
                Binds: [`${srcDir}:/app`], NetworkMode: RUN_NET.name,
                PortBindings: { [`${p.appPort}/tcp`]: [{ HostIp: '127.0.0.1', HostPort: String(hostPort) }] },
                RestartPolicy: { Name: 'unless-stopped' },
            },
        };
    } else {
        const out_ = path.join(srcDir, p.outputDir || '.');
        if (!fs.existsSync(out_)) throw new Error(`Output directory "${p.outputDir}" not found after build`);
        if (p.runtime === 'spa' && !fs.existsSync(path.join(out_, 'index.html'))) throw new Error(`No index.html in "${p.outputDir}"`);
        // Per-deployment config dir (a rollback has no build dir of its own)
        const cfgDir = path.join(WORK, job.deploymentId);
        fs.mkdirSync(cfgDir, { recursive: true });
        const cfg = path.join(cfgDir, 'Caddyfile');
        const fallback = p.runtime === 'spa' ? 'try_files {path} /index.html' : 'try_files {path} {path}/ {path}.html';
        fs.writeFileSync(cfg, `{\n\tadmin off\n\tauto_https off\n}\n:8080 {\n\troot * /srv\n\t${fallback}\n\tencode zstd gzip\n\tfile_server\n\theader X-Content-Type-Options nosniff\n}\n`);
        await docker.ensureImage(IMAGES.static);
        spec = {
            Image: IMAGES.static, User: UID,
            Cmd: ['caddy', 'run', '--config', '/etc/caddy/Caddyfile', '--adapter', 'caddyfile'],
            Env: ['XDG_DATA_HOME=/tmp', 'XDG_CONFIG_HOME=/tmp'],
            ExposedPorts: { '8080/tcp': {} },
            HostConfig: {
                ...hardening(Math.min(p.memoryMb, 256), Math.min(p.cpu, 0.5)), ReadonlyRootfs: true, Tmpfs: { '/tmp': 'rw,size=16m' },
                Binds: [`${out_}:/srv:ro`, `${cfg}:/etc/caddy/Caddyfile:ro`], NetworkMode: RUN_NET.name,
                PortBindings: { '8080/tcp': [{ HostIp: '127.0.0.1', HostPort: String(hostPort) }] },
                RestartPolicy: { Name: 'unless-stopped' },
            },
        };
    }
    const c = await docker.create(name, { ...spec, Labels: labels });
    await docker.start(c.Id);
    out.line(`Started ${name} on 127.0.0.1:${hostPort}`);
    return { containerId: c.Id, hostPort, appPort: p.runtime === 'node' ? p.appPort : 8080 };
}

/** Stops every other app container of the project/environment, then prunes old build dirs. */
async function retire(projectId, environment, keepDeploymentId, out) {
    for (const c of await managed([`shakes.project=${projectId}`, `shakes.env=${environment}`])) {
        if (c.Labels['shakes.deployment'] === keepDeploymentId) continue;
        await docker.stop(c.Id, 10);
        await docker.remove(c.Id);
        out?.line(`Retired previous container ${c.Names?.[0] || c.Id.slice(0, 12)}`);
    }
}

function pruneBuilds(projectId, keep) {
    const metaFiles = fs.readdirSync(WORK).map(d => path.join(WORK, d, 'meta.json')).filter(f => fs.existsSync(f));
    const mine = metaFiles.map(f => ({ dir: path.dirname(f), ...JSON.parse(fs.readFileSync(f, 'utf8')) })).filter(m => m.projectId === projectId && m.ok)
        .sort((a, b) => b.createdAt - a.createdAt);
    for (const m of mine.slice(KEEP_BUILDS)) if (!keep.has(path.basename(m.dir))) fs.rmSync(m.dir, { recursive: true, force: true });
}

// ------------------------------------------------------------------ jobs (serialised: one build at a time)
let chain = Promise.resolve();
const enqueue = fn => (chain = chain.then(fn, fn));

async function deploy(job) {
    const p = job.project;
    const dir = path.join(WORK, job.deploymentId);
    const secrets = [job.source?.token, ...Object.values(job.env || {})].filter(v => typeof v === 'string' && v.length >= 4);
    const out = logger(job.deploymentId, secrets);
    const started = Date.now();
    let runtime = null;
    try {
        await report({ deploymentId: job.deploymentId, status: 'building' });
        fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
        fs.chownSync(dir, 1000, 1000); fs.chownSync(path.join(dir, 'src'), 1000, 1000);
        const binds = [`${dir}:/work`];

        // 1. Source
        if (job.source.type === 'git') {
            const url = new URL(job.source.url);
            if (url.protocol !== 'https:') throw new Error('Only https Git URLs are supported');
            if (job.source.token) { url.username = 'x-access-token'; url.password = job.source.token; }
            out.line(`▶ Cloning ${job.source.url} (${job.source.branch || 'default branch'})`);
            if (job.source.branch && !/^[\w][\w./-]{0,100}$/.test(job.source.branch)) throw new Error('Invalid branch name');
            const branch = job.source.branch ? `--branch '${job.source.branch}'` : '';
            await sandbox({
                name: `shakes-build-${job.deploymentId.slice(0, 8)}-clone`, image: IMAGES.git, network: BUILD_NET.name, binds, workDir: '/work', out,
                cmd: `git clone --depth 1 --single-branch ${branch} -- '${url.toString().replace(/'/g, '')}' src && git -C src log -1 --format='commit %H %s'`,
                memoryMb: 512, cpu: 1, timeoutMs: 5 * 60 * 1000,
            });
        } else if (job.source.type === 'zip') {
            out.line('▶ Fetching uploaded archive');
            await new Promise((resolve, reject) => {
                const req = http.get(`${SOURCE_URL}/${job.deploymentId}`, { headers: { Authorization: `Bearer ${TOKEN}` } }, res => {
                    if (res.statusCode !== 200) { res.resume(); return reject(new Error(`Archive not available (${res.statusCode})`)); }
                    const f = fs.createWriteStream(path.join(dir, 'source.zip'));
                    res.pipe(f); f.on('finish', resolve); f.on('error', reject);
                });
                req.on('error', reject);
            });
            fs.chownSync(path.join(dir, 'source.zip'), 1000, 1000);
            // Extraction also runs sandboxed (zip-slip safe: busybox unzip refuses absolute/.. paths, and the container only sees /work)
            await sandbox({
                name: `shakes-build-${job.deploymentId.slice(0, 8)}-unzip`, image: IMAGES.tools, network: 'none', binds, workDir: '/work', out,
                cmd: 'unzip -q source.zip -d src && rm source.zip && cd src && if [ $(ls -A | wc -l) -eq 1 ] && [ -d "$(ls -A)" ]; then d=$(ls -A); mv "$d"/* "$d"/.[!.]* . 2>/dev/null; rmdir "$d"; fi; echo "extracted $(find . -type f | wc -l) files"',
                memoryMb: 256, cpu: 0.5, timeoutMs: 2 * 60 * 1000,
            });
        } else {
            throw new Error('Unknown source type');
        }

        // 2. Install + build (sandboxed, internet only)
        const root = relOk(p.rootDir || '') ? (p.rootDir || '') : '';
        const appDir = path.join(dir, 'src', root);
        const steps = [p.installCommand, p.buildCommand].filter(s => s && s.trim());
        if (steps.length) {
            out.line(`▶ Building: ${steps.join(' && ')}`);
            await sandbox({
                name: `shakes-build-${job.deploymentId.slice(0, 8)}-build`, image: IMAGES.node, network: BUILD_NET.name,
                binds: [`${path.join(dir, 'src')}:/app`], workDir: path.posix.join('/app', root), env: { ...job.env, NODE_ENV: 'development' }, out,
                cmd: `set -e; ${steps.join(' && ')}`, memoryMb: 1536, cpu: 1,
            });
            out.line('✓ Build finished');
        }

        // 3. Validate + start + health check
        out.line('▶ Starting new version');
        await report({ deploymentId: job.deploymentId, status: 'deploying' });
        runtime = await startRuntime(job, appDir, out);
        await healthCheck(runtime.containerId, runtime.appPort, out);

        // 4. Activate: route traffic, then retire the previous version
        writeCaddy(p.id, job.environment, job.hostnames || [], runtime.hostPort);
        out.line(`✓ Live at ${(job.hostnames || []).map(h => `https://${h}`).join(', ') || `127.0.0.1:${runtime.hostPort}`}`);
        await new Promise(r => setTimeout(r, 3000)); // let Caddy reload before cutting the old version
        await retire(p.id, job.environment, job.deploymentId, out);
        fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ projectId: p.id, environment: job.environment, ok: true, createdAt: started, appDir, runtime: p.runtime }));
        pruneBuilds(p.id, new Set([job.deploymentId]));
        await out.done();
        await report({ deploymentId: job.deploymentId, status: 'ready', hostPort: runtime.hostPort, containerId: runtime.containerId, durationMs: Date.now() - started });
    } catch (err) {
        out.line(`✗ ${err.message}`);
        out.line('The previous version (if any) keeps serving traffic.');
        if (runtime) await docker.remove(runtime.containerId).catch(() => {});
        await out.done();
        fs.rmSync(dir, { recursive: true, force: true });
        await report({ deploymentId: job.deploymentId, status: 'failed', error: err.message, durationMs: Date.now() - started });
    }
}

/** Rollback / promote: starts an already-built version without rebuilding. */
async function activate(job) {
    const out = logger(job.deploymentId, Object.values(job.env || {}));
    const started = Date.now();
    let runtime = null;
    try {
        const metaFile = path.join(WORK, job.fromDeploymentId, 'meta.json');
        if (!fs.existsSync(metaFile)) throw new Error('That build is no longer available (only the last 5 are kept)');
        const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
        if (meta.projectId !== job.project.id) throw new Error('Build belongs to another project');
        out.line(`▶ Re-activating build ${job.fromDeploymentId.slice(0, 8)} (no rebuild)`);
        await report({ deploymentId: job.deploymentId, status: 'deploying' });
        runtime = await startRuntime({ ...job, deploymentId: job.deploymentId }, meta.appDir, out);
        fs.mkdirSync(path.join(WORK, job.deploymentId), { recursive: true });
        fs.writeFileSync(path.join(WORK, job.deploymentId, 'meta.json'), JSON.stringify({ projectId: job.project.id, environment: job.environment, ok: false, rollbackOf: job.fromDeploymentId, createdAt: started, appDir: meta.appDir }));
        await healthCheck(runtime.containerId, runtime.appPort, out);
        writeCaddy(job.project.id, job.environment, job.hostnames || [], runtime.hostPort);
        await new Promise(r => setTimeout(r, 3000));
        await retire(job.project.id, job.environment, job.deploymentId, out);
        await out.done();
        await report({ deploymentId: job.deploymentId, status: 'ready', hostPort: runtime.hostPort, containerId: runtime.containerId, durationMs: Date.now() - started });
    } catch (err) {
        out.line(`✗ ${err.message}`);
        if (runtime) await docker.remove(runtime.containerId).catch(() => {});
        await out.done();
        await report({ deploymentId: job.deploymentId, status: 'failed', error: err.message, durationMs: Date.now() - started });
    }
}

// ------------------------------------------------------------------ HTTP API
function readJson(req) {
    return new Promise((resolve, reject) => {
        let size = 0; const chunks = [];
        req.on('data', c => { size += c.length; if (size > 1e6) { req.destroy(); reject(new Error('Body too large')); } else chunks.push(c); });
        req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch { reject(new Error('Invalid JSON')); } });
    });
}

function validJob(j, needSource) {
    const p = j?.project;
    return idOk(j?.deploymentId) && envOk(j?.environment) && p && idOk(p.id) && slugOk(p.slug)
        && ['static', 'spa', 'node'].includes(p.runtime) && Number.isInteger(p.appPort) && p.appPort > 0 && p.appPort < 65536
        && p.memoryMb >= 64 && p.memoryMb <= 2048 && p.cpu > 0 && p.cpu <= 2
        && (!p.outputDir || relOk(p.outputDir)) && (!p.rootDir || relOk(p.rootDir))
        && (!needSource || ['git', 'zip'].includes(j.source?.type))
        && (j.hostnames || []).every(hostOk);
}

const server = http.createServer(async (req, res) => {
    const send = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
    try {
        const auth = req.headers.authorization || '';
        const given = Buffer.from(auth.replace(/^Bearer /, ''));
        const want = Buffer.from(TOKEN);
        if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) return send(401, { message: 'unauthorized' });
        const url = new URL(req.url, 'http://x');
        const m = (re) => url.pathname.match(re);
        let g;

        if (req.method === 'GET' && url.pathname === '/health') return send(200, { ok: true });

        if (req.method === 'POST' && url.pathname === '/jobs/deploy') {
            const job = await readJson(req);
            if (!validJob(job, true)) return send(400, { message: 'invalid job' });
            enqueue(() => deploy(job));
            return send(202, { queued: true });
        }
        if (req.method === 'POST' && url.pathname === '/jobs/activate') {
            const job = await readJson(req);
            if (!validJob(job, false) || !idOk(job.fromDeploymentId)) return send(400, { message: 'invalid job' });
            enqueue(() => activate(job));
            return send(202, { queued: true });
        }
        if (req.method === 'POST' && (g = m(/^\/projects\/([0-9a-f-]{36})\/routes$/))) {
            const { environment, hostnames, hostPort } = await readJson(req);
            if (!envOk(environment) || !(hostnames || []).every(hostOk)) return send(400, { message: 'invalid' });
            writeCaddy(g[1], environment, hostnames || [], hostPort);
            return send(200, { ok: true });
        }
        if (req.method === 'POST' && (g = m(/^\/projects\/([0-9a-f-]{36})\/stop$/))) {
            const { environment } = await readJson(req);
            if (!envOk(environment)) return send(400, { message: 'invalid' });
            await retire(g[1], environment, null);
            writeCaddy(g[1], environment, [], null);
            return send(200, { ok: true });
        }
        if (req.method === 'POST' && (g = m(/^\/projects\/([0-9a-f-]{36})\/restart$/))) {
            const { environment } = await readJson(req);
            for (const c of await managed([`shakes.project=${g[1]}`, `shakes.env=${environment}`])) await docker.request('POST', `/containers/${c.Id}/restart?t=10`);
            return send(200, { ok: true });
        }
        if (req.method === 'DELETE' && (g = m(/^\/projects\/([0-9a-f-]{36})$/))) {
            for (const env of ['production', 'preview']) { await retire(g[1], env, null); writeCaddy(g[1], env, [], null); }
            for (const d of fs.readdirSync(WORK)) {
                const mf = path.join(WORK, d, 'meta.json');
                if (fs.existsSync(mf) && JSON.parse(fs.readFileSync(mf, 'utf8')).projectId === g[1]) fs.rmSync(path.join(WORK, d), { recursive: true, force: true });
            }
            return send(200, { ok: true });
        }
        if (req.method === 'GET' && (g = m(/^\/projects\/([0-9a-f-]{36})\/runtime$/))) {
            const containers = await managed([`shakes.project=${g[1]}`]);
            const out = [];
            for (const c of containers) {
                let usage = null;
                if (c.State === 'running') {
                    try {
                        const s = await docker.stats(c.Id);
                        const cpuDelta = s.cpu_stats.cpu_usage.total_usage - s.precpu_stats.cpu_usage.total_usage;
                        const sysDelta = s.cpu_stats.system_cpu_usage - s.precpu_stats.system_cpu_usage;
                        usage = {
                            cpuPercent: sysDelta > 0 ? (cpuDelta / sysDelta) * (s.cpu_stats.online_cpus || 1) * 100 : 0,
                            memory: s.memory_stats.usage - (s.memory_stats.stats?.inactive_file || 0),
                            memoryLimit: s.memory_stats.limit,
                            rx: Object.values(s.networks || {}).reduce((a, n) => a + n.rx_bytes, 0),
                            tx: Object.values(s.networks || {}).reduce((a, n) => a + n.tx_bytes, 0),
                        };
                    } catch { /* stats unavailable */ }
                }
                const info = await docker.inspect(c.Id).catch(() => null);
                out.push({
                    deploymentId: c.Labels['shakes.deployment'], environment: c.Labels['shakes.env'], state: c.State, status: c.Status,
                    startedAt: info?.State?.StartedAt, restarts: info?.RestartCount ?? 0, usage,
                });
            }
            return send(200, { containers: out });
        }
        if (req.method === 'GET' && (g = m(/^\/deployments\/([0-9a-f-]{36})\/logs$/))) {
            const [c] = await managed([`shakes.deployment=${g[1]}`]);
            if (!c) return send(404, { message: 'not running' });
            const tail = Math.min(2000, parseInt(url.searchParams.get('tail') || '300', 10) || 300);
            return send(200, { logs: await docker.logs(c.Id, tail) });
        }
        send(404, { message: 'not found' });
    } catch (err) {
        log('request error', err.message);
        send(500, { message: err.message });
    }
});

(async () => {
    fs.mkdirSync(WORK, { recursive: true });
    fs.mkdirSync(CADDY_DIR, { recursive: true });
    await docker.ensureNetwork(BUILD_NET.name, BUILD_NET.subnet);
    await docker.ensureNetwork(RUN_NET.name, RUN_NET.subnet);
    // The deployer joins the runtime network to health-check apps by container IP
    const self = process.env.HOSTNAME;
    // Fixed address: the host firewall allows only this IP to open connections into app containers.
    if (self) await docker.request('POST', `/networks/${RUN_NET.name}/connect`, { Container: self, EndpointConfig: { IPAMConfig: { IPv4Address: '172.30.1.2' } } })
        .catch(e => { if (!/already exists|endpoint with name/i.test(e.message)) log('connect to run network failed:', e.message); });
    for (const img of Object.values(IMAGES)) docker.ensureImage(img).catch(e => log('pre-pull failed', img, e.message));
    server.listen(PORT, '0.0.0.0', () => log(`deployer listening on :${PORT}`));
})().catch(e => { console.error(e); process.exit(1); });
