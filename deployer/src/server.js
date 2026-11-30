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
// Containers get addresses from .128/25 only, so the deployer's fixed .2 can never be taken by an app
// (otherwise, after a reboot, an app could grab it and the deployer would fail to start).
const RUN_NET = { name: 'shakes-run', subnet: '172.30.1.0/24', ipRange: '172.30.1.128/25' };
const PORT_RANGE = [21000, 21999];
const KEEP_BUILDS = 5;
const BUILD_TIMEOUT_MS = 15 * 60 * 1000;
const UID = '1000:1000';

const IMAGES = { node: 'node:20-alpine', python: 'python:3.12-slim', git: 'alpine/git:latest', static: 'caddy:2-alpine', tools: 'alpine:3.20', postgres: 'postgres:16-alpine', redis: 'redis:7-alpine' };
const VERSIONS = { node: ['18', '20', '22'], python: ['3.11', '3.12', '3.13'] };
const DEFAULT_VERSION = { node: '20', python: '3.12' };
const PY_PATH = '/app/.venv/bin:/usr/local/bin:/usr/local/sbin:/usr/sbin:/usr/bin:/sbin:/bin';
// Backing services live on a per-project *internal* network (172.31.N.0/24): no internet, no route to the
// host or to other projects. Only the project's app containers are attached to it.
const SERVICES = {
    postgres: { image: IMAGES.postgres, port: 5432, user: 'postgres', mount: '/var/lib/postgresql/data', memoryMb: 384 },
    redis: { image: IMAGES.redis, port: 6379, user: 'redis', mount: '/data', memoryMb: 160 },
};
const lang = p => (p.runtime === 'python' ? 'python' : 'node');
const version = p => (VERSIONS[lang(p)].includes(p.runtimeVersion) ? p.runtimeVersion : DEFAULT_VERSION[lang(p)]);
const runtimeImage = p => (lang(p) === 'python' ? `python:${version(p)}-slim` : `node:${version(p)}-alpine`);
const short = id => id.replace(/-/g, '').slice(0, 12);
const envTag = env => (env === 'production' ? 'prod' : 'prev');
const projNetName = (pid, env) => `shakes-p-${short(pid)}-${envTag(env)}`;
const volName = (pid, env, what) => `shakes-${short(pid)}-${envTag(env)}-${what}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
// Site plugins: an edge proxy owns the app's network namespace and injects this exact tag into HTML.
const EDGE_SOURCE = fs.readFileSync(path.join(__dirname, 'edge.js'), 'utf8');
const injectOk = s => s === undefined || s === null || (typeof s === 'string' && /^<script defer src="https:\/\/[a-z0-9.-]+\/api\/deploy\/p\/[0-9a-f-]{36}\.js"><\/script>$/.test(s));

if (!TOKEN || TOKEN.length < 32) { console.error('DEPLOYER_TOKEN missing or too short'); process.exit(1); }

// ------------------------------------------------------------------ helpers
const log = (...a) => console.log(new Date().toISOString(), ...a);
const slugOk = s => typeof s === 'string' && /^[a-z0-9](?:[a-z0-9-]{0,40}[a-z0-9])?$/.test(s);
const idOk = s => typeof s === 'string' && /^[0-9a-f-]{36}$/.test(s);
const envOk = s => s === 'production' || s === 'preview';
const hostOk = h => typeof h === 'string' && h.length < 254 && /^(?=.{1,253}$)(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/.test(h);
const relOk = p => typeof p === 'string' && !p.includes('..') && !path.isAbsolute(p) && /^[\w./-]*$/.test(p);
const healthPathOk = p => typeof p === 'string' && /^\/[\w./?=&%~-]{0,200}$/.test(p);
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

async function healthCheck(containerId, appPort, out, checkPath = '/', timeoutMs = 90000, netContainerId = containerId) {
    if (!healthPathOk(checkPath)) checkPath = '/';
    const info = await docker.inspect(netContainerId);
    const ip = info.NetworkSettings.Networks[RUN_NET.name]?.IPAddress;
    if (!ip) throw new Error('Container has no address on the runtime network');
    const deadline = Date.now() + timeoutMs;
    let last = '';
    while (Date.now() < deadline) {
        const state = (await docker.inspect(containerId)).State;
        if (!state.Running) throw new Error(`App exited during start-up (exit code ${state.ExitCode})`);
        const status = await new Promise(resolve => {
            const req = http.get({ host: ip, port: appPort, path: checkPath, timeout: 3000 }, res => { res.resume(); resolve(res.statusCode); });
            req.on('error', e => { last = e.code || e.message; resolve(0); });
            req.on('timeout', () => { req.destroy(); resolve(0); });
        });
        if (status && status < 500) { out.line(`[ok] Health check passed (GET ${checkPath} → HTTP ${status})`); return; }
        if (status) last = `HTTP ${status}`;
        await new Promise(r => setTimeout(r, 1500));
    }
    throw new Error(`Health check failed after ${timeoutMs / 1000}s (${last || 'no response'})`);
}

// ------------------------------------------------------------------ services, networks, volumes
const locks = new Map();
/** Serialises operations on one project environment (deploys and service changes never race). */
function withLock(key, fn) {
    const prev = locks.get(key) || Promise.resolve();
    const run = prev.then(fn, fn);
    locks.set(key, run.catch(() => {}));
    return run;
}

async function ensureProjectNet(pid, env) {
    const name = projNetName(pid, env);
    try { await docker.request('GET', `/networks/${name}`); return name; }
    catch (e) { if (e.status !== 404) throw e; }
    const used = new Set();
    for (const n of await docker.request('GET', '/networks')) for (const c of n.IPAM?.Config || []) used.add(c.Subnet);
    for (let i = 0; i < 256; i++) {
        const subnet = `172.31.${i}.0/24`;
        if (used.has(subnet)) continue;
        await docker.request('POST', '/networks/create', {
            Name: name, Driver: 'bridge', Internal: true, IPAM: { Config: [{ Subnet: subnet }] },
            Labels: { 'shakes.managed': 'true', 'shakes.project': pid, 'shakes.env': env },
            Options: { 'com.docker.network.bridge.enable_icc': 'true' },
        });
        return name;
    }
    throw new Error('No free private networks left');
}

function serviceEnv(services = []) {
    const env = {};
    for (const s of services) {
        if (s.kind === 'postgres') Object.assign(env, {
            DATABASE_URL: `postgresql://app:${encodeURIComponent(s.password)}@postgres:5432/app`,
            PGHOST: 'postgres', PGPORT: '5432', PGUSER: 'app', PGPASSWORD: s.password, PGDATABASE: 'app',
        });
        if (s.kind === 'redis') env.REDIS_URL = `redis://:${encodeURIComponent(s.password)}@redis:6379/0`;
    }
    return env;
}

