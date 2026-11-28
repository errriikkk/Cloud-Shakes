/**
 * Isolated evaluation of user-supplied expressions for API flows.
 *
 * `new Function` runs with full Node privileges (`this.constructor.constructor('return process')()`
 * escapes any "context object"), so user code always runs in a separate V8 isolate:
 * no `require`, no `process`, no network, bounded memory and CPU time.
 * Inputs and outputs cross the boundary as JSON-compatible copies only.
 */
import ivm from 'isolated-vm';
import dns from 'dns/promises';
import net from 'net';

const MEMORY_MB = 32;
const TIMEOUT_MS = 1000;
const MAX_CODE = 20_000;

export async function runIsolated(code: string, inputs: Record<string, unknown>, timeoutMs = TIMEOUT_MS): Promise<unknown> {
    if (typeof code !== 'string' || code.length > MAX_CODE) throw new Error('Code is too long');
    const isolate = new ivm.Isolate({ memoryLimit: MEMORY_MB });
    try {
        const context = await isolate.createContext();
        const jail = context.global;
        await jail.set('global', jail.derefInto());
        for (const [name, value] of Object.entries(inputs)) {
            if (!/^[A-Za-z_$][\w$]*$/.test(name)) throw new Error('Invalid input name');
            await jail.set(name, new ivm.ExternalCopy(value === undefined ? null : JSON.parse(JSON.stringify(value))).copyInto());
        }
        const script = await isolate.compileScript(`JSON.stringify((() => { ${code} })())`);
        const out = await script.run(context, { timeout: timeoutMs });
        return out === undefined || out === 'undefined' ? undefined : JSON.parse(out as string);
    } finally {
        isolate.dispose();
    }
}

/** Evaluates a single expression, e.g. `item.price * 2`. */
export function evalExpression(expr: string, inputs: Record<string, unknown>) {
    return runIsolated(`return (${expr});`, inputs);
}

// ---------------------------------------------------------------------------
// SSRF guard for outbound HTTP from flows: only public hosts on http/https.
// ---------------------------------------------------------------------------
function isPrivateIp(ip: string): boolean {
    if (net.isIPv4(ip)) {
        const [a, b] = ip.split('.').map(Number);
        return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
            || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
    }
    const v6 = ip.toLowerCase();
    if (v6.startsWith('::ffff:')) return isPrivateIp(v6.slice(7));
    return v6 === '::1' || v6 === '::' || v6.startsWith('fc') || v6.startsWith('fd') || v6.startsWith('fe80');
}

/** Throws unless the URL points to a public internet host. Returns the resolved address to pin. */
export async function assertPublicUrl(raw: string): Promise<{ url: URL; address: string; family: number }> {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Only http and https URLs are allowed');
    if (url.username || url.password) throw new Error('Credentials in URLs are not allowed');
    const host = url.hostname.replace(/^\[|\]$/g, '');
    const addrs = net.isIP(host) ? [{ address: host, family: net.isIPv6(host) ? 6 : 4 }] : await dns.lookup(host, { all: true });
    if (!addrs.length || addrs.some(a => isPrivateIp(a.address))) {
        throw new Error('Requests to private or internal addresses are not allowed');
    }
    return { url, address: addrs[0].address, family: addrs[0].family };
}
