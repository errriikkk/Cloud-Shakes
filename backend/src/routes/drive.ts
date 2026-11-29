/**
 * Drive collections: trash, favourites, recent.
 *
 *   GET    /api/drive/collection?view=recent|starred   flat lists
 *   POST   /api/drive/star        { type, id, starred }
 *   GET    /api/drive/trash                            trashed roots (what the user deleted)
 *   POST   /api/drive/trash/restore { type, id }        restore a whole deletion batch
 *   DELETE /api/drive/trash/item  { type, id }          delete a batch permanently
 *   DELETE /api/drive/trash                            empty the trash
 *
 * Deleting a folder trashes its whole subtree as one batch (same `trashBatch`),
 * so restoring brings everything back exactly as it was.
 */
import express from 'express';
import crypto from 'crypto';
import { z } from 'zod';
import prisma, { rawPrisma } from '../config/db';
import { minioClient, BUCKET_NAME } from '../utils/storage';
import { protect, AuthRequest } from '../middleware/authMiddleware';
import { canModifyFile } from '../utils/fileAccess';
import { createActivity } from './activity';

const router = express.Router();
export const TRASH_RETENTION_DAYS = parseInt(process.env.TRASH_RETENTION_DAYS || '30', 10);

type User = { id: string; isAdmin?: boolean; permissions?: string[] };

/** Ids of a folder and all its (non-trashed) descendants. */
async function subtree(folderId: string): Promise<string[]> {
    const ids = [folderId];
    for (let i = 0; i < ids.length && ids.length < 20000; i++) {
        const kids = await rawPrisma.folder.findMany({ where: { parentId: ids[i], deletedAt: null }, select: { id: true } });
        ids.push(...kids.map(k => k.id));
    }
    return ids;
}

/** Moves files to the trash (one batch per call). Returns the number of files trashed. */
export async function trashFiles(fileIds: string[]): Promise<number> {
    if (!fileIds.length) return 0;
    const now = new Date();
    let n = 0;
    for (const id of fileIds) {
        const r = await rawPrisma.file.updateMany({
            where: { id, deletedAt: null },
            data: { deletedAt: now, trashBatch: crypto.randomUUID(), trashRoot: true },
        });
        n += r.count;
    }
    return n;
}

/** Moves a folder and everything under it to the trash as one batch. */
export async function trashFolder(folderId: string): Promise<{ folders: number; files: number }> {
    const ids = await subtree(folderId);
    const now = new Date();
    const batch = crypto.randomUUID();
    const files = await rawPrisma.file.updateMany({
        where: { folderId: { in: ids }, deletedAt: null },
        data: { deletedAt: now, trashBatch: batch, trashRoot: false },
    });
    const folders = await rawPrisma.folder.updateMany({
        where: { id: { in: ids }, deletedAt: null },
        data: { deletedAt: now, trashBatch: batch, trashRoot: false },
    });
    await rawPrisma.folder.update({ where: { id: folderId }, data: { trashRoot: true } });
    return { folders: folders.count, files: files.count };
}

/** Permanently deletes a trash batch: objects first, then rows. */
async function purgeBatch(batch: string) {
    const files = await rawPrisma.file.findMany({ where: { trashBatch: batch, deletedAt: { not: null } }, select: { id: true, storedName: true } });
    for (const f of files) {
        await minioClient.removeObject(BUCKET_NAME, f.storedName).catch(e => console.error('[TRASH] object', f.storedName, e?.message));
    }
    await rawPrisma.file.deleteMany({ where: { trashBatch: batch, deletedAt: { not: null } } });
    // Children before parents (cascade would also do it, but be explicit)
    const folders = await rawPrisma.folder.findMany({ where: { trashBatch: batch, deletedAt: { not: null } }, select: { id: true, parentId: true } });
    const ids = new Set(folders.map(f => f.id));
    const roots = folders.filter(f => !f.parentId || !ids.has(f.parentId));
    for (const r of roots) await rawPrisma.folder.delete({ where: { id: r.id } }).catch(() => {});
    return files.length;
}

