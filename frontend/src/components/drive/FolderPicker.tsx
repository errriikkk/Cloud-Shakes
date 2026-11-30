"use client";

import { useCallback, useEffect, useState } from "react";
import axios from "axios";
import { Folder, FolderPlus, ChevronRight, HardDrive, Loader2, Check } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { API_ENDPOINTS } from "@/lib/api";
import { cn } from "@/lib/utils";

type F = { id: string; name: string; parentId: string | null };

/**
 * Browse Drive folders and pick a destination. `allowNone` adds a "keep it out of Drive" option
 * (used by Documents, whose files can also live only in the Documents section).
 */
export function FolderPicker({ open, onClose, onPick, title = "Elegir carpeta", confirmLabel = "Guardar aquí", allowNone, noneLabel = "Solo en Documentos", currentId, disabledIds = [] }: {
    open: boolean; onClose: () => void; onPick: (folderId: string | null, path: F[]) => void | Promise<void>;
    title?: string; confirmLabel?: string; allowNone?: boolean; noneLabel?: string; currentId?: string | null; disabledIds?: string[];
}) {
    const [path, setPath] = useState<F[]>([]);
    const [items, setItems] = useState<F[] | null>(null);
    const [creating, setCreating] = useState(false);
    const [name, setName] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const here = path[path.length - 1] || null;

    const load = useCallback(async (parentId: string | null) => {
        setItems(null);
        try {
            const { data } = await axios.get(API_ENDPOINTS.FOLDERS.BASE, { params: parentId ? { parentId } : {}, withCredentials: true });
            setItems((Array.isArray(data) ? data : data?.folders || []).sort((a: F, b: F) => a.name.localeCompare(b.name)));
        } catch { setItems([]); setError("No se pudieron cargar las carpetas"); }
    }, []);

    useEffect(() => { if (open) { setPath([]); setError(""); setCreating(false); load(null); } }, [open, load]);

    const enter = (f: F) => { setPath(p => [...p, f]); load(f.id); };
    const jump = (i: number) => { const next = path.slice(0, i); setPath(next); load(next[next.length - 1]?.id || null); };

    const create = async () => {
        if (!name.trim()) return;
        try {
            const { data } = await axios.post(API_ENDPOINTS.FOLDERS.BASE, { name: name.trim(), parentId: here?.id || null }, { withCredentials: true });
            setName(""); setCreating(false);
            enter({ id: data.id, name: data.name, parentId: data.parentId });
        } catch (e: any) { setError(e.response?.data?.message || "No se pudo crear la carpeta"); }
    };

    const confirm = async (id: string | null) => {
        setBusy(true);
        try { await onPick(id, path); onClose(); }
        catch (e: any) { setError(e?.response?.data?.message || e?.message || "No se pudo guardar"); }
        finally { setBusy(false); }
    };

    return (
        <Modal isOpen={open} onClose={onClose} title={title} width="max-w-lg">
            <div className="space-y-3">
                <div className="flex items-center gap-1 text-sm flex-wrap">
                    <button onClick={() => jump(0)} className={cn("inline-flex items-center gap-1.5 px-2 py-1 rounded-md hover:bg-muted", !here && "font-medium")}><HardDrive className="w-4 h-4" />Mi unidad</button>
                    {path.map((f, i) => (
                        <span key={f.id} className="inline-flex items-center gap-1">
                            <ChevronRight className="w-3.5 h-3.5 text-muted-foreground" />
                            <button onClick={() => jump(i + 1)} className={cn("px-2 py-1 rounded-md hover:bg-muted truncate max-w-[10rem]", i === path.length - 1 && "font-medium")}>{f.name}</button>
                        </span>
                    ))}
                </div>
                <div className="h-72 overflow-y-auto rounded-xl border border-border divide-y divide-border/60">
                    {items === null ? <div className="h-full flex items-center justify-center"><Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /></div>
                        : items.length === 0 ? <p className="p-6 text-center text-sm text-muted-foreground">Esta carpeta no tiene subcarpetas.</p>
                            : items.map(f => {
                                const disabled = disabledIds.includes(f.id);
                                return (
                                    <button key={f.id} disabled={disabled} onClick={() => enter(f)} className="w-full flex items-center gap-3 px-3 py-2.5 text-left text-sm hover:bg-muted/60 disabled:opacity-40 disabled:cursor-not-allowed">
                                        <Folder className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" strokeWidth={1.75} />
                                        <span className="flex-1 truncate">{f.name}</span>
                                        {currentId === f.id && <span className="text-[11px] text-muted-foreground">actual</span>}
                                        <ChevronRight className="w-4 h-4 text-muted-foreground" />
                                    </button>
                                );
                            })}
                </div>
                {creating ? (
                    <div className="flex gap-2">
                        <input autoFocus value={name} onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === "Enter") create(); if (e.key === "Escape") setCreating(false); }}
                            placeholder="Nombre de la carpeta" className="flex-1 h-9 rounded-lg border border-border bg-background px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring" />
                        <Button size="sm" className="rounded-lg h-9" onClick={create} disabled={!name.trim()}>Crear</Button>
                    </div>
                ) : (
                    <button onClick={() => setCreating(true)} className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"><FolderPlus className="w-4 h-4" />Nueva carpeta aquí</button>
                )}
                {error && <p className="text-sm text-red-600">{error}</p>}
                <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-border">
                    {allowNone && <Button variant="ghost" className="rounded-lg mr-auto" onClick={() => confirm(null)} disabled={busy}>{noneLabel}</Button>}
                    <Button variant="ghost" className="rounded-lg" onClick={onClose}>Cancelar</Button>
                    <Button className="rounded-lg" onClick={() => here && confirm(here.id)} disabled={!here || busy || disabledIds.includes(here?.id || "")} isLoading={busy}>
                        <Check className="w-4 h-4 mr-1.5" />{here ? `${confirmLabel}: ${here.name}` : "Entra en una carpeta"}
                    </Button>
                </div>
            </div>
        </Modal>
    );
}
