/**
 * GET /api/system/overview — real data for the dashboard. Nothing here is simulated:
 *  - host load / memory / uptime come from the kernel (the container shares /proc with the host)
 *  - disk figures come from statfs() on the mounted data and backup volumes
 *  - service health is measured by actually calling each service
 *  - storage breakdown and growth are computed from the files table
 */
import express from 'express';
import fs from 'fs';
import os from 'os';
import http from 'http';
import prisma, { rawPrisma } from '../config/db';
import { protect, AuthRequest } from '../middleware/authMiddleware';
import { minioClient, BUCKET_NAME } from '../utils/storage';
import { LOCAL_BACKUP_ROOT } from '../services/backup/destinations';
import { getQuota } from './uploads';

const router = express.Router();
const has = (req: AuthRequest, p: string) => !!req.user.isAdmin || (req.user.permissions || []).includes(p);

async function disk(pathname: string) {
    try {
        const s = await fs.promises.statfs(pathname);
        const total = s.blocks * s.bsize, free = s.bavail * s.bsize;
        return { path: pathname, total, used: total - free, free };
    } catch { return null; }
}

async function timed<T>(fn: () => Promise<T>): Promise<{ ok: boolean; ms: number; detail?: string }> {
    const t = Date.now();
    try { await Promise.race([fn(), new Promise((_, r) => setTimeout(() => r(new Error('timeout')), 3000))]); return { ok: true, ms: Date.now() - t }; }
    catch (e: any) { return { ok: false, ms: Date.now() - t, detail: e?.message }; }
}

const httpPing = (url: string) => new Promise<void>((resolve, reject) => {
    const req = http.get(url, res => { res.resume(); (res.statusCode || 500) < 500 ? resolve() : reject(new Error(`HTTP ${res.statusCode}`)); });
    req.on('error', reject);
    req.setTimeout(2500, () => req.destroy(new Error('timeout')));
});

const CATEGORY_SQL = `
  CASE
    WHEN "mimeType" LIKE 'image/%' THEN 'images'
    WHEN "mimeType" LIKE 'video/%' THEN 'videos'
    WHEN "mimeType" LIKE 'audio/%' THEN 'audio'
    WHEN "mimeType" = 'application/pdf' OR "mimeType" LIKE 'text/%' OR "mimeType" LIKE '%document%' OR "mimeType" LIKE '%sheet%' OR "mimeType" LIKE '%presentation%' OR "mimeType" LIKE '%msword%' THEN 'documents'
    WHEN "mimeType" LIKE '%zip%' OR "mimeType" LIKE '%rar%' OR "mimeType" LIKE '%7z%' OR "mimeType" LIKE '%tar%' OR "mimeType" LIKE '%gzip%' THEN 'archives'
    ELSE 'other'
  END`;

router.get('/overview', protect, async (req: AuthRequest, res, next) => {
    try {
        const uid = req.user.id;
        const { used, limit } = await getQuota(req.user);

        const [byCategory, growth, recentFiles, recentActivity] = await Promise.all([
            rawPrisma.$queryRawUnsafe<{ category: string; bytes: bigint; files: bigint }[]>(
                `SELECT ${CATEGORY_SQL} AS category, COALESCE(SUM(size),0)::bigint AS bytes, COUNT(*)::bigint AS files
                   FROM "File" WHERE "ownerId" = $1 AND "deletedAt" IS NULL GROUP BY 1 ORDER BY 2 DESC`, uid),
            // Net bytes added per day over the last 30 days (uploads only; deletions are not tracked historically)
            rawPrisma.$queryRawUnsafe<{ day: Date; bytes: bigint }[]>(
                `SELECT date_trunc('day', "createdAt") AS day, COALESCE(SUM(size),0)::bigint AS bytes
                   FROM "File" WHERE "ownerId" = $1 AND "createdAt" > now() - interval '30 days' GROUP BY 1 ORDER BY 1`, uid),
            prisma.file.findMany({ where: { ownerId: uid }, orderBy: { createdAt: 'desc' }, take: 6, select: { id: true, originalName: true, mimeType: true, size: true, createdAt: true, folderId: true } }),
            has(req, 'view_activity')
                ? prisma.activity.findMany({ orderBy: { createdAt: 'desc' }, take: 8 })
                : prisma.activity.findMany({ where: { ownerId: uid }, orderBy: { createdAt: 'desc' }, take: 8 }),
        ]);

        const recentDocs = has(req, 'view_documents')
            ? await prisma.document.findMany({ where: { ownerId: uid }, orderBy: { updatedAt: 'desc' }, take: 5, select: { id: true, title: true, updatedAt: true } })
            : [];

        const payload: any = {
            storage: {
                used: used.toString(),
                limit: limit === null ? null : limit.toString(),
                byCategory: byCategory.map(c => ({ category: c.category, bytes: c.bytes.toString(), files: Number(c.files) })),
                growth: growth.map(g => ({ day: g.day, bytes: g.bytes.toString() })),
            },
            recentFiles: recentFiles.map(f => ({ ...f, size: f.size.toString() })),
            recentDocuments: recentDocs,
            activity: recentActivity,
        };

        // Infrastructure: only for people who administer the instance
        if (has(req, 'view_statistics') || has(req, 'manage_settings')) {
            const [pg, s3, web] = await Promise.all([
                timed(() => rawPrisma.$queryRaw`SELECT 1`),
                timed(() => minioClient.bucketExists(BUCKET_NAME)),
                timed(() => httpPing(process.env.FRONTEND_INTERNAL_URL || 'http://frontend:3000/')),
            ]);
            const mem = { total: os.totalmem(), free: os.freemem() };
            const lastBackup = await rawPrisma.backup.findFirst({ where: { status: 'success' }, orderBy: { startedAt: 'desc' }, select: { startedAt: true, size: true, restoreTestOk: true, restoreTestedAt: true } });
            const failedBackup = await rawPrisma.backup.findFirst({ where: { status: 'failed' }, orderBy: { startedAt: 'desc' }, select: { startedAt: true, error: true } });
            payload.infrastructure = {
                host: {
                    hostname: os.hostname(),
                    cpus: os.cpus().length,
                    load: os.loadavg(),
                    memory: { total: mem.total, used: mem.total - mem.free },
                    uptimeSeconds: os.uptime(),
                    apiUptimeSeconds: Math.round(process.uptime()),
                },
                disks: (await Promise.all([disk(process.env.DATA_MOUNT || '/data-volume'), disk(LOCAL_BACKUP_ROOT)])).filter(Boolean),
                services: [
                    { name: 'API', ok: true, ms: 0 },
                    { name: 'PostgreSQL', ...pg },
                    { name: 'MinIO (almacenamiento)', ...s3 },
                    { name: 'Web', ...web },
                ],
                backups: { last: lastBackup ? { ...lastBackup, size: lastBackup.size?.toString() } : null, lastFailure: failedBackup && (!lastBackup || failedBackup.startedAt > lastBackup.startedAt) ? failedBackup : null },
            };
        }
        res.setHeader('Cache-Control', 'no-store');
        res.json(payload);
    } catch (err) { next(err); }
});

export default router;
