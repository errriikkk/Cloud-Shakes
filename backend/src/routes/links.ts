import express from 'express';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import prisma from '../config/db';
import { protect, requirePermission, AuthRequest } from '../middleware/authMiddleware';
import { createActivity } from './activity';
import { nanoid } from 'nanoid';
import { hashPassword, verifyPassword } from '../utils/auth';
import { issueLinkToken, verifyLinkToken } from '../utils/fileAccess';
import { streamStoredFile } from '../utils/fileStream';

const router = express.Router();

// ---------------------------------------------------------------------------
// Security: Safe MIME type allowlist
// ---------------------------------------------------------------------------
const SAFE_MIME_TYPES = new Set([
    // Images
    'image/png', 'image/jpeg', 'image/jpg', 'image/gif', 'image/webp',
    'image/svg+xml', 'image/bmp', 'image/tiff', 'image/x-icon',
    // Video
    'video/mp4', 'video/webm', 'video/ogg', 'video/quicktime', 'video/x-msvideo',
    'video/x-matroska', 'video/3gpp', 'video/3gpp2',
    // Audio
    'audio/mpeg', 'audio/mp3', 'audio/ogg', 'audio/wav', 'audio/webm',
    'audio/aac', 'audio/flac', 'audio/x-flac',
    // Documents
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    // Archives
    'application/zip', 'application/x-zip-compressed',
    'application/x-tar', 'application/gzip', 'application/x-7z-compressed',
    'application/x-rar-compressed',
    // Text (as download, not rendered)
    'text/plain', 'text/csv',
    // Binary fallback
    'application/octet-stream',
]);

/**
 * Sanitize mimeType: only serve known-safe types.
 * Anything not in the allowlist is served as application/octet-stream
 * to prevent stored XSS via crafted mimeType values in the DB.
 */
function sanitizeMimeType(mimeType: string | null | undefined): string {
    if (!mimeType) return 'application/octet-stream';
    const lower = mimeType.toLowerCase().trim();
    return SAFE_MIME_TYPES.has(lower) ? lower : 'application/octet-stream';
}

// ---------------------------------------------------------------------------
// Security: CORS origin allowlist helper
// ---------------------------------------------------------------------------
const ALLOWED_ORIGINS = new Set(
    (process.env.ALLOWED_ORIGINS || process.env.FRONTEND_URL || 'http://localhost:3000')
        .split(',')
        .map(o => o.trim())
);

function setCorsHeaders(req: express.Request, res: express.Response): void {
    const origin = req.headers.origin;
    if (origin && ALLOWED_ORIGINS.has(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Access-Control-Allow-Credentials', 'true');
    } else if (!origin) {
        // Non-browser request (e.g. curl, server-to-server) — restrict
        res.setHeader('Access-Control-Allow-Origin', process.env.FRONTEND_URL || 'http://localhost:3000');
    }
    // Unknown origins get no ACAO header → browser blocks the request
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Range');
}

// ---------------------------------------------------------------------------
// Security: Rate limiters
// ---------------------------------------------------------------------------

/** Strict limiter for password verification — prevents brute force */
const verifyRateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 10,                   // 10 attempts per window per IP
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: 'Too many attempts, please try again later' },
    // Only wrong passwords count. Every visit to a share page calls /verify (it also
    // counts the view), so counting successes made links "disappear" after ~10 opens.
    skipSuccessfulRequests: true,
});

/** Moderate limiter for public download/raw endpoints */
const downloadRateLimiter = rateLimit({
    windowMs: 60 * 1000,  // 1 minute
    max: 600,              // range requests: a single video seek-heavy view can issue dozens
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: 'Too many requests, please slow down' },
});

/** Lenient limiter for public link info */
const publicInfoRateLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: 'Too many requests' },
});

// ---------------------------------------------------------------------------
// Validation schemas
// ---------------------------------------------------------------------------
const createLinkSchema = z.object({
    fileId: z.string().uuid().optional(),
    folderId: z.string().uuid().optional(),
    password: z.string().optional(),
    expiresInMinutes: z.number().optional(),
    directDownload: z.boolean().optional(),
    isEmbed: z.boolean().optional(),
    customSlug: z.string().optional(),
}).refine(data => data.fileId || data.folderId, {
    message: "Debe proporcionar fileId o folderId"
});

