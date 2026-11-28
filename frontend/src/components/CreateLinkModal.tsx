"use client";

import { useEffect, useMemo, useState } from "react";
import axios from "axios";
import { Lock, Clock, Copy, Check, Globe, Download, Link2, Code2, Trash2, Eye, Loader2, ExternalLink, AlertTriangle, Plus } from "lucide-react";
import { Modal } from "./ui/Modal";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";
import { cn } from "@/lib/utils";
import { previewKind } from "@/lib/share";

interface CreateLinkModalProps {
    isOpen: boolean;
    onClose: () => void;
    /** Id of the file or folder being shared. */
    fileId: string;
    targetType?: 'file' | 'folder';
    itemName?: string;
    mimeType?: string;
    /** Called after a link is created (URL of the share page). Optional. */
    onSuccess?: (linkUrl: string) => void;
}

type Mode = 'page' | 'direct' | 'embed';

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000";

const EXPIRY_PRESETS = [
    { label: '1 h', minutes: 60 },
    { label: '24 h', minutes: 1440 },
    { label: '7 días', minutes: 10080 },
    { label: '30 días', minutes: 43200 },
    { label: 'Nunca', minutes: 0 },
];

async function copyText(text: string) {
    try {
        if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; }
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.cssText = "position:fixed;left:-9999px;top:0";
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand("copy");
        ta.remove();
        return ok;
    } catch { return false; }
}

