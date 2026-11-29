"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import axios from "axios";
import { Folder, RotateCcw, Trash2, Star, Loader2, Clock, Inbox, AlertTriangle } from "lucide-react";
import { FileGlyph } from "@/components/SharePreview";
import { ConfirmModal } from "@/components/ConfirmModal";
import { formatSize } from "@/lib/share";
import { cn } from "@/lib/utils";

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000";

export type CollectionView = "recent" | "starred" | "trash";

interface Item {
    id: string;
    type: "file" | "folder";
    name: string;
    mimeType?: string;
    size?: string;
    date: string;
    location?: { id: string; name: string } | null;
    expiresAt?: string | null;
    files?: number;
}

const rel = (iso: string) => {
    const d = (Date.now() - new Date(iso).getTime()) / 1000;
    const rtf = new Intl.RelativeTimeFormat("es", { numeric: "auto" });
    if (d < 60) return "ahora";
    if (d < 3600) return rtf.format(-Math.round(d / 60), "minute");
    if (d < 86400) return rtf.format(-Math.round(d / 3600), "hour");
    if (d < 86400 * 30) return rtf.format(-Math.round(d / 86400), "day");
    return new Date(iso).toLocaleDateString("es", { day: "numeric", month: "short", year: "numeric" });
};
const daysLeft = (iso?: string | null) => (iso ? Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 86400000)) : null);

const EMPTY: Record<CollectionView, { title: string; text: string; icon: any }> = {
    recent: { title: "Nada reciente", text: "Los archivos que subas aparecerán aquí.", icon: Clock },
    starred: { title: "Sin favoritos", text: "Marca archivos o carpetas con la estrella para tenerlos a mano.", icon: Star },
    trash: { title: "La papelera está vacía", text: "Lo que elimines se guarda aquí durante 30 días antes de borrarse.", icon: Inbox },
};

