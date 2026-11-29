/**
 * Resumable, parallel, chunked uploads (S3 multipart under the hood).
 *
 *   POST   /api/files/uploads                 -> start   { name, size, mimeType, folderId }
 *   PUT    /api/files/uploads/:id/parts/:n    -> one part (raw bytes, n is 1-based)
 *   POST   /api/files/uploads/:id/complete    -> assemble + register the file
 *   DELETE /api/files/uploads/:id             -> abort
 *
 * Each part is a small, independent request: several upload in parallel, a failed
 * part is retried on its own, and no request lives long enough to hit proxy timeouts.
 * Parts go straight to MinIO; nothing is buffered to disk on the API server.
 */
import express from 'express';
import crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { z } from 'zod';
import prisma from '../config/db';
import { minioClient, BUCKET_NAME } from '../utils/storage';
import { protect, requirePermission, AuthRequest } from '../middleware/authMiddleware';
import { safeUuid } from '../utils/id';
import { LIMITS } from '../config/limits';
import { getCloudSettingsCached } from './cloudSettings';
import { createActivity } from './activity';
import { canWriteFolder, safeObjectSuffix } from '../utils/fileAccess';

const execFileAsync = promisify(execFile);
const router = express.Router();

const MIN_PART = 5 * 1024 * 1024;          // S3 minimum for all but the last part
const DEFAULT_PART = 8 * 1024 * 1024;
const MAX_PARTS = 9000;                     // S3 hard limit is 10000
const SESSION_TTL_MS = 24 * 3600 * 1000;

interface UploadSession {
    id: string;
    userId: string;
    s3UploadId: string;
    storedName: string;
    name: string;
    mimeType: string;
    size: number;
    partSize: number;
    totalParts: number;
    folderId: string | null;
    parts: Map<number, string>;
    createdAt: number;
    /** 'drive' creates a File; 'deploy' stores a deployment source archive (deploy-sources/<id>.zip). */
    purpose: 'drive' | 'deploy';
    sourceId?: string;
}

// Single API instance: sessions live in memory. Abandoned ones are aborted in MinIO.
const sessions = new Map<string, UploadSession>();

setInterval(async () => {
    const now = Date.now();
    for (const s of sessions.values()) {
        if (now - s.createdAt > SESSION_TTL_MS) {
            sessions.delete(s.id);
            minioClient.abortMultipartUpload(BUCKET_NAME, s.storedName, s.s3UploadId).catch(() => {});
        }
    }
}, 30 * 60 * 1000).unref();

export function normaliseMime(mime: unknown): string {
    const m = String(mime || '').toLowerCase().trim();
    return /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/.test(m) && m.length < 128 ? m : 'application/octet-stream';
}

/** Usage and limit for a user, honouring the global cloud limit. limit === null means unlimited. */
export async function getQuota(user: { id: string; storageLimit?: bigint | null }) {
    const settings = await getCloudSettingsCached().catch(() => null);
    // Trashed files still occupy disk until purged, so they count towards the quota
    const agg = await prisma.file.aggregate({ where: { ownerId: user.id, deletedAt: undefined }, _sum: { size: true } });
    const used = BigInt(agg._sum.size ?? 0);
    const cloudLimit = settings ? settings.storageLimitBytes : undefined;
    const limit = cloudLimit === null ? null : BigInt(cloudLimit ?? (user.storageLimit ?? LIMITS.DEFAULT_STORAGE_LIMIT));
    return { used, limit, settings };
}

function getSession(req: AuthRequest, res: express.Response): UploadSession | null {
    const s = sessions.get(String(req.params.id));
    if (!s || s.userId !== req.user.id) {
        res.status(404).json({ message: 'Upload session not found or expired' });
        return null;
    }
    return s;
}

const startSchema = z.object({
    name: z.string().min(1).max(255),
    size: z.number().int().min(0).max(5 * 1024 ** 4),
    mimeType: z.string().optional(),
    folderId: z.string().uuid().nullable().optional(),
    purpose: z.enum(['drive', 'deploy']).optional(),
});

const MAX_DEPLOY_SOURCE = 1024 ** 3; // 1 GB
const canDeploy = (u: any) => !!u?.isAdmin || (u?.permissions || []).includes('deploy_apis');

