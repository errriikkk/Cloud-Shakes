"use client";

import { useEffect, useState } from "react";
import { FileText, Image as ImageIcon, Video, Music, Loader2, FileArchive, File as FileIcon } from "lucide-react";
import { previewKind } from "@/lib/share";

export function PageShell({ header, footer, children }: { header: React.ReactNode; footer: React.ReactNode; children: React.ReactNode }) {
    return (
        <div className="min-h-screen flex flex-col bg-muted/20">
            {header}
            <main className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6">{children}</main>
            {footer}
        </div>
    );
}

export function FileGlyph({ mime, name, className = "w-5 h-5" }: { mime?: string; name?: string; className?: string }) {
    const k = previewKind(mime, name);
    if (k === 'image') return <ImageIcon className={`${className} text-sky-500`} />;
    if (k === 'video') return <Video className={`${className} text-violet-500`} />;
    if (k === 'audio') return <Music className={`${className} text-pink-500`} />;
    if (k === 'pdf') return <FileText className={`${className} text-red-500`} />;
    if (k === 'text') return <FileText className={`${className} text-slate-500`} />;
    if (/zip|rar|7z|tar|gzip/.test(mime || '')) return <FileArchive className={`${className} text-amber-500`} />;
    return <FileIcon className={`${className} text-muted-foreground`} />;
}

function TextPreview({ url }: { url: string }) {
    const [text, setText] = useState<string | null>(null);
    useEffect(() => {
        let alive = true;
        fetch(url, { headers: { Range: 'bytes=0-262143' } })
            .then(r => r.text())
            .then(t => alive && setText(t))
            .catch(() => alive && setText(''));
        return () => { alive = false; };
    }, [url]);
    if (text === null) return <div className="h-64 flex items-center justify-center"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>;
    return <pre className="text-xs leading-relaxed font-mono whitespace-pre-wrap break-words p-5 max-h-[70vh] overflow-auto bg-muted/30">{text}</pre>;
}

export function FilePreview({ url, mime, name }: { url: string; mime?: string; name?: string }) {
    const kind = previewKind(mime, name);
    const [failed, setFailed] = useState(false);
    if (failed || kind === 'none') return null;
    switch (kind) {
        case 'image':
            return <img src={url} alt={name} onError={() => setFailed(true)} className="max-h-[70vh] w-auto max-w-full mx-auto object-contain" />;
        case 'video':
            return <video src={url} controls playsInline preload="metadata" onError={() => setFailed(true)} className="w-full max-h-[70vh] bg-black" />;
        case 'audio':
            return <div className="p-6"><audio src={url} controls preload="metadata" className="w-full" onError={() => setFailed(true)} /></div>;
        case 'pdf':
            return <iframe src={url} title={name} className="w-full h-[75vh] bg-muted/30" />;
        case 'text':
            return <TextPreview url={url} />;
    }
}

