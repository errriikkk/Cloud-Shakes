/**
 * SHAKES backup engine.
 *
 * A snapshot = encrypted database dump + encrypted manifest, plus an incremental,
 * encrypted mirror of every stored object (objects are immutable, so each is copied once).
 *
 *   <dest>/snapshots/<id>/database.dump.enc
 *   <dest>/snapshots/<id>/manifest.json.enc
 *   <dest>/objects/<storedName>.enc
 *
 * A backup only counts as successful after it has been read back from the destination,
 * decrypted, checksummed and parsed by pg_restore. A weekly job restores the latest
 * snapshot into a throw-away database and compares row counts with the manifest.
 */
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile, spawn } from 'child_process';
import { promisify } from 'util';
import { pipeline } from 'stream/promises';
import { Readable } from 'stream';
import type { BackupConfig } from '@prisma/client';
import { rawPrisma } from '../../config/db';
import { minioClient, BUCKET_NAME } from '../../utils/storage';
import { destinationFor, encryptStream, decryptStream, keyFingerprint, type Destination } from './destinations';

const execFileAsync = promisify(execFile);
const running = new Set<string>();

interface Manifest {
    version: 1;
    snapshot: string;
    createdAt: string;
    keyFingerprint: string;
    database: { sha256: string; bytes: number; format: 'pg_dump-custom' };
    counts: Record<string, number>;
    objects: { storedName: string; size: number }[];
}

const tmpFile = (name: string) => path.join(os.tmpdir(), `shakes-${crypto.randomBytes(6).toString('hex')}-${name}`);
const dbUrl = () => {
    const u = process.env.DATABASE_URL;
    if (!u) throw new Error('DATABASE_URL not set');
    return u;
};

async function sha256File(file: string) {
    const h = crypto.createHash('sha256');
    await pipeline(fs.createReadStream(file), h);
    return h.digest('hex');
}

async function counts(): Promise<Record<string, number>> {
    const [users, files, folders, documents, links, notes] = await Promise.all([
        rawPrisma.user.count(), rawPrisma.file.count(), rawPrisma.folder.count(),
        rawPrisma.document.count(), rawPrisma.link.count(), rawPrisma.note.count(),
    ]);
    return { users, files, folders, documents, links, notes };
}