async function serviceContainer(pid, env, kind) {
    const [c] = await docker.list(['shakes.managed=true', 'shakes.role=service', `shakes.project=${pid}`, `shakes.env=${env}`, `shakes.service=${kind}`]);
    return c || null;
}

async function waitService(id, s, out, timeoutMs = 120000) {
    const cmd = s.kind === 'postgres'
        ? ['pg_isready', '-q', '-U', 'app', '-d', 'app', '-h', '127.0.0.1']
        : ['redis-cli', '-a', s.password, '--no-auth-warning', 'ping'];
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        const r = await docker.exec(id, cmd, { timeoutMs: 10000 }).catch(() => null);
        if (r && r.exitCode === 0 && (s.kind !== 'redis' || /PONG/.test(r.stdout))) { out?.line(`[ok] ${s.kind} ready`); return; }
        const st = (await docker.inspect(id).catch(() => null))?.State;
        if (st && !st.Running && !st.Restarting) throw new Error(`${s.kind} exited (code ${st.ExitCode}); see its logs in Services`);
        await sleep(1500);
    }
    throw new Error(`${s.kind} did not become ready in ${timeoutMs / 1000}s`);
}

/** Creates (or starts) the project's services for one environment and returns the private network. */
async function ensureServices(p, env, services, out) {
    if (!services?.length) return null;
    const net = await ensureProjectNet(p.id, env);
    for (const s of services) {
        const def = SERVICES[s.kind];
        let c = await serviceContainer(p.id, env, s.kind);
        if (c && c.State !== 'running') await docker.start(c.Id).catch(() => {});
        if (!c) {
            await docker.ensureImage(def.image);
            const vol = volName(p.id, env, s.kind);
            await docker.createVolume(vol, { 'shakes.project': p.id, 'shakes.env': env, 'shakes.service': s.kind });
            const extra = s.kind === 'postgres' ? {
                Env: ['POSTGRES_USER=app', `POSTGRES_PASSWORD=${s.password}`, 'POSTGRES_DB=app', 'PGDATA=/var/lib/postgresql/data/pgdata'],
                Tmpfs: { '/var/run/postgresql': 'rw,size=1m,uid=70,gid=70,mode=0775', '/tmp': 'rw,size=64m' },
            } : {
                Cmd: ['redis-server', '--requirepass', s.password, '--appendonly', 'yes', '--dir', '/data', '--maxmemory', '128mb', '--maxmemory-policy', 'allkeys-lru', '--protected-mode', 'no'],
                Tmpfs: { '/tmp': 'rw,size=8m' },
            };
            const created = await docker.create(`shakes-svc-${p.slug}-${envTag(env)}-${s.kind}`, {
                Image: def.image, User: def.user, Env: extra.Env, Cmd: extra.Cmd,
                Labels: { 'shakes.managed': 'true', 'shakes.role': 'service', 'shakes.project': p.id, 'shakes.env': env, 'shakes.service': s.kind, 'shakes.volume': vol },
                HostConfig: {
                    ...hardening(def.memoryMb, 0.5), PidsLimit: 256, ReadonlyRootfs: true, Tmpfs: extra.Tmpfs, ShmSize: 64 * 1024 * 1024,
                    Binds: [`${vol}:${def.mount}`], NetworkMode: net, RestartPolicy: { Name: 'unless-stopped' },
                },
                NetworkingConfig: { EndpointsConfig: { [net]: { Aliases: [s.kind] } } },
            });
            await docker.start(created.Id);
            c = { Id: created.Id };
            out?.line(`==> Created ${s.kind} (private network, persistent volume ${vol})`);
        }
        await waitService(c.Id, s, out);
    }
    return net;
}

