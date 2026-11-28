import type { Request, Response } from 'express';
import { minioClient, BUCKET_NAME } from './storage';
import { ThrottledStream } from './throttle';
import { contentDisposition, inlineSafeMime, parseRange, setUserContentHeaders } from './fileAccess';

interface StreamOptions {
    disposition: 'inline' | 'attachment';
    /** Allow third-party sites to frame/embed this response. */
    embeddable?: boolean;
    /** Cache-Control value. Private files must never be stored by shared caches. */
    cacheControl?: string;
    /** Bytes per second; 0 or undefined disables throttling. */
    throttleBytes?: number;
}

type StoredFile = { id: string; storedName: string; originalName: string; mimeType: string; createdAt: Date };

/**
 * Streams a stored object with correct Range/ETag/304 handling and safe headers.
 * Resolves once headers are sent; MinIO streams are destroyed if the client goes away.
 */
export async function streamStoredFile(req: Request, res: Response, file: StoredFile, opts: StreamOptions): Promise<void> {
    const stat = await minioClient.statObject(BUCKET_NAME, file.storedName);
    const size = stat.size;
    const etag = `"${stat.etag || file.id}"`;

    const mime = opts.disposition === 'attachment'
        ? (file.mimeType || 'application/octet-stream')
        : inlineSafeMime(file.mimeType);

    setUserContentHeaders(res, { embeddable: opts.embeddable, mime });
    res.setHeader('Content-Type', mime);
    res.setHeader('Content-Disposition', contentDisposition(opts.disposition, file.originalName));
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('ETag', etag);
    res.setHeader('Last-Modified', (stat.lastModified || file.createdAt).toUTCString());
    res.setHeader('Cache-Control', opts.cacheControl || 'private, max-age=300');

    if (req.headers['if-none-match'] === etag && !req.headers.range) {
        res.status(304).end();
        return;
    }

    const range = parseRange(req.headers.range as string | undefined, size);
    if (range === 'invalid') {
        res.status(416).setHeader('Content-Range', `bytes */${size}`);
        res.end();
        return;
    }

    let stream: NodeJS.ReadableStream & { destroy?: () => void };
    if (range) {
        const length = range.end - range.start + 1;
        stream = await minioClient.getPartialObject(BUCKET_NAME, file.storedName, range.start, length);
        res.status(206);
        res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${size}`);
        res.setHeader('Content-Length', String(length));
    } else {
        stream = await minioClient.getObject(BUCKET_NAME, file.storedName);
        res.status(200);
        res.setHeader('Content-Length', String(size));
    }

    if (req.method === 'HEAD') {
        stream.destroy?.();
        res.end();
        return;
    }

    const cleanup = () => stream.destroy?.();
    res.on('close', cleanup);
    stream.on('error', (err: any) => {
        console.error('[STREAM] error for', file.id, err?.message);
        if (!res.headersSent) res.status(500);
        res.destroy();
    });

    if (opts.throttleBytes && opts.throttleBytes > 0) {
        stream.pipe(new ThrottledStream(opts.throttleBytes)).pipe(res);
    } else {
        stream.pipe(res);
    }
}
