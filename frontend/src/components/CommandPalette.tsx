"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import axios from "axios";
import {
    Search, CornerDownLeft, Folder, FileText, StickyNote, Calendar, Sun, Moon, Monitor, LogOut,
    Upload, FolderPlus, Loader2, ArrowRight, type LucideIcon,
} from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useTheme } from "@/lib/theme";
import { visibleSections } from "@/lib/navigation";
import { FileGlyph } from "@/components/SharePreview";
import { cn } from "@/lib/utils";

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000";

interface Entry {
    id: string;
    group: string;
    label: string;
    hint?: string;
    icon?: LucideIcon;
    render?: React.ReactNode;
    keywords?: string;
    run: () => void;
}

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
    const router = useRouter();
    const { user, logout } = useAuth();
    const { setPreference } = useTheme();
    const [q, setQ] = useState("");
    const [active, setActive] = useState(0);
    const [remote, setRemote] = useState<Entry[]>([]);
    const [searching, setSearching] = useState(false);
    const inputRef = useRef<HTMLInputElement>(null);
    const listRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (!open) return;
        setQ(""); setActive(0); setRemote([]);
        const t = setTimeout(() => inputRef.current?.focus(), 20);
        const prev = document.body.style.overflow;
        document.body.style.overflow = "hidden";
        return () => { clearTimeout(t); document.body.style.overflow = prev; };
    }, [open]);

    const go = (href: string) => () => { onClose(); router.push(href); };

    // Static entries: navigation + real actions
    const staticEntries = useMemo<Entry[]>(() => {
        const nav: Entry[] = visibleSections(user).flatMap(s => s.items.map(i => ({
            id: `nav:${i.href}`, group: "Ir a", label: i.label, hint: s.label, icon: i.icon, keywords: i.keywords, run: go(i.href),
        })));
        const can = (p: string) => !!user?.isAdmin || !!user?.permissions?.includes(p);
        const actions: Entry[] = [
            ...(can("upload_files") ? [{ id: "act:upload", group: "Acciones", label: "Subir archivos", icon: Upload, keywords: "upload subir", run: go("/dashboard/files?action=upload") }] : []),
            ...(can("create_folders") || can("upload_files") ? [{ id: "act:folder", group: "Acciones", label: "Nueva carpeta", icon: FolderPlus, keywords: "folder carpeta crear", run: go("/dashboard/files?action=new-folder") }] : []),
            { id: "act:light", group: "Apariencia", label: "Tema claro", icon: Sun, keywords: "theme light claro", run: () => { setPreference("light"); onClose(); } },
            { id: "act:dark", group: "Apariencia", label: "Tema oscuro", icon: Moon, keywords: "theme dark oscuro", run: () => { setPreference("dark"); onClose(); } },
            { id: "act:system", group: "Apariencia", label: "Tema del sistema", icon: Monitor, keywords: "theme system sistema auto", run: () => { setPreference("system"); onClose(); } },
            { id: "act:logout", group: "Cuenta", label: "Cerrar sesión", icon: LogOut, keywords: "logout salir", run: () => { onClose(); logout(); } },
        ];
        return [...nav, ...actions];
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [user]);

    // Server search (debounced)
    useEffect(() => {
        const term = q.trim();
        if (!open || term.length < 2) { setRemote([]); setSearching(false); return; }
        setSearching(true);
        const ctrl = new AbortController();
        const t = setTimeout(async () => {
            try {
                const { data } = await axios.get(`${API}/api/search`, { params: { q: term }, withCredentials: true, signal: ctrl.signal });
                const out: Entry[] = [
                    ...(data.folders || []).map((f: any) => ({ id: `folder:${f.id}`, group: "Carpetas", label: f.name, hint: f.parent?.name, icon: Folder, run: go(`/dashboard/files?folder=${f.id}`) })),
                    ...(data.files || []).map((f: any) => ({
                        id: `file:${f.id}`, group: "Archivos", label: f.originalName, hint: f.folder?.name || "Drive",
                        render: <FileGlyph mime={f.mimeType} name={f.originalName} className="w-4 h-4" />,
                        run: go(f.folderId ? `/dashboard/files?folder=${f.folderId}&preview=${f.id}` : `/dashboard/files?preview=${f.id}`),
                    })),
                    ...(data.documents || []).map((d: any) => ({ id: `doc:${d.id}`, group: "Documentos", label: d.title || "Sin título", icon: FileText, run: go(`/dashboard/documents/${d.id}`) })),
                    ...(data.notes || []).map((n: any) => ({ id: `note:${n.id}`, group: "Notas", label: n.title || "Nota sin título", icon: StickyNote, run: go("/dashboard/notes") })),
                    ...(data.calendarEvents || []).map((e: any) => ({
                        id: `event:${e.id}`, group: "Eventos", label: e.title,
                        hint: new Date(e.startDate).toLocaleDateString("es", { day: "numeric", month: "short" }), icon: Calendar, run: go("/dashboard/calendar"),
                    })),
                ];
                setRemote(out);
            } catch { /* aborted or failed: keep local results */ }
            finally { setSearching(false); }
        }, 180);
        return () => { clearTimeout(t); ctrl.abort(); };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [q, open]);

    const entries = useMemo(() => {
        const term = norm(q.trim());
        const local = term
            ? staticEntries.filter(e => norm(`${e.label} ${e.hint || ""} ${e.keywords || ""}`).includes(term))
            : staticEntries;
        return [...local, ...remote];
    }, [q, staticEntries, remote]);

    useEffect(() => { setActive(0); }, [q]);

    useEffect(() => {
        listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
    }, [active]);

    const onKey = (e: React.KeyboardEvent) => {
        if (e.key === "ArrowDown") { e.preventDefault(); setActive(a => Math.min(entries.length - 1, a + 1)); }
        else if (e.key === "ArrowUp") { e.preventDefault(); setActive(a => Math.max(0, a - 1)); }
        else if (e.key === "Enter") { e.preventDefault(); entries[active]?.run(); }
        else if (e.key === "Escape") { e.preventDefault(); onClose(); }
    };

    if (typeof document === "undefined") return null;

    let lastGroup = "";
    return createPortal(
        <AnimatePresence>
            {open && (
                <div className="fixed inset-0 z-[10000] flex items-start justify-center px-4 pt-[12vh]" onKeyDown={onKey}>
                    <motion.div className="absolute inset-0 bg-black/40 backdrop-blur-[2px]" onClick={onClose}
                        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.12 }} />
                    <motion.div
                        role="dialog" aria-modal="true" aria-label="Paleta de comandos"
                        initial={{ opacity: 0, scale: 0.98, y: -8 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.98, y: -8 }}
                        transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                        className="relative w-full max-w-[640px] rounded-xl border border-border bg-background shadow-xl overflow-hidden"
                    >
                        <div className="flex items-center gap-3 px-4 h-14 border-b border-border">
                            {searching ? <Loader2 className="w-[18px] h-[18px] text-muted-foreground animate-spin" /> : <Search className="w-[18px] h-[18px] text-muted-foreground" />}
                            <input
                                ref={inputRef}
                                value={q}
                                onChange={e => setQ(e.target.value)}
                                placeholder="Busca archivos, documentos o escribe un comando…"
                                className="flex-1 bg-transparent outline-none text-[15px] placeholder:text-muted-foreground/70"
                                role="combobox" aria-expanded="true" aria-controls="cmdk-list" aria-activedescendant={`cmdk-${active}`}
                            />
                            <kbd className="kbd">Esc</kbd>
                        </div>

                        <div ref={listRef} id="cmdk-list" role="listbox" className="max-h-[min(60vh,440px)] overflow-y-auto p-2">
                            {entries.length === 0 ? (
                                <p className="px-3 py-10 text-center text-sm text-muted-foreground">
                                    {searching ? "Buscando…" : q.trim().length >= 2 ? "Sin resultados" : "Escribe al menos 2 letras para buscar en tu nube"}
                                </p>
                            ) : entries.map((e, i) => {
                                const header = e.group !== lastGroup ? e.group : null;
                                lastGroup = e.group;
                                const Icon = e.icon;
                                return (
                                    <div key={e.id}>
                                        {header && <p className="px-3 pt-3 pb-1.5 text-[11px] font-medium text-muted-foreground">{header}</p>}
                                        <button
                                            id={`cmdk-${i}`}
                                            data-index={i}
                                            role="option"
                                            aria-selected={i === active}
                                            onMouseMove={() => setActive(i)}
                                            onClick={e.run}
                                            className={cn("w-full flex items-center gap-3 px-3 h-10 rounded-lg text-left text-[14px] transition-colors",
                                                i === active ? "bg-muted text-foreground" : "text-foreground/85")}
                                        >
                                            <span className="w-5 flex items-center justify-center text-muted-foreground shrink-0">
                                                {e.render ?? (Icon ? <Icon className="w-4 h-4" /> : <ArrowRight className="w-4 h-4" />)}
                                            </span>
                                            <span className="truncate flex-1">{e.label}</span>
                                            {e.hint && <span className="text-xs text-muted-foreground truncate max-w-[40%]">{e.hint}</span>}
                                            {i === active && <CornerDownLeft className="w-3.5 h-3.5 text-muted-foreground shrink-0" />}
                                        </button>
                                    </div>
                                );
                            })}
                        </div>

                        <div className="flex items-center gap-4 px-4 h-10 border-t border-border text-[11px] text-muted-foreground">
                            <span className="inline-flex items-center gap-1"><kbd className="kbd">↑</kbd><kbd className="kbd">↓</kbd> navegar</span>
                            <span className="inline-flex items-center gap-1"><kbd className="kbd">↵</kbd> abrir</span>
                            <span className="ml-auto inline-flex items-center gap-1"><kbd className="kbd">Ctrl</kbd><kbd className="kbd">K</kbd></span>
                        </div>
                    </motion.div>
                </div>
            )}
        </AnimatePresence>,
        document.body
    );
}
