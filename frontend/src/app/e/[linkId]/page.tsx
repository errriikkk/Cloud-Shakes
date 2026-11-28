"use client";

// Chrome-less viewer meant to be placed in an <iframe> on third-party sites.
import { use, useEffect, useState } from "react";
import axios from "axios";
import { Download, Lock, Loader2, AlertTriangle } from "lucide-react";
import { FileGlyph, FilePreview } from "@/components/SharePreview";
import { VideoPlayer } from "@/components/media/VideoPlayer";
import { ImageViewer } from "@/components/media/ImageViewer";
import { AudioPlayer } from "@/components/media/AudioPlayer";
import { getWithRetry, API_BASE, PublicLinkInfo, contentUrl, formatSize, loadToken, previewKind } from "@/lib/share";

export default function EmbedPage({ params }: { params: Promise<{ linkId: string }> }) {
    const { linkId } = use(params);
    const [info, setInfo] = useState<PublicLinkInfo | null>(null);
    const [status, setStatus] = useState<'loading' | 'ok' | 'locked' | 'error'>('loading');
    const [token, setToken] = useState<string | null>(null);

    useEffect(() => {
        getWithRetry(`${API_BASE}/api/links/${linkId}`)
            .then(res => {
                const meta: PublicLinkInfo = res.data;
                setInfo(meta);
                if (meta.type !== 'file') { setStatus('error'); return; }
                if (meta.isPasswordProtected) {
                    const saved = new URLSearchParams(window.location.search).get('t') || loadToken(linkId);
                    if (saved) { setToken(saved); setStatus('ok'); } else setStatus('locked');
                } else setStatus('ok');
            })
            .catch(() => setStatus('error'));
    }, [linkId]);

    const shareUrl = typeof window !== 'undefined' ? `${window.location.origin}/s/${linkId}` : `/s/${linkId}`;

    if (status === 'loading') {
        return <div className="fixed inset-0 flex items-center justify-center bg-background"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>;
    }
    if (status === 'error' || !info) {
        return (
            <div className="fixed inset-0 flex flex-col items-center justify-center gap-2 bg-background text-muted-foreground text-sm">
                <AlertTriangle className="w-6 h-6" /> Contenido no disponible
            </div>
        );
    }
    if (status === 'locked') {
        return (
            <a href={shareUrl} target="_blank" rel="noopener" className="fixed inset-0 flex flex-col items-center justify-center gap-3 bg-background text-foreground hover:bg-muted/40">
                <Lock className="w-7 h-7 text-primary" />
                <span className="text-sm font-medium">{info.fileName}</span>
                <span className="text-xs text-muted-foreground">Protegido con contraseña · abrir para ver</span>
            </a>
        );
    }

    const raw = contentUrl(linkId, 'raw', { token });
    const kind = previewKind(info.mimeType, info.fileName);

    if (kind === 'none') {
        return (
            <div className="fixed inset-0 flex items-center justify-center bg-background p-4">
                <div className="flex items-center gap-4 w-full max-w-md border border-border/60 rounded-xl p-4">
                    <FileGlyph mime={info.mimeType} name={info.fileName} className="w-8 h-8" />
                    <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium truncate">{info.fileName}</p>
                        <p className="text-xs text-muted-foreground">{formatSize(info.size)}</p>
                    </div>
                    <a href={contentUrl(linkId, 'download', { token })} className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-primary text-primary-foreground text-sm font-medium">
                        <Download className="w-4 h-4" /> Descargar
                    </a>
                </div>
            </div>
        );
    }

    if (kind === 'image') {
        return (
            <div className="fixed inset-0">
                <ImageViewer src={raw} alt={info.fileName} compact />
                <a href={shareUrl} target="_blank" rel="noopener" className="absolute top-3 right-3 px-2.5 py-1 rounded-full bg-black/55 backdrop-blur text-white text-[11px] font-medium ring-1 ring-white/10 hover:bg-black/70">
                    Abrir ↗
                </a>
            </div>
        );
    }
    if (kind === 'video') {
        return <div className="fixed inset-0 bg-black"><VideoPlayer src={raw} title={info.fileName} fill /></div>;
    }
    if (kind === 'audio') {
        return (
            <div className="fixed inset-0 flex items-center p-3 bg-neutral-950">
                <AudioPlayer src={raw} title={info.fileName} subtitle={formatSize(info.size)} />
            </div>
        );
    }
    if (kind === 'pdf') {
        return <iframe src={raw} title={info.fileName} className="fixed inset-0 w-full h-full border-0" />;
    }
    return (
        <div className="fixed inset-0 overflow-auto bg-background">
            <FilePreview url={raw} mime={info.mimeType} name={info.fileName} />
        </div>
    );
}