router.post('/uploads', protect, async (req: AuthRequest, res, next) => {
    try {
        const parsed = startSchema.safeParse(req.body);
        if (!parsed.success) return res.status(400).json({ message: 'Invalid upload request' });
        const { name, size, folderId } = parsed.data;
        const purpose = parsed.data.purpose || 'drive';
        const cleanName = name.replace(/[\u0000-\u001f\u007f/\\]/g, '_').trim() || 'file';

        if (purpose === 'deploy') {
            if (!canDeploy(req.user)) return res.status(403).json({ message: 'You need the deploy permission' });
            if (!/\.zip$/i.test(cleanName)) return res.status(400).json({ message: 'Deployment sources must be .zip archives' });
            if (size > MAX_DEPLOY_SOURCE) return res.status(413).json({ message: 'Archive larger than 1 GB. Exclude node_modules and build output.' });
            const sourceId = crypto.randomUUID();
            const partSize = Math.max(DEFAULT_PART, Math.ceil(size / MAX_PARTS / MIN_PART) * MIN_PART);
            const storedName = `deploy-sources/${sourceId}.zip`;
            const s3UploadId = await minioClient.initiateNewMultipartUpload(BUCKET_NAME, storedName, { 'Content-Type': 'application/zip' });
            const session: UploadSession = {
                id: crypto.randomBytes(16).toString('hex'), userId: req.user.id, s3UploadId, storedName, name: cleanName,
                mimeType: 'application/zip', size, partSize, totalParts: Math.max(1, Math.ceil(size / partSize)),
                folderId: null, parts: new Map(), createdAt: Date.now(), purpose, sourceId,
            };
            sessions.set(session.id, session);
            return res.status(201).json({ uploadId: session.id, partSize, totalParts: session.totalParts });
        }
        if (!req.user.isAdmin && !(req.user.permissions || []).includes('upload_files')) {
            return res.status(403).json({ message: 'You do not have permission to upload files' });
        }

        if (!(await canWriteFolder(req.user, folderId))) {
            return res.status(403).json({ message: 'You cannot upload to this folder' });
        }

        const { used, limit } = await getQuota(req.user);
        if (limit !== null && used + BigInt(size) > limit) {
            return res.status(413).json({ message: 'Storage limit exceeded', used: used.toString(), limit: limit.toString() });
        }

        const partSize = Math.max(DEFAULT_PART, Math.ceil(size / MAX_PARTS / MIN_PART) * MIN_PART);
        const totalParts = Math.max(1, Math.ceil(size / partSize));
        const mimeType = normaliseMime(parsed.data.mimeType);
        const storedName = `${safeUuid()}-${safeObjectSuffix(cleanName)}`;
        const s3UploadId = await minioClient.initiateNewMultipartUpload(BUCKET_NAME, storedName, { 'Content-Type': mimeType });

        const session: UploadSession = {
            id: crypto.randomBytes(16).toString('hex'),
            userId: req.user.id,
            s3UploadId,
            storedName,
            name: cleanName,
            mimeType,
            size,
            partSize,
            totalParts,
            folderId: folderId || null,
            parts: new Map(),
            createdAt: Date.now(),
            purpose: 'drive',
        };
        sessions.set(session.id, session);
        res.status(201).json({ uploadId: session.id, partSize, totalParts });
    } catch (err) {
        next(err);
    }
});

// Raw body for parts only. Parts are bounded, so buffering one in memory is fine.
const rawPart = express.raw({ type: () => true, limit: '64mb' });