const updateLinkSchema = z.object({
    password: z.string().nullable().optional(),
    expiresInMinutes: z.number().nullable().optional(),
    removePassword: z.boolean().optional(),
    directDownload: z.boolean().optional(),
    isEmbed: z.boolean().optional(),
    customSlug: z.string().nullable().optional(),
});

// ---------------------------------------------------------------------------
// @route   GET /api/links/stats
// @desc    Get link statistics and analytics
// @access  Private - requires view_links permission
// ---------------------------------------------------------------------------
router.get('/stats', protect, requirePermission('view_links'), async (req: AuthRequest, res, next) => {
    try {
        const links = await (prisma.link as any).findMany({
            where: { creatorId: req.user.id },
            select: {
                id: true,
                views: true,
                createdAt: true,
                type: true,
                expiresAt: true,
            },
            orderBy: { createdAt: 'desc' },
        });

        const totalLinks = links.length;
        const totalViews = (links as any[]).reduce((sum: number, link: any) => sum + link.views, 0);
        const activeLinks = (links as any[]).filter((link: any) => !link.expiresAt || new Date(link.expiresAt) > new Date()).length;
        const expiredLinks = (links as any[]).filter((link: any) => link.expiresAt && new Date(link.expiresAt) <= new Date()).length;

        const viewsByHour: Record<number, number> = {};
        for (let i = 0; i < 24; i++) viewsByHour[i] = 0;

        const viewsByDay: Record<string, number> = {};
        const today = new Date();
        for (let i = 0; i < 30; i++) {
            const date = new Date(today);
            date.setDate(date.getDate() - i);
            viewsByDay[date.toISOString().split('T')[0]] = 0;
        }

        const linksByType: Record<string, number> = {};
        (links as any[]).forEach((link: any) => {
            linksByType[link.type] = (linksByType[link.type] || 0) + 1;
        });

        const mostViewed = (links as any[])
            .sort((a: any, b: any) => b.views - a.views)
            .slice(0, 10)
            .map((link: any) => ({ id: link.id, views: link.views, type: link.type }));

        res.json({ totalLinks, totalViews, activeLinks, expiredLinks, viewsByHour, viewsByDay, linksByType, mostViewed });
    } catch (err) {
        next(err);
    }
});

// ---------------------------------------------------------------------------
// @route   GET /api/links
// @desc    List all links for the current user
// @access  Private
// ---------------------------------------------------------------------------
router.get('/', protect, async (req: AuthRequest, res, next) => {
    try {
        const links = await (prisma.link as any).findMany({
            where: { creatorId: req.user.id },
            include: {
                file: { include: { folder: true } },
                folder: true,
            },
            orderBy: { createdAt: 'desc' },
        });

        // Auto-delete orphaned links (background, non-blocking)
        const orphanedLinkIds: string[] = [];
        for (const link of links) {
            if (link.type === 'file' && link.fileId && !link.file) orphanedLinkIds.push(link.id);
            else if (link.type === 'folder' && link.folderId && !link.folder) orphanedLinkIds.push(link.id);
        }
        if (orphanedLinkIds.length > 0) {
            (prisma.link as any).deleteMany({ where: { id: { in: orphanedLinkIds } } })
                .catch((err: any) => console.error('Error auto-deleting orphaned links:', err));
        }

        const validLinks = (links as any[]).filter((link: any) => {
            if (link.type === 'file' && link.fileId && !link.file) return false;
            if (link.type === 'folder' && link.folderId && !link.folder) return false;
            return true;
        });

        const linksWithStatus = validLinks.map((link: any) => ({
            ...link,
            isExpired: link.expiresAt ? link.expiresAt < new Date() : false,
            isPasswordProtected: !!link.password,
            password: undefined,
            file: link.file ? { ...link.file, size: link.file.size.toString() } : null,
            folder: link.folder || (link.file && link.file.folder ? link.file.folder : null),
        }));

        res.json(linksWithStatus);
    } catch (err) {
        next(err);
    }
});

