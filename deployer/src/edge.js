// SHAKES edge proxy: runs next to a deployed app (same network namespace) and adds the site-plugin
// <script> to HTML responses. Everything else (assets, APIs, websockets) streams through untouched.
'use strict';
const http = require('http');
const net = require('net');

const UPSTREAM = parseInt(process.env.UPSTREAM_PORT || '3000', 10);
const LISTEN = parseInt(process.env.LISTEN_PORT || '18899', 10);
const SNIPPET = process.env.INJECT_SNIPPET || '';
const MAX_BUFFER = 8 * 1024 * 1024; // larger HTML is passed through unmodified
const HOP = ['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade', 'te', 'trailer'];

function inject(html) {
    if (html.includes('/api/deploy/p/') && html.includes(SNIPPET)) return html;
    const head = html.search(/<\/head\s*>/i);
    if (head >= 0) return html.slice(0, head) + SNIPPET + html.slice(head);
    const body = html.search(/<body[^>]*>/i);
    if (body >= 0) { const end = html.indexOf('>', body) + 1; return html.slice(0, end) + SNIPPET + html.slice(end); }
    return html + SNIPPET;
}

const server = http.createServer((req, res) => {
    const headers = { ...req.headers };
    const wantsHtml = SNIPPET && /text\/html|\*\/\*/i.test(String(req.headers.accept || '')) && req.method === 'GET';
    if (wantsHtml) headers['accept-encoding'] = 'identity'; // the outer proxy compresses again
    const up = http.request({ host: '127.0.0.1', port: UPSTREAM, method: req.method, path: req.url, headers }, u => {
        const type = String(u.headers['content-type'] || '');
        const encoded = u.headers['content-encoding'] && u.headers['content-encoding'] !== 'identity';
        if (!wantsHtml || !/^text\/html/i.test(type) || encoded || u.statusCode === 204 || u.statusCode === 304) {
            res.writeHead(u.statusCode || 502, u.headers);
            u.pipe(res);
            return;
        }
        const chunks = [];
        let size = 0;
        let passthrough = false;
        u.on('data', c => {
            if (passthrough) { res.write(c); return; }
            size += c.length;
            if (size > MAX_BUFFER) {
                passthrough = true;
                res.writeHead(u.statusCode || 200, u.headers);
                for (const b of chunks) res.write(b);
                res.write(c);
                return;
            }
            chunks.push(c);
        });
        u.on('end', () => {
            if (passthrough) return res.end();
            const out = Buffer.from(inject(Buffer.concat(chunks).toString('utf8')), 'utf8');
            const h = { ...u.headers };
            for (const k of HOP) delete h[k];
            h['content-length'] = String(out.length);
            delete h['etag']; // body changed
            res.writeHead(u.statusCode || 200, h);
            res.end(out);
        });
        u.on('error', () => res.destroy());
    });
    up.on('error', () => { if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain' }); res.end('Upstream unavailable'); });
    req.pipe(up);
});

// WebSockets and other upgrades: raw TCP pipe to the app
server.on('upgrade', (req, socket, head) => {
    const up = net.connect(UPSTREAM, '127.0.0.1', () => {
        let raw = `${req.method} ${req.url} HTTP/${req.httpVersion}\r\n`;
        for (let i = 0; i < req.rawHeaders.length; i += 2) raw += `${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}\r\n`;
        up.write(raw + '\r\n');
        if (head && head.length) up.write(head);
        socket.pipe(up).pipe(socket);
    });
    up.on('error', () => socket.destroy());
    socket.on('error', () => up.destroy());
});

server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;
server.listen(LISTEN, '0.0.0.0', () => console.log(`edge listening on :${LISTEN} -> 127.0.0.1:${UPSTREAM}`));
