"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import axios from "axios";
import {
    Link2, Trash2, Copy, Check, Lock, Unlock, Clock, Eye, ExternalLink, Search, Folder,
    Code2, Download, MoreHorizontal, Activity, ShieldCheck, TimerOff, Loader2, Link as LinkIcon,
} from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { ConfirmModal } from "@/components/ConfirmModal";
import { FileGlyph } from "@/components/SharePreview";
import { cn } from "@/lib/utils";
import { formatSize } from "@/lib/share";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { usePermission } from "@/hooks/usePermission";

interface LinkItem {
    id: string;
    customSlug?: string | null;
    type: 'file' | 'folder' | 'document';
    fileId: string | null;
    folderId: string | null;
    views: number;
    isExpired: boolean;
    isPasswordProtected: boolean;
    directDownload: boolean;
    isEmbed: boolean;
    expiresAt: string | null;
    createdAt: string;
    file: { originalName: string; mimeType: string; size: string | number } | null;
    folder?: { id: string; name: string } | null;
}

type Filter = 'all' | 'active' | 'expired' | 'protected' | 'embed' | 'folders';

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000";

const EXPIRY_PRESETS = [
    { label: '1 hora', minutes: 60 },
    { label: '24 horas', minutes: 1440 },
    { label: '7 días', minutes: 10080 },
    { label: '30 días', minutes: 43200 },
    { label: 'Sin caducidad', minutes: null as number | null },
];

function relTime(iso: string) {
    const d = (Date.now() - new Date(iso).getTime()) / 1000;
    const rtf = new Intl.RelativeTimeFormat('es', { numeric: 'auto' });
    if (Math.abs(d) < 60) return 'ahora';
    if (Math.abs(d) < 3600) return rtf.format(-Math.round(d / 60), 'minute');
    if (Math.abs(d) < 86400) return rtf.format(-Math.round(d / 3600), 'hour');
    if (Math.abs(d) < 86400 * 30) return rtf.format(-Math.round(d / 86400), 'day');
    return new Date(iso).toLocaleDateString('es', { day: 'numeric', month: 'short', year: 'numeric' });
}

function untilText(iso: string) {
    const d = (new Date(iso).getTime() - Date.now()) / 1000;
    if (d <= 0) return 'Caducado';
    const rtf = new Intl.RelativeTimeFormat('es', { numeric: 'auto' });
    if (d < 3600) return `Caduca ${rtf.format(Math.round(d / 60), 'minute')}`;
    if (d < 86400) return `Caduca ${rtf.format(Math.round(d / 3600), 'hour')}`;
    return `Caduca ${rtf.format(Math.round(d / 86400), 'day')}`;
}

async function copyText(text: string) {
    try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}

function Stat({ icon: Icon, label, value, tone }: { icon: any; label: string; value: number | string; tone: string }) {
    return (
        <div className="rounded-xl border border-border/60 bg-background p-4 flex items-center gap-3">
            <div className={cn("w-10 h-10 rounded-lg flex items-center justify-center shrink-0", tone)}><Icon className="w-5 h-5" /></div>
            <div className="min-w-0">
                <p className="text-xl font-semibold text-foreground tabular-nums leading-tight">{value}</p>
                <p className="text-xs text-muted-foreground truncate">{label}</p>
            </div>
        </div>
    );
}