router.put('/uploads/:id/parts/:n', protect, rawPart, async (req: AuthRequest, res, next) => {
    try {
        const s = getSession(req, res);
        if (!s) return;
        const n = parseInt(String(req.params.n), 10);
        if (!Number.isInteger(n) || n < 1 || n > s.totalParts) return res.status(400).json({ message: 'Invalid part number' });

        const body: Buffer = Buffer.isBuffer(req.body) ? req.body : (s.size === 0 ? Buffer.alloc(0) : (null as any));
        if (!body) return res.status(400).json({ message: 'Missing part data' });
        const expected = n < s.totalParts ? s.partSize : s.size - s.partSize * (s.totalParts - 1);
        if (body.length !== expected) {
            return res.status(400).json({ message: `Part ${n} has ${body.length} bytes, expected ${expected}` });
        }

        const result = await minioClient.uploadPart({
            bucketName: BUCKET_NAME,
            objectName: s.storedName,
            uploadID: s.s3UploadId,
            partNumber: n,
            headers: { 'Content-Length': String(body.length) },
        }, body);
        s.parts.set(n, result.etag);
        res.json({ part: n, received: s.parts.size, totalParts: s.totalParts });
    } catch (err: any) {
        if (err?.code === 'XMinioAdminBucketQuotaExceeded' || /quota/i.test(err?.message || '')) {
            return res.status(413).json({ message: 'Storage limit exceeded' });
        }
        next(err);
    }
});

export async function scanObject(storedName: string): Promise<string | null> {
    const tmp = path.join(os.tmpdir(), `scan-${crypto.randomBytes(8).toString('hex')}`);
    try {
        const stream = await minioClient.getObject(BUCKET_NAME, storedName);
        await new Promise<void>((resolve, reject) => {
            const out = fs.createWriteStream(tmp);
            stream.on('error', reject);
            out.on('error', reject).on('finish', () => resolve());
            stream.pipe(out);
        });
        await execFileAsync('clamscan', ['--no-summary', tmp], { timeout: 300000 });
        return null;
    } catch (e: any) {
        if (e?.code === 1 && /FOUND/.test(e?.stdout || '')) return (e.stdout.match(/: (.*) FOUND/) || [])[1] || 'Unknown';
        console.error('[Antivirus] scan error (fail-open):', e?.message);
        return null;
    } finally {
        fs.promises.unlink(tmp).catch(() => {});
    }
}

router.post('/uploads/:id/complete', protect, async (req: AuthRequest, res, next) => {
    try {
        const s = getSession(req, res);
        if (!s) return;
        if (s.parts.size !== s.totalParts) {
            const missing = [];
            for (let i = 1; i <= s.totalParts && missing.length < 50; i++) if (!s.parts.has(i)) missing.push(i);
            return res.status(409).json({ message: 'Upload incomplete', missing });
        }
        sessions.delete(s.id);

        const etags = [...s.parts.entries()].sort((a, b) => a[0] - b[0]).map(([part, etag]) => ({ part, etag }));
        await minioClient.completeMultipartUpload(BUCKET_NAME, s.storedName, s.s3UploadId, etags);
        const stat = await minioClient.statObject(BUCKET_NAME, s.storedName);

        if (s.purpose === 'deploy') {
            // Not a Drive file: no quota, no DB row. Consumed (and deleted) by the deployment.
            return res.json({ deploySourceId: s.sourceId, size: stat.size });
        }

        const { used, limit, settings } = await getQuota(req.user);
        if (limit !== null && used + BigInt(stat.size) > limit) {
            await minioClient.removeObject(BUCKET_NAME, s.storedName).catch(() => {});
            return res.status(413).json({ message: 'Storage limit exceeded' });
        }

        if ((settings as any)?.antivirusEnabled) {
            const virus = await scanObject(s.storedName);
            if (virus) {
                await minioClient.removeObject(BUCKET_NAME, s.storedName).catch(() => {});
                return res.status(400).json({ message: 'File rejected: virus detected', virus });
            }
        }

        const file = await prisma.file.create({
            data: {
                originalName: s.name,
                storedName: s.storedName,
                mimeType: s.mimeType,
                size: BigInt(stat.size),
                ownerId: req.user.id,
                folderId: s.folderId,
            },
        });
        createActivity(req.user.id, 'file', 'upload', file.id, 'file', s.name).catch(() => {});
        res.json({ ...file, size: file.size.toString() });
    } catch (err) {
        next(err);
    }
});

router.delete('/uploads/:id', protect, async (req: AuthRequest, res, next) => {
    try {
        const s = getSession(req, res);
        if (!s) return;
        sessions.delete(s.id);
        await minioClient.abortMultipartUpload(BUCKET_NAME, s.storedName, s.s3UploadId).catch(() => {});
        res.json({ message: 'Upload cancelled' });
    } catch (err) {
        next(err);
    }
});

export default router;