/** Background purge of items older than the retention period. */
export async function purgeExpiredTrash() {
    const cutoff = new Date(Date.now() - TRASH_RETENTION_DAYS * 86400_000);
    const batches = new Set<string>();
    for (const r of await rawPrisma.file.findMany({ where: { deletedAt: { lt: cutoff }, trashRoot: true }, select: { trashBatch: true } })) if (r.trashBatch) batches.add(r.trashBatch);
    for (const r of await rawPrisma.folder.findMany({ where: { deletedAt: { lt: cutoff }, trashRoot: true }, select: { trashBatch: true } })) if (r.trashBatch) batches.add(r.trashBatch);
    let files = 0;
    for (const b of batches) files += await purgeBatch(b);
    if (batches.size) console.log(`[TRASH] purged ${batches.size} batches (${files} files) older than ${TRASH_RETENTION_DAYS} days`);
}

const itemSchema = z.object({ type: z.enum(['file', 'folder']), id: z.string().uuid() });

async function loadTrashRoot(user: User, type: 'file' | 'folder', id: string) {
    const item: any = type === 'file'
        ? await rawPrisma.file.findFirst({ where: { id, deletedAt: { not: null } } })
        : await rawPrisma.folder.findFirst({ where: { id, deletedAt: { not: null } } });
    if (!item) return null;
    const allowed = type === 'file' ? canModifyFile(user, item, 'delete_files') : (item.ownerId === user.id || user.isAdmin);
    return allowed ? item : null;
}

// ---------------------------------------------------------------- collections
router.get('/collection', protect, async (req: AuthRequest, res, next) => {
    try {
        const view = String(req.query.view || 'recent');
        const take = Math.min(200, parseInt(String(req.query.limit || '100'), 10) || 100);
        const own = { ownerId: req.user.id };
        if (view === 'starred') {
            const [folders, files] = await Promise.all([
                prisma.folder.findMany({ where: { ...own, starred: true }, orderBy: { name: 'asc' }, take }),
                prisma.file.findMany({ where: { ...own, starred: true }, orderBy: { originalName: 'asc' }, take, include: { folder: { select: { id: true, name: true } } } }),
            ]);
            return res.json({ folders, files: files.map(f => ({ ...f, size: f.size.toString() })) });
        }
        const files = await prisma.file.findMany({
            where: { ...own, hideFromRecent: false },
            orderBy: { createdAt: 'desc' },
            take,
            include: { folder: { select: { id: true, name: true } } },
        });
        res.json({ folders: [], files: files.map(f => ({ ...f, size: f.size.toString() })) });
    } catch (err) { next(err); }
});

router.post('/star', protect, async (req: AuthRequest, res, next) => {
    try {
        const { type, id } = itemSchema.parse(req.body);
        const starred = req.body?.starred !== false;
        const item: any = type === 'file' ? await prisma.file.findUnique({ where: { id } }) : await prisma.folder.findUnique({ where: { id } });
        if (!item || item.ownerId !== req.user.id) return res.status(404).json({ message: 'Not found' });
        if (type === 'file') await prisma.file.update({ where: { id }, data: { starred } });
        else await prisma.folder.update({ where: { id }, data: { starred } });
        res.json({ id, type, starred });
    } catch (err: any) {
        if (err instanceof z.ZodError) return res.status(400).json({ message: 'Invalid request' });
        next(err);
    }
});

