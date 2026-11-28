"use client";

/**
 * Upload engine.
 *
 * - Every file is uploaded in parts (see backend/src/routes/uploads.ts): several parts
 *   in flight at once, each part retried on its own with backoff, no request long
 *   enough to hit proxy timeouts.
 * - Concurrency adapts: if parts get slow (shared/limited uplink) it backs off,
 *   if they are fast it opens more lanes.
 * - Each item remembers its own destination folder, so retries and later batches
 *   never land in the wrong place.
 * - Progress state is flushed at most ~8 times/second to keep the UI smooth.
 */
import React, { createContext, useContext, useState, useCallback, useRef, useEffect, useMemo } from 'react';
import axios from 'axios';
import { ScannedFile } from '@/lib/fileScanner';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000';

export type UploadStatus = 'waiting' | 'creating_folders' | 'uploading' | 'finalizing' | 'completed' | 'error' | 'cancelled';

export interface UploadItem {
    id: string;
    file: File;
    path: string;
    /** Folder the user dropped the files into (root of the relative `path`). */
    baseFolderId: string | null;
    /** Stored name (may differ from file.name when keeping both copies). */
    name: string;
    replaceFileId?: string;
    status: UploadStatus;
    progress: number;
    loaded: number;
    error?: string;
}

interface UploadContextType {
    uploads: UploadItem[];
    addUploads: (items: ScannedFile[], targetFolderId: string | null) => void;
    clearCompleted: () => void;
    clearAll: () => void;
    retryFailed: () => void;
    retry: (id: string) => void;
    cancel: (id: string) => void;
    cancelAll: () => void;
    isUploading: boolean;
    totalProgress: number;
    totalBytes: number;
    loadedBytes: number;
    /** Bytes per second, smoothed. */
    speed: number;
    /** Seconds remaining, or null when unknown. */
    eta: number | null;
}

const UploadContext = createContext<UploadContextType | undefined>(undefined);

export const useUploads = () => {
    const context = useContext(UploadContext);
    if (!context) throw new Error('useUploads must be used within an UploadProvider');
    return context;
};

const MAX_FILES_IN_PARALLEL = 3;
const MAX_LANES = 6;            // parts in flight across all files
const MIN_LANES = 1;
const SLOW_PART_MS = 15000;     // a part slower than this means the uplink is saturated
const FAST_PART_MS = 4000;
const PART_RETRIES = 4;

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

function describeError(err: any): string {
    if (axios.isCancel(err) || err?.name === 'CanceledError') return 'Cancelado';
    const status = err?.response?.status;
    const msg = err?.response?.data?.message;
    if (status === 413) return 'Sin espacio: se ha alcanzado el límite de almacenamiento';
    if (status === 403) return msg || 'No tienes permiso para subir aquí';
    if (msg && /virus/i.test(msg)) return `Archivo rechazado: virus detectado${err.response.data.virus ? ` (${err.response.data.virus})` : ''}`;
    if (!err?.response) return 'Sin conexión con el servidor';
    return msg || err?.message || 'Error al subir';
}

const isRetryable = (err: any) => {
    const s = err?.response?.status;
    return !err?.response || s === 408 || s === 429 || s >= 500;
};