export function DriveCollection({ view, onOpenFile }: { view: CollectionView; onOpenFile?: (id: string, folderId?: string | null) => void }) {
    const [items, setItems] = useState<Item[] | null>(null);
    const [meta, setMeta] = useState<{ retentionDays: number; totalSize: string } | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    const [confirm, setConfirm] = useState<{ kind: "item" | "all"; item?: Item } | null>(null);
    const [error, setError] = useState("");

    const load = useCallback(async () => {
        setError("");
        try {
            if (view === "trash") {
                const { data } = await axios.get(`${API}/api/drive/trash`, { withCredentials: true });
                setMeta({ retentionDays: data.retentionDays, totalSize: data.totalSize });
                setItems([
                    ...data.folders.map((f: any) => ({ id: f.id, type: "folder", name: f.name, date: f.deletedAt, expiresAt: f.expiresAt, files: f.files, size: f.size })),
                    ...data.files.map((f: any) => ({ id: f.id, type: "file", name: f.originalName, mimeType: f.mimeType, size: f.size, date: f.deletedAt, expiresAt: f.expiresAt })),
                ].sort((a, b) => +new Date(b.date) - +new Date(a.date)));
            } else {
                const { data } = await axios.get(`${API}/api/drive/collection`, { params: { view }, withCredentials: true });
                setItems([
                    ...data.folders.map((f: any) => ({ id: f.id, type: "folder", name: f.name, date: f.createdAt })),
                    ...data.files.map((f: any) => ({ id: f.id, type: "file", name: f.originalName, mimeType: f.mimeType, size: f.size, date: f.createdAt, location: f.folder })),
                ]);
            }
        } catch (e: any) {
            setItems([]);
            setError(e?.response?.data?.message || "No se pudo cargar");
        }
    }, [view]);

    useEffect(() => { setItems(null); load(); }, [load]);
    useEffect(() => {
        const h = () => load();
        window.addEventListener("uploadComplete", h);
        return () => window.removeEventListener("uploadComplete", h);
    }, [load]);

    const act = async (key: string, fn: () => Promise<any>) => {
        setBusy(key);
        try { await fn(); await load(); window.dispatchEvent(new Event("folderUpdate")); }
        catch (e: any) { setError(e?.response?.data?.message || "La operación ha fallado"); }
        finally { setBusy(null); }
    };

    const restore = (it: Item) => act(`r:${it.id}`, () => axios.post(`${API}/api/drive/trash/restore`, { type: it.type, id: it.id }, { withCredentials: true }));
    const purge = (it: Item) => act(`d:${it.id}`, () => axios.delete(`${API}/api/drive/trash/item`, { data: { type: it.type, id: it.id }, withCredentials: true }));
    const emptyAll = () => act("all", () => axios.delete(`${API}/api/drive/trash`, { withCredentials: true }));
    const unstar = (it: Item) => act(`s:${it.id}`, () => axios.post(`${API}/api/drive/star`, { type: it.type, id: it.id, starred: false }, { withCredentials: true }));

    if (items === null) {
        return <div className="py-24 flex justify-center"><Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /></div>;
    }

    const empty = EMPTY[view];

    return (
        <div className="space-y-4">
            {view === "trash" && items.length > 0 && (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-border bg-muted/40 px-4 py-3">
                    <p className="text-sm text-muted-foreground">
                        Los elementos se eliminan definitivamente a los <span className="text-foreground font-medium">{meta?.retentionDays ?? 30} días</span>.
                        {meta && <> Ocupan <span className="text-foreground font-medium">{formatSize(meta.totalSize)}</span> de tu cuota.</>}
                    </p>
                    <button onClick={() => setConfirm({ kind: "all" })} disabled={busy === "all"}
                        className="shrink-0 h-8 px-3 rounded-md text-[13px] font-medium text-red-600 dark:text-red-400 hover:bg-red-500/10 disabled:opacity-50">
                        Vaciar papelera
                    </button>
                </div>
            )}

            {error && <div className="flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/5 px-4 py-2.5 text-sm text-red-700 dark:text-red-400"><AlertTriangle className="w-4 h-4" />{error}</div>}

            {items.length === 0 ? (
                <div className="py-20 text-center">
                    <div className="w-12 h-12 rounded-xl bg-muted flex items-center justify-center mx-auto"><empty.icon className="w-5 h-5 text-muted-foreground" /></div>
                    <p className="mt-4 font-medium text-foreground">{empty.title}</p>
                    <p className="mt-1 text-sm text-muted-foreground">{empty.text}</p>
                </div>
            ) : (
                <ul className="rounded-xl border border-border bg-background divide-y divide-border/70 overflow-hidden">
                    {items.map(it => {
                        const left = daysLeft(it.expiresAt);
                        const open = () => {
                            if (view === "trash") return;
                            if (it.type === "folder") window.location.href = `/dashboard/files?folder=${it.id}`;
                            else onOpenFile?.(it.id, it.location?.id ?? null);
                        };
                        return (
                            <li key={`${it.type}:${it.id}`} className={cn("group flex items-center gap-3 px-4 h-14", view !== "trash" && "cursor-pointer hover:bg-muted/40")} onClick={open}>
                                <div className="w-8 h-8 rounded-lg bg-muted/60 flex items-center justify-center shrink-0">
                                    {it.type === "folder" ? <Folder className="w-[18px] h-[18px] text-amber-500 fill-amber-500/20" /> : <FileGlyph mime={it.mimeType} name={it.name} className="w-[18px] h-[18px]" />}
                                </div>
                                <div className="min-w-0 flex-1">
                                    <p className="text-sm font-medium text-foreground truncate" title={it.name}>{it.name}</p>
                                    <p className="text-[11px] text-muted-foreground truncate">
                                        {view === "trash"
                                            ? <>Eliminado {rel(it.date)}{it.type === "folder" && it.files !== undefined ? ` · ${it.files} archivos` : ""}{left !== null && <span className={cn(left <= 3 && "text-red-600 dark:text-red-400")}> · se borra en {left} {left === 1 ? "día" : "días"}</span>}</>
                                            : <>{it.location ? <Link href={`/dashboard/files?folder=${it.location.id}`} onClick={e => e.stopPropagation()} className="hover:underline">{it.location.name}</Link> : "Mi unidad"} · {rel(it.date)}</>}
                                    </p>
                                </div>
                                {it.size !== undefined && <span className="hidden sm:block text-xs text-muted-foreground tabular-nums w-20 text-right">{formatSize(it.size)}</span>}
                                <div className="flex items-center gap-1 shrink-0" onClick={e => e.stopPropagation()}>
                                    {view === "trash" ? (
                                        <>
                                            <button onClick={() => restore(it)} disabled={!!busy}
                                                className="h-8 px-2.5 rounded-md inline-flex items-center gap-1.5 text-[13px] font-medium text-foreground hover:bg-muted disabled:opacity-50">
                                                {busy === `r:${it.id}` ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />} Restaurar
                                            </button>
                                            <button onClick={() => setConfirm({ kind: "item", item: it })} disabled={!!busy}
                                                className="p-2 rounded-md text-muted-foreground hover:text-red-600 hover:bg-red-500/10 disabled:opacity-50" title="Eliminar definitivamente" aria-label="Eliminar definitivamente">
                                                <Trash2 className="w-4 h-4" />
                                            </button>
                                        </>
                                    ) : view === "starred" ? (
                                        <button onClick={() => unstar(it)} className="p-2 rounded-md text-amber-500 hover:bg-muted" title="Quitar de favoritos" aria-label="Quitar de favoritos">
                                            <Star className="w-4 h-4 fill-current" />
                                        </button>
                                    ) : null}
                                </div>
                            </li>
                        );
                    })}
                </ul>
            )}

            <ConfirmModal
                isOpen={!!confirm}
                onClose={() => setConfirm(null)}
                onConfirm={() => { const c = confirm; setConfirm(null); if (c?.kind === "all") emptyAll(); else if (c?.item) purge(c.item); }}
                type="danger"
                title={confirm?.kind === "all" ? "¿Vaciar la papelera?" : `¿Eliminar “${confirm?.item?.name}” definitivamente?`}
                message={confirm?.kind === "all"
                    ? "Todos los elementos de la papelera se borrarán para siempre. Esta acción no se puede deshacer."
                    : "Se borrará para siempre y no se podrá recuperar."}
                confirmText="Eliminar para siempre"
            />
        </div>
    );
}
