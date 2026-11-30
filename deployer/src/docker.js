// Minimal Docker Engine API client over the unix socket (no dependencies).
'use strict';
const http = require('http');

const SOCKET = process.env.DOCKER_SOCKET || '/var/run/docker.sock';
const API = '/v1.43';

function request(method, path, body, { raw = false, timeout = 0 } = {}) {
    return new Promise((resolve, reject) => {
        const data = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
        const req = http.request({
            socketPath: SOCKET, method, path: `${API}${path}`,
            headers: data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {},
            timeout,
        }, res => {
            if (raw) return resolve(res);
            const chunks = [];
            res.on('data', c => chunks.push(c));
            res.on('end', () => {
                const text = Buffer.concat(chunks).toString('utf8');
                if (res.statusCode >= 400) {
                    let msg = text;
                    try { msg = JSON.parse(text).message; } catch { /* plain */ }
                    const err = new Error(`Docker ${method} ${path}: ${res.statusCode} ${msg}`);
                    err.status = res.statusCode;
                    return reject(err);
                }
                if (!text) return resolve(null);
                try { resolve(JSON.parse(text)); } catch { resolve(text); }
            });
        });
        req.on('error', reject);
        req.on('timeout', () => req.destroy(new Error('Docker request timeout')));
        if (data) req.write(data);
        req.end();
    });
}

/** Docker multiplexed log stream -> plain text lines */
function demux(buffer) {
    const out = [];
    let i = 0;
    while (i + 8 <= buffer.length) {
        const len = buffer.readUInt32BE(i + 4);
        out.push(buffer.subarray(i + 8, i + 8 + len).toString('utf8'));
        i += 8 + len;
    }
    return out.join('');
}

async function pull(image) {
    const [name, tag = 'latest'] = image.split(':');
    const res = await request('POST', `/images/create?fromImage=${encodeURIComponent(name)}&tag=${encodeURIComponent(tag)}`, undefined, { raw: true, timeout: 600000 });
    await new Promise((resolve, reject) => { res.on('data', () => {}); res.on('end', resolve); res.on('error', reject); });
    if (res.statusCode >= 400) throw new Error(`Cannot pull ${image}`);
}

async function ensureImage(image) {
    try { await request('GET', `/images/${encodeURIComponent(image)}/json`); }
    catch (e) { if (e.status === 404) await pull(image); else throw e; }
}

async function ensureNetwork(name, subnet, internal = false, ipRange) {
    try { return await request('GET', `/networks/${name}`); }
    catch (e) {
        if (e.status !== 404) throw e;
        return request('POST', '/networks/create', {
            Name: name, Driver: 'bridge', Internal: internal,
            IPAM: { Config: [{ Subnet: subnet, ...(ipRange ? { IPRange: ipRange } : {}) }] },
            Labels: { 'shakes.managed': 'true' },
            Options: { 'com.docker.network.bridge.enable_icc': 'true' },
        });
    }
}

const create = (name, spec) => request('POST', `/containers/create?name=${encodeURIComponent(name)}`, spec);
const start = (id) => request('POST', `/containers/${id}/start`);
const stop = (id, t = 10) => request('POST', `/containers/${id}/stop?t=${t}`).catch(e => { if (e.status !== 304 && e.status !== 404) throw e; });
const remove = (id) => request('DELETE', `/containers/${id}?force=true&v=true`).catch(e => { if (e.status !== 404) throw e; });
const inspect = (id) => request('GET', `/containers/${id}/json`);
const wait = (id, timeoutMs) => request('POST', `/containers/${id}/wait`, undefined, { timeout: timeoutMs });
const stats = (id) => request('GET', `/containers/${id}/stats?stream=false`, undefined, { timeout: 8000 });
const list = (labelFilters) => request('GET', `/containers/json?all=true&filters=${encodeURIComponent(JSON.stringify({ label: labelFilters }))}`);

