/**
 * Backup building blocks: authenticated encryption streams and destinations.
 *
 * Encrypted object format: "SHK1" | 12-byte IV | AES-256-GCM ciphertext | 16-byte tag.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { pipeline } from 'stream/promises';
import { Readable, Transform, TransformCallback } from 'stream';
import * as Minio from 'minio';
import type { BackupConfig } from '@prisma/client';
import { decryptCredential } from '../../utils/encryption';

const MAGIC = Buffer.from('SHK1');

export function backupKey(): Buffer {
    const hex = process.env.BACKUP_ENCRYPTION_KEY;
    if (hex && /^[0-9a-f]{64}$/i.test(hex)) return Buffer.from(hex, 'hex');
    // Fallback keeps existing installs working; set BACKUP_ENCRYPTION_KEY and keep it safe.
    return crypto.createHash('sha256').update(`shakes-backup:${process.env.JWT_SECRET || ''}`).digest();
}

/** Short, non-secret identifier of the key in use (to detect a key change before restoring). */
export const keyFingerprint = () => crypto.createHash('sha256').update(backupKey()).digest('hex').slice(0, 12);

export function encryptStream(): Transform {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', backupKey(), iv);
    let headerSent = false;
    return new Transform({
        transform(chunk, _enc, cb) {
            if (!headerSent) { this.push(Buffer.concat([MAGIC, iv])); headerSent = true; }
            cb(null, cipher.update(chunk));
        },
        flush(cb) {
            if (!headerSent) this.push(Buffer.concat([MAGIC, iv]));
            this.push(cipher.final());
            this.push(cipher.getAuthTag());
            cb();
        },
    });
}

/** Streaming decrypt: holds back the trailing 16-byte tag until the end, then authenticates. */
export function decryptStream(): Transform {
    let header = Buffer.alloc(0);
    let decipher: crypto.DecipherGCM | null = null;
    let tail = Buffer.alloc(0);
    return new Transform({
        transform(chunk: Buffer, _enc, cb: TransformCallback) {
            try {
                if (!decipher) {
                    header = Buffer.concat([header, chunk]);
                    if (header.length < 16) return cb();
                    if (!header.subarray(0, 4).equals(MAGIC)) return cb(new Error('Not a SHAKES backup object'));
                    decipher = crypto.createDecipheriv('aes-256-gcm', backupKey(), header.subarray(4, 16));
                    chunk = header.subarray(16);
                }
                const data = Buffer.concat([tail, chunk]);
                const keep = Math.min(16, data.length);
                tail = data.subarray(data.length - keep);
                const body = data.subarray(0, data.length - keep);
                cb(null, body.length ? decipher.update(body) : undefined);
            } catch (e: any) { cb(e); }
        },
        flush(cb) {
            try {
                if (!decipher || tail.length !== 16) return cb(new Error('Truncated backup object'));
                decipher.setAuthTag(tail);
                this.push(decipher.final()); // throws if tampered or wrong key
                cb();
            } catch { cb(new Error('Backup object failed authentication (wrong key or corrupted data)')); }
        },
    });
}

export interface Destination {
    readonly label: string;
    put(key: string, body: Readable): Promise<void>;
    get(key: string): Promise<Readable>;
    list(prefix: string): Promise<Map<string, number>>; // key -> size
    remove(keys: string[]): Promise<void>;
}

class LocalDestination implements Destination {
    constructor(private root: string) {}
    get label() { return `local:${this.root}`; }
    private abs(key: string) {
        const p = path.resolve(this.root, key);
        if (!p.startsWith(path.resolve(this.root) + path.sep)) throw new Error('Invalid backup path');
        return p;
    }
    async put(key: string, body: Readable) {
        const p = this.abs(key);
        await fs.promises.mkdir(path.dirname(p), { recursive: true });
        const tmp = `${p}.part`;
        await pipeline(body, fs.createWriteStream(tmp));
        await fs.promises.rename(tmp, p); // atomic: never a half-written object under the real name
    }
    async get(key: string) { return fs.createReadStream(this.abs(key)); }
    async list(prefix: string) {
        const out = new Map<string, number>();
        const base = this.abs(prefix.endsWith('/') ? prefix : `${prefix}/`).replace(/[\\/]$/, '');
        const walk = async (dir: string) => {
            let entries: fs.Dirent[] = [];
            try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return; }
            for (const e of entries) {
                const full = path.join(dir, e.name);
                if (e.isDirectory()) await walk(full);
                else if (!e.name.endsWith('.part')) out.set(path.relative(this.root, full).split(path.sep).join('/'), (await fs.promises.stat(full)).size);
            }
        };
        await walk(base);
        return out;
    }
    async remove(keys: string[]) {
        for (const k of keys) await fs.promises.rm(this.abs(k), { force: true });
    }
}

class S3Destination implements Destination {
    private client: Minio.Client;
    constructor(endpoint: string, private bucket: string, accessKey: string, secretKey: string, region: string, private prefix: string) {
        const url = new URL(/^https?:\/\//.test(endpoint) ? endpoint : `https://${endpoint}`);
        this.client = new Minio.Client({
            endPoint: url.hostname,
            port: url.port ? parseInt(url.port, 10) : undefined,
            useSSL: url.protocol === 'https:',
            accessKey, secretKey, region,
            pathStyle: true,
        });
    }
    get label() { return `s3:${this.bucket}`; }
    private k(key: string) { return `${this.prefix}${key}`; }
    async put(key: string, body: Readable) { await this.client.putObject(this.bucket, this.k(key), body as any); }
    async get(key: string) { return (await this.client.getObject(this.bucket, this.k(key))) as Readable; }
    async list(prefix: string) {
        const out = new Map<string, number>();
        await new Promise<void>((resolve, reject) => {
            const s = this.client.listObjectsV2(this.bucket, this.k(prefix), true);
            s.on('data', (o: any) => { if (o.name) out.set(o.name.slice(this.prefix.length), o.size); });
            s.on('error', reject);
            s.on('end', () => resolve());
        });
        return out;
    }
    async remove(keys: string[]) {
        for (let i = 0; i < keys.length; i += 500) await this.client.removeObjects(this.bucket, keys.slice(i, i + 500).map(k => this.k(k)));
    }
}

/** Where local backups live: a host folder bind-mounted at /backups (outside the 40 GB data disk). */
export const LOCAL_BACKUP_ROOT = process.env.BACKUP_LOCAL_ROOT || '/backups';

export function destinationFor(config: BackupConfig): Destination {
    if (config.type === 'local') {
        // Always confined under LOCAL_BACKUP_ROOT, one folder per configuration.
        const sub = (config.localPath || config.id).replace(/[^\w.-]+/g, '_').replace(/^\.+/, '') || config.id;
        return new LocalDestination(path.join(LOCAL_BACKUP_ROOT, sub));
    }
    if (config.type === 's3') {
        if (!config.s3Endpoint || !config.s3Bucket || !config.s3AccessKey || !config.s3SecretKey) throw new Error('S3 destination is not fully configured');
        return new S3Destination(
            config.s3Endpoint, config.s3Bucket,
            decryptCredential(config.s3AccessKey), decryptCredential(config.s3SecretKey),
            config.s3Region || 'us-east-1', 'shakes-backups/',
        );
    }
    throw new Error(`Destination type "${config.type}" is not supported yet (available: local, s3)`);
}