// ---------------------------------------------------------------- trash
router.get('/trash', protect, async (req: AuthRequest, res, next) => {
    try {
        const where = { ownerId: req.user.id, deletedAt: { not: null }, trashRoot: true };
        const [folders, files] = await Promise.all([
            rawPrisma.folder.findMany({ where, orderBy: { deletedAt: 'desc' } }),
            rawPrisma.file.findMany({ where, orderBy: { deletedAt: 'desc' } }),
        ]);
        // Size and item count per folder batch
        const batchStats = new Map<string, { files: number; size: bigint }>();
        const batchIds = folders.map(f => f.trashBatch).filter(Boolean) as string[];
        if (batchIds.length) {
            const grouped = await rawPrisma.file.groupBy({ by: ['trashBatch'], where: { trashBatch: { in: batchIds } }, _count: true, _sum: { size: true } });
            for (const g of grouped) batchStats.set(g.trashBatch!, { files: g._count, size: g._sum.size ?? BigInt(0) });
        }
        const expiresAt = (d: Date | null) => d ? new Date(d.getTime() + TRASH_RETENTION_DAYS * 86400_000) : null;
        const agg = await rawPrisma.file.aggregate({ where: { ownerId: req.user.id, deletedAt: { not: null } }, _sum: { size: true }, _count: true });
        res.json({
            retentionDays: TRASH_RETENTION_DAYS,
            totalSize: (agg._sum.size ?? BigInt(0)).toString(),
            totalFiles: agg._count,
            folders: folders.map(f => ({ ...f, expiresAt: expiresAt(f.deletedAt), files: batchStats.get(f.trashBatch!)?.files ?? 0, size: (batchStats.get(f.trashBatch!)?.size ?? BigInt(0)).toString() })),
            files: files.map(f => ({ ...f, size: f.size.toString(), expiresAt: expiresAt(f.deletedAt) })),
        });
    } catch (err) { next(err); }
});

router.post('/trash/restore', protect, async (req: AuthRequest, res, next) => {
    try {
        const { type, id } = itemSchema.parse(req.body);
        const root = await loadTrashRoot(req.user, type, id);
        if (!root) return res.status(404).json({ message: 'Not found in trash' });
        const batch = root.trashBatch;
        // If the original parent is gone (or itself in the trash), restore to the top level.
        const parentId = type === 'file' ? root.folderId : root.parentId;
        const parentOk = parentId ? !!(await prisma.folder.findUnique({ where: { id: parentId } })) : true;
        const restoredFiles = await rawPrisma.file.updateMany({ where: { trashBatch: batch }, data: { deletedAt: null, trashBatch: null, trashRoot: false } });
        await rawPrisma.folder.updateMany({ where: { trashBatch: batch }, data: { deletedAt: null, trashBatch: null, trashRoot: false } });
        if (!parentOk) {
            if (type === 'file') await rawPrisma.file.update({ where: { id }, data: { folderId: null } });
            else await rawPrisma.folder.update({ where: { id }, data: { parentId: null } });
        }
        createActivity(req.user.id, type, 'restore', id, type, type === 'file' ? root.originalName : root.name).catch(() => {});
        res.json({ restored: true, files: restoredFiles.count, movedToRoot: !parentOk });
    } catch (err: any) {
        if (err instanceof z.ZodError) return res.status(400).json({ message: 'Invalid request' });
        next(err);
    }
});

router.delete('/trash/item', protect, async (req: AuthRequest, res, next) => {
    try {
        const { type, id } = itemSchema.parse(req.body);
        const root = await loadTrashRoot(req.user, type, id);
        if (!root) return res.status(404).json({ message: 'Not found in trash' });
        const files = await purgeBatch(root.trashBatch);
        createActivity(req.user.id, type, 'delete', id, type, type === 'file' ? root.originalName : root.name).catch(() => {});
        res.json({ deleted: true, files });
    } catch (err: any) {
        if (err instanceof z.ZodError) return res.status(400).json({ message: 'Invalid request' });
        next(err);
    }
});

router.delete('/trash', protect, async (req: AuthRequest, res, next) => {
    try {
        const where = { ownerId: req.user.id, deletedAt: { not: null }, trashRoot: true };
        const batches = new Set<string>();
        for (const r of await rawPrisma.file.findMany({ where, select: { trashBatch: true } })) if (r.trashBatch) batches.add(r.trashBatch);
        for (const r of await rawPrisma.folder.findMany({ where, select: { trashBatch: true } })) if (r.trashBatch) batches.add(r.trashBatch);
        let files = 0;
        for (const b of batches) files += await purgeBatch(b);
        res.json({ emptied: true, files });
    } catch (err) { next(err); }
});

export default router;