// ---------------------------------------------------------------------------
// @route   POST /api/links
// @desc    Create a shareable link (for files or folders)
// @access  Private
// ---------------------------------------------------------------------------
router.post('/', protect, requirePermission('share_files'), async (req: AuthRequest, res, next) => {
    try {
        const { fileId, folderId, password, expiresInMinutes, directDownload, isEmbed, customSlug } = createLinkSchema.parse(req.body);

        // Validate and sanitize customSlug
        let sanitizedCustomSlug: string | null = null;
        if (customSlug) {
            const slugRegex = /^[a-zA-Z0-9_-]{1,50}$/;
            if (!slugRegex.test(customSlug)) {
                return res.status(400).json({ message: 'Custom slug contains invalid characters. Only letters, numbers, hyphens, and underscores are allowed.' });
            }
            const existingLink = await prisma.link.findUnique({ where: { id: customSlug } });
            if (existingLink) {
                return res.status(409).json({ message: 'This custom slug is already in use' });
            }
            sanitizedCustomSlug = customSlug;
        }

        // Validate password strength
        if (password) {
            if (password.length < 4)   return res.status(400).json({ message: 'Password must be at least 4 characters long' });
            if (password.length > 100) return res.status(400).json({ message: 'Password is too long' });
        }

        // Validate expiresInMinutes
        if (expiresInMinutes != null) {
            if (expiresInMinutes < 1 || expiresInMinutes > 525600) {
                return res.status(400).json({ message: 'Expiration time must be between 1 minute and 1 year' });
            }
        }

        let linkType = 'file';
        const linkData: any = {
            id: sanitizedCustomSlug || nanoid(10),
            password: null,
            expiresAt: null,
            creatorId: req.user.id,
            directDownload: directDownload || false,
            isEmbed: isEmbed || false,
            customSlug: sanitizedCustomSlug,
        };

        if (fileId) {
            const file = await prisma.file.findUnique({ where: { id: fileId } });
            if (!file) return res.status(404).json({ message: 'File not found' });
            if (file.ownerId !== req.user.id && !req.user.isAdmin) return res.status(401).json({ message: 'Not authorized' });
            linkType = 'file';
            linkData.fileId = fileId;
        } else if (folderId) {
            const folder = await prisma.folder.findUnique({ where: { id: folderId } });
            if (!folder) return res.status(404).json({ message: 'Folder not found' });
            if (folder.ownerId !== req.user.id && !req.user.isAdmin) return res.status(401).json({ message: 'Not authorized' });
            linkType = 'folder';
            linkData.folderId = folderId;
        }

        linkData.password = password ? await hashPassword(password) : null;
        linkData.expiresAt = expiresInMinutes ? new Date(Date.now() + expiresInMinutes * 60000) : null;
        linkData.type = linkType;

        const link = await prisma.link.create({
            data: linkData,
            include: {
                file: { select: { originalName: true, mimeType: true, size: true } },
                folder: { select: { name: true } },
            },
        });

        const resourceName = link.file?.originalName || link.folder?.name || 'Link';
        await createActivity(req.user.id, 'link', 'create', link.id, 'link', resourceName);

        const l = link as any;
        res.json({
            ...l,
            password: undefined,
            isPasswordProtected: !!l.password,
            file: l.file ? { ...l.file, size: l.file.size?.toString() } : null,
        });
    } catch (error: any) {
        if (error instanceof z.ZodError) return res.status(400).json({ errors: (error as any).errors });
        next(error);
    }
});