export const UploadProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const [uploads, setUploads] = useState<UploadItem[]>([]);
    const itemsRef = useRef<Map<string, UploadItem>>(new Map());
    const orderRef = useRef<string[]>([]);
    const controllersRef = useRef<Map<string, AbortController>>(new Map());
    const folderCacheRef = useRef<Map<string, Promise<string | null>>>(new Map());
    const activeFilesRef = useRef(0);
    const lanesRef = useRef({ limit: 3, inUse: 0, waiters: [] as (() => void)[] });
    const dirtyRef = useRef(false);
    const speedRef = useRef({ samples: [] as { t: number; bytes: number }[], value: 0 });
    const [speed, setSpeed] = useState(0);

    // ---- state flushing (batched) ------------------------------------------------
    const markDirty = useCallback(() => { dirtyRef.current = true; }, []);
    useEffect(() => {
        const timer = setInterval(() => {
            if (dirtyRef.current) {
                dirtyRef.current = false;
                setUploads(orderRef.current.map(id => ({ ...itemsRef.current.get(id)! })).filter(Boolean));
            }
            // Speed over a sliding 5 s window
            const now = Date.now();
            const s = speedRef.current;
            s.samples = s.samples.filter(x => now - x.t < 5000);
            const bytes = s.samples.reduce((a, x) => a + x.bytes, 0);
            const span = s.samples.length ? Math.max(1000, now - s.samples[0].t) : 1000;
            const next = bytes / (span / 1000);
            if (Math.abs(next - s.value) > 1 || (next === 0 && s.value !== 0)) {
                s.value = next;
                setSpeed(next);
            }
        }, 125);
        return () => clearInterval(timer);
    }, []);

    const patch = useCallback((id: string, p: Partial<UploadItem>) => {
        const it = itemsRef.current.get(id);
        if (!it) return;
        Object.assign(it, p);
        if (it.file.size > 0) it.progress = Math.min(100, Math.round((it.loaded / it.file.size) * 100));
        else if (it.status === 'completed') it.progress = 100;
        markDirty();
    }, [markDirty]);

    // ---- adaptive lanes (shared semaphore) ---------------------------------------
    const acquireLane = () => new Promise<void>(resolve => {
        const l = lanesRef.current;
        if (l.inUse < l.limit) { l.inUse++; resolve(); }
        else l.waiters.push(() => { l.inUse++; resolve(); });
    });
    const releaseLane = (durationMs?: number) => {
        const l = lanesRef.current;
        l.inUse--;
        if (durationMs !== undefined) {
            if (durationMs > SLOW_PART_MS) l.limit = Math.max(MIN_LANES, l.limit - 1);
            else if (durationMs < FAST_PART_MS) l.limit = Math.min(MAX_LANES, l.limit + 1);
        }
        while (l.inUse < l.limit && l.waiters.length) l.waiters.shift()!();
    };

    // ---- folders -----------------------------------------------------------------
    const ensureFolder = useCallback((baseFolderId: string | null, path: string): Promise<string | null> => {
        if (!path) return Promise.resolve(baseFolderId);
        const key = `${baseFolderId ?? 'root'}::${path}`;
        const cached = folderCacheRef.current.get(key);
        if (cached) return cached;
        const segments = path.split('/');
        const parentPath = segments.slice(0, -1).join('/');
        const promise = (async () => {
            const parentId = await ensureFolder(baseFolderId, parentPath);
            const res = await axios.post(`${API_URL}/api/folders`, { name: segments[segments.length - 1], parentId }, { withCredentials: true });
            return res.data.id as string;
        })();
        // A failed creation must not poison the cache for later retries.
        promise.catch(() => folderCacheRef.current.delete(key));
        folderCacheRef.current.set(key, promise);
        return promise;
    }, []);

    // ---- one file ----------------------------------------------------------------
    const uploadOne = useCallback(async (id: string) => {
        const item = itemsRef.current.get(id);
        if (!item || item.status !== 'waiting') return;
        const controller = new AbortController();
        controllersRef.current.set(id, controller);
        const signal = controller.signal;
        let uploadId: string | null = null;
        let failure: any = null;

        try {
            let folderId = item.baseFolderId;
            if (item.path) {
                patch(id, { status: 'creating_folders' });
                folderId = await ensureFolder(item.baseFolderId, item.path);
            }

            patch(id, { status: 'uploading', loaded: 0, error: undefined });
            const start = await axios.post(`${API_URL}/api/files/uploads`, {
                name: item.name,
                size: item.file.size,
                mimeType: item.file.type || undefined,
                folderId,
            }, { withCredentials: true, signal });
            uploadId = start.data.uploadId as string;
            const partSize: number = start.data.partSize;
            const totalParts: number = start.data.totalParts;

            const partLoaded = new Array(totalParts + 1).fill(0);
            const report = () => patch(id, { loaded: partLoaded.reduce((a, b) => a + b, 0) });

            let nextPart = 1;
            const worker = async () => {
                while (nextPart <= totalParts) {
                    if (signal.aborted) throw new axios.CanceledError();
                    const n = nextPart++;
                    const begin = (n - 1) * partSize;
                    const blob = item.file.slice(begin, Math.min(begin + partSize, item.file.size));
                    for (let attempt = 0; ; attempt++) {
                        await acquireLane();
                        const t0 = Date.now();
                        let ok = false;
                        try {
                            let last = 0;
                            await axios.put(`${API_URL}/api/files/uploads/${uploadId}/parts/${n}`, blob, {
                                withCredentials: true,
                                signal,
                                headers: { 'Content-Type': 'application/octet-stream' },
                                timeout: 120000,
                                onUploadProgress: (e) => {
                                    const delta = e.loaded - last;
                                    last = e.loaded;
                                    partLoaded[n] = e.loaded;
                                    speedRef.current.samples.push({ t: Date.now(), bytes: delta });
                                    report();
                                },
                            });
                            ok = true;
                            partLoaded[n] = blob.size;
                            report();
                        } catch (err: any) {
                            partLoaded[n] = 0;
                            report();
                            if (signal.aborted || !isRetryable(err) || attempt >= PART_RETRIES) throw err;
                        } finally {
                            releaseLane(ok ? Date.now() - t0 : SLOW_PART_MS + 1);
                        }
                        if (ok) break;
                        await sleep(Math.min(8000, 500 * 2 ** attempt) + Math.random() * 300);
                    }
                }
            };
            // Up to MAX_LANES workers per file; the shared lane semaphore caps the real total.
            // The first hard failure stops the sibling workers.
            await Promise.all(Array.from({ length: Math.min(MAX_LANES, totalParts) }, () =>
                worker().catch(err => {
                    if (!signal.aborted) { failure = err; controller.abort(); }
                    throw err;
                })));

            patch(id, { status: 'finalizing', loaded: item.file.size });
            await axios.post(`${API_URL}/api/files/uploads/${uploadId}/complete`, {}, { withCredentials: true, signal, timeout: 600000 });
            uploadId = null;
            patch(id, { status: 'completed', loaded: item.file.size, progress: 100 });
            // Replace: only now that the new copy is safely stored, remove the old one.
            if (item.replaceFileId) {
                axios.delete(`${API_URL}/api/files/${item.replaceFileId}`, { withCredentials: true }).catch(() => {});
            }
            window.dispatchEvent(new CustomEvent('uploadComplete'));
        } catch (err: any) {
            const cancelled = signal.aborted && !failure;
            patch(id, { status: cancelled ? 'cancelled' : 'error', error: describeError(failure || err) });
            if (uploadId) {
                axios.delete(`${API_URL}/api/files/uploads/${uploadId}`, { withCredentials: true }).catch(() => {});
            }
        } finally {
            controllersRef.current.delete(id);
        }
    }, [ensureFolder, patch]);

    // ---- scheduler -----------------------------------------------------------------
    const pump = useCallback(() => {
        while (activeFilesRef.current < MAX_FILES_IN_PARALLEL) {
            const nextId = orderRef.current.find(id => itemsRef.current.get(id)?.status === 'waiting' && !controllersRef.current.has(id));
            if (!nextId) break;
            activeFilesRef.current++;
            // uploadOne registers its AbortController synchronously (before its first await),
            // so the next loop iteration cannot pick the same item again.
            uploadOne(nextId).finally(() => {
                activeFilesRef.current--;
                pump();
            });
        }
    }, [uploadOne]);

    const addUploads = useCallback((items: ScannedFile[], targetFolderId: string | null) => {
        for (const it of items) {
            const id = (crypto as any).randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2);
            itemsRef.current.set(id, {
                id, file: it.file, path: it.path || '', baseFolderId: targetFolderId,
                name: it.name || it.file.name, replaceFileId: it.replaceFileId,
                status: 'waiting', progress: 0, loaded: 0,
            });
            orderRef.current.push(id);
        }
        markDirty();
        pump();
    }, [markDirty, pump]);

    const retry = useCallback((id: string) => {
        const it = itemsRef.current.get(id);
        if (!it || (it.status !== 'error' && it.status !== 'cancelled')) return;
        patch(id, { status: 'waiting', loaded: 0, error: undefined });
        pump();
    }, [patch, pump]);

    const retryFailed = useCallback(() => {
        for (const id of orderRef.current) {
            const s = itemsRef.current.get(id)?.status;
            if (s === 'error' || s === 'cancelled') patch(id, { status: 'waiting', loaded: 0, error: undefined });
        }
        pump();
    }, [patch, pump]);

    const cancel = useCallback((id: string) => {
        const it = itemsRef.current.get(id);
        if (!it) return;
        if (it.status === 'waiting') patch(id, { status: 'cancelled', error: 'Cancelado' });
        else controllersRef.current.get(id)?.abort();
    }, [patch]);

    const cancelAll = useCallback(() => {
        for (const id of orderRef.current) cancel(id);
    }, [cancel]);

    const removeWhere = useCallback((pred: (u: UploadItem) => boolean) => {
        orderRef.current = orderRef.current.filter(id => {
            const it = itemsRef.current.get(id)!;
            if (pred(it)) { itemsRef.current.delete(id); return false; }
            return true;
        });
        markDirty();
    }, [markDirty]);

    const clearCompleted = useCallback(() => {
        removeWhere(u => u.status === 'completed' || u.status === 'error' || u.status === 'cancelled');
    }, [removeWhere]);

    const clearAll = useCallback(() => {
        cancelAll();
        removeWhere(() => true);
    }, [cancelAll, removeWhere]);

    // Warn before closing the tab mid-upload.
    const isUploading = uploads.some(u => ['waiting', 'creating_folders', 'uploading', 'finalizing'].includes(u.status));
    useEffect(() => {
        if (!isUploading) return;
        const h = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
        window.addEventListener('beforeunload', h);
        return () => window.removeEventListener('beforeunload', h);
    }, [isUploading]);

    const { totalBytes, loadedBytes } = useMemo(() => {
        let total = 0, loaded = 0;
        for (const u of uploads) {
            if (u.status === 'cancelled') continue;
            total += u.file.size;
            loaded += u.status === 'completed' ? u.file.size : u.loaded;
        }
        return { totalBytes: total, loadedBytes: loaded };
    }, [uploads]);

    const totalProgress = totalBytes > 0
        ? Math.min(100, Math.round((loadedBytes / totalBytes) * 100))
        : (uploads.length && uploads.every(u => u.status === 'completed') ? 100 : 0);
    const eta = isUploading && speed > 1024 ? Math.max(0, Math.round((totalBytes - loadedBytes) / speed)) : null;

    return (
        <UploadContext.Provider value={{
            uploads, addUploads, clearCompleted, clearAll, retryFailed, retry, cancel, cancelAll,
            isUploading, totalProgress, totalBytes, loadedBytes, speed: isUploading ? speed : 0, eta,
        }}>
            {children}
        </UploadContext.Provider>
    );
};