function LinksPageContent() {
    useDocumentTitle('Enlaces compartidos');
    const { hasPermission } = usePermission();
    const canManage = hasPermission('share_files') || hasPermission('delete_links');

    const [links, setLinks] = useState<LinkItem[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [query, setQuery] = useState('');
    const [filter, setFilter] = useState<Filter>('all');
    const [copied, setCopied] = useState<string | null>(null);
    const [menu, setMenu] = useState<string | null>(null);
    const [toDelete, setToDelete] = useState<LinkItem | null>(null);
    const [deleting, setDeleting] = useState(false);
    const [pwLink, setPwLink] = useState<LinkItem | null>(null);
    const [pw, setPw] = useState('');
    const [expLink, setExpLink] = useState<LinkItem | null>(null);
    const [saving, setSaving] = useState(false);

    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const slugOf = (l: LinkItem) => l.customSlug || l.id;
    const shareUrl = (l: LinkItem) => `${origin}/s/${slugOf(l)}`;
    const nameOf = (l: LinkItem) => l.file?.originalName || l.folder?.name || 'Documento';

    const load = async () => {
        try {
            const res = await axios.get(`${API}/api/links`, { withCredentials: true });
            setLinks(Array.isArray(res.data) ? res.data : []);
            setError('');
        } catch (e: any) {
            setError(e?.response?.data?.message || 'No se pudieron cargar los enlaces');
        } finally {
            setLoading(false);
        }
    };
    useEffect(() => { load(); }, []);

    useEffect(() => {
        if (!menu) return;
        const close = () => setMenu(null);
        window.addEventListener('click', close);
        return () => window.removeEventListener('click', close);
    }, [menu]);

    const stats = useMemo(() => ({
        active: links.filter(l => !l.isExpired).length,
        views: links.reduce((a, l) => a + (l.views || 0), 0),
        protected: links.filter(l => l.isPasswordProtected).length,
        expired: links.filter(l => l.isExpired).length,
    }), [links]);

    const visible = useMemo(() => {
        const q = query.trim().toLowerCase();
        return links
            .filter(l => {
                switch (filter) {
                    case 'active': return !l.isExpired;
                    case 'expired': return l.isExpired;
                    case 'protected': return l.isPasswordProtected;
                    case 'embed': return l.isEmbed;
                    case 'folders': return l.type === 'folder';
                    default: return true;
                }
            })
            .filter(l => !q || nameOf(l).toLowerCase().includes(q) || slugOf(l).toLowerCase().includes(q))
            .sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt));
    }, [links, filter, query]);

    const doCopy = async (l: LinkItem, url = shareUrl(l), key = l.id) => {
        if (await copyText(url)) { setCopied(key); setTimeout(() => setCopied(null), 1500); }
    };

    const update = async (l: LinkItem, body: any) => {
        setSaving(true);
        try {
            const res = await axios.put(`${API}/api/links/${l.id}`, body, { withCredentials: true });
            setLinks(prev => prev.map(x => x.id === l.id ? {
                ...x, ...res.data,
                isExpired: res.data.expiresAt ? new Date(res.data.expiresAt) < new Date() : false,
                file: x.file, folder: x.folder,
            } : x));
            return true;
        } catch (e: any) {
            setError(e?.response?.data?.message || 'No se pudo guardar el cambio');
            return false;
        } finally {
            setSaving(false);
        }
    };

    const remove = async () => {
        if (!toDelete) return;
        setDeleting(true);
        try {
            await axios.delete(`${API}/api/links/${toDelete.id}`, { withCredentials: true });
            setLinks(prev => prev.filter(l => l.id !== toDelete.id));
            setToDelete(null);
        } catch (e: any) {
            setError(e?.response?.data?.message || 'No se pudo revocar el enlace');
        } finally {
            setDeleting(false);
        }
    };

    const FILTERS: { id: Filter; label: string; count: number }[] = [
        { id: 'all', label: 'Todos', count: links.length },
        { id: 'active', label: 'Activos', count: stats.active },
        { id: 'expired', label: 'Caducados', count: stats.expired },
        { id: 'protected', label: 'Con contraseña', count: stats.protected },
        { id: 'embed', label: 'Embed', count: links.filter(l => l.isEmbed).length },
        { id: 'folders', label: 'Carpetas', count: links.filter(l => l.type === 'folder').length },
    ];

    return (
        <div className="space-y-6">
            <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center"><Link2 className="w-5 h-5" /></div>
                    <div>
                        <h1 className="text-2xl font-semibold tracking-tight text-foreground">Enlaces compartidos</h1>
                        <p className="text-sm text-muted-foreground">Gestiona quién puede ver tus archivos y durante cuánto tiempo.</p>
                    </div>
                </div>
                <div className="relative w-full sm:w-72">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                    <input
                        value={query}
                        onChange={e => setQuery(e.target.value)}
                        placeholder="Buscar por nombre o alias…"
                        className="w-full h-10 pl-9 pr-3 rounded-lg border border-border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
                    />
                </div>
            </header>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <Stat icon={LinkIcon} label="Enlaces activos" value={stats.active} tone="bg-primary/10 text-primary" />
                <Stat icon={Activity} label="Visitas totales" value={stats.views.toLocaleString('es')} tone="bg-emerald-500/10 text-emerald-600" />
                <Stat icon={ShieldCheck} label="Con contraseña" value={stats.protected} tone="bg-violet-500/10 text-violet-600" />
                <Stat icon={TimerOff} label="Caducados" value={stats.expired} tone="bg-amber-500/10 text-amber-600" />
            </div>

            <div className="flex gap-1.5 overflow-x-auto no-scrollbar -mx-1 px-1">
                {FILTERS.map(f => (
                    <button key={f.id} onClick={() => setFilter(f.id)}
                        className={cn("shrink-0 h-8 px-3 rounded-full text-[13px] font-medium border transition-colors",
                            filter === f.id ? "bg-foreground text-background border-foreground" : "border-border text-muted-foreground hover:text-foreground hover:bg-muted/50")}>
                        {f.label} <span className={cn("ml-1 tabular-nums", filter === f.id ? "opacity-70" : "opacity-60")}>{f.count}</span>
                    </button>
                ))}
            </div>

            {error && <div className="rounded-lg border border-red-500/30 bg-red-500/5 px-4 py-2.5 text-sm text-red-700" role="alert">{error}</div>}

            <div className="rounded-xl border border-border/70 bg-background overflow-hidden">
                {loading ? (
                    <div className="py-24 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>
                ) : visible.length === 0 ? (
                    <div className="py-20 text-center px-6">
                        <div className="w-14 h-14 rounded-2xl bg-muted flex items-center justify-center mx-auto"><Link2 className="w-6 h-6 text-muted-foreground" /></div>
                        <p className="mt-4 font-semibold text-foreground">{links.length ? 'Ningún enlace coincide' : 'Todavía no has compartido nada'}</p>
                        <p className="text-sm text-muted-foreground mt-1">{links.length ? 'Prueba con otro filtro o búsqueda.' : 'Desde Archivos, usa “Compartir” en cualquier archivo o carpeta.'}</p>
                    </div>
                ) : (
                    <ul className="divide-y divide-border/60">
                        {visible.map(l => (
                            <li key={l.id} className={cn("group flex items-center gap-3 sm:gap-4 px-4 py-3 hover:bg-muted/30 transition-colors", l.isExpired && "opacity-70")}>
                                <div className="w-10 h-10 rounded-lg bg-muted/60 flex items-center justify-center shrink-0">
                                    {l.type === 'folder' ? <Folder className="w-5 h-5 text-amber-500" /> : <FileGlyph mime={l.file?.mimeType} name={l.file?.originalName} />}
                                </div>

                                <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-2 min-w-0">
                                        <p className="text-sm font-medium text-foreground truncate" title={nameOf(l)}>{nameOf(l)}</p>
                                        {l.file?.size !== undefined && <span className="hidden sm:inline text-xs text-muted-foreground shrink-0">{formatSize(l.file.size)}</span>}
                                    </div>
                                    <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                                        <span className="font-mono text-[11px] text-muted-foreground">/s/{slugOf(l)}</span>
                                        {l.isPasswordProtected && <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-violet-500/10 text-violet-700 text-[10px] font-medium"><Lock className="w-2.5 h-2.5" />Contraseña</span>}
                                        {l.isEmbed && <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-700 text-[10px] font-medium"><Code2 className="w-2.5 h-2.5" />Embed</span>}
                                        {l.directDownload && <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-500/10 text-sky-700 text-[10px] font-medium"><Download className="w-2.5 h-2.5" />Directa</span>}
                                        {l.expiresAt && (
                                            <span className={cn("inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium",
                                                l.isExpired ? "bg-red-500/10 text-red-700" : "bg-amber-500/10 text-amber-700")}>
                                                <Clock className="w-2.5 h-2.5" />{untilText(l.expiresAt)}
                                            </span>
                                        )}
                                    </div>
                                </div>

                                <div className="hidden md:flex flex-col items-end text-xs text-muted-foreground w-28 shrink-0">
                                    <span className="inline-flex items-center gap-1 text-foreground/80 tabular-nums"><Eye className="w-3.5 h-3.5" />{l.views} {l.views === 1 ? 'visita' : 'visitas'}</span>
                                    <span className="mt-0.5">{relTime(l.createdAt)}</span>
                                </div>

                                <div className="flex items-center gap-0.5 shrink-0">
                                    <button onClick={() => doCopy(l)} className="h-8 px-2.5 rounded-lg inline-flex items-center gap-1.5 text-xs font-medium hover:bg-muted text-muted-foreground hover:text-foreground" title="Copiar enlace">
                                        {copied === l.id ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                                        <span className="hidden lg:inline">{copied === l.id ? 'Copiado' : 'Copiar'}</span>
                                    </button>
                                    <a href={shareUrl(l)} target="_blank" rel="noopener" className="p-2 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground" title="Abrir"><ExternalLink className="w-4 h-4" /></a>
                                    {canManage && (
                                        <div className="relative">
                                            <button onClick={(e) => { e.stopPropagation(); setMenu(menu === l.id ? null : l.id); }} className="p-2 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground" aria-label="Más acciones">
                                                <MoreHorizontal className="w-4 h-4" />
                                            </button>
                                            {menu === l.id && (
                                                <div className="absolute right-0 top-full mt-1 z-30 w-56 rounded-xl border border-border bg-background shadow-xl p-1.5" onClick={e => e.stopPropagation()}>
                                                    {l.type === 'file' && (
                                                        <button onClick={() => { doCopy(l, `${API}/api/links/${slugOf(l)}/raw`, `${l.id}-raw`); setMenu(null); }} className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm hover:bg-muted">
                                                            <Code2 className="w-4 h-4 text-muted-foreground" /> Copiar URL directa
                                                        </button>
                                                    )}
                                                    <button onClick={() => { setPwLink(l); setPw(''); setMenu(null); }} className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm hover:bg-muted">
                                                        {l.isPasswordProtected ? <Unlock className="w-4 h-4 text-muted-foreground" /> : <Lock className="w-4 h-4 text-muted-foreground" />}
                                                        {l.isPasswordProtected ? 'Cambiar o quitar contraseña' : 'Poner contraseña'}
                                                    </button>
                                                    <button onClick={() => { setExpLink(l); setMenu(null); }} className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm hover:bg-muted">
                                                        <Clock className="w-4 h-4 text-muted-foreground" /> Cambiar caducidad
                                                    </button>
                                                    <div className="h-px bg-border my-1" />
                                                    <button onClick={() => { setToDelete(l); setMenu(null); }} className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm text-red-600 hover:bg-red-500/10">
                                                        <Trash2 className="w-4 h-4" /> Revocar enlace
                                                    </button>
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </div>
                            </li>
                        ))}
                    </ul>
                )}
            </div>

            <ConfirmModal
                isOpen={!!toDelete}
                onClose={() => setToDelete(null)}
                onConfirm={remove}
                isLoading={deleting}
                type="danger"
                title="¿Revocar este enlace?"
                message={toDelete ? `“${nameOf(toDelete)}” dejará de estar accesible en /s/${slugOf(toDelete)}. El archivo no se borra.` : ''}
                confirmText="Revocar"
            />

            <Modal isOpen={!!pwLink} onClose={() => setPwLink(null)} title={pwLink?.isPasswordProtected ? 'Contraseña del enlace' : 'Proteger con contraseña'} description={pwLink ? nameOf(pwLink) : undefined}>
                <form onSubmit={async e => { e.preventDefault(); if (pwLink && pw.length >= 4 && await update(pwLink, { password: pw })) setPwLink(null); }} className="space-y-4">
                    <Input type="password" value={pw} onChange={e => setPw(e.target.value)} placeholder={pwLink?.isPasswordProtected ? 'Nueva contraseña' : 'Mínimo 4 caracteres'} autoFocus autoComplete="new-password" className="rounded-lg" />
                    <p className="text-xs text-muted-foreground">Quien ya haya abierto el enlace tendrá que volver a introducir la contraseña.</p>
                    <div className="flex flex-col-reverse sm:flex-row sm:justify-between gap-2">
                        {pwLink?.isPasswordProtected ? (
                            <Button type="button" variant="ghost" className="rounded-lg text-red-600 hover:bg-red-500/10" disabled={saving}
                                onClick={async () => { if (pwLink && await update(pwLink, { removePassword: true })) setPwLink(null); }}>
                                Quitar contraseña
                            </Button>
                        ) : <span />}
                        <Button type="submit" className="rounded-lg" disabled={pw.length < 4 || saving} isLoading={saving}>Guardar</Button>
                    </div>
                </form>
            </Modal>

            <Modal isOpen={!!expLink} onClose={() => setExpLink(null)} title="Caducidad del enlace" description={expLink ? nameOf(expLink) : undefined}>
                <div className="grid gap-2">
                    {EXPIRY_PRESETS.map(p => (
                        <button key={p.label} disabled={saving}
                            onClick={async () => { if (expLink && await update(expLink, { expiresInMinutes: p.minutes })) setExpLink(null); }}
                            className="flex items-center justify-between rounded-lg border border-border px-4 py-3 text-sm hover:bg-muted/50 disabled:opacity-50">
                            <span className="font-medium">{p.label}</span>
                            <span className="text-xs text-muted-foreground">{p.minutes ? `hasta el ${new Date(Date.now() + p.minutes * 60000).toLocaleString('es', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : 'siempre disponible'}</span>
                        </button>
                    ))}
                </div>
            </Modal>
        </div>
    );
}

export default function LinksPage() {
    return (
        <Suspense fallback={<div className="py-20 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>}>
            <LinksPageContent />
        </Suspense>
    );
}