// ---------------------------------------------------------------------------
// @route   PUT /api/links/:id
// @desc    Update a link (password, expiry, directDownload)
// @access  Private
// ---------------------------------------------------------------------------
router.put('/:id', protect, async (req: AuthRequest, res, next) => {
    try {
        const { password, expiresInMinutes, removePassword, directDownload, isEmbed, customSlug } = updateLinkSchema.parse(req.body);

        const linkId = req.params.id as string;
        if (!linkId || linkId.length > 100) return res.status(400).json({ message: 'Invalid link ID' });

        const link = await prisma.link.findUnique({ where: { id: linkId } });
        if (!link) return res.status(404).json({ message: 'Link not found' });
        if (link.creatorId !== req.user.id && !req.user.isAdmin) {
            return res.status(403).json({ message: 'Not authorized to modify this link' });
        }

        let sanitizedCustomSlug: string | null = link.customSlug;
        if (customSlug !== undefined) {
            if (customSlug === null) {
                sanitizedCustomSlug = null;
            } else {
                const slugRegex = /^[a-zA-Z0-9_-]{1,50}$/;
                if (!slugRegex.test(customSlug)) return res.status(400).json({ message: 'Custom slug contains invalid characters' });
                const existingLink = await prisma.link.findFirst({ where: { id: customSlug, NOT: { id: linkId } } });
                if (existingLink) return res.status(409).json({ message: 'This custom slug is already in use' });
                sanitizedCustomSlug = customSlug;
            }
        }

        if (password !== undefined && password !== null && !removePassword) {
            if (password.length < 4)   return res.status(400).json({ message: 'Password must be at least 4 characters long' });
            if (password.length > 100) return res.status(400).json({ message: 'Password is too long' });
        }

        if (expiresInMinutes != null) {
            if (expiresInMinutes < 1 || expiresInMinutes > 525600) {
                return res.status(400).json({ message: 'Expiration time must be between 1 minute and 1 year' });
            }
        }

        const updateData: any = { customSlug: sanitizedCustomSlug };

        if (removePassword)       updateData.password = null;
        else if (password)        updateData.password = await hashPassword(password);

        if (expiresInMinutes === null) updateData.expiresAt = null;
        else if (expiresInMinutes)     updateData.expiresAt = new Date(Date.now() + expiresInMinutes * 60000);

        if (directDownload !== undefined) updateData.directDownload = directDownload;
        if (isEmbed !== undefined)        updateData.isEmbed = isEmbed;

        const updated = await prisma.link.update({
            where: { id: req.params.id as string },
            data: updateData,
            include: {
                file: { select: { originalName: true, mimeType: true, size: true } },
                folder: { select: { name: true } },
            },
        });

        res.json({
            ...updated,
            password: undefined,
            isPasswordProtected: !!updated.password,
            file: updated.file ? { ...updated.file, size: updated.file.size.toString() } : null,
        });
    } catch (error: any) {
        if (error instanceof z.ZodError) return res.status(400).json({ errors: (error as any).errors });
        next(error);
    }
});

// ---------------------------------------------------------------------------
// @route   DELETE /api/links/:id
// @desc    Delete a link
// @access  Private
// ---------------------------------------------------------------------------
router.delete('/:id', protect, requirePermission('share_files'), async (req: AuthRequest, res, next) => {
    try {
        const link = await prisma.link.findUnique({
            where: { id: req.params.id as string },
            include: {
                file: { select: { originalName: true } },
                folder: { select: { name: true } },
            },
        });

        if (!link) return res.status(404).json({ message: 'Link not found' });
        if (link.creatorId !== req.user.id && !req.user.isAdmin) {
            return res.status(401).json({ message: 'Not authorized' });
        }

        await prisma.link.delete({ where: { id: req.params.id as string } });

        const resourceName = link.file?.originalName || link.folder?.name || 'Link';
        await createActivity(req.user.id, 'link', 'delete', req.params.id as string, 'link', resourceName);

        res.json({ message: 'Link deleted' });
    } catch (err) {
        next(err);
    }
});

// ===========================================================================
// PUBLIC ENDPOINTS
//
// Password-protected links: POST /:id/verify checks the password once and returns
// a short-lived `token`. Every content endpoint (raw, download, folder contents)
// requires `?t=<token>` for protected links. Passwords never travel in URLs.
// ===========================================================================

type PublicLink = {
    id: string; type: string; password: string | null; expiresAt: Date | null;
    isEmbed: boolean; directDownload: boolean; fileId: string | null; folderId: string | null; documentId: string | null;
};

async function findPublicLink(idOrSlug: string) {
    if (!idOrSlug || idOrSlug.length > 100) return null;
    const link = await prisma.link.findFirst({
        where: { OR: [{ id: idOrSlug }, { customSlug: idOrSlug }] },
        include: { file: true, folder: true, document: true, creator: { select: { displayName: true, username: true } } },
    });
    // Relations are not covered by the soft-delete filter: a link to something in the trash is dead.
    if (!link || (link.file as any)?.deletedAt || (link.folder as any)?.deletedAt) return null;
    return link;
}