async function readManifest(dest: Destination, snapshot: string): Promise<Manifest> {
    const chunks: Buffer[] = [];
    const s = (await dest.get(`snapshots/${snapshot}/manifest.json.enc`)).pipe(decryptStream());
    for await (const c of s) chunks.push(c as Buffer);
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function downloadDecrypted(dest: Destination, key: string, file: string) {
    await pipeline(await dest.get(key), decryptStream(), fs.createWriteStream(file));
}

/** Runs one backup for a configuration. Writes progress to the Backup row. */
export async function runBackup(config: BackupConfig, initiatorId?: string | null) {
    if (running.has(config.id)) throw new Error('A backup for this destination is already running');
    running.add(config.id);
    const record = await rawPrisma.backup.create({ data: { configId: config.id, status: 'in_progress', initiatorId: initiatorId || null } });
    const log: string[] = [];
    const say = (m: string) => { log.push(`[${new Date().toISOString()}] ${m}`); };
    const dumpFile = tmpFile('db.dump');
    const verifyFile = tmpFile('verify.dump');
    try {
        const dest = destinationFor(config);
        const snapshot = new Date().toISOString().replace(/[:.]/g, '-');
        say(`Destination ${dest.label}, snapshot ${snapshot}, key ${keyFingerprint()}`);

        // 1. Database (custom format: compressed, restorable table by table)
        await execFileAsync('pg_dump', ['--format=custom', '--no-owner', '--no-privileges', `--file=${dumpFile}`, dbUrl()], { maxBuffer: 16 * 1024 * 1024 });
        const dbBytes = (await fs.promises.stat(dumpFile)).size;
        const dbSha = await sha256File(dumpFile);
        await dest.put(`snapshots/${snapshot}/database.dump.enc`, fs.createReadStream(dumpFile).pipe(encryptStream()));
        say(`Database dumped (${dbBytes} bytes, sha256 ${dbSha.slice(0, 16)}…)`);

        // 2. Objects: incremental (immutable names)
        const files = await rawPrisma.file.findMany({ select: { storedName: true, size: true } });
        const existing = await dest.list('objects/');
        let copied = 0, copiedBytes = 0;
        for (const f of files) {
            const key = `objects/${f.storedName}.enc`;
            if (existing.has(key)) continue;
            const src = await minioClient.getObject(BUCKET_NAME, f.storedName);
            await dest.put(key, (src as Readable).pipe(encryptStream()));
            copied++; copiedBytes += Number(f.size);
        }
        say(`Objects: ${files.length} referenced, ${copied} new copied (${copiedBytes} bytes)`);

        // 3. Manifest
        const manifest: Manifest = {
            version: 1, snapshot, createdAt: new Date().toISOString(), keyFingerprint: keyFingerprint(),
            database: { sha256: dbSha, bytes: dbBytes, format: 'pg_dump-custom' },
            counts: await counts(),
            objects: files.map(f => ({ storedName: f.storedName, size: Number(f.size) })),
        };
        await dest.put(`snapshots/${snapshot}/manifest.json.enc`, Readable.from([Buffer.from(JSON.stringify(manifest))]).pipe(encryptStream()));

        // 4. Verify what is actually stored at the destination
        await downloadDecrypted(dest, `snapshots/${snapshot}/database.dump.enc`, verifyFile);
        const backSha = await sha256File(verifyFile);
        if (backSha !== dbSha) throw new Error('Verification failed: database dump checksum mismatch at destination');
        await execFileAsync('pg_restore', ['--list', verifyFile], { maxBuffer: 64 * 1024 * 1024 });
        const stored = await dest.list('objects/');
        const missing = files.filter(f => !stored.has(`objects/${f.storedName}.enc`));
        if (missing.length) throw new Error(`Verification failed: ${missing.length} objects missing at destination`);
        await readManifest(dest, snapshot); // decrypts + authenticates
        say('Verified: dump checksum matches, pg_restore can read it, all objects present, manifest authenticates');

        await rawPrisma.backup.update({
            where: { id: record.id },
            data: {
                status: 'success', filename: `snapshots/${snapshot}`, size: BigInt(dbBytes + copiedBytes),
                completedAt: new Date(), verifiedAt: new Date(), log: log.join('\n'), verifyLog: 'checksum, pg_restore --list, objects, manifest',
            },
        });

        // 5. Retention
        await applyRetention(config, dest, say);
        await rawPrisma.backup.update({ where: { id: record.id }, data: { log: log.join('\n') } });
        return { id: record.id, snapshot };
    } catch (err: any) {
        say(`FAILED: ${err?.message || err}`);
        await rawPrisma.backup.update({ where: { id: record.id }, data: { status: 'failed', error: String(err?.message || err), log: log.join('\n'), completedAt: new Date() } });
        throw err;
    } finally {
        running.delete(config.id);
        fs.promises.rm(dumpFile, { force: true }).catch(() => {});
        fs.promises.rm(verifyFile, { force: true }).catch(() => {});
    }
}

/** Keeps the newest `retention` successful snapshots; removes older ones and unreferenced objects. */
async function applyRetention(config: BackupConfig, dest: Destination, say: (m: string) => void) {
    const keep = Math.max(1, config.retention || 7);
    const ok = await rawPrisma.backup.findMany({ where: { configId: config.id, status: 'success', filename: { startsWith: 'snapshots/' } }, orderBy: { startedAt: 'desc' } });
    const expired = ok.slice(keep);
    if (!expired.length) return;
    for (const b of expired) {
        const listing = await dest.list(`${b.filename}/`);
        await dest.remove([...listing.keys()]);
        await rawPrisma.backup.update({ where: { id: b.id }, data: { status: 'expired', expiresAt: new Date() } });
    }
    // Objects still referenced by a retained snapshot
    const referenced = new Set<string>();
    for (const b of ok.slice(0, keep)) {
        const m = await readManifest(dest, b.filename!.slice('snapshots/'.length));
        for (const o of m.objects) referenced.add(`objects/${o.storedName}.enc`);
    }
    const stored = await dest.list('objects/');
    const orphans = [...stored.keys()].filter(k => !referenced.has(k));
    await dest.remove(orphans);
    say(`Retention: kept ${keep}, removed ${expired.length} snapshots and ${orphans.length} unreferenced objects`);
}

/**
 * Restore drill: restores a snapshot into a temporary database and compares row counts
 * with the manifest. Never touches the live database.
 */
export async function restoreTest(config: BackupConfig) {
    const latest = await rawPrisma.backup.findFirst({ where: { configId: config.id, status: 'success', filename: { startsWith: 'snapshots/' } }, orderBy: { startedAt: 'desc' } });
    if (!latest?.filename) throw new Error('No successful snapshot to test');
    const dest = destinationFor(config);
    const snapshot = latest.filename.slice('snapshots/'.length);
    const file = tmpFile('restore-test.dump');
    const testDb = `shakes_restore_test_${Date.now()}`;
    const admin = new URL(dbUrl());
    const testUrl = new URL(dbUrl()); testUrl.pathname = `/${testDb}`;
    const lines: string[] = [];
    let ok = false;
    try {
        const manifest = await readManifest(dest, snapshot);
        await downloadDecrypted(dest, `snapshots/${snapshot}/database.dump.enc`, file);
        if (await sha256File(file) !== manifest.database.sha256) throw new Error('Checksum mismatch');
        await execFileAsync('createdb', [`--maintenance-db=${admin.toString()}`, testDb]);
        await execFileAsync('pg_restore', ['--no-owner', '--no-privileges', `--dbname=${testUrl.toString()}`, file], { maxBuffer: 64 * 1024 * 1024 })
            .catch((e: any) => { if (!/warning|errors ignored/i.test(e?.stderr || '')) throw e; lines.push(`pg_restore: ${String(e.stderr).slice(0, 300)}`); });
        const q = async (table: string) => {
            const { stdout } = await execFileAsync('psql', [testUrl.toString(), '-tAc', `SELECT count(*) FROM "${table}"`]);
            return parseInt(stdout.trim(), 10);
        };
        const restored = { users: await q('User'), files: await q('File'), folders: await q('Folder'), documents: await q('Document'), links: await q('Link'), notes: await q('Note') };
        const diffs = Object.entries(manifest.counts).filter(([k, v]) => (restored as any)[k] !== v);
        if (diffs.length) throw new Error(`Row counts differ: ${diffs.map(([k, v]) => `${k} ${(restored as any)[k]}≠${v}`).join(', ')}`);
        lines.push(`Restored ${snapshot} into ${testDb}: ${JSON.stringify(restored)} — matches manifest`);
        ok = true;
    } catch (err: any) {
        lines.push(`FAILED: ${err?.message || err}`);
    } finally {
        await execFileAsync('dropdb', [`--maintenance-db=${admin.toString()}`, '--if-exists', testDb]).catch(() => {});
        fs.promises.rm(file, { force: true }).catch(() => {});
    }
    await rawPrisma.backup.update({
        where: { id: latest.id },
        data: { restoreTestedAt: new Date(), restoreTestOk: ok, verifyLog: [latest.verifyLog, ...lines].filter(Boolean).join('\n') },
    });
    return { ok, log: lines.join('\n'), snapshot };
}

/**
 * Restores a snapshot into the live system: database via pg_restore --clean, then any
 * object missing from MinIO is copied back. Destructive; callers must confirm.
 */
export async function restoreSnapshot(config: BackupConfig, filename: string) {
    if (!filename.startsWith('snapshots/')) throw new Error('This backup was made by the old system and only contains a plain SQL dump; restore it manually');
    const dest = destinationFor(config);
    const snapshot = filename.slice('snapshots/'.length);
    const manifest = await readManifest(dest, snapshot);
    if (manifest.keyFingerprint !== keyFingerprint()) throw new Error('This snapshot was encrypted with a different key');
    const file = tmpFile('restore.dump');
    try {
        await downloadDecrypted(dest, `snapshots/${snapshot}/database.dump.enc`, file);
        if (await sha256File(file) !== manifest.database.sha256) throw new Error('Checksum mismatch: refusing to restore');
        await new Promise<void>((resolve, reject) => {
            const p = spawn('pg_restore', ['--clean', '--if-exists', '--no-owner', '--no-privileges', `--dbname=${dbUrl()}`, file]);
            let err = '';
            p.stderr.on('data', d => { err += d; });
            p.on('close', code => (code === 0 || /errors ignored on restore/i.test(err) ? resolve() : reject(new Error(err.slice(0, 500)))));
        });
        let restoredObjects = 0;
        for (const o of manifest.objects) {
            try { await minioClient.statObject(BUCKET_NAME, o.storedName); continue; } catch { /* missing: restore */ }
            const s = (await dest.get(`objects/${o.storedName}.enc`)).pipe(decryptStream());
            await minioClient.putObject(BUCKET_NAME, o.storedName, s as any);
            restoredObjects++;
        }
        return { log: `Restored database from ${snapshot} and ${restoredObjects} missing objects`, success: true };
    } finally {
        fs.promises.rm(file, { force: true }).catch(() => {});
    }
}

// ---------------------------------------------------------------- scheduler
/** Minimal 5-field cron matcher: numbers, *, lists, ranges and steps. */
export function cronMatches(expr: string, d: Date): boolean {
    const parts = expr.trim().split(/\s+/);
    if (parts.length !== 5) return false;
    const values = [d.getMinutes(), d.getHours(), d.getDate(), d.getMonth() + 1, d.getDay()];
    const ranges: [number, number][] = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 7]];
    return parts.every((field, i) => field.split(',').some(token => {
        const [rangePart, stepPart] = token.split('/');
        const step = stepPart ? parseInt(stepPart, 10) : 1;
        let [lo, hi] = ranges[i];
        if (rangePart !== '*') {
            const [a, b] = rangePart.split('-').map(n => parseInt(n, 10));
            lo = a; hi = Number.isNaN(b) || b === undefined ? (stepPart ? ranges[i][1] : a) : b;
        }
        const v = i === 4 && values[i] === 0 && hi === 7 ? 7 : values[i];
        return (v >= lo && v <= hi && (v - lo) % step === 0) || (i === 4 && values[i] === 0 && lo <= 7 && 7 <= hi && (7 - lo) % step === 0);
    }));
}

let schedulerStarted = false;
export function startBackupScheduler() {
    if (schedulerStarted) return;
    schedulerStarted = true;
    const tick = async () => {
        const now = new Date();
        try {
            const configs = await rawPrisma.backupConfig.findMany({ where: { enabled: true } });
            for (const c of configs) {
                if (c.schedule && cronMatches(c.schedule, now) && !running.has(c.id)) {
                    runBackup(c).catch(e => console.error(`[BACKUP] ${c.name} failed:`, e?.message));
                }
                // Weekly restore drill: Sundays 04:30 (server time)
                if (now.getDay() === 0 && now.getHours() === 4 && now.getMinutes() === 30) {
                    restoreTest(c).then(r => console.log(`[BACKUP] restore test ${c.name}: ${r.ok ? 'OK' : 'FAILED'}`)).catch(() => {});
                }
            }
        } catch (e: any) {
            console.error('[BACKUP] scheduler error:', e?.message);
        }
    };
    // Align to the start of each minute
    setTimeout(() => { tick(); setInterval(tick, 60_000); }, 60_000 - (Date.now() % 60_000) + 500);
}

export const isRunning = (configId: string) => running.has(configId);
