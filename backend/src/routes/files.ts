import express from 'express';
import busboy from 'busboy';
import prisma from '../config/db';
import { minioClient, BUCKET_NAME } from '../utils/storage';
import { protect, requirePermission, AuthRequest } from '../middleware/authMiddleware';
import { safeUuid } from '../utils/id';
import { LIMITS } from '../config/limits';
import { createActivity } from './activity';
import { getCloudSettingsCached } from './cloudSettings';
import { redisGetJson, redisSetJson } from '../utils/redisCache';
import { canReadFile, canModifyFile, canWriteFolder, safeObjectSuffix, sanitizeFilename } from '../utils/fileAccess';
import { streamStoredFile } from '../utils/fileStream';
import { getQuota, normaliseMime, scanObject } from './uploads';

const router = express.Router();
const PREVIEW_FILE_CACHE_TTL = 20;

// Uploads accept any type. Safety is enforced when *serving*: active types (HTML, SVG,
// JS...) are never rendered inline, and user content gets nosniff + a sandbox CSP.

// @route   GET /api/files/usage
// @desc    Get current user's storage usage and limit
// @access  Private - requires view_files permission
router.get('/usage', protect, requirePermission('view_files'), async (req: AuthRequest, res, next) => {
    try {
        const cloudSettings = await getCloudSettingsCached().catch(() => null);
        const result = await prisma.file.aggregate({
            // Storage limit is still per user (owner)
            where: { ownerId: req.user.id },
            _sum: { size: true },
        });

        const used = result._sum.size ?? BigInt(0);
        // Cloud/global limit overrides per-user limits. If null => unlimited.
        // IMPORTANT: keep `null` (unlimited) distinct from `undefined` (not configured).
        const cloudLimit = cloudSettings ? cloudSettings.storageLimitBytes : undefined;
        const limit = cloudLimit === null ? null : (cloudLimit ?? (req.user.storageLimit ?? LIMITS.DEFAULT_STORAGE_LIMIT));

        res.json({
            used: used.toString(),
            limit: limit === null ? null : limit.toString(),
        });
    } catch (err) {
        next(err);
    }
});

// @route   POST /api/files/upload
// @desc    Upload a file (Streaming + Throttling)
// @access  Private
// Legacy single-request upload (kept for API clients). The web app uses the chunked
// endpoints in ./uploads.ts. Streams straight to MinIO: no temp file, no full buffering.
// folderId may come as a query param or as a form field (before or after the file).
router.post('/upload', protect, requirePermission('upload_files'), async (req: AuthRequest, res, next) => {
    let bb: ReturnType<typeof busboy>;
    try {
        bb = busboy({ headers: req.headers, limits: { files: 1 } });
    } catch {
        return res.status(400).json({ message: 'Expected multipart/form-data' });
    }

    let folderId: string | null = typeof req.query.folderId === 'string' && req.query.folderId ? req.query.folderId : null;
    let stored: Promise<{ storedName: string; filename: string; mimeType: string } | null> | null = null;
    let failed = false;
    const fail = (status: number, message: string) => {
        if (failed) return;
        failed = true;
        if (!res.headersSent) res.status(status).json({ message });
        req.unpipe(bb);
        req.resume();
    };

    const quotaPromise = getQuota(req.user);

    bb.on('field', (name: string, val: string) => {
        if (name === 'folderId' && val) folderId = val;
    });

    bb.on('file', (_name: string, file: NodeJS.ReadableStream & { resume: () => void }, info: any) => {
        const filename = String(info.filename || 'file').replace(/[\u0000-\u001f\u007f/\\]/g, '_');
        const mimeType = normaliseMime(info.mimeType);
        const storedName = `${safeUuid()}-${safeObjectSuffix(filename)}`;
        stored = (async () => {
            const { used, limit } = await quotaPromise;
            const declared = parseInt(String(req.headers['content-length'] || '0'), 10) || 0;
            if (limit !== null && used + BigInt(declared) > limit) {
                file.resume();
                fail(413, 'Storage limit exceeded');
                return null;
            }
            await minioClient.putObject(BUCKET_NAME, storedName, file as any, undefined as any, { 'Content-Type': mimeType });
            return { storedName, filename, mimeType };
        })();
    });

    bb.on('error', (err: any) => fail(400, err?.message || 'Malformed upload'));

    bb.on('close', async () => {
        if (failed) return;
        try {
            const result = stored ? await stored : null;
            if (!result) {
                if (!failed) fail(400, 'No file uploaded');
                return;
            }
            if (!(await canWriteFolder(req.user, folderId))) {
                await minioClient.removeObject(BUCKET_NAME, result.storedName).catch(() => {});
                return fail(403, 'You cannot upload to this folder');
            }
            const stat = await minioClient.statObject(BUCKET_NAME, result.storedName);
            const { used, limit, settings } = await getQuota(req.user);
            if (limit !== null && used + BigInt(stat.size) > limit) {
                await minioClient.removeObject(BUCKET_NAME, result.storedName).catch(() => {});
                return fail(413, 'Storage limit exceeded');
            }
            if ((settings as any)?.antivirusEnabled) {
                const virus = await scanObject(result.storedName);
                if (virus) {
                    await minioClient.removeObject(BUCKET_NAME, result.storedName).catch(() => {});
                    return fail(400, `File rejected: virus detected (${virus})`);
                }
            }
            const newFile = await prisma.file.create({
                data: {
                    originalName: result.filename,
                    storedName: result.storedName,
                    mimeType: result.mimeType,
                    size: BigInt(stat.size),
                    ownerId: req.user.id,
                    folderId,
                },
            });
            createActivity(req.user.id, 'file', 'upload', newFile.id, 'file', result.filename).catch(() => {});
            res.json({ ...newFile, size: newFile.size.toString() });
        } catch (err) {
            next(err);
        }
    });

    req.pipe(bb);
});