/** Persistent /data volume for the app. New volumes are root-owned: hand them to uid 1000 once. */
async function ensureDataVolume(pid, env) {
    const vol = volName(pid, env, 'data');
    const { Volumes } = await docker.volumes([`shakes.project=${pid}`]);
    if ((Volumes || []).some(v => v.Name === vol)) return vol;
    await docker.createVolume(vol, { 'shakes.project': pid, 'shakes.env': env, 'shakes.service': 'data' });
    await docker.ensureImage(IMAGES.tools);
    const c = await docker.create(`shakes-init-${short(pid)}-${Date.now()}`, {
        Image: IMAGES.tools, Cmd: ['chown', '1000:1000', '/v'], User: '0:0',
        Labels: { 'shakes.managed': 'true', 'shakes.role': 'build' },
        HostConfig: { CapDrop: ['ALL'], CapAdd: ['CHOWN'], SecurityOpt: ['no-new-privileges'], NetworkMode: 'none', Binds: [`${vol}:/v`] },
    });
    try { await docker.start(c.Id); await docker.wait(c.Id, 30000); } finally { await docker.remove(c.Id); }
    return vol;
}

async function removeServices(pid, env, kind) {
    const filter = ['shakes.managed=true', 'shakes.role=service', `shakes.project=${pid}`];
    if (env) filter.push(`shakes.env=${env}`);
    if (kind) filter.push(`shakes.service=${kind}`);
    for (const c of await docker.list(filter)) { await docker.stop(c.Id, 20); await docker.remove(c.Id); }
    const { Volumes } = await docker.volumes([`shakes.project=${pid}`]);
    for (const v of Volumes || []) {
        if ((env && v.Labels?.['shakes.env'] !== env) || (kind && v.Labels?.['shakes.service'] !== kind)) continue;
        await docker.removeVolume(v.Name);
    }
    usageCache.at = 0;
}

let usageCache = { at: 0, sizes: {} };
async function volumeSizes() {
    if (Date.now() - usageCache.at < 60000) return usageCache.sizes;
    const df = await docker.volumeUsage().catch(() => null);
    const sizes = {};
    for (const v of df?.Volumes || []) if (v.Labels?.['shakes.managed'] === 'true') sizes[v.Name] = v.UsageData?.Size ?? null;
    usageCache = { at: Date.now(), sizes };
    return sizes;
}