const isExpired = (l: { expiresAt: Date | null }) => !!l.expiresAt && l.expiresAt < new Date();

/** Access granted if the link has no password, or a valid token (or legacy ?password=) is presented. */
async function hasLinkAccess(req: express.Request, link: PublicLink): Promise<boolean> {
    if (!link.password) return true;
    const token = (req.query.t as string) || (req.headers['x-link-token'] as string);
    if (verifyLinkToken(token, link.id, link.password)) return true;
    const legacy = req.query.password as string | undefined; // old embeds; discouraged
    return !!legacy && (await verifyPassword(link.password, legacy));
}

/** True when `folderId` is `rootId` or one of its descendants. */
async function isInsideFolder(folderId: string | null, rootId: string): Promise<boolean> {
    let current = folderId;
    for (let depth = 0; current && depth < 64; depth++) {
        if (current === rootId) return true;
        const f = await prisma.folder.findUnique({ where: { id: current }, select: { parentId: true } });
        current = f?.parentId ?? null;
    }
    return false;
}

function countView(linkId: string) {
    prisma.link.update({ where: { id: linkId }, data: { views: { increment: 1 } } })
        .catch(err => console.error('[LINK] view count failed:', err?.message));
}

const fileSummary = (f: any) => f && ({
    id: f.id, name: f.originalName, mimeType: sanitizeMimeType(f.mimeType), size: f.size?.toString?.() ?? String(f.size), createdAt: f.createdAt,
});

// ---------------------------------------------------------------------------
// @route   OPTIONS /api/links/:id/raw
// ---------------------------------------------------------------------------
router.options(['/:id/raw', '/:id/files/:fileId/raw'], (req, res) => {
    setCorsHeaders(req, res);
    res.setHeader('Access-Control-Max-Age', '86400');
    res.status(204).end();
});

// ---------------------------------------------------------------------------
// @route   GET /api/links/:id
// @desc    Public link metadata (no content). Enough to render the share page.
// ---------------------------------------------------------------------------
router.get('/:id', publicInfoRateLimiter, async (req, res, next) => {
    try {
        const link = await findPublicLink(req.params.id as string);
        if (!link) return res.status(404).json({ message: 'Link not found' });
        if (isExpired(link)) return res.status(410).json({ message: 'Link expired' });

        const locked = !!link.password;
        res.setHeader('Cache-Control', 'no-store');
        res.json({
            id: link.id,
            type: link.type,
            isPasswordProtected: locked,
            expiresAt: link.expiresAt,
            directDownload: link.directDownload,
            isEmbed: link.isEmbed,
            createdAt: link.createdAt,
            sharedBy: link.creator?.displayName || link.creator?.username || null,
            // Name/type/size are shown on the lock screen as well, like most share services.
            fileName: link.file?.originalName,
            mimeType: link.file ? sanitizeMimeType(link.file.mimeType) : undefined,
            size: link.file ? link.file.size.toString() : undefined,
            folderName: link.folder?.name,
            documentTitle: link.document?.title,
        });
    } catch (err) {
        next(err);
    }
});

// ---------------------------------------------------------------------------
// @route   POST /api/links/:id/verify
// @desc    Check password (if any). Returns an access token for protected links.
// ---------------------------------------------------------------------------
router.post('/:id/verify', verifyRateLimiter, async (req, res, next) => {
    try {
        const link = await findPublicLink(req.params.id as string);
        if (!link) return res.status(404).json({ message: 'Link not found' });
        if (isExpired(link)) return res.status(410).json({ message: 'Link expired' });

        let token: string | undefined;
        if (link.password) {
            const password = typeof req.body?.password === 'string' ? req.body.password : '';
            if (!password) return res.status(401).json({ message: 'Password required' });
            if (!(await verifyPassword(link.password, password))) return res.status(401).json({ message: 'Invalid password' });
            token = issueLinkToken(link.id, link.password);
        }
        countView(link.id);

        const q = token ? `?t=${encodeURIComponent(token)}` : '';
        if (link.file) {
            return res.json({
                type: 'file',
                token,
                file: fileSummary(link.file),
                downloadUrl: `/api/links/${link.id}/download${q}`,
                rawUrl: `/api/links/${link.id}/raw${q}`,
            });
        }
        if (link.folder) {
            return res.json({ type: 'folder', token, folder: { id: link.folder.id, name: link.folder.name } });
        }
        if (link.document) {
            return res.json({
                type: 'document',
                token,
                document: { id: link.document.id, title: link.document.title, content: link.document.content, updatedAt: link.document.updatedAt },
            });
        }
        return res.status(404).json({ message: 'Resource not found' });
    } catch (err) {
        next(err);
    }
});