// @route   GET /api/files
// @desc    List user files (own + shared with him)
// @access  Private
router.get('/', protect, async (req: AuthRequest, res, next) => {
    try {
        const { folderId, page = '1', limit = '50' } = req.query;
        const pageNum = Math.min(Math.max(parseInt(page as string) || 1, 1), 100);
        const limitNum = Math.min(Math.max(parseInt(limit as string) || 50, 1, 100), 100);
        const skip = (pageNum - 1) * limitNum;

        // Check if user has workspace permission to see all files
        const prismaAny = prisma as any;
        const userRoles = await prismaAny.userRole.findMany({
            where: { userId: req.user.id },
            include: { role: { include: { permissions: { include: { permission: true } } } } }
        });
        const permissions = new Set(
            userRoles.flatMap((ur: any) => ur.role.permissions.map((p: any) => p.permission.key))
        );
        const canViewAll = req.user.isAdmin || permissions.has('view_workspace_files');

        // Get user's role IDs for shared files
        const userRoleIds = userRoles.map((ur: any) => ur.role.id);

        // Build query: own files + files shared with user + files shared with user's roles
        let files: any[] = [];
        let total = 0;

        if (canViewAll) {
            // Simple query for workspace access
            const whereClause = { folderId: folderId ? (folderId as string) : null };
            [files, total] = await Promise.all([
                prisma.file.findMany({
                    where: whereClause,
                    include: { owner: { select: { id: true, username: true, displayName: true } } },
                    orderBy: { createdAt: 'desc' },
                    skip,
                    take: limitNum,
                }),
                prisma.file.count({ where: whereClause }),
            ]);
        } else {
            // Get own files
            const ownFilesWhere = { 
                ownerId: req.user.id, 
                folderId: folderId ? (folderId as string) : null 
            };
            const [ownFiles, ownTotal] = await Promise.all([
                prisma.file.findMany({
                    where: ownFilesWhere,
                    include: { owner: { select: { id: true, username: true, displayName: true } } },
                    orderBy: { createdAt: 'desc' },
                    skip: 0,
                    take: 1000,
                }),
                prisma.file.count({ where: ownFilesWhere }),
            ]);

            // Get shared files via FileShare
            const sharedFileIds = await prisma.fileShare.findMany({
                where: {
                    OR: [
                        { userId: req.user.id },
                        { roleId: { in: userRoleIds } }
                    ]
                },
                select: { fileId: true }
            });
            const fileIds = [...new Set(sharedFileIds.map(s => s.fileId))];
            
            const sharedFilesWhere = {
                id: { in: fileIds },
                folderId: folderId ? (folderId as string) : null
            };
            const [sharedFiles, sharedTotal] = await Promise.all([
                prisma.file.findMany({
                    where: sharedFilesWhere,
                    include: { owner: { select: { id: true, username: true, displayName: true } } },
                    orderBy: { createdAt: 'desc' },
                    skip: 0,
                    take: 1000,
                }),
                prisma.file.count({ where: sharedFilesWhere }),
            ]);

            // Combine and paginate
            const allFiles = [...ownFiles, ...sharedFiles];
            total = ownTotal + sharedTotal;
            
            // Apply pagination
            const sortedFiles = allFiles.sort((a, b) => 
                new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
            );
            files = sortedFiles.slice(skip, skip + limitNum);
        }

        res.json({
            data: files.map(f => ({ ...f, size: f.size.toString() })),
            pagination: {
                page: pageNum,
                limit: limitNum,
                total,
                totalPages: Math.ceil(total / limitNum),
            },
        });
    } catch (err) {
        next(err);
    }
});

