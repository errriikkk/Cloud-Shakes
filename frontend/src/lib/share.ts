// Shared helpers for public link pages (/s, /e, /d).
export const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000';

export interface PublicLinkInfo {
    id: string;
    type: 'file' | 'folder' | 'document';
    isPasswordProtected: boolean;
    expiresAt?: string | null;
    directDownload: boolean;
    isEmbed: boolean;
    createdAt?: string;
    sharedBy?: string | null;
    fileName?: string;
    mimeType?: string;
    size?: string;
    folderName?: string;
    documentTitle?: string;
}

export interface PublicFile { id: string; name: string; mimeType: string; size: string; createdAt?: string }

export type PreviewKind = 'image' | 'video' | 'audio' | 'pdf' | 'text' | 'none';

const TEXT_EXT = /\.(txt|md|markdown|csv|tsv|log|json|xml|ya?ml|toml|ini|conf|cfg|env|sh|bash|zsh|ps1|bat|py|rb|php|js|mjs|cjs|ts|tsx|jsx|css|scss|html?|go|rs|java|kt|c|h|cpp|hpp|cs|swift|sql|r|lua|dart|vue|svelte)$/i;

export function previewKind(mime?: string, name?: string): PreviewKind {
    const m = (mime || '').toLowerCase();
    if (m.startsWith('image/') && m !== 'image/svg+xml' && !/heic|tiff/.test(m)) return 'image';
    if (m.startsWith('video/') && /(mp4|webm|ogg|quicktime)/.test(m)) return 'video';
    if (m.startsWith('audio/')) return 'audio';
    if (m === 'application/pdf') return 'pdf';
    if (m.startsWith('text/') || m === 'application/json' || (name && TEXT_EXT.test(name))) return 'text';
    return 'none';
}

export function formatSize(bytes?: string | number | null): string {
    const n = typeof bytes === 'string' ? Number(bytes) : (bytes ?? 0);
    if (!Number.isFinite(n) || n <= 0) return '0 B';
    const u = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
    return `${(n / 1024 ** i).toFixed(i === 0 ? 0 : 1)} ${u[i]}`;
}

const tokenKey = (linkId: string) => `cs-link-token:${linkId}`;
export function loadToken(linkId: string): string | null {
    try { return sessionStorage.getItem(tokenKey(linkId)); } catch { return null; }
}
export function saveToken(linkId: string, token?: string) {
    try { if (token) sessionStorage.setItem(tokenKey(linkId), token); } catch { /* private mode */ }
}
export function clearToken(linkId: string) {
    try { sessionStorage.removeItem(tokenKey(linkId)); } catch { /* ignore */ }
}

/** Build a public content URL for a link (optionally a file within a shared folder). */
export function contentUrl(linkId: string, kind: 'raw' | 'download', opts: { fileId?: string; token?: string | null } = {}) {
    const path = opts.fileId ? `/api/links/${linkId}/files/${opts.fileId}/${kind}` : `/api/links/${linkId}/${kind}`;
    return `${API_BASE}${path}${opts.token ? `?t=${encodeURIComponent(opts.token)}` : ''}`;
}

/**
 * Minimal HTML sanitiser for shared documents (rendered with innerHTML).
 * Allows formatting markup only; drops scripts, event handlers, and javascript: URLs.
 */
const ALLOWED_TAGS = new Set(['P', 'BR', 'HR', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'STRONG', 'B', 'EM', 'I', 'U', 'S', 'DEL', 'MARK', 'CODE', 'PRE', 'BLOCKQUOTE', 'UL', 'OL', 'LI', 'A', 'IMG', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD', 'SPAN', 'DIV', 'SUB', 'SUP', 'INPUT', 'LABEL']);
const ALLOWED_ATTRS = new Set(['href', 'src', 'alt', 'title', 'colspan', 'rowspan', 'type', 'checked', 'disabled', 'data-type', 'data-checked']);

export function sanitizeHtml(html: string): string {
    if (typeof window === 'undefined') return '';
    const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
    const walk = (node: Element) => {
        for (const child of Array.from(node.children)) {
            if (!ALLOWED_TAGS.has(child.tagName)) {
                // Keep the text of unknown-but-harmless wrappers; drop dangerous ones entirely.
                if (/^(SCRIPT|STYLE|IFRAME|OBJECT|EMBED|FORM|LINK|META|SVG|MATH|TEMPLATE)$/.test(child.tagName)) child.remove();
                else child.replaceWith(...Array.from(child.childNodes));
                continue;
            }
            for (const attr of Array.from(child.attributes)) {
                const name = attr.name.toLowerCase();
                const val = attr.value.trim().toLowerCase();
                if (!ALLOWED_ATTRS.has(name) || ((name === 'href' || name === 'src') && /^(javascript|data|vbscript):/.test(val) && !(name === 'src' && val.startsWith('data:image/')))) {
                    child.removeAttribute(attr.name);
                }
            }
            if (child.tagName === 'A') { child.setAttribute('rel', 'noopener noreferrer nofollow'); child.setAttribute('target', '_blank'); }
            if (child.tagName === 'INPUT') child.setAttribute('disabled', '');
            walk(child);
        }
    };
    const root = doc.body.firstElementChild as Element;
    walk(root);
    return root.innerHTML;
}

/**
 * GET with retries for transient failures (429, 5xx, network) so a busy or restarting
 * server is never shown to visitors as "link not found". 404/410 are returned at once.
 */
export async function getWithRetry<T = any>(url: string, attempts = 5): Promise<{ data: T }> {
    const axios = (await import("axios")).default;
    for (let i = 0; ; i++) {
        try {
            return await axios.get<T>(url);
        } catch (err: any) {
            const s = err?.response?.status;
            if (s === 404 || s === 410 || i >= attempts) throw err;
            await new Promise(r => setTimeout(r, Math.min(8000, 800 * 2 ** i)));
        }
    }
}