// ---------------------------------------------------------------------------
// @route   GET /api/links/:id/contents?folderId=
// @desc    List a shared folder (or one of its subfolders)
// ---------------------------------------------------------------------------
router.get('/:id/contents', publicInfoRateLimiter, async (req, res, next) => {
    try {
        const link = await findPublicLink(req.params.id as string);
        if (!link || !link.folder) return res.status(404).json({ message: 'Link not found' });
        if (isExpired(link)) return res.status(410).json({ message: 'Link expired' });
        if (!(await hasLinkAccess(req, link))) return res.status(401).json({ message: 'Password required' });

        const rootId = link.folder.id;
        const folderId = typeof req.query.folderId === 'string' && req.query.folderId ? req.query.folderId : rootId;
        if (!(await isInsideFolder(folderId, rootId))) return res.status(404).json({ message: 'Folder not found' });

        const [folder, folders, files] = await Promise.all([
            prisma.folder.findUnique({ where: { id: folderId }, select: { id: true, name: true, parentId: true } }),
            prisma.folder.findMany({ where: { parentId: folderId }, select: { id: true, name: true, createdAt: true }, orderBy: { name: 'asc' } }),
            prisma.file.findMany({ where: { folderId }, orderBy: { originalName: 'asc' }, take: 2000 }),
        ]);

        // Breadcrumbs from the shared root down to the current folder
        const crumbs: { id: string; name: string }[] = [];
        let cur: any = folder;
        while (cur) {
            crumbs.unshift({ id: cur.id, name: cur.name });
            if (cur.id === rootId) break;
            cur = cur.parentId ? await prisma.folder.findUnique({ where: { id: cur.parentId }, select: { id: true, name: true, parentId: true } }) : null;
        }

        res.setHeader('Cache-Control', 'no-store');
        res.json({ folder: { id: folder!.id, name: folder!.name }, breadcrumbs: crumbs, folders, files: files.map(fileSummary) });
    } catch (err) {
        next(err);
    }
});

/** Resolves which stored file a content request refers to, enforcing link scope. */
async function resolveLinkFile(req: express.Request, res: express.Response) {
    const link = await findPublicLink(req.params.id as string);
    if (!link) { res.status(404).json({ message: 'Link not found' }); return null; }
    if (isExpired(link)) { res.status(410).json({ message: 'Link expired' }); return null; }
    if (!(await hasLinkAccess(req, link))) { res.status(401).json({ message: 'Password required' }); return null; }

    const fileId = req.params.fileId as string | undefined;
    if (!fileId) {
        if (!link.file) { res.status(404).json({ message: 'Not a file link' }); return null; }
        return { link, file: link.file };
    }
    if (!link.folder) { res.status(404).json({ message: 'File not found' }); return null; }
    const file = await prisma.file.findUnique({ where: { id: fileId } });
    if (!file || !(await isInsideFolder(file.folderId, link.folder.id))) {
        res.status(404).json({ message: 'File not found' });
        return null;
    }
    return { link, file };
}