// @route   GET /api/files/:id
// @desc    Get file details
// @access  Private (owner, workspace viewers, or shared with the user)
router.get('/:id', protect, async (req: AuthRequest, res, next) => {
    try {
        const file = await prisma.file.findUnique({
            where: { id: req.params.id as string },
            include: { owner: { select: { id: true, username: true, displayName: true } } },
        });
        if (!file || !(await canReadFile(req.user, file))) {
            return res.status(404).json({ message: 'File not found' });
        }
        res.json({ ...file, size: file.size.toString() });
    } catch (err) {
        next(err);
    }
});

// @route   POST /api/files/bulk-delete
// @desc    Delete multiple files
// @access  Private
router.post('/bulk-delete', protect, requirePermission('delete_files'), async (req: AuthRequest, res, next) => {
    try {
        const { ids } = req.body;
        if (!Array.isArray(ids) || ids.length === 0) {
            return res.status(400).json({ message: 'No file IDs provided' });
        }

        const files = await prisma.file.findMany({
            where: {
                id: { in: ids },
                ownerId: req.user.id
            }
        });

        for (const file of files) {
            try {
                await minioClient.removeObject(BUCKET_NAME, file.storedName);
            } catch (err) {
                console.error(`Failed to remove ${file.storedName} from MinIO during bulk delete:`, err);
            }
        }

        await prisma.file.deleteMany({
            where: {
                id: { in: files.map(f => f.id) }
            }
        });

        res.json({ message: `${files.length} files removed` });
    } catch (err) {
        next(err);
    }
});

// @route   POST /api/files/bulk-move
// @desc    Move multiple files
// @access  Private
router.post('/bulk-move', protect, requirePermission('upload_files'), async (req: AuthRequest, res, next) => {
    try {
        const { ids, targetFolderId } = req.body;
        if (!Array.isArray(ids) || ids.length === 0) {
            return res.status(400).json({ message: 'No file IDs provided' });
        }

        if (targetFolderId) {
            const targetFolder = await prisma.folder.findUnique({
                where: { id: targetFolderId },
            });
            if (!targetFolder || (targetFolder.ownerId !== req.user.id && !req.user.isAdmin)) {
                return res.status(404).json({ message: 'Target folder not found or unauthorized' });
            }
        }

        await prisma.file.updateMany({
            where: {
                id: { in: ids },
                ownerId: req.user.id
            },
            data: { folderId: targetFolderId || null }
        });

        res.json({ message: `${ids.length} files moved` });
    } catch (err) {
        next(err);
    }
});

// @route   GET /api/files/:id/preview
// @desc    Stream file for in-browser preview (Range-aware: video seeking, PDF pages)
// @access  Private
router.get('/:id/preview', protect, async (req: AuthRequest, res, next) => {
    try {
        const fileId = req.params.id as string;
        const cacheKey = `preview:file:${fileId}`;
        let file = await redisGetJson<any>(cacheKey);
        if (file) file.createdAt = new Date(file.createdAt);
        else {
            file = await prisma.file.findUnique({ where: { id: fileId } });
            if (file) await redisSetJson(cacheKey, file, PREVIEW_FILE_CACHE_TTL);
        }
        if (!file || !(await canReadFile(req.user, file))) {
            return res.status(404).json({ message: 'File not found' });
        }
        const speedKB = parseInt(process.env.MAX_PREVIEW_SPEED || '0', 10);
        await streamStoredFile(req, res, file, {
            disposition: 'inline',
            cacheControl: 'private, max-age=3600',
            throttleBytes: speedKB > 0 ? speedKB * 1024 : 0,
        });
    } catch (err) {
        next(err);
    }
});

