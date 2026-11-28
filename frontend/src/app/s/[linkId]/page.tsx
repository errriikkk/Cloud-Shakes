"use client";

import { use, useCallback, useEffect, useMemo, useState } from "react";
import axios from "axios";
import {
    Lock, Download, Clock, FileText, Image as ImageIcon, Video, Music, AlertTriangle, Loader2,
    Folder, ChevronRight, Copy, Check, Eye, ShieldCheck, FileArchive, File as FileIcon, ArrowLeft,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { useBranding } from "@/lib/branding";
import { BuiltWithBadge } from "@/components/BuiltWithBadge";
import { useTranslation } from "@/lib/i18n";
import { FileGlyph, FilePreview, PageShell } from "@/components/SharePreview";
import { VideoPlayer } from "@/components/media/VideoPlayer";
import { ImageViewer } from "@/components/media/ImageViewer";
import { AudioPlayer } from "@/components/media/AudioPlayer";
import {
    API_BASE, PublicFile, PublicLinkInfo, clearToken, contentUrl, formatSize, loadToken, previewKind, saveToken,
} from "@/lib/share";

type State = 'loading' | 'locked' | 'ready' | 'expired' | 'notfound' | 'unavailable';

interface FolderView {
    folder: { id: string; name: string };
    breadcrumbs: { id: string; name: string }[];
    folders: { id: string; name: string }[];
    files: PublicFile[];
}

const L = {
    es: {
        loading: 'Cargando…', locked: 'Contenido protegido', lockedHint: 'Introduce la contraseña para acceder.',
        password: 'Contraseña', unlock: 'Desbloquear', download: 'Descargar', downloadAll: 'Descargar',
        expired: 'Enlace caducado', expiredHint: 'Este enlace ha caducado y ya no está disponible.',
        notfound: 'Enlace no encontrado', notfoundHint: 'El enlace no existe o el propietario lo ha eliminado.',
        sharedBy: 'Compartido por', expires: 'Caduca el', noPreview: 'No hay vista previa para este tipo de archivo.',
        copy: 'Copiar enlace', copied: 'Copiado', empty: 'Esta carpeta está vacía.', items: 'elementos',
        open: 'Abrir', back: 'Volver', starting: 'Tu descarga empezará en un momento…', wrong: 'Contraseña incorrecta',
        tooMany: 'Demasiados intentos. Espera unos minutos.', secure: 'Transferencia cifrada',
    },
    en: {
        loading: 'Loading…', locked: 'Protected content', lockedHint: 'Enter the password to access it.',
        password: 'Password', unlock: 'Unlock', download: 'Download', downloadAll: 'Download',
        expired: 'Link expired', expiredHint: 'This link has expired and is no longer available.',
        notfound: 'Link not found', notfoundHint: 'This link does not exist or was removed by its owner.',
        sharedBy: 'Shared by', expires: 'Expires', noPreview: 'No preview available for this file type.',
        copy: 'Copy link', copied: 'Copied', empty: 'This folder is empty.', items: 'items',
        open: 'Open', back: 'Back', starting: 'Your download will start shortly…', wrong: 'Wrong password',
        tooMany: 'Too many attempts. Please wait a few minutes.', secure: 'Encrypted transfer',
    },
};

export default function PublicLinkPage({ params }: { params: Promise<{ linkId: string }> }) {
    const { linkId } = use(params);
    const { cloudName, logoUrl } = useBranding();
    const { locale, setLocale } = useTranslation();
    const t = L[locale === 'en' ? 'en' : 'es'];

    const [state, setState] = useState<State>('loading');
    const [info, setInfo] = useState<PublicLinkInfo | null>(null);
    const [token, setToken] = useState<string | null>(null);
    const [password, setPassword] = useState("");
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);
    const [folderView, setFolderView] = useState<FolderView | null>(null);
    const [folderId, setFolderId] = useState<string | null>(null);
    const [openFile, setOpenFile] = useState<PublicFile | null>(null);
    const [copied, setCopied] = useState(false);
    const [autoDownloading, setAutoDownloading] = useState(false);

    const loadFolder = useCallback(async (tok: string | null, fid: string | null) => {
        const res = await axios.get(`${API_BASE}/api/links/${linkId}/contents`, {
            params: { folderId: fid || undefined, t: tok || undefined },
        });
        setFolderView(res.data);
    }, [linkId]);

    /** Exchange password (or nothing) for access; on success the page becomes 'ready'. */
    const unlock = useCallback(async (pw?: string, meta?: PublicLinkInfo) => {
        const l = meta || info;
        const res = await axios.post(`${API_BASE}/api/links/${linkId}/verify`, pw ? { password: pw } : {});
        const tok: string | null = res.data.token || null;
        saveToken(linkId, tok || undefined);
        setToken(tok);
        if (res.data.type === 'folder') await loadFolder(tok, null);
        setState('ready');
        if (l?.directDownload && res.data.type === 'file') {
            setAutoDownloading(true);
            window.location.href = contentUrl(linkId, 'download', { token: tok });
        }
    }, [info, linkId, loadFolder]);

    const [reloadKey, setReloadKey] = useState(0);
    useEffect(() => {
        let cancelled = false;
        const run = async (attempt: number): Promise<void> => {
            try {
                const res = await axios.get(`${API_BASE}/api/links/${linkId}`);
                if (cancelled) return;
                const meta: PublicLinkInfo = res.data;
                setInfo(meta);
                if (meta.type === 'document') { window.location.replace(`/d/${linkId}`); return; }
                if (!meta.isPasswordProtected) { await unlock(undefined, meta); return; }
                // Reuse a token from earlier in this tab session, if still valid.
                const saved = new URLSearchParams(window.location.search).get('t') || loadToken(linkId);
                if (saved) {
                    try {
                        if (meta.type === 'folder') await loadFolder(saved, null);
                        else await axios.head(contentUrl(linkId, 'raw', { token: saved }));
                        saveToken(linkId, saved);
                        setToken(saved);
                        setState('ready');
                        return;
                    } catch { clearToken(linkId); }
                }
                setState('locked');
            } catch (err: any) {
                if (cancelled) return;
                const status = err?.response?.status;
                // Only a definitive answer from the server means the link is gone.
                if (status === 404) { setState('notfound'); return; }
                if (status === 410) { setState('expired'); return; }
                // 429 / 5xx / network (e.g. during a server restart): retry with backoff.
                if (attempt < 5) { setTimeout(() => !cancelled && run(attempt + 1), Math.min(8000, 800 * 2 ** attempt)); return; }
                setState('unavailable');
            }
        };
        setState('loading');
        run(0);
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [linkId, reloadKey]);

    useEffect(() => {
        if (state === 'ready' && info?.type === 'folder' && folderId !== null) {
            loadFolder(token, folderId).catch(() => setError('Error'));
        }
    }, [folderId, state, info?.type, token, loadFolder]);

    const handleUnlock = async (e: React.FormEvent) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        try {
            await unlock(password);
        } catch (err: any) {
            const s = err?.response?.status;
            setError(s === 429 ? t.tooMany : s === 401 ? t.wrong : (err?.response?.data?.message || 'Error'));
        } finally {
            setBusy(false);
        }
    };

    const copyLink = async () => {
        try {
            await navigator.clipboard.writeText(window.location.href.split('?')[0]);
            setCopied(true);
            setTimeout(() => setCopied(false), 1800);
        } catch { /* ignore */ }
    };

    const fileForView: PublicFile | null = useMemo(() => {
        if (info?.type === 'file') return { id: '', name: info.fileName || 'file', mimeType: info.mimeType || '', size: info.size || '0' };
        return openFile;
    }, [info, openFile]);

    const header = (
        <header className="w-full max-w-5xl mx-auto flex items-center justify-between px-4 sm:px-6 py-4">
            <a href="/" className="flex items-center gap-2.5 min-w-0">
                <img src={logoUrl || "/logo-512.png"} alt="" className="w-8 h-8 rounded-lg object-cover border border-border/60" />
                <span className="font-semibold text-foreground truncate">{cloudName}</span>
            </a>
            <div className="flex items-center gap-2">
                {state === 'ready' && (
                    <button onClick={copyLink} className="hidden sm:inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-border/60 text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-muted/50">
                        {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                        {copied ? t.copied : t.copy}
                    </button>
                )}
                <button
                    type="button"
                    onClick={() => setLocale(locale === "es" ? "en" : "es")}
                    className="h-8 px-2.5 rounded-lg border border-border/60 text-xs font-semibold text-muted-foreground hover:text-foreground hover:bg-muted/50"
                    aria-label="Language"
                >
                    {locale === "es" ? "ES" : "EN"}
                </button>
            </div>
        </header>
    );

    const footer = (
        <footer className="py-8 flex flex-col items-center gap-3 text-muted-foreground">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium"><ShieldCheck className="w-3.5 h-3.5" /> {t.secure} · {cloudName}</span>
            <BuiltWithBadge />
        </footer>
    );

    if (state === 'loading' || autoDownloading) {
        return (
            <PageShell header={header} footer={footer}>
                <div className="flex flex-col items-center justify-center py-32 text-muted-foreground gap-4">
                    <Loader2 className="w-8 h-8 animate-spin" />
                    <p className="text-sm">{autoDownloading ? t.starting : t.loading}</p>
                    {autoDownloading && (
                        <a href={contentUrl(linkId, 'download', { token })} className="text-sm text-primary hover:underline">{t.download}</a>
                    )}
                </div>
            </PageShell>
        );
    }

    if (state === 'unavailable') {
        return (
            <PageShell header={header} footer={footer}>
                <div className="max-w-md mx-auto mt-16 bg-background border border-border/60 rounded-2xl p-10 text-center shadow-sm">
                    <div className="w-12 h-12 rounded-xl bg-muted flex items-center justify-center mx-auto mb-5"><Loader2 className="w-6 h-6 text-muted-foreground" /></div>
                    <h1 className="text-lg font-semibold text-foreground">{locale === 'en' ? 'Temporarily unavailable' : 'No disponible ahora mismo'}</h1>
                    <p className="text-sm text-muted-foreground mt-2">{locale === 'en' ? 'The server is busy or restarting. The link is still valid.' : 'El servidor está ocupado o reiniciándose. El enlace sigue siendo válido.'}</p>
                    <Button className="mt-6 rounded-xl" onClick={() => setReloadKey(k => k + 1)}>{locale === 'en' ? 'Try again' : 'Reintentar'}</Button>
                </div>
            </PageShell>
        );
    }

    if (state === 'expired' || state === 'notfound') {
        return (
            <PageShell header={header} footer={footer}>
                <div className="max-w-md mx-auto mt-16 bg-background border border-border/60 rounded-2xl p-10 text-center shadow-sm">
                    <div className="w-12 h-12 rounded-xl bg-muted flex items-center justify-center mx-auto mb-5">
                        {state === 'expired' ? <Clock className="w-6 h-6 text-muted-foreground" /> : <AlertTriangle className="w-6 h-6 text-muted-foreground" />}
                    </div>
                    <h1 className="text-lg font-semibold text-foreground">{state === 'expired' ? t.expired : t.notfound}</h1>
                    <p className="text-sm text-muted-foreground mt-2">{state === 'expired' ? t.expiredHint : t.notfoundHint}</p>
                </div>
            </PageShell>
        );
    }

    if (state === 'locked') {
        return (
            <PageShell header={header} footer={footer}>
                <div className="max-w-sm mx-auto mt-16 bg-background border border-border/60 rounded-2xl p-8 shadow-sm">
                    <div className="w-12 h-12 rounded-xl bg-primary/10 text-primary flex items-center justify-center mx-auto mb-5">
                        <Lock className="w-6 h-6" />
                    </div>
                    <h1 className="text-lg font-semibold text-foreground text-center">{t.locked}</h1>
                    {(info?.fileName || info?.folderName) && (
                        <p className="text-sm text-foreground/80 text-center mt-2 truncate" title={info.fileName || info.folderName}>
                            {info.fileName || info.folderName}{info.size ? ` · ${formatSize(info.size)}` : ''}
                        </p>
                    )}
                    <p className="text-sm text-muted-foreground text-center mt-1">{t.lockedHint}</p>
                    <form onSubmit={handleUnlock} className="mt-6 space-y-3">
                        <Input
                            type="password"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            placeholder={t.password}
                            aria-label={t.password}
                            autoComplete="current-password"
                            autoFocus
                            className="h-11 rounded-xl"
                        />
                        {error && (
                            <p className="text-sm text-red-600 flex items-center gap-2" role="alert"><AlertTriangle className="w-4 h-4" />{error}</p>
                        )}
                        <Button type="submit" disabled={busy || !password} isLoading={busy} className="w-full h-11 rounded-xl font-semibold">
                            {t.unlock}
                        </Button>
                    </form>
                </div>
            </PageShell>
        );
    }

    // ---------------- READY ----------------
    const meta = (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            {info?.sharedBy && <span>{t.sharedBy} <span className="text-foreground font-medium">{info.sharedBy}</span></span>}
            {info?.expiresAt && <span className="inline-flex items-center gap-1"><Clock className="w-3.5 h-3.5" />{t.expires} {new Date(info.expiresAt).toLocaleString(locale)}</span>}
            {info?.isPasswordProtected && <span className="inline-flex items-center gap-1"><Lock className="w-3.5 h-3.5" />{t.locked}</span>}
        </div>
    );

    // Single file (file link, or a file opened from a shared folder)
    if (fileForView && (info?.type === 'file' || openFile)) {
        const fileId = info?.type === 'folder' ? fileForView.id : undefined;
        const raw = contentUrl(linkId, 'raw', { fileId, token });
        const original = `${raw}${raw.includes('?') ? '&' : '?'}raw=1`;
        const dl = contentUrl(linkId, 'download', { fileId, token });
        const kind = previewKind(fileForView.mimeType, fileForView.name);
        const immersive = kind === 'image' || kind === 'video' || kind === 'audio';

        if (immersive) {
            // Dark, full-viewport viewer for media
            return (
                <div className="fixed inset-0 flex flex-col bg-neutral-950 text-white">
                    <header className="relative z-10 flex items-center gap-3 px-3 sm:px-5 h-14 sm:h-16 border-b border-white/[0.06] bg-neutral-950/80 backdrop-blur-xl">
                        {openFile ? (
                            <button onClick={() => setOpenFile(null)} className="p-2 -ml-1 rounded-lg hover:bg-white/10" aria-label={t.back}><ArrowLeft className="w-5 h-5" /></button>
                        ) : (
                            <a href="/" className="shrink-0"><img src={logoUrl || "/logo-512.png"} alt={cloudName} className="w-8 h-8 rounded-lg object-cover ring-1 ring-white/10" /></a>
                        )}
                        <div className="min-w-0 flex-1">
                            <h1 className="text-sm sm:text-[15px] font-semibold truncate" title={fileForView.name}>{fileForView.name}</h1>
                            <p className="text-[11px] sm:text-xs text-white/50 truncate">
                                {formatSize(fileForView.size)}
                                {info?.sharedBy && <> · {t.sharedBy} {info.sharedBy}</>}
                                {info?.expiresAt && <> · {t.expires} {new Date(info.expiresAt).toLocaleDateString(locale)}</>}
                            </p>
                        </div>
                        <button onClick={copyLink} className="hidden sm:inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-sm text-white/80 hover:text-white hover:bg-white/10" title={t.copy}>
                            {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                            <span className="hidden md:inline">{copied ? t.copied : t.copy}</span>
                        </button>
                        <a href={original} target="_blank" rel="noopener" className="hidden sm:inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-sm text-white/80 hover:text-white hover:bg-white/10" title={t.open}>
                            <Eye className="w-4 h-4" /><span className="hidden md:inline">{t.open}</span>
                        </a>
                        <a href={dl} className="inline-flex items-center gap-2 h-9 px-3 sm:px-4 rounded-lg bg-white text-neutral-900 text-sm font-semibold hover:bg-white/90 shadow-lg">
                            <Download className="w-4 h-4" /><span className="hidden sm:inline">{t.download}</span>
                        </a>
                    </header>
                    <main className="relative flex-1 min-h-0 flex items-center justify-center">
                        {kind === 'image' && <ImageViewer src={raw} alt={fileForView.name} />}
                        {kind === 'video' && (
                            <div className="w-full h-full flex items-center justify-center p-0 sm:p-6 lg:p-10">
                                <div className="w-full max-w-6xl sm:rounded-2xl overflow-hidden shadow-[0_40px_120px_-30px_rgba(0,0,0,0.9)] ring-1 ring-white/10">
                                    <VideoPlayer src={raw} title={fileForView.name} />
                                </div>
                            </div>
                        )}
                        {kind === 'audio' && (
                            <div className="w-full h-full p-4 flex items-center bg-[radial-gradient(ellipse_at_top,rgba(139,92,246,0.25),transparent_60%)]">
                                <AudioPlayer src={raw} title={fileForView.name} subtitle={formatSize(fileForView.size)} />
                            </div>
                        )}
                    </main>
                </div>
            );
        }

        const hasPreview = kind !== 'none';
        return (
            <PageShell header={header} footer={footer}>
                {openFile && (
                    <button onClick={() => setOpenFile(null)} className="mb-3 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
                        <ArrowLeft className="w-4 h-4" /> {t.back}
                    </button>
                )}
                <div className="bg-background border border-border/60 rounded-2xl shadow-sm overflow-hidden">
                    <div className="flex flex-col sm:flex-row sm:items-center gap-4 p-5 border-b border-border/50">
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                            <div className="w-11 h-11 rounded-xl bg-muted/60 flex items-center justify-center shrink-0">
                                <FileGlyph mime={fileForView.mimeType} name={fileForView.name} />
                            </div>
                            <div className="min-w-0">
                                <h1 className="font-semibold text-foreground truncate" title={fileForView.name}>{fileForView.name}</h1>
                                <p className="text-xs text-muted-foreground">{formatSize(fileForView.size)}</p>
                            </div>
                        </div>
                        <div className="flex gap-2 shrink-0">
                            {hasPreview && (
                                <a href={original} target="_blank" rel="noopener" className="inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-xl border border-border/60 text-sm font-medium hover:bg-muted/50">
                                    <Eye className="w-4 h-4" /> {t.open}
                                </a>
                            )}
                            <a href={dl} className="inline-flex items-center justify-center gap-2 h-10 px-5 rounded-xl bg-primary text-primary-foreground text-sm font-semibold hover:opacity-90">
                                <Download className="w-4 h-4" /> {t.download}
                            </a>
                        </div>
                    </div>
                    {hasPreview ? (
                        <div className="bg-muted/20"><FilePreview url={raw} mime={fileForView.mimeType} name={fileForView.name} /></div>
                    ) : (
                        <div className="py-16 flex flex-col items-center text-center text-muted-foreground gap-3">
                            <FileGlyph mime={fileForView.mimeType} name={fileForView.name} className="w-12 h-12" />
                            <p className="text-sm">{t.noPreview}</p>
                        </div>
                    )}
                </div>
                <div className="mt-3">{meta}</div>
            </PageShell>
        );
    }

    // Folder
    if (info?.type === 'folder' && folderView) {
        const total = folderView.folders.length + folderView.files.length;
        return (
            <PageShell header={header} footer={footer}>
                <div className="bg-background border border-border/60 rounded-2xl shadow-sm overflow-hidden">
                    <div className="p-5 border-b border-border/50">
                        <nav className="flex items-center flex-wrap gap-1 text-sm" aria-label="Breadcrumb">
                            {folderView.breadcrumbs.map((c, i) => (
                                <span key={c.id} className="inline-flex items-center gap-1 min-w-0">
                                    {i > 0 && <ChevronRight className="w-4 h-4 text-muted-foreground/60" />}
                                    <button
                                        onClick={() => setFolderId(c.id)}
                                        disabled={i === folderView.breadcrumbs.length - 1}
                                        className="truncate max-w-[14rem] font-medium text-muted-foreground hover:text-foreground disabled:text-foreground disabled:font-semibold"
                                    >
                                        {c.name}
                                    </button>
                                </span>
                            ))}
                        </nav>
                        <div className="mt-2 flex items-center justify-between gap-3">
                            <span className="text-xs text-muted-foreground">{total} {t.items}</span>
                            {meta}
                        </div>
                    </div>
                    {total === 0 ? (
                        <div className="py-16 text-center text-sm text-muted-foreground">{t.empty}</div>
                    ) : (
                        <ul className="divide-y divide-border/50">
                            {folderView.folders.map(f => (
                                <li key={f.id}>
                                    <button onClick={() => setFolderId(f.id)} className="w-full flex items-center gap-3 px-5 py-3 text-left hover:bg-muted/40">
                                        <Folder className="w-5 h-5 text-amber-500 shrink-0" />
                                        <span className="text-sm font-medium text-foreground truncate flex-1">{f.name}</span>
                                        <ChevronRight className="w-4 h-4 text-muted-foreground" />
                                    </button>
                                </li>
                            ))}
                            {folderView.files.map(f => (
                                <li key={f.id} className="flex items-center gap-3 px-5 py-3 hover:bg-muted/40">
                                    <button onClick={() => setOpenFile(f)} className="flex items-center gap-3 min-w-0 flex-1 text-left">
                                        <FileGlyph mime={f.mimeType} name={f.name} />
                                        <span className="text-sm text-foreground truncate">{f.name}</span>
                                    </button>
                                    <span className="text-xs text-muted-foreground tabular-nums shrink-0 hidden sm:inline">{formatSize(f.size)}</span>
                                    <a href={contentUrl(linkId, 'download', { fileId: f.id, token })} className="p-2 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground" title={t.download} aria-label={`${t.download} ${f.name}`}>
                                        <Download className="w-4 h-4" />
                                    </a>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            </PageShell>
        );
    }

    return <PageShell header={header} footer={footer}><div className="py-32 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div></PageShell>;
}