async function logs(id, tail = 300) {
    const res = await request('GET', `/containers/${id}/logs?stdout=true&stderr=true&timestamps=true&tail=${tail}`, undefined, { raw: true, timeout: 10000 });
    const chunks = [];
    for await (const c of res) chunks.push(c);
    return demux(Buffer.concat(chunks));
}

/** Follows logs of a running container, calling onText for each chunk until it exits. */
async function follow(id, onText) {
    const res = await request('GET', `/containers/${id}/logs?stdout=true&stderr=true&follow=true`, undefined, { raw: true });
    let pending = Buffer.alloc(0);
    for await (const c of res) {
        pending = Buffer.concat([pending, c]);
        let i = 0;
        while (i + 8 <= pending.length) {
            const len = pending.readUInt32BE(i + 4);
            if (i + 8 + len > pending.length) break;
            onText(pending.subarray(i + 8, i + 8 + len).toString('utf8'));
            i += 8 + len;
        }
        pending = pending.subarray(i);
    }
}

/** Parses a multiplexed stream incrementally; onFrame(type, buffer) with type 1=stdout 2=stderr. */
function demuxer(onFrame) {
    let pending = Buffer.alloc(0);
    return chunk => {
        pending = Buffer.concat([pending, chunk]);
        let i = 0;
        while (i + 8 <= pending.length) {
            const len = pending.readUInt32BE(i + 4);
            if (i + 8 + len > pending.length) break;
            onFrame(pending[i], pending.subarray(i + 8, i + 8 + len));
            i += 8 + len;
        }
        pending = pending.subarray(i);
    };
}

/**
 * Runs a fixed command inside a managed container (no shell unless the caller passes one).
 * onStdout streams stdout (used for database dumps); otherwise output is collected (capped).
 */
async function exec(id, cmd, { user, env, onStdout, timeoutMs = 60000 } = {}) {
    const e = await request('POST', `/containers/${id}/exec`, { AttachStdout: true, AttachStderr: true, Cmd: cmd, User: user, Env: env });
    const res = await request('POST', `/exec/${e.Id}/start`, { Detach: false, Tty: false }, { raw: true, timeout: timeoutMs });
    let stdout = ''; let stderr = '';
    const feed = demuxer((type, buf) => {
        if (type === 2) { if (stderr.length < 20000) stderr += buf.toString('utf8'); }
        else if (onStdout) onStdout(buf);
        else if (stdout.length < 200000) stdout += buf.toString('utf8');
    });
    await new Promise((resolve, reject) => { res.on('data', feed); res.on('end', resolve); res.on('error', reject); });
    const info = await request('GET', `/exec/${e.Id}/json`);
    return { exitCode: info.ExitCode, stdout, stderr };
}

const connect = (network, container, aliases = []) => request('POST', `/networks/${network}/connect`, { Container: container, EndpointConfig: { Aliases: aliases } });
const networks = (labelFilters) => request('GET', `/networks?filters=${encodeURIComponent(JSON.stringify({ label: labelFilters }))}`);
const removeNetwork = (name) => request('DELETE', `/networks/${name}`).catch(e => { if (e.status !== 404) throw e; });
const createVolume = (name, labels) => request('POST', '/volumes/create', { Name: name, Labels: { 'shakes.managed': 'true', ...labels } });
const volumes = (labelFilters) => request('GET', `/volumes?filters=${encodeURIComponent(JSON.stringify({ label: labelFilters }))}`);
const removeVolume = (name) => request('DELETE', `/volumes/${name}?force=true`).catch(e => { if (e.status !== 404) throw e; });
/** Disk usage of volumes (slow on big hosts: callers cache it). */
const volumeUsage = () => request('GET', '/system/df?type=volume', undefined, { timeout: 30000 });

module.exports = {
    request, ensureImage, ensureNetwork, create, start, stop, remove, inspect, wait, stats, list, logs, follow,
    exec, connect, networks, removeNetwork, createVolume, volumes, removeVolume, volumeUsage,
};
