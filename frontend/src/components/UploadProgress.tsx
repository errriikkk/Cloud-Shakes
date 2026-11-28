"use client";

import React, { useEffect, useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { CheckCircle2, XCircle, ChevronDown, ChevronUp, X, Loader2, RotateCw, CloudUpload, Ban, FolderPlus } from 'lucide-react';
import { useUploads, UploadItem } from '@/context/UploadContext';
import { cn } from '@/lib/utils';
import { useTranslation } from '@/lib/i18n';

export function formatBytes(bytes: number, digits = 1): string {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
    return `${(bytes / 1024 ** i).toFixed(i === 0 ? 0 : digits)} ${units[i]}`;
}

function formatEta(s: number | null, es: boolean): string {
    if (s === null) return '';
    if (s < 60) return es ? `${s} s restantes` : `${s}s left`;
    const m = Math.floor(s / 60);
    if (m < 60) return es ? `${m} min restantes` : `${m} min left`;
    const h = Math.floor(m / 60);
    return es ? `${h} h ${m % 60} min restantes` : `${h}h ${m % 60}m left`;
}

const ACTIVE: UploadItem['status'][] = ['waiting', 'creating_folders', 'uploading', 'finalizing'];

export function UploadProgress({ hasSelection }: { hasSelection?: boolean }) {
    const { uploads, totalProgress, clearCompleted, isUploading, speed, eta, totalBytes, loadedBytes, cancel, retry, retryFailed, cancelAll } = useUploads();
    const { locale } = useTranslation();
    const es = locale === 'es';
    const [expanded, setExpanded] = useState(true);
    const [dismissed, setDismissed] = useState(false);

    useEffect(() => { if (isUploading) setDismissed(false); }, [isUploading]);

    const counts = useMemo(() => ({
        done: uploads.filter(u => u.status === 'completed').length,
        failed: uploads.filter(u => u.status === 'error').length,
        active: uploads.filter(u => ACTIVE.includes(u.status)).length,
    }), [uploads]);

    if (uploads.length === 0 || dismissed) return null;

    const title = isUploading
        ? (es ? `Subiendo ${counts.active} ${counts.active === 1 ? 'archivo' : 'archivos'}` : `Uploading ${counts.active} file${counts.active === 1 ? '' : 's'}`)
        : counts.failed > 0
            ? (es ? `${counts.failed} con errores` : `${counts.failed} failed`)
            : (es ? `${counts.done} ${counts.done === 1 ? 'archivo subido' : 'archivos subidos'}` : `${counts.done} uploaded`);

    // Show active and failed first, then the rest; cap the DOM for very large batches.
    const ordered = [...uploads].sort((a, b) => rank(a) - rank(b)).slice(0, 300);

    return (
        <div
            className="fixed right-4 z-[9990] w-[calc(100vw-2rem)] sm:w-[380px]"
            style={{ bottom: `calc(${hasSelection ? '5.5rem' : '1rem'} + env(safe-area-inset-bottom, 0px))` }}
            role="status"
            aria-live="polite"
        >
            <div className="bg-background border border-border shadow-2xl shadow-black/10 rounded-2xl overflow-hidden">
                {/* Header */}
                <div className="flex items-center gap-3 px-4 py-3">
                    <div className={cn(
                        'w-8 h-8 rounded-full flex items-center justify-center shrink-0',
                        isUploading ? 'bg-primary/10 text-primary' : counts.failed ? 'bg-red-500/10 text-red-600' : 'bg-emerald-500/10 text-emerald-600'
                    )}>
                        {isUploading ? <CloudUpload className="w-4 h-4" /> : counts.failed ? <XCircle className="w-4 h-4" /> : <CheckCircle2 className="w-4 h-4" />}
                    </div>
                    <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-foreground truncate">{title}</p>
                        <p className="text-xs text-muted-foreground truncate tabular-nums">
                            {isUploading
                                ? [`${formatBytes(loadedBytes)} / ${formatBytes(totalBytes)}`, speed > 0 ? `${formatBytes(speed)}/s` : null, formatEta(eta, es)].filter(Boolean).join(' · ')
                                : `${formatBytes(totalBytes)}`}
                        </p>
                    </div>
                    <button onClick={() => setExpanded(v => !v)} className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground" aria-label={expanded ? 'Collapse' : 'Expand'}>
                        {expanded ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
                    </button>
                    {isUploading ? (
                        <button onClick={cancelAll} className="p-1.5 rounded-lg hover:bg-red-500/10 text-muted-foreground hover:text-red-600" title={es ? 'Cancelar todo' : 'Cancel all'}>
                            <Ban className="w-4 h-4" />
                        </button>
                    ) : (
                        <button onClick={() => { clearCompleted(); setDismissed(true); }} className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground" title={es ? 'Cerrar' : 'Close'}>
                            <X className="w-4 h-4" />
                        </button>
                    )}
                </div>

                {/* Overall bar */}
                <div className="h-1 bg-muted">
                    <div
                        className={cn('h-full transition-[width] duration-300 ease-out', counts.failed && !isUploading ? 'bg-red-500' : 'bg-primary')}
                        style={{ width: `${totalProgress}%` }}
                    />
                </div>

                <AnimatePresence initial={false}>
                    {expanded && (
                        <motion.div
                            initial={{ height: 0 }}
                            animate={{ height: 'auto' }}
                            exit={{ height: 0 }}
                            transition={{ duration: 0.18 }}
                            className="overflow-hidden"
                        >
                            <ul className="max-h-[min(45vh,320px)] overflow-y-auto custom-scrollbar divide-y divide-border/50">
                                {ordered.map(u => (
                                    <li key={u.id} className="flex items-center gap-3 px-4 py-2.5 text-xs">
                                        <StatusIcon status={u.status} />
                                        <div className="min-w-0 flex-1">
                                            <p className="font-medium text-foreground truncate" title={u.name}>{u.name}</p>
                                            <p className={cn('truncate tabular-nums', u.status === 'error' ? 'text-red-600' : 'text-muted-foreground')}>
                                                {u.status === 'error' || u.status === 'cancelled' ? u.error
                                                    : u.status === 'creating_folders' ? (es ? 'Creando carpetas…' : 'Creating folders…')
                                                        : u.status === 'finalizing' ? (es ? 'Finalizando…' : 'Finalizing…')
                                                            : u.status === 'waiting' ? (es ? 'En cola' : 'Queued')
                                                                : u.status === 'uploading' ? `${formatBytes(u.loaded)} / ${formatBytes(u.file.size)}`
                                                                    : [formatBytes(u.file.size), u.path].filter(Boolean).join(' · ')}
                                            </p>
                                            {u.status === 'uploading' && (
                                                <div className="mt-1 h-1 bg-muted rounded-full overflow-hidden">
                                                    <div className="h-full bg-primary rounded-full transition-[width] duration-200" style={{ width: `${u.progress}%` }} />
                                                </div>
                                            )}
                                        </div>
                                        {ACTIVE.includes(u.status) && u.status !== 'finalizing' && (
                                            <button onClick={() => cancel(u.id)} className="p-1 rounded-md hover:bg-muted text-muted-foreground" title={es ? 'Cancelar' : 'Cancel'}>
                                                <X className="w-3.5 h-3.5" />
                                            </button>
                                        )}
                                        {(u.status === 'error' || u.status === 'cancelled') && (
                                            <button onClick={() => retry(u.id)} className="p-1 rounded-md hover:bg-muted text-muted-foreground" title={es ? 'Reintentar' : 'Retry'}>
                                                <RotateCw className="w-3.5 h-3.5" />
                                            </button>
                                        )}
                                    </li>
                                ))}
                            </ul>
                            {counts.failed > 1 && !isUploading && (
                                <div className="px-4 py-2.5 border-t border-border/50 flex justify-end">
                                    <button onClick={retryFailed} className="inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline">
                                        <RotateCw className="w-3.5 h-3.5" /> {es ? 'Reintentar fallidos' : 'Retry failed'}
                                    </button>
                                </div>
                            )}
                        </motion.div>
                    )}
                </AnimatePresence>
            </div>
        </div>
    );
}

function rank(u: UploadItem) {
    switch (u.status) {
        case 'uploading': case 'finalizing': case 'creating_folders': return 0;
        case 'error': return 1;
        case 'waiting': return 2;
        case 'cancelled': return 3;
        default: return 4;
    }
}

function StatusIcon({ status }: { status: UploadItem['status'] }) {
    const base = 'w-4 h-4 shrink-0';
    switch (status) {
        case 'completed': return <CheckCircle2 className={cn(base, 'text-emerald-600')} />;
        case 'error': return <XCircle className={cn(base, 'text-red-600')} />;
        case 'cancelled': return <Ban className={cn(base, 'text-muted-foreground')} />;
        case 'creating_folders': return <FolderPlus className={cn(base, 'text-primary animate-pulse')} />;
        case 'waiting': return <div className={cn(base, 'rounded-full border-2 border-muted-foreground/30')} />;
        default: return <Loader2 className={cn(base, 'text-primary animate-spin')} />;
    }
}