// @route   GET /api/files/:id/download
// @desc    Download file (Range-aware, resumable)
// @access  Private
router.get('/:id/download', protect, async (req: AuthRequest, res, next) => {
    try {
        const file = await prisma.file.findUnique({ where: { id: req.params.id as string } });
        if (!file || !(await canReadFile(req.user, file))) {
            return res.status(404).json({ message: 'File not found' });
        }
        const speedKB = parseInt(process.env.MAX_DOWNLOAD_SPEED || '0', 10);
        await streamStoredFile(req, res, file, {
            disposition: 'attachment',
            cacheControl: 'private, no-store',
            throttleBytes: speedKB > 0 ? speedKB * 1024 : 0,
        });
    } catch (err) {
        next(err);
    }
});

// @route   DELETE /api/files/:id
// @desc    Delete a file
// @access  Private
router.delete('/:id', protect, requirePermission('delete_files'), async (req: AuthRequest, res, next) => {
    try {
        const file = await prisma.file.findUnique({
            where: { id: req.params.id as string },
        });

        if (!file) return res.status(404).json({ message: 'File not found' });

        if (!canModifyFile(req.user, file, 'delete_files')) {
            return res.status(403).json({ message: 'Not authorized' });
        }

        await prisma.file.delete({
            where: { id: req.params.id as string },
        });

        // Log activity
        await createActivity(
            req.user.id,
            'file',
            'delete',
            req.params.id as string,
            'file',
            file.originalName
        );

        // Remove the object after the DB row: a dangling object is harmless, a dangling row is a broken file.
        minioClient.removeObject(BUCKET_NAME, file.storedName).catch(e => console.error('[DELETE] object', e?.message));
        res.json({ message: 'File removed' });
    } catch (err) {
        next(err);
    }
});

// @route   PATCH /api/files/:id/move
// @desc    Move a file
// @access  Private
router.patch('/:id/move', protect, async (req: AuthRequest, res, next) => {
    try {
        const id = req.params.id as string;
        const { targetFolderId } = req.body; // null means root

        const file = await prisma.file.findUnique({
            where: { id },
        });

        if (!file) {
            return res.status(404).json({ message: 'File not found' });
        }

        if (!canModifyFile(req.user, file, 'organize_folders')) {
            return res.status(403).json({ message: 'Not authorized' });
        }

        // If moving to a target folder, verify it exists and is owned by the same user
        if (targetFolderId) {
            const targetFolder = await prisma.folder.findUnique({
                where: { id: targetFolderId },
            });

            if (!targetFolder) {
                return res.status(404).json({ message: 'Target folder not found' });
            }

            if (targetFolder.ownerId !== req.user.id && !req.user.isAdmin) {
                return res.status(401).json({ message: 'Not authorized to target folder' });
            }
        }

        const updatedFile = await prisma.file.update({
            where: { id },
            data: { folderId: targetFolderId || null },
        });

        res.json({
            ...updatedFile,
            size: updatedFile.size.toString(),
        });
    } catch (err) {
        next(err);
    }
});

// @route   PATCH /api/files/:id/rename
// @desc    Rename a file
// @access  Private
router.patch('/:id/rename', protect, requirePermission('rename_files'), async (req: AuthRequest, res, next) => {
    try {
        const id = req.params.id as string;
        const { newName } = req.body;

        if (!newName || newName.trim() === '') {
            return res.status(400).json({ message: 'New name is required' });
        }

        const file = await prisma.file.findUnique({
            where: { id },
            include: { owner: { include: { roles: { include: { role: true } } } } }
        });

        if (!file) {
            return res.status(404).json({ message: 'File not found' });
        }

        // Fetch current user details to check levels
        const prismaAny = prisma as any;
        const dbUser = await prismaAny.user.findUnique({
            where: { id: req.user.id },
            include: { roles: { include: { role: true } } }
        });

        // Determine max levels
        const myMaxLevel = dbUser.roles && dbUser.roles.length > 0 
            ? Math.max(...dbUser.roles.map((r: any) => r.role.level || 0)) 
            : 0;

        const ownerMaxLevel = file.owner.roles && file.owner.roles.length > 0
            ? Math.max(...file.owner.roles.map((r: any) => r.role.level || 0))
            : 0;

        if (!canModifyFile(req.user, file, 'rename_files') || (file.ownerId !== req.user.id && !req.user.isAdmin && myMaxLevel < ownerMaxLevel)) {
            return res.status(403).json({ message: 'Hierarchy constraint: cannot rename file owned by higher level user' });
        }

        const updatedFile = await prisma.file.update({
            where: { id },
            data: { originalName: sanitizeFilename(newName) },
        });

        res.json({
            ...updatedFile,
            size: updatedFile.size.toString(),
        });
    } catch (err) {
        next(err);
    }
});

export default router;