// ---------------------------------------------------------------------------
// @route   GET /api/links/:id/raw                   (file link)
// @route   GET /api/links/:id/files/:fileId/raw     (file inside a shared folder)
// @desc    Inline content: previews, <img>/<video>/<audio>/<iframe> embeds. Range-aware.
// ---------------------------------------------------------------------------
router.get(['/:id/raw', '/:id/files/:fileId/raw'], downloadRateLimiter, async (req, res, next) => {
    setCorsHeaders(req, res);
    res.setHeader('Vary', 'Origin, Sec-Fetch-Dest');
    try {
        // A person opening the link in a tab (or framing it) gets the viewer; <img>, <video>,
        // <audio>, fetch() and players keep receiving the bytes. `?raw=1` forces the file.
        const dest = String(req.headers['sec-fetch-dest'] || '');
        // Link-preview crawlers (Discord, WhatsApp…) read Open Graph tags from the viewer page.
        // Images are the exception: crawlers render a direct image best, so they get the bytes.
        const ua = String(req.headers['user-agent'] || '');
        const isPreviewBot = /discordbot|twitterbot|facebookexternalhit|facebot|slackbot|slack-imgproxy|telegrambot|whatsapp|linkedinbot|embedly|skypeuripreview|redditbot|mastodon|pinterest|vkshare|iframely|bluesky|signal/i.test(ua);
        if (isPreviewBot && !req.params.fileId && req.query.raw === undefined) {
            const l = await prisma.link.findFirst({
                where: { OR: [{ id: String(req.params.id) }, { customSlug: String(req.params.id) }] },
                select: { password: true, file: { select: { mimeType: true } } },
            });
            const isImage = !!l && !l.password && /^image\/(?!svg)/.test(l.file?.mimeType || '');
            const frontend = (process.env.FRONTEND_URL || '').replace(/\/$/, '');
            if (!isImage && frontend) return res.redirect(302, `${frontend}/s/${encodeURIComponent(String(req.params.id))}`);
        }
        if (!req.params.fileId && req.query.raw === undefined && (dest === 'document' || dest === 'iframe')) {
            const frontend = (process.env.FRONTEND_URL || '').replace(/\/$/, '');
            if (frontend) {
                const t = typeof req.query.t === 'string' ? `?t=${encodeURIComponent(req.query.t)}` : '';
                return res.redirect(302, `${frontend}/${dest === 'iframe' ? 'e' : 's'}/${encodeURIComponent(String(req.params.id))}${t}`);
            }
        }
        const resolved = await resolveLinkFile(req, res);
        if (!resolved) return;
        const { link, file } = resolved;
        if (!req.headers.range || String(req.headers.range).startsWith('bytes=0-')) countView(link.id);
        const speedKB = parseInt(process.env.MAX_DOWNLOAD_SPEED || '0', 10);
        await streamStoredFile(req, res, file as any, {
            disposition: 'inline',
            embeddable: true,
            // Public, unprotected content can be cached by browsers/CDNs; protected content cannot.
            cacheControl: link.password ? 'private, max-age=600' : 'public, max-age=3600',
            throttleBytes: speedKB > 0 ? speedKB * 1024 : 0,
        });
    } catch (err: any) {
        if (err?.code === 'NotFound' || err?.code === 'NoSuchKey') {
            if (!res.headersSent) return res.status(404).json({ message: 'File unavailable' });
            return;
        }
        next(err);
    }
});

// ---------------------------------------------------------------------------
// @route   GET /api/links/:id/download                  (file link)
// @route   GET /api/links/:id/files/:fileId/download    (file inside a shared folder)
// @desc    Attachment download. Range-aware, so browsers/download managers can resume.
// ---------------------------------------------------------------------------
router.get(['/:id/download', '/:id/files/:fileId/download'], downloadRateLimiter, async (req, res, next) => {
    try {
        const resolved = await resolveLinkFile(req, res);
        if (!resolved) return;
        const { link, file } = resolved;
        if (!req.headers.range) countView(link.id);
        const speedKB = parseInt(process.env.MAX_DOWNLOAD_SPEED || '0', 10);
        await streamStoredFile(req, res, file as any, {
            disposition: 'attachment',
            cacheControl: 'private, no-store',
            throttleBytes: speedKB > 0 ? speedKB * 1024 : 0,
        });
    } catch (err: any) {
        if (err?.code === 'NotFound' || err?.code === 'NoSuchKey') {
            if (!res.headersSent) return res.status(404).json({ message: 'File unavailable' });
            return;
        }
        next(err);
    }
});

export default router;
