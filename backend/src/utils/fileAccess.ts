import crypto from 'crypto';
import type { Response } from 'express';
import prisma from '../config/db';

type ReqUser = { id: string; isAdmin?: boolean; permissions?: string[] };
type FileLike = { id: string; ownerId: string };

const has = (user: ReqUser, perm: string) => !!user.isAdmin || (user.permissions || []).includes(perm);

/** Owner, admin, workspace viewers, or someone the file was shared with (user or role). */
export async function canReadFile(user: ReqUser, file: FileLike): Promise<boolean> {
    if (file.ownerId === user.id || has(user, 'view_workspace_files')) return true;
    const roles = await prisma.userRole.findMany({ where: { userId: user.id }, select: { roleId: true } });
    const share = await prisma.fileShare.findFirst({
        where: {
            fileId: file.id,
            OR: [{ userId: user.id }, { roleId: { in: roles.map(r => r.roleId) } }],
        },
        select: { id: true },
    });
    return !!share;
}

/**
 * Images the file's owner embedded in one of their own documents (body or cover) can be viewed by
 * the people that document is shared with. Only images, only documents owned by the file owner
 * (nobody can unlock someone else's file by referencing it from their own document).
 */
export async function canViewViaDocument(user: ReqUser & { permissions?: string[] }, file: FileLike & { mimeType?: string | null }): Promise<boolean> {
    if (!/^image\//i.test(file.mimeType || '') || !/^[0-9a-f-]{36}$/i.test(file.id)) return false;
    if (!has(user, 'view_documents')) return false;
    const needle = `%/api/files/${file.id}/preview%`;
    const docs = await prisma.$queryRaw<{ content: any }[]>`
        SELECT content FROM "Document"
        WHERE "ownerId" = ${file.ownerId} AND (content::text LIKE ${needle} OR "coverUrl" LIKE ${needle})
        LIMIT 50`;
    return docs.some(d => {
        const acl = d.content && Array.isArray(d.content.__acl) ? d.content.__acl : [];
        return acl.some((a: any) => a?.userId === user.id);
    });
}

/**
 * Destructive / organising actions: the owner, or a workspace-level manager
 * (needs both visibility of the whole workspace and the specific permission).
 */
export function canModifyFile(user: ReqUser, file: FileLike, perm: string): boolean {
    if (file.ownerId === user.id) return true;
    if (user.isAdmin) return true;
    return has(user, 'view_workspace_files') && has(user, perm);
}

/** Folder the user may write into: their own, or any if admin. */
export async function canWriteFolder(user: ReqUser, folderId: string | null | undefined): Promise<boolean> {
    if (!folderId) return true;
    const folder = await prisma.folder.findUnique({ where: { id: folderId }, select: { ownerId: true } });
    if (!folder) return false;
    return folder.ownerId === user.id || !!user.isAdmin;
}

/** RFC 6266 / 5987 Content-Disposition that works with any UTF-8 filename. */
export function contentDisposition(kind: 'inline' | 'attachment', filename: string): string {
    const ascii = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
    return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

/** Parses a single `bytes=` range. Returns null when absent, 'invalid' when unsatisfiable. */
export function parseRange(header: string | undefined, size: number): { start: number; end: number } | null | 'invalid' {
    if (!header) return null;
    const m = /^bytes=(\d*)-(\d*)$/.exec(String(header).trim());
    if (!m || (m[1] === '' && m[2] === '') || size === 0) return 'invalid';
    let start: number;
    let end: number;
    if (m[1] === '') {
        // suffix range: last N bytes
        const n = parseInt(m[2], 10);
        start = Math.max(size - n, 0);
        end = size - 1;
    } else {
        start = parseInt(m[1], 10);
        end = m[2] === '' ? size - 1 : Math.min(parseInt(m[2], 10), size - 1);
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) return 'invalid';
    return { start, end };
}

/**
 * Types a browser would execute or render as an active document. Served inline
 * from the API origin they would be stored XSS, so they are downgraded.
 */
const ACTIVE_TYPES = [
    'text/html', 'application/xhtml+xml', 'image/svg+xml', 'text/xml', 'application/xml',
    'text/javascript', 'application/javascript', 'application/x-javascript', 'text/css',
];

export function inlineSafeMime(mime: string | null | undefined): string {
    const m = (mime || 'application/octet-stream').toLowerCase().split(';')[0].trim();
    if (ACTIVE_TYPES.includes(m)) return 'text/plain; charset=utf-8';
    if (m.startsWith('text/')) return `${m}; charset=utf-8`;
    return m;
}

/** Hardening headers for any response that streams user content. */
const FRONTEND_ORIGINS = (process.env.ALLOWED_ORIGINS || process.env.FRONTEND_URL || '')
    .split(',').map(o => o.trim()).filter(Boolean).join(' ');

export function setUserContentHeaders(res: Response, opts: { embeddable?: boolean; mime?: string } = {}) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const ancestors = opts.embeddable ? '*' : `'self' ${FRONTEND_ORIGINS}`.trim();
    // Documents (text, anything that could be parsed as markup) get `sandbox`: even if
    // something slips through, user content can never run script on our origin.
    // Passive media are exempt: the browser's own image/video/audio/PDF viewers rely on
    // internal scripts and break under `sandbox` (and their requests would carry Origin: null).
    const m = (opts.mime || '').toLowerCase();
    const passive = /^(image\/(?!svg)|video\/|audio\/|application\/pdf)/.test(m);
    res.setHeader('Content-Security-Policy', `default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline';${passive ? '' : ' sandbox;'} frame-ancestors ${ancestors}`);
    res.setHeader('Cross-Origin-Resource-Policy', opts.embeddable ? 'cross-origin' : 'same-site');
    // frame-ancestors above is the precise control; helmet's X-Frame-Options: SAMEORIGIN
    // would block the app (cloud.*) from previewing PDFs served by the API (api.*).
    res.removeHeader('X-Frame-Options');
}

/** Display name: strips control characters and path separators, bounded length. */
export function sanitizeFilename(name: unknown): string {
    const clean = String(name ?? '').replace(/[\u0000-\u001f\u007f/\\]/g, '_').trim().slice(0, 255);
    return clean || 'file';
}

/** Sanitises a user filename for use inside an object key. */
export function safeObjectSuffix(filename: string): string {
    const base = filename.normalize('NFKD').replace(/[^\w.\-]+/g, '_').replace(/_+/g, '_');
    return base.slice(-120) || 'file';
}

// ---------------------------------------------------------------------------
// Short-lived access tokens for password-protected public links.
// /verify checks the password once and returns a token; downloads/raw/embeds
// then present the token instead of the password (never put the password in a URL).
// ---------------------------------------------------------------------------
const LINK_TOKEN_SECRET = process.env.LINK_TOKEN_SECRET || process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');

function sign(payload: string): string {
    return crypto.createHmac('sha256', LINK_TOKEN_SECRET).update(payload).digest('base64url');
}

/** Token bound to the link id and its password hash (changing the password revokes old tokens). */
export function issueLinkToken(linkId: string, passwordHash: string, ttlSeconds = 6 * 3600): string {
    const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
    const fp = crypto.createHash('sha256').update(passwordHash).digest('base64url').slice(0, 16);
    const body = `${linkId}.${exp}.${fp}`;
    return `${exp}.${fp}.${sign(body)}`;
}

export function verifyLinkToken(token: string | undefined, linkId: string, passwordHash: string): boolean {
    if (!token || typeof token !== 'string') return false;
    const [expStr, fp, sig] = token.split('.');
    const exp = parseInt(expStr, 10);
    if (!exp || !fp || !sig || exp < Date.now() / 1000) return false;
    const expectedFp = crypto.createHash('sha256').update(passwordHash).digest('base64url').slice(0, 16);
    if (fp !== expectedFp) return false;
    const expected = sign(`${linkId}.${exp}.${fp}`);
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}