function CopyField({ label, value, mono = true, icon: Icon }: { label: string; value: string; mono?: boolean; icon?: any }) {
    const [copied, setCopied] = useState(false);
    const multiline = value.includes('\n') || value.length > 90;
    return (
        <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">{Icon && <Icon className="w-3.5 h-3.5" />}{label}</p>
            <div className="flex items-stretch gap-2">
                {multiline ? (
                    <textarea readOnly value={value} rows={3} onFocus={e => e.currentTarget.select()}
                        className={cn("flex-1 min-w-0 resize-none rounded-lg border border-border/60 bg-muted/30 px-3 py-2 text-xs text-foreground", mono && "font-mono")} />
                ) : (
                    <input readOnly value={value} onFocus={e => e.currentTarget.select()}
                        className={cn("flex-1 min-w-0 h-9 rounded-lg border border-border/60 bg-muted/30 px-3 text-xs text-foreground", mono && "font-mono")} />
                )}
                <button
                    type="button"
                    onClick={async () => { if (await copyText(value)) { setCopied(true); setTimeout(() => setCopied(false), 1600); } }}
                    className={cn("shrink-0 inline-flex items-center gap-1.5 px-3 rounded-lg text-xs font-medium border transition-colors",
                        copied ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700" : "border-border/60 hover:bg-muted")}
                >
                    {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copied ? 'Copiado' : 'Copiar'}
                </button>
            </div>
        </div>
    );
}

export function CreateLinkModal({ isOpen, onClose, fileId, targetType = 'file', itemName, mimeType, onSuccess }: CreateLinkModalProps) {
    const isFolder = targetType === 'folder';
    const [mode, setMode] = useState<Mode>('page');
    const [password, setPassword] = useState("");
    const [usePassword, setUsePassword] = useState(false);
    const [expiry, setExpiry] = useState(0);
    const [slug, setSlug] = useState("");
    const [creating, setCreating] = useState(false);
    const [error, setError] = useState("");
    const [existing, setExisting] = useState<any[]>([]);
    const [loadingExisting, setLoadingExisting] = useState(false);
    const [result, setResult] = useState<any | null>(null);
    const [view, setView] = useState<'list' | 'create'>('create');
    const [confirmRevoke, setConfirmRevoke] = useState<string | null>(null);

    const origin = typeof window !== "undefined" ? window.location.origin : "";
    const kind = previewKind(mimeType, itemName);

    const load = async () => {
        setLoadingExisting(true);
        try {
            const res = await axios.get(`${API}/api/links`, { withCredentials: true });
            const all = Array.isArray(res.data) ? res.data : [];
            const mine = all
                .filter((l: any) => (isFolder ? l.folderId === fileId && l.type === 'folder' : l.fileId === fileId))
                .sort((a: any, b: any) => +new Date(b.createdAt) - +new Date(a.createdAt));
            setExisting(mine);
            setView(mine.length ? 'list' : 'create');
        } catch {
            setExisting([]);
        } finally {
            setLoadingExisting(false);
        }
    };

    useEffect(() => {
        if (!isOpen) return;
        setMode('page'); setPassword(''); setUsePassword(false); setExpiry(0); setSlug('');
        setError(''); setResult(null); setConfirmRevoke(null);
        load();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen, fileId]);

    const urlsFor = (l: any) => {
        const share = `${origin}/s/${l.customSlug || l.id}`;
        const id = l.customSlug || l.id;
        return {
            share,
            embedPage: `${origin}/e/${id}`,
            raw: `${API}/api/links/${id}/raw`,
            download: `${API}/api/links/${id}/download`,
        };
    };

    const embedSnippet = (l: any) => {
        const u = urlsFor(l);
        const title = (itemName || 'Archivo').replace(/"/g, '&quot;');
        if (kind === 'image') return `<img src="${u.raw}" alt="${title}" loading="lazy" style="max-width:100%;height:auto" />`;
        if (kind === 'video') return `<video src="${u.raw}" controls playsinline preload="metadata" style="width:100%;max-width:960px"></video>`;
        if (kind === 'audio') return `<audio src="${u.raw}" controls preload="metadata"></audio>`;
        return `<iframe src="${u.embedPage}" title="${title}" width="100%" height="480" style="border:0;border-radius:12px" loading="lazy" allowfullscreen></iframe>`;
    };

    const create = async () => {
        setError('');
        if (usePassword && password.length < 4) { setError('La contraseña debe tener al menos 4 caracteres.'); return; }
        if (slug && !/^[a-zA-Z0-9_-]{1,50}$/.test(slug)) { setError('El alias solo puede tener letras, números, guiones y guiones bajos.'); return; }
        setCreating(true);
        try {
            const res = await axios.post(`${API}/api/links`, {
                ...(isFolder ? { folderId: fileId } : { fileId }),
                password: usePassword && mode !== 'embed' ? password : undefined,
                expiresInMinutes: expiry || undefined,
                directDownload: mode === 'direct',
                isEmbed: mode === 'embed',
                customSlug: slug || undefined,
            }, { withCredentials: true });
            setResult(res.data);
            setExisting(prev => [res.data, ...prev]);
            const share = urlsFor(res.data).share;
            copyText(share);
            onSuccess?.(share);
        } catch (err: any) {
            const s = err?.response?.status;
            setError(s === 409 ? 'Ese alias ya está en uso.' : s === 403 ? 'No tienes permiso para compartir.' : (err?.response?.data?.message || 'No se pudo crear el enlace.'));
        } finally {
            setCreating(false);
        }
    };

    const revoke = async (id: string) => {
        try {
            await axios.delete(`${API}/api/links/${id}`, { withCredentials: true });
            setExisting(prev => prev.filter(l => l.id !== id));
            if (result?.id === id) setResult(null);
        } catch (err: any) {
            setError(err?.response?.data?.message || 'No se pudo revocar el enlace.');
        } finally {
            setConfirmRevoke(null);
        }
    };

    const modes: { id: Mode; title: string; help: string; icon: any; hidden?: boolean }[] = [
        { id: 'page', title: 'Página para compartir', help: isFolder ? 'Navegar y descargar los archivos' : 'Vista previa y botón de descarga', icon: Eye },
        { id: 'direct', title: 'Descarga directa', help: 'Al abrir el enlace empieza la descarga', icon: Download, hidden: isFolder },
        { id: 'embed', title: 'Insertar (embed)', help: 'Para incrustar en webs, foros o documentos', icon: Code2, hidden: isFolder },
    ];

    const badges = (l: any) => (
        <div className="flex flex-wrap gap-1.5 mt-1">
            {l.isEmbed && <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-700 text-[10px] font-medium">Embed</span>}
            {l.directDownload && <span className="px-1.5 py-0.5 rounded bg-violet-500/10 text-violet-700 text-[10px] font-medium">Descarga directa</span>}
            {l.isPasswordProtected && <span className="px-1.5 py-0.5 rounded bg-primary/10 text-primary text-[10px] font-medium inline-flex items-center gap-1"><Lock className="w-2.5 h-2.5" />Contraseña</span>}
            {l.expiresAt && (
                <span className={cn("px-1.5 py-0.5 rounded text-[10px] font-medium inline-flex items-center gap-1",
                    new Date(l.expiresAt) < new Date() ? "bg-red-500/10 text-red-700" : "bg-blue-500/10 text-blue-700")}>
                    <Clock className="w-2.5 h-2.5" />
                    {new Date(l.expiresAt) < new Date() ? 'Caducado' : `Hasta ${new Date(l.expiresAt).toLocaleDateString()}`}
                </span>
            )}
            <span className="px-1.5 py-0.5 rounded bg-muted text-muted-foreground text-[10px] font-medium">{l.views ?? 0} visitas</span>
        </div>
    );

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            title={isFolder ? 'Compartir carpeta' : 'Compartir archivo'}
            description={itemName}
            width="max-w-xl"
        >
            {error && (
                <div className="mb-4 flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/5 px-3 py-2 text-sm text-red-700" role="alert">
                    <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" /> {error}
                </div>
            )}

            {result ? (
                // ---------------- Created ----------------
                <div className="space-y-4">
                    <div className="flex items-center gap-2 text-sm font-medium text-emerald-700">
                        <Check className="w-4 h-4" /> Enlace creado y copiado al portapapeles
                    </div>
                    <CopyField label="Enlace para compartir" value={urlsFor(result).share} icon={Link2} />
                    {result.isEmbed && (
                        <>
                            <CopyField label="Código para insertar" value={embedSnippet(result)} icon={Code2} />
                            <CopyField label="URL directa del archivo (para <img>, <video>, reproductores…)" value={urlsFor(result).raw} icon={Globe} />
                        </>
                    )}
                    {!isFolder && !result.isPasswordProtected && (
                        <CopyField label="URL de descarga directa" value={urlsFor(result).download} icon={Download} />
                    )}
                    <div className="flex flex-col-reverse sm:flex-row sm:justify-between gap-2 pt-2">
                        <Button variant="ghost" className="rounded-lg" onClick={() => { setResult(null); setView('list'); }}>Ver todos los enlaces</Button>
                        <div className="flex gap-2">
                            <a href={urlsFor(result).share} target="_blank" rel="noopener" className="inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-lg border border-border/60 text-sm font-medium hover:bg-muted">
                                <ExternalLink className="w-4 h-4" /> Abrir
                            </a>
                            <Button className="rounded-lg" onClick={onClose}>Listo</Button>
                        </div>
                    </div>
                </div>
            ) : view === 'list' && existing.length > 0 ? (
                // ---------------- Existing links ----------------
                <div className="space-y-3">
                    <ul className="space-y-2">
                        {existing.map(l => (
                            <li key={l.id} className="rounded-xl border border-border/60 p-3">
                                <div className="flex items-start gap-3">
                                    <div className="min-w-0 flex-1">
                                        <p className="text-sm font-medium text-foreground truncate font-mono">/{l.customSlug || l.id}</p>
                                        {badges(l)}
                                    </div>
                                    {confirmRevoke === l.id ? (
                                        <div className="flex items-center gap-1.5 shrink-0">
                                            <button onClick={() => revoke(l.id)} className="h-8 px-2.5 rounded-lg bg-red-600 text-white text-xs font-medium">Revocar</button>
                                            <button onClick={() => setConfirmRevoke(null)} className="h-8 px-2.5 rounded-lg border border-border/60 text-xs">No</button>
                                        </div>
                                    ) : (
                                        <div className="flex items-center gap-1 shrink-0">
                                            <button onClick={() => { setResult(l); }} className="h-8 px-2.5 rounded-lg border border-border/60 text-xs font-medium hover:bg-muted" title="Ver URLs y código">
                                                Enlaces
                                            </button>
                                            <button onClick={() => copyText(urlsFor(l).share)} className="p-2 rounded-lg hover:bg-muted text-muted-foreground" title="Copiar enlace" aria-label="Copiar enlace">
                                                <Copy className="w-4 h-4" />
                                            </button>
                                            <button onClick={() => setConfirmRevoke(l.id)} className="p-2 rounded-lg hover:bg-red-500/10 text-muted-foreground hover:text-red-600" title="Revocar" aria-label="Revocar enlace">
                                                <Trash2 className="w-4 h-4" />
                                            </button>
                                        </div>
                                    )}
                                </div>
                            </li>
                        ))}
                    </ul>
                    <Button variant="outline" className="w-full rounded-lg" onClick={() => setView('create')}>
                        <Plus className="w-4 h-4 mr-1.5" /> Crear otro enlace
                    </Button>
                </div>
            ) : loadingExisting ? (
                <div className="py-12 flex justify-center"><Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /></div>
            ) : (
                // ---------------- Create ----------------
                <div className="space-y-5">
                    {modes.filter(m => !m.hidden).length > 1 && (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2" role="radiogroup" aria-label="Tipo de enlace">
                            {modes.filter(m => !m.hidden).map(m => (
                                <button
                                    key={m.id}
                                    type="button"
                                    role="radio"
                                    aria-checked={mode === m.id}
                                    onClick={() => setMode(m.id)}
                                    className={cn("text-left rounded-xl border p-3 transition-colors",
                                        mode === m.id ? "border-primary bg-primary/5 ring-1 ring-primary/30" : "border-border/60 hover:bg-muted/40")}
                                >
                                    <m.icon className={cn("w-4 h-4 mb-2", mode === m.id ? "text-primary" : "text-muted-foreground")} />
                                    <p className="text-sm font-medium text-foreground">{m.title}</p>
                                    <p className="text-[11px] text-muted-foreground leading-snug mt-0.5">{m.help}</p>
                                </button>
                            ))}
                        </div>
                    )}

                    <div className="space-y-2">
                        <p className="text-xs font-medium text-muted-foreground flex items-center gap-1.5"><Clock className="w-3.5 h-3.5" /> Caducidad</p>
                        <div className="flex flex-wrap gap-1.5">
                            {EXPIRY_PRESETS.map(p => (
                                <button key={p.minutes} type="button" onClick={() => setExpiry(p.minutes)}
                                    className={cn("h-8 px-3 rounded-lg border text-xs font-medium transition-colors",
                                        expiry === p.minutes ? "bg-primary text-primary-foreground border-primary" : "border-border/60 text-muted-foreground hover:bg-muted")}>
                                    {p.label}
                                </button>
                            ))}
                        </div>
                    </div>

                    {mode !== 'embed' && (
                        <div className="space-y-2">
                            <label className="flex items-center gap-2 text-sm font-medium text-foreground cursor-pointer select-none">
                                <input type="checkbox" checked={usePassword} onChange={e => setUsePassword(e.target.checked)} className="w-4 h-4 accent-[var(--primary)]" />
                                <Lock className="w-3.5 h-3.5 text-muted-foreground" /> Proteger con contraseña
                            </label>
                            {usePassword && (
                                <Input type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder="Mínimo 4 caracteres" autoComplete="new-password" className="rounded-lg" />
                            )}
                        </div>
                    )}
                    {mode === 'embed' && (
                        <p className="text-xs text-muted-foreground rounded-lg bg-muted/40 px-3 py-2">
                            Los enlaces para insertar son públicos (sin contraseña) para que se vean en cualquier web. Puedes ponerles caducidad.
                        </p>
                    )}

                    <div className="space-y-2">
                        <p className="text-xs font-medium text-muted-foreground">Alias personalizado <span className="font-normal">(opcional)</span></p>
                        <div className="flex items-center rounded-lg border border-border/60 overflow-hidden focus-within:ring-2 focus-within:ring-primary/30">
                            <span className="px-3 text-xs text-muted-foreground bg-muted/40 h-9 flex items-center border-r border-border/60 whitespace-nowrap">{origin.replace(/^https?:\/\//, '')}/s/</span>
                            <input value={slug} onChange={e => setSlug(e.target.value.replace(/\s/g, '-'))} placeholder="mi-archivo" maxLength={50}
                                className="flex-1 min-w-0 h-9 px-3 text-sm bg-transparent outline-none" />
                        </div>
                    </div>

                    <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2 border-t border-border/50">
                        {existing.length > 0 && <Button variant="ghost" className="rounded-lg" onClick={() => setView('list')}>Enlaces existentes ({existing.length})</Button>}
                        <Button className="rounded-lg px-6" onClick={create} disabled={creating} isLoading={creating}>
                            Crear enlace
                        </Button>
                    </div>
                </div>
            )}
        </Modal>
    );
}