async function startRuntime(job, srcDir, out, opts = {}) {
    const p = job.project;
    const hostPort = await allocatePort();
    const name = `shakes-${p.slug}-${job.environment}-${job.deploymentId.slice(0, 8)}`;
    const labels = {
        'shakes.managed': 'true', 'shakes.role': 'app', 'shakes.project': p.id,
        'shakes.env': job.environment, 'shakes.deployment': job.deploymentId, 'shakes.port': String(hostPort),
    };
    let spec;
    const server = p.runtime === 'node' || p.runtime === 'python';
    if (server) {
        const image = runtimeImage(p);
        await docker.ensureImage(image);
        const base = p.runtime === 'python'
            ? { PYTHONUNBUFFERED: '1', PYTHONDONTWRITEBYTECODE: '1', PATH: PY_PATH, VIRTUAL_ENV: '/app/.venv' }
            : { NODE_ENV: 'production' };
        spec = {
            Image: image, User: UID, WorkingDir: '/app',
            Cmd: ['sh', '-c', p.startCommand || (p.runtime === 'python' ? 'python app.py' : 'npm start')],
            Env: Object.entries({ ...base, PORT: String(p.appPort), HOST: '0.0.0.0', HOME: '/tmp', ...(opts.env || job.env) }).map(([k, v]) => `${k}=${v}`),
            ExposedPorts: { [`${p.appPort}/tcp`]: {} },
            HostConfig: {
                ...hardening(p.memoryMb, p.cpu), ReadonlyRootfs: true, Tmpfs: { '/tmp': 'rw,size=64m' },
                // App dir is writable (frameworks write caches next to the build); the image itself is read-only
                Binds: [`${srcDir}:/app`, ...(opts.dataVol ? [`${opts.dataVol}:/data`] : [])], NetworkMode: RUN_NET.name,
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
    const innerPort = server ? p.appPort : 8080;
    let edgeId = null;
    if (job.inject) {
        // The edge owns the network namespace (ports, runtime + service networks); the app joins it.
        const edgePort = innerPort === 18899 ? 18898 : 18899;
        const cfgDir = path.join(WORK, job.deploymentId);
        fs.mkdirSync(cfgDir, { recursive: true });
        const edgeFile = path.join(cfgDir, 'edge.js');
        fs.writeFileSync(edgeFile, EDGE_SOURCE);
        await docker.ensureImage(IMAGES.node);
        const edge = await docker.create(`${name}-edge`, {
            Image: IMAGES.node, User: UID, Cmd: ['node', '/edge/edge.js'],
            Env: [`UPSTREAM_PORT=${innerPort}`, `LISTEN_PORT=${edgePort}`, `INJECT_SNIPPET=${job.inject}`],
            Labels: { 'shakes.managed': 'true', 'shakes.role': 'edge', 'shakes.project': p.id, 'shakes.env': job.environment, 'shakes.deployment': job.deploymentId },
            ExposedPorts: { [`${edgePort}/tcp`]: {} },
            HostConfig: {
                ...hardening(96, 0.25), PidsLimit: 64, ReadonlyRootfs: true, Tmpfs: { '/tmp': 'rw,size=8m' },
                Binds: [`${edgeFile}:/edge/edge.js:ro`], NetworkMode: RUN_NET.name,
                PortBindings: { [`${edgePort}/tcp`]: [{ HostIp: '127.0.0.1', HostPort: String(hostPort) }] },
                RestartPolicy: { Name: 'unless-stopped' },
            },
        });
        edgeId = edge.Id;
        try {
            if (server && opts.svcNet) await docker.connect(opts.svcNet, edge.Id, ['app']);
            await docker.start(edge.Id);
            delete spec.ExposedPorts;
            delete spec.HostConfig.PortBindings;
            spec.HostConfig.NetworkMode = `container:${edge.Id}`;
            labels['shakes.edge'] = edge.Id;
        } catch (e) { await docker.remove(edge.Id).catch(() => {}); throw e; }
    }
    let c;
    try {
        c = await docker.create(name, { ...spec, Labels: labels });
        // Private network with the project's services (reachable as "postgres" / "redis")
        if (server && opts.svcNet && !edgeId) await docker.connect(opts.svcNet, c.Id, ['app']);
        await docker.start(c.Id);
    } catch (e) {
        if (c) await docker.remove(c.Id).catch(() => {});
        if (edgeId) await docker.remove(edgeId).catch(() => {});
        throw e;
    }
    out.line(`Started ${name} on 127.0.0.1:${hostPort} (${server ? runtimeImage(p) : IMAGES.static})${edgeId ? ' with site plugins' : ''}`);
    return edgeId
        ? { containerId: c.Id, edgeId, hostPort, appPort: innerPort === 18899 ? 18898 : 18899 }
        : { containerId: c.Id, edgeId: null, hostPort, appPort: innerPort };
}

/** Stops every other app container of the project/environment, then prunes old build dirs. */
async function retire(projectId, environment, keepDeploymentId, out) {
    for (const role of ['app', 'edge']) {
        for (const c of await docker.list(['shakes.managed=true', `shakes.role=${role}`, `shakes.project=${projectId}`, `shakes.env=${environment}`])) {
            if (c.Labels['shakes.deployment'] === keepDeploymentId) continue;
            await docker.stop(c.Id, 10);
            await docker.remove(c.Id);
            if (role === 'app') out?.line(`Retired previous container ${c.Names?.[0] || c.Id.slice(0, 12)}`);
        }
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
    const secrets = [job.source?.token, ...Object.values(job.env || {}), ...(job.services || []).map(s => s.password)].filter(v => typeof v === 'string' && v.length >= 4);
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
            out.line(`==> Cloning ${job.source.url} (${job.source.branch || 'default branch'})`);
            if (job.source.branch && !/^[\w][\w./-]{0,100}$/.test(job.source.branch)) throw new Error('Invalid branch name');
            const branch = job.source.branch ? `--branch '${job.source.branch}'` : '';
            await sandbox({
                name: `shakes-build-${job.deploymentId.slice(0, 8)}-clone`, image: IMAGES.git, network: BUILD_NET.name, binds, workDir: '/work', out,
                cmd: `git clone --depth 1 --single-branch ${branch} -- '${url.toString().replace(/'/g, '')}' src && git -C src log -1 --format='commit %H %s'`,
                memoryMb: 512, cpu: 1, timeoutMs: 5 * 60 * 1000,
            });
        } else if (job.source.type === 'zip') {
            out.line('==> Fetching uploaded archive');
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
                memoryMb: 512, cpu: 1, timeoutMs: 10 * 60 * 1000,
            });
        } else {
            throw new Error('Unknown source type');
        }

        // 2. Install + build (sandboxed, internet only)
        const root = relOk(p.rootDir || '') ? (p.rootDir || '') : '';
        const appDir = path.join(dir, 'src', root);
        if (!fs.existsSync(appDir)) throw new Error(`Root directory "${root}" not found in the source`);
        const steps = [p.installCommand, p.buildCommand].filter(s => s && s.trim());
        const python = p.runtime === 'python';
        if (steps.length) {
            const image = python ? runtimeImage(p) : runtimeImage({ ...p, runtime: 'node' });
            out.line(`==> Building with ${image}: ${steps.join(' && ')}`);
            await sandbox({
                name: `shakes-build-${job.deploymentId.slice(0, 8)}-build`, image, network: BUILD_NET.name,
                // Python: the app dir is mounted at /app exactly as at runtime, so the virtualenv paths stay valid.
                // Node: the whole repo is mounted so monorepo workspaces resolve.
                binds: python ? [`${appDir}:/app`] : [`${path.join(dir, 'src')}:/app`],
                workDir: python ? '/app' : path.posix.join('/app', root),
                env: python
                    ? { ...job.env, PATH: PY_PATH, PIP_CACHE_DIR: '/tmp/pip', PIP_DISABLE_PIP_VERSION_CHECK: '1', PYTHONDONTWRITEBYTECODE: '1' }
                    : { ...job.env, NODE_ENV: 'development' },
                out, cmd: `set -e; ${steps.join(' && ')}`, memoryMb: 1536, cpu: 1,
            });
            out.line('[ok] Build finished');
        }

        // 3. Services, storage and release command
        await report({ deploymentId: job.deploymentId, status: 'deploying' });
        const svcNet = await withLock(`${p.id}:${job.environment}`, () => ensureServices(p, job.environment, job.services, out));
        const dataVol = p.persistentStorage && p.runtime !== 'static' && p.runtime !== 'spa' ? await ensureDataVolume(p.id, job.environment) : null;
        if (dataVol) out.line('[ok] Persistent storage mounted at /data');
        const runEnv = { ...serviceEnv(job.services), ...(dataVol ? { DATA_DIR: '/data' } : {}), ...job.env };
        if (p.releaseCommand && p.releaseCommand.trim() && (p.runtime === 'node' || python)) {
            out.line(`==> Release command: ${p.releaseCommand}`);
            await sandbox({
                name: `shakes-build-${job.deploymentId.slice(0, 8)}-release`, image: runtimeImage(p),
                network: svcNet || BUILD_NET.name, binds: [`${appDir}:/app`, ...(dataVol ? [`${dataVol}:/data`] : [])], workDir: '/app',
                env: { ...runEnv, ...(python ? { PATH: PY_PATH } : { NODE_ENV: 'production' }) }, out,
                cmd: `set -e; ${p.releaseCommand}`, memoryMb: Math.max(256, p.memoryMb), cpu: 1, timeoutMs: 10 * 60 * 1000,
            });
            out.line('[ok] Release command finished');
        }

        // 4. Start + health check
        out.line('==> Starting new version');
        runtime = await startRuntime(job, appDir, out, { svcNet, dataVol, env: runEnv });
        await healthCheck(runtime.containerId, runtime.appPort, out, p.healthCheckPath, 90000, runtime.edgeId || runtime.containerId);

        // 5. Activate: route traffic, then retire the previous version
        writeCaddy(p.id, job.environment, job.hostnames || [], runtime.hostPort);
        out.line(`[ok] Live at ${(job.hostnames || []).map(h => `https://${h}`).join(', ') || `127.0.0.1:${runtime.hostPort}`}`);
        await new Promise(r => setTimeout(r, 3000)); // let Caddy reload before cutting the old version
        await retire(p.id, job.environment, job.deploymentId, out);
        fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ projectId: p.id, environment: job.environment, ok: true, createdAt: started, appDir, runtime: p.runtime }));
        pruneBuilds(p.id, new Set([job.deploymentId]));
        await out.done();
        await report({ deploymentId: job.deploymentId, status: 'ready', hostPort: runtime.hostPort, containerId: runtime.containerId, durationMs: Date.now() - started });
    } catch (err) {
        out.line(`[error] ${err.message}`);
        out.line('The previous version (if any) keeps serving traffic.');
        if (runtime) { await docker.remove(runtime.containerId).catch(() => {}); if (runtime.edgeId) await docker.remove(runtime.edgeId).catch(() => {}); }
        await out.done();
        fs.rmSync(dir, { recursive: true, force: true });
        await report({ deploymentId: job.deploymentId, status: 'failed', error: err.message, durationMs: Date.now() - started });
    }
}

/** Rollback / promote: starts an already-built version without rebuilding. */
async function activate(job) {
    const out = logger(job.deploymentId, [...Object.values(job.env || {}), ...(job.services || []).map(s => s.password)]);
    const started = Date.now();
    let runtime = null;
    try {
        const metaFile = path.join(WORK, job.fromDeploymentId, 'meta.json');
        if (!fs.existsSync(metaFile)) throw new Error('That build is no longer available (only the last 5 are kept)');
        const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
        if (meta.projectId !== job.project.id) throw new Error('Build belongs to another project');
        out.line(`==> Re-activating build ${job.fromDeploymentId.slice(0, 8)} (no rebuild)`);
        await report({ deploymentId: job.deploymentId, status: 'deploying' });
        const jp = job.project;
        const svcNet = await withLock(`${jp.id}:${job.environment}`, () => ensureServices(jp, job.environment, job.services, out));
        const dataVol = jp.persistentStorage && jp.runtime !== 'static' && jp.runtime !== 'spa' ? await ensureDataVolume(jp.id, job.environment) : null;
        if (jp.releaseCommand) out.line('Note: the release command is not re-run on rollback (migrations are not reversed).');
        const runEnv = { ...serviceEnv(job.services), ...(dataVol ? { DATA_DIR: '/data' } : {}), ...job.env };
        runtime = await startRuntime({ ...job, deploymentId: job.deploymentId }, meta.appDir, out, { svcNet, dataVol, env: runEnv });
        fs.mkdirSync(path.join(WORK, job.deploymentId), { recursive: true });
        fs.writeFileSync(path.join(WORK, job.deploymentId, 'meta.json'), JSON.stringify({ projectId: job.project.id, environment: job.environment, ok: false, rollbackOf: job.fromDeploymentId, createdAt: started, appDir: meta.appDir }));
        await healthCheck(runtime.containerId, runtime.appPort, out, job.project.healthCheckPath, 90000, runtime.edgeId || runtime.containerId);
        writeCaddy(job.project.id, job.environment, job.hostnames || [], runtime.hostPort);
        await new Promise(r => setTimeout(r, 3000));
        await retire(job.project.id, job.environment, job.deploymentId, out);
        await out.done();
        await report({ deploymentId: job.deploymentId, status: 'ready', hostPort: runtime.hostPort, containerId: runtime.containerId, durationMs: Date.now() - started });
    } catch (err) {
        out.line(`[error] ${err.message}`);
        if (runtime) { await docker.remove(runtime.containerId).catch(() => {}); if (runtime.edgeId) await docker.remove(runtime.edgeId).catch(() => {}); }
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

const servicesOk = list => list === undefined || (Array.isArray(list) && list.length <= 2 && list.every(s =>
    s && Object.prototype.hasOwnProperty.call(SERVICES, s.kind) && typeof s.password === 'string' && /^[A-Za-z0-9]{16,128}$/.test(s.password)));

function validJob(j, needSource) {
    const p = j?.project;
    return idOk(j?.deploymentId) && envOk(j?.environment) && p && idOk(p.id) && slugOk(p.slug)
        && ['static', 'spa', 'node', 'python'].includes(p.runtime) && Number.isInteger(p.appPort) && p.appPort > 0 && p.appPort < 65536
        && (!p.runtimeVersion || [...VERSIONS.node, ...VERSIONS.python].includes(p.runtimeVersion))
        && (!p.healthCheckPath || healthPathOk(p.healthCheckPath))
        && (p.releaseCommand === undefined || (typeof p.releaseCommand === 'string' && p.releaseCommand.length <= 1000))
        && servicesOk(j.services) && injectOk(j.inject)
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
            await removeServices(g[1]);
            for (const n of await docker.networks([`shakes.project=${g[1]}`])) await docker.removeNetwork(n.Name);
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
                        if (c.Labels['shakes.edge']) {
                            const e = await docker.stats(c.Labels['shakes.edge']).catch(() => null);
                            if (e) { usage.rx = Object.values(e.networks || {}).reduce((a, n) => a + n.rx_bytes, 0); usage.tx = Object.values(e.networks || {}).reduce((a, n) => a + n.tx_bytes, 0); }
                        }
                    } catch { /* stats unavailable */ }
                }
                const info = await docker.inspect(c.Id).catch(() => null);
                out.push({
                    deploymentId: c.Labels['shakes.deployment'], environment: c.Labels['shakes.env'], state: c.State, status: c.Status,
                    startedAt: info?.State?.StartedAt, restarts: info?.RestartCount ?? 0, usage, plugins: !!c.Labels['shakes.edge'],
                });
            }
            return send(200, { containers: out });
        }
        // ---- managed services
        if (req.method === 'POST' && (g = m(/^\/projects\/([0-9a-f-]{36})\/services$/))) {
            const { environment, project, services } = await readJson(req);
            if (!envOk(environment) || !project || project.id !== g[1] || !slugOk(project.slug) || !servicesOk(services)) return send(400, { message: 'invalid' });
            await withLock(`${g[1]}:${environment}`, () => ensureServices(project, environment, services, null));
            return send(200, { ok: true });
        }
        if (req.method === 'GET' && (g = m(/^\/projects\/([0-9a-f-]{36})\/services$/))) {
            const sizes = await volumeSizes();
            const out = [];
            for (const c of await docker.list(['shakes.managed=true', 'shakes.role=service', `shakes.project=${g[1]}`])) {
                let usage = null;
                if (c.State === 'running') {
                    try { const st = await docker.stats(c.Id); usage = { memory: st.memory_stats.usage - (st.memory_stats.stats?.inactive_file || 0), memoryLimit: st.memory_stats.limit }; } catch { /* ignore */ }
                }
                out.push({ kind: c.Labels['shakes.service'], environment: c.Labels['shakes.env'], state: c.State, status: c.Status, image: c.Image, volume: c.Labels['shakes.volume'], diskBytes: sizes[c.Labels['shakes.volume']] ?? null, usage });
            }
            const data = {};
            for (const env of ['production', 'preview']) { const v = volName(g[1], env, 'data'); if (v in sizes) data[env] = sizes[v]; }
            return send(200, { services: out, dataVolumes: data });
        }
        if ((g = m(/^\/projects\/([0-9a-f-]{36})\/services\/(production|preview)\/(postgres|redis)(\/restart|\/logs|\/dump)?$/))) {
            const [, pid, env, kind, action] = g;
            if (req.method === 'DELETE' && !action) {
                await withLock(`${pid}:${env}`, () => removeServices(pid, env, kind));
                return send(200, { ok: true });
            }
            const c = await serviceContainer(pid, env, kind);
            if (!c) return send(404, { message: 'service not found' });
            if (req.method === 'POST' && action === '/restart') { await docker.request('POST', `/containers/${c.Id}/restart?t=20`); return send(200, { ok: true }); }
            if (req.method === 'GET' && action === '/logs') return send(200, { logs: await docker.logs(c.Id, 300) });
            if (req.method === 'GET' && action === '/dump' && kind === 'postgres') {
                // Custom-format dump streamed straight from the container (restorable with pg_restore)
                res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
                const r = await docker.exec(c.Id, ['pg_dump', '-U', 'app', '-d', 'app', '-Fc', '--no-owner'], { user: 'postgres', onStdout: b => res.write(b), timeoutMs: 30 * 60 * 1000 });
                if (r.exitCode !== 0) log('pg_dump failed', pid, env, r.stderr.slice(0, 300));
                return res.end();
            }
            return send(404, { message: 'not found' });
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
    await docker.ensureNetwork(RUN_NET.name, RUN_NET.subnet, false, RUN_NET.ipRange);
    const run = await docker.request('GET', `/networks/${RUN_NET.name}`);
    if (!(run?.IPAM?.Config || []).some(c => c.IPRange === RUN_NET.ipRange)) log('WARNING: shakes-run has no reserved range; run deploy/host/migrate-run-network.sh');
    // The deployer joins the runtime network to health-check apps by container IP
    const self = process.env.HOSTNAME;
    // Fixed address: the host firewall allows only this IP to open connections into app containers.
    if (self) await docker.request('POST', `/networks/${RUN_NET.name}/connect`, { Container: self, EndpointConfig: { IPAMConfig: { IPv4Address: '172.30.1.2' } } })
        .catch(e => { if (!/already exists|endpoint with name/i.test(e.message)) log('connect to run network failed:', e.message); });
    for (const img of [IMAGES.node, IMAGES.git, IMAGES.static, IMAGES.tools]) docker.ensureImage(img).catch(e => log('pre-pull failed', img, e.message));
    server.listen(PORT, '0.0.0.0', () => log(`deployer listening on :${PORT}`));
    // If an edge proxy restarted, the app attached to its network namespace must restart to rejoin it.
    setInterval(async () => {
        try {
            for (const app of await docker.list(['shakes.managed=true', 'shakes.role=app'])) {
                const edgeId = app.Labels['shakes.edge'];
                if (!edgeId || app.State !== 'running') continue;
                const [a, e] = await Promise.all([docker.inspect(app.Id), docker.inspect(edgeId).catch(() => null)]);
                if (e && e.State?.Running && new Date(e.State.StartedAt) > new Date(a.State.StartedAt)) {
                    log('edge restarted; restarting app', app.Names?.[0]);
                    await docker.request('POST', `/containers/${app.Id}/restart?t=10`);
                }
            }
        } catch (err) { log('edge watchdog', err.message); }
    }, 60000);
})().catch(e => { console.error(e); process.exit(1); });
