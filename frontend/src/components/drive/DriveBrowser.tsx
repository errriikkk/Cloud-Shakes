"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import axios from "axios";
import {
    Folder, FolderOpen, File as FileIcon, FileText, FileImage, FileVideo, FileAudio, FileArchive, FileCode2, FileSpreadsheet,
    Presentation, ChevronRight, HardDrive, Plus, Upload, FolderPlus, FolderUp, FilePlus2, LayoutGrid, List as ListIcon,
    PanelRightOpen, PanelRightClose, Download, Trash2, Pencil, Share2, Star, FolderInput, Eye, X, Check, ArrowUp, ArrowDown,
    Loader2, MoreVertical, Play, Info, Copy as CopyIcon,
} from "lucide-react";
import { API_ENDPOINTS } from "@/lib/api";
import { formatSize } from "@/lib/share";
import { usePermission } from "@/hooks/usePermission";
import { cn } from "@/lib/utils";
import { scanItems, type ScannedFile } from "@/lib/fileScanner";
import { useContextMenu, type MenuItem } from "@/components/ui/ContextMenu";
import { ConfirmModal } from "@/components/ConfirmModal";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { UploadModal } from "@/components/UploadModal";
import { PreviewModal } from "@/components/PreviewModal";
import { CreateLinkModal } from "@/components/CreateLinkModal";
import { CreateFolderModal } from "@/components/CreateFolderModal";
import { FolderPicker } from "./FolderPicker";
import { DriveDocuments } from "./DriveDocuments";

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000";

type FileItem = { id: string; originalName: string; mimeType: string; size: number | string; createdAt: string; updatedAt?: string; folderId: string | null; ownerId?: string; starred?: boolean; owner?: { displayName?: string; username?: string } | null };
type FolderItem = { id: string; name: string; parentId: string | null; createdAt: string; updatedAt?: string; ownerId?: string; starred?: boolean };
type Item = { kind: "folder"; id: string; name: string; date: string; data: FolderItem } | { kind: "file"; id: string; name: string; date: string; size: number; mime: string; data: FileItem };
type SortKey = "name" | "date" | "size" | "type";

const ext = (n: string) => (n.includes(".") ? n.split(".").pop()!.toLowerCase() : "");
function typeOf(mime: string, name: string) {
    const e = ext(name);
    if (mime.startsWith("image/")) return { icon: FileImage, color: "text-pink-600 bg-pink-500/10", label: "Imagen" };
    if (mime.startsWith("video/")) return { icon: FileVideo, color: "text-violet-600 bg-violet-500/10", label: "Vídeo" };
    if (mime.startsWith("audio/")) return { icon: FileAudio, color: "text-amber-600 bg-amber-500/10", label: "Audio" };
    if (mime === "application/pdf") return { icon: FileText, color: "text-red-600 bg-red-500/10", label: "PDF" };
    if (/zip|rar|7z|tar|gzip/.test(mime) || ["zip", "rar", "7z", "tar", "gz"].includes(e)) return { icon: FileArchive, color: "text-orange-600 bg-orange-500/10", label: "Archivo comprimido" };
    if (["xls", "xlsx", "csv", "ods"].includes(e)) return { icon: FileSpreadsheet, color: "text-emerald-600 bg-emerald-500/10", label: "Hoja de cálculo" };
    if (["ppt", "pptx", "odp", "key"].includes(e)) return { icon: Presentation, color: "text-orange-600 bg-orange-500/10", label: "Presentación" };
    if (["doc", "docx", "odt", "rtf", "txt", "md"].includes(e)) return { icon: FileText, color: "text-sky-600 bg-sky-500/10", label: "Documento" };
    if (["js", "ts", "tsx", "jsx", "py", "json", "html", "css", "sh", "go", "rs", "java", "c", "cpp", "yml", "yaml", "sql"].includes(e)) return { icon: FileCode2, color: "text-slate-600 bg-slate-500/10", label: "Código" };
    return { icon: FileIcon, color: "text-slate-500 bg-slate-500/10", label: e ? e.toUpperCase() : "Archivo" };
}
const when = (iso: string) => {
    const d = new Date(iso);
    const today = new Date();
    if (d.toDateString() === today.toDateString()) return d.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });
    return d.toLocaleDateString("es-ES", { day: "numeric", month: "short", year: d.getFullYear() === today.getFullYear() ? undefined : "numeric" });
};

export function DriveBrowser({ searchQuery = "" }: { searchQuery?: string }) {
    const router = useRouter();
    const params = useSearchParams();
    const folderId = params.get("folder");
    const previewParam = params.get("preview");
    const perm = usePermission();
    const canUpload = perm.canUpload();
    const canCreateFolder = perm.canCreateFolders();
    const canCreateDoc = perm.canCreateDocuments();

    const [files, setFiles] = useState<FileItem[]>([]);
    const [folders, setFolders] = useState<FolderItem[]>([]);
    const [trail, setTrail] = useState<{ id: string | null; name: string }[]>([{ id: null, name: "Mi unidad" }]);
    const [loading, setLoading] = useState(true);
    const [view, setView] = useState<"grid" | "list">("grid");
    const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "name", dir: 1 });
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [anchor, setAnchor] = useState<string | null>(null);
    const [details, setDetails] = useState(false);
    const [newOpen, setNewOpen] = useState(false);
    const [dragOS, setDragOS] = useState(false);
    const [dropTarget, setDropTarget] = useState<string | null>(null);
    const [upload, setUpload] = useState<{ open: boolean; files: (File | ScannedFile)[] }>({ open: false, files: [] });
    const [preview, setPreview] = useState<FileItem | null>(null);
    const [link, setLink] = useState<Item | null>(null);
    const [newFolder, setNewFolder] = useState(false);
    const [renaming, setRenaming] = useState<Item | null>(null);
    const [newName, setNewName] = useState("");
    const [moving, setMoving] = useState<Item[] | null>(null);
    const [trashing, setTrashing] = useState<Item[] | null>(null);
    const [busy, setBusy] = useState(false);
    const [toast, setToast] = useState<string | null>(null);
    const folderInput = useRef<HTMLInputElement>(null);
    const menu = useContextMenu();
    const dragDepth = useRef(0);

    useEffect(() => { const v = localStorage.getItem("drive:view"); if (v === "grid" || v === "list") setView(v); const s = localStorage.getItem("drive:sort"); if (s) try { setSort(JSON.parse(s)); } catch { /* ignore */ } }, []);
    useEffect(() => { localStorage.setItem("drive:view", view); localStorage.setItem("drive:sort", JSON.stringify(sort)); }, [view, sort]);
    const flash = (t: string) => { setToast(t); setTimeout(() => setToast(x => (x === t ? null : x)), 2500); };

    // ---- data (files are paginated by the API: fetch every page)
    const load = useCallback(async (silent = false) => {
        if (!silent) setLoading(true);
        try {
            const allFiles: FileItem[] = [];
            for (let page = 1; page <= 100; page++) {
                const { data } = await axios.get(`${API}/api/files`, { params: { folderId: folderId || undefined, page, limit: 100 }, withCredentials: true });
                const list = data.data || data || [];
                allFiles.push(...list);
                if (list.length < 100 || !data.pagination || page >= (data.pagination.totalPages || 1)) break;
            }
            const { data: fl } = await axios.get(`${API}/api/folders`, { params: folderId ? { parentId: folderId } : {}, withCredentials: true });
            setFiles(allFiles);
            setFolders(Array.isArray(fl) ? fl : []);
        } catch { /* keep */ }
        finally { if (!silent) setLoading(false); }
    }, [folderId]);

    useEffect(() => {
        setSelected(new Set());
        load();
        if (folderId) {
            axios.get(API_ENDPOINTS.FOLDERS.DETAIL(folderId), { withCredentials: true }).then(({ data }) => {
                const t = (data.trail || []) as { id: string | null; name: string }[];
                setTrail(t.length && t[0].id === null ? t.map((x, i) => (i === 0 ? { ...x, name: "Mi unidad" } : x)) : [{ id: null, name: "Mi unidad" }, ...t]);
            }).catch(() => setTrail([{ id: null, name: "Mi unidad" }]));
        } else setTrail([{ id: null, name: "Mi unidad" }]);
    }, [folderId, load]);
    useEffect(() => {
        const r = () => load(true);
        window.addEventListener("uploadComplete", r);
        return () => window.removeEventListener("uploadComplete", r);
    }, [load]);
    useEffect(() => {
        if (!previewParam) return;
        axios.get(`${API}/api/files/${previewParam}`, { withCredentials: true }).then(r => setPreview(r.data)).catch(() => {});
    }, [previewParam]);

    const items: Item[] = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        const fo: Item[] = folders.filter(f => !q || f.name.toLowerCase().includes(q)).map(f => ({ kind: "folder", id: f.id, name: f.name, date: f.updatedAt || f.createdAt, data: f }));
        const fi: Item[] = files.filter(f => !q || f.originalName.toLowerCase().includes(q)).map(f => ({ kind: "file", id: f.id, name: f.originalName, date: f.updatedAt || f.createdAt, size: Number(f.size), mime: f.mimeType || "", data: f }));
        const cmp = (a: Item, b: Item) => {
            let r = 0;
            if (sort.key === "name") r = a.name.localeCompare(b.name, "es", { numeric: true, sensitivity: "base" });
            else if (sort.key === "date") r = new Date(a.date).getTime() - new Date(b.date).getTime();
            else if (sort.key === "size") r = (a.kind === "file" ? a.size : 0) - (b.kind === "file" ? b.size : 0);
            else r = (a.kind === "file" ? ext(a.name) : "").localeCompare(b.kind === "file" ? ext(b.name) : "");
            return r * sort.dir || a.name.localeCompare(b.name, "es", { numeric: true });
        };
        return [...fo.sort(cmp), ...fi.sort(cmp)]; // folders first, like every file manager
    }, [files, folders, sort, searchQuery]);
    const byId = useMemo(() => new Map(items.map(i => [i.id, i])), [items]);
    const sel = useMemo(() => items.filter(i => selected.has(i.id)), [items, selected]);
    const totalSize = useMemo(() => files.reduce((a, f) => a + Number(f.size || 0), 0), [files]);

    // ---- navigation & actions
    const open = (it: Item) => {
        if (it.kind === "folder") router.push(`/dashboard/files?folder=${it.id}`);
        else setPreview(it.data);
    };
    const goTo = (id: string | null) => router.push(id ? `/dashboard/files?folder=${id}` : "/dashboard/files");
    const download = (list: Item[]) => {
        list.filter(i => i.kind === "file").forEach((i, n) => setTimeout(() => {
            const a = document.createElement("a"); a.href = `${API}/api/files/${i.id}/download`; a.rel = "noopener"; document.body.appendChild(a); a.click(); a.remove();
        }, n * 350));
    };
    const star = async (list: Item[], value: boolean) => {
        for (const i of list) await axios.post(`${API}/api/drive/star`, { type: i.kind, id: i.id, starred: value }, { withCredentials: true }).catch(() => {});
        load(true);
    };
    const move = async (list: Item[], target: string | null) => {
        const valid = list.filter(i => i.id !== target);
        await Promise.all(valid.map(i => axios.patch(`${API}/api/${i.kind === "file" ? "files" : "folders"}/${i.id}/move`, { targetFolderId: target }, { withCredentials: true })));
        setSelected(new Set());
        load(true);
        if (valid.some(i => i.kind === "folder")) window.dispatchEvent(new CustomEvent("folderUpdate"));
        flash(valid.length === 1 ? "Movido" : `${valid.length} elementos movidos`);
    };
    const trash = async () => {
        if (!trashing) return;
        setBusy(true);
        for (const i of trashing) await axios.delete(`${API}/api/${i.kind === "file" ? "files" : "folders"}/${i.id}`, { withCredentials: true }).catch(() => {});
        setBusy(false);
        if (trashing.some(i => i.kind === "folder")) window.dispatchEvent(new CustomEvent("folderUpdate"));
        flash(trashing.length === 1 ? "Movido a la papelera" : `${trashing.length} elementos en la papelera`);
        setTrashing(null); setSelected(new Set()); load(true);
    };
    const rename = async () => {
        if (!renaming || !newName.trim() || newName.trim() === renaming.name) { setRenaming(null); return; }
        try {
            await axios.patch(`${API}/api/${renaming.kind === "file" ? "files" : "folders"}/${renaming.id}/rename`, { newName: newName.trim() }, { withCredentials: true });
            if (renaming.kind === "folder") window.dispatchEvent(new CustomEvent("folderUpdate"));
            setRenaming(null); load(true);
        } catch (e: any) { flash(e?.response?.data?.message || "No se pudo renombrar"); }
    };
    const startRename = (it: Item) => {
        setRenaming(it);
        const base = it.kind === "file" && it.name.lastIndexOf(".") > 0 ? it.name : it.name;
        setNewName(base);
    };
    const newDoc = async () => {
        if (!folderId) { flash("Entra en una carpeta para crear un documento en ella"); return; }
        const { data } = await axios.post(API_ENDPOINTS.DOCUMENTS.BASE, { title: "Sin título", folderId }, { withCredentials: true });
        router.push(`/dashboard/documents/${data.id}`);
    };

    // ---- selection (click, Ctrl/Cmd toggle, Shift range)
    const clickItem = (e: React.MouseEvent, it: Item) => {
        e.stopPropagation();
        if (e.shiftKey && anchor) {
            const a = items.findIndex(i => i.id === anchor), b = items.findIndex(i => i.id === it.id);
            const [s, t] = a < b ? [a, b] : [b, a];
            setSelected(new Set(items.slice(s, t + 1).map(i => i.id)));
        } else if (e.ctrlKey || e.metaKey) {
            setSelected(prev => { const n = new Set(prev); if (n.has(it.id)) n.delete(it.id); else n.add(it.id); return n; });
            setAnchor(it.id);
        } else { setSelected(new Set([it.id])); setAnchor(it.id); }
    };
    const toggle = (it: Item) => setSelected(prev => { const n = new Set(prev); if (n.has(it.id)) n.delete(it.id); else n.add(it.id); return n; });

    useEffect(() => {
        const k = (e: KeyboardEvent) => {
            const tag = (e.target as HTMLElement)?.tagName;
            if (tag === "INPUT" || tag === "TEXTAREA" || (e.target as HTMLElement)?.isContentEditable) return;
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") { e.preventDefault(); setSelected(new Set(items.map(i => i.id))); }
            else if (e.key === "Escape") setSelected(new Set());
            else if ((e.key === "Delete" || e.key === "Backspace") && sel.length) { e.preventDefault(); setTrashing(sel); }
            else if (e.key === "F2" && sel.length === 1) { e.preventDefault(); startRename(sel[0]); }
            else if (e.key === "Enter" && sel.length === 1) open(sel[0]);
        };
        window.addEventListener("keydown", k);
        return () => window.removeEventListener("keydown", k);
    });

    const itemMenu = (it: Item): MenuItem[] => {
        const list = selected.has(it.id) && sel.length > 1 ? sel : [it];
        const multi = list.length > 1;
        const starred = list.every(i => i.data.starred);
        return [
            ...(!multi ? [{ label: it.kind === "folder" ? "Abrir" : "Vista previa", icon: it.kind === "folder" ? FolderOpen : Eye, onSelect: () => open(it) } as MenuItem] : []),
            ...(!multi && it.kind === "folder" ? [{ label: "Abrir en otra pestaña", icon: FolderOpen, onSelect: () => window.open(`/dashboard/files?folder=${it.id}`, "_blank") } as MenuItem] : []),
            ...(list.some(i => i.kind === "file") ? [{ label: multi ? `Descargar (${list.filter(i => i.kind === "file").length})` : "Descargar", icon: Download, onSelect: () => download(list) } as MenuItem] : []),
            ...(!multi ? [{ label: "Compartir enlace…", icon: Share2, onSelect: () => setLink(it) } as MenuItem] : []),
            { type: "separator" },
            ...(!multi ? [{ label: "Cambiar nombre", icon: Pencil, hint: "F2", onSelect: () => startRename(it) } as MenuItem] : []),
            { label: multi ? `Mover ${list.length} elementos…` : "Mover a…", icon: FolderInput, onSelect: () => setMoving(list) },
            { label: starred ? "Quitar de favoritos" : "Añadir a favoritos", icon: Star, onSelect: () => star(list, !starred) },
            ...(!multi ? [{ label: "Detalles", icon: Info, onSelect: () => { setSelected(new Set([it.id])); setDetails(true); } } as MenuItem] : []),
            ...(!multi && it.kind === "file" ? [{ label: "Copiar nombre", icon: CopyIcon, onSelect: () => navigator.clipboard.writeText(it.name) } as MenuItem] : []),
            { type: "separator" },
            { label: multi ? `Mover ${list.length} a la papelera` : "Mover a la papelera", icon: Trash2, danger: true, hint: "Supr", onSelect: () => setTrashing(list) },
        ];
    };
    const bgMenu = (e: React.MouseEvent) => menu.open(e, [
        { label: "Nueva carpeta", icon: FolderPlus, onSelect: () => setNewFolder(true), disabled: !canCreateFolder },
        { label: "Subir archivos", icon: Upload, onSelect: () => setUpload({ open: true, files: [] }), disabled: !canUpload },
        { label: "Subir carpeta", icon: FolderUp, onSelect: () => folderInput.current?.click(), disabled: !canUpload },
        ...(folderId ? [{ label: "Nuevo documento", icon: FilePlus2, onSelect: newDoc, disabled: !canCreateDoc } as MenuItem] : []),
        { type: "separator" },
        { label: view === "grid" ? "Ver como lista" : "Ver como cuadrícula", icon: view === "grid" ? ListIcon : LayoutGrid, onSelect: () => setView(view === "grid" ? "list" : "grid") },
        { label: "Seleccionar todo", icon: Check, hint: "Ctrl+A", onSelect: () => setSelected(new Set(items.map(i => i.id))) },
    ]);

    // ---- drag & drop: OS files upload here; internal items move into folders
    const onDragEnter = (e: React.DragEvent) => { if (e.dataTransfer.types.includes("Files")) { dragDepth.current++; setDragOS(true); } };
    const onDragLeave = (e: React.DragEvent) => { if (e.dataTransfer.types.includes("Files") && --dragDepth.current <= 0) { dragDepth.current = 0; setDragOS(false); } };
    const onDropRoot = async (e: React.DragEvent) => {
        e.preventDefault(); dragDepth.current = 0; setDragOS(false);
        if (!e.dataTransfer.types.includes("Files") || !canUpload) return;
        const scanned = await scanItems(e.dataTransfer.items);
        if (scanned.length) setUpload({ open: true, files: scanned });
    };
    const dragStart = (e: React.DragEvent, it: Item) => {
        const list = selected.has(it.id) ? sel : [it];
        e.dataTransfer.setData("application/x-shakes-items", JSON.stringify(list.map(i => i.id)));
        e.dataTransfer.effectAllowed = "move";
    };
    const dropOn = (e: React.DragEvent, target: string | null) => {
        const raw = e.dataTransfer.getData("application/x-shakes-items");
        setDropTarget(null);
        if (!raw) return;
        e.preventDefault(); e.stopPropagation();
        const list = (JSON.parse(raw) as string[]).map(id => byId.get(id)).filter(Boolean) as Item[];
        if (list.length && !list.some(i => i.id === target)) move(list, target);
    };
    const folderDrag = (id: string | null) => ({
        onDragOver: (e: React.DragEvent) => { if (e.dataTransfer.types.includes("application/x-shakes-items")) { e.preventDefault(); setDropTarget(id ?? "root"); } },
        onDragLeave: () => setDropTarget(t => (t === (id ?? "root") ? null : t)),
        onDrop: (e: React.DragEvent) => dropOn(e, id),
    });

    const thumb = (it: Item, big: boolean) => {
        if (it.kind === "folder") return <Folder className={cn(big ? "w-12 h-12" : "w-5 h-5", "text-sky-500 fill-sky-500/15")} strokeWidth={1.5} />;
        const t = typeOf(it.mime, it.name);
        if (big && it.mime.startsWith("image/")) return <img src={`${API}/api/files/${it.id}/preview`} alt="" loading="lazy" className="w-full h-full object-cover" onError={e => { (e.currentTarget as HTMLImageElement).style.display = "none"; }} />;
        return (
            <span className={cn("relative flex items-center justify-center rounded-xl", t.color, big ? "w-14 h-14" : "w-7 h-7 rounded-lg")}>
                <t.icon className={big ? "w-7 h-7" : "w-4 h-4"} strokeWidth={1.6} />
                {big && it.mime.startsWith("video/") && <Play className="absolute w-4 h-4 -right-1 -bottom-1 p-0.5 rounded-full bg-foreground text-background" />}
            </span>
        );
    };

    const sortHeader = (key: SortKey, label: string, cls = "") => (
        <button onClick={() => setSort(s => ({ key, dir: s.key === key ? (-s.dir as 1 | -1) : 1 }))} className={cn("inline-flex items-center gap-1 hover:text-foreground", sort.key === key && "text-foreground", cls)}>
            {label}{sort.key === key && (sort.dir === 1 ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />)}
        </button>
    );
    const one = sel.length === 1 ? sel[0] : null;

    return (
        <div className="relative flex min-h-[60vh]" onDragEnter={onDragEnter} onDragLeave={onDragLeave} onDragOver={e => { if (e.dataTransfer.types.includes("Files")) e.preventDefault(); }} onDrop={onDropRoot}>
            <div className="flex-1 min-w-0 flex flex-col">
                {/* Toolbar */}
                <div className="sticky top-0 z-20 flex flex-wrap items-center gap-2 px-3 sm:px-4 py-2.5 border-b border-border bg-background/95 backdrop-blur">
                    <nav className="flex items-center min-w-0 flex-1 overflow-x-auto no-scrollbar" aria-label="Ruta">
                        {trail.map((t, i) => (
                            <span key={t.id ?? "root"} className="flex items-center shrink-0">
                                {i > 0 && <ChevronRight className="w-4 h-4 text-muted-foreground/50 mx-0.5" />}
                                <button onClick={() => goTo(t.id)} {...folderDrag(t.id)}
                                    className={cn("inline-flex items-center gap-1.5 h-8 px-2 rounded-lg text-[14px] transition-colors", i === trail.length - 1 ? "font-semibold text-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground", dropTarget === (t.id ?? "root") && "bg-primary/15 ring-1 ring-primary/40")}>
                                    {i === 0 && <HardDrive className="w-4 h-4" />}<span className="truncate max-w-[14rem]">{t.name}</span>
                                </button>
                            </span>
                        ))}
                    </nav>
                    <div className="flex items-center gap-1.5">
                        <div className="relative">
                            <Button className="rounded-lg h-9" onClick={() => setNewOpen(o => !o)}><Plus className="w-4 h-4 mr-1" />Nuevo</Button>
                            {newOpen && (
                                <>
                                    <div className="fixed inset-0 z-30" onClick={() => setNewOpen(false)} />
                                    <div className="absolute right-0 mt-1.5 z-40 w-56 rounded-xl border border-border bg-popover shadow-2xl p-1 shakes-pop text-sm">
                                        {[
                                            { icon: FolderPlus, label: "Carpeta", on: () => setNewFolder(true), ok: canCreateFolder },
                                            { icon: Upload, label: "Subir archivos", on: () => setUpload({ open: true, files: [] }), ok: canUpload },
                                            { icon: FolderUp, label: "Subir carpeta", on: () => folderInput.current?.click(), ok: canUpload },
                                            { icon: FilePlus2, label: folderId ? "Documento" : "Documento (entra en una carpeta)", on: newDoc, ok: canCreateDoc && !!folderId },
                                        ].map(o => (
                                            <button key={o.label} disabled={!o.ok} onClick={() => { setNewOpen(false); o.on(); }} className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg hover:bg-muted disabled:opacity-40 text-left">
                                                <o.icon className="w-4 h-4 text-muted-foreground" />{o.label}
                                            </button>
                                        ))}
                                    </div>
                                </>
                            )}
                        </div>
                        <select value={`${sort.key}:${sort.dir}`} onChange={e => { const [k, d] = e.target.value.split(":"); setSort({ key: k as SortKey, dir: Number(d) as 1 | -1 }); }}
                            className="hidden sm:block h-9 rounded-lg border border-border bg-background px-2 text-[13px]" aria-label="Ordenar">
                            <option value="name:1">Nombre (A-Z)</option><option value="name:-1">Nombre (Z-A)</option><option value="date:-1">Más recientes</option><option value="date:1">Más antiguos</option>
                            <option value="size:-1">Más grandes</option><option value="size:1">Más pequeños</option><option value="type:1">Tipo</option>
                        </select>
                        <div className="flex rounded-lg border border-border p-0.5">
                            <button onClick={() => setView("grid")} className={cn("p-1.5 rounded-md", view === "grid" ? "bg-muted" : "text-muted-foreground")} aria-label="Cuadrícula"><LayoutGrid className="w-4 h-4" /></button>
                            <button onClick={() => setView("list")} className={cn("p-1.5 rounded-md", view === "list" ? "bg-muted" : "text-muted-foreground")} aria-label="Lista"><ListIcon className="w-4 h-4" /></button>
                        </div>
                        <button onClick={() => setDetails(d => !d)} className={cn("hidden md:inline-flex p-2 rounded-lg hover:bg-muted", details ? "text-foreground bg-muted" : "text-muted-foreground")} title="Panel de detalles">
                            {details ? <PanelRightClose className="w-4 h-4" /> : <PanelRightOpen className="w-4 h-4" />}
                        </button>
                    </div>
                </div>

                {/* Selection bar */}
                {sel.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1 px-3 sm:px-4 py-1.5 border-b border-border bg-primary/5 text-sm">
                        <button onClick={() => setSelected(new Set())} className="p-1.5 rounded-md hover:bg-muted" aria-label="Quitar selección"><X className="w-4 h-4" /></button>
                        <span className="font-medium mr-2 tabular-nums">{sel.length} seleccionado{sel.length > 1 ? "s" : ""}</span>
                        {sel.some(i => i.kind === "file") && <button onClick={() => download(sel)} className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md hover:bg-muted"><Download className="w-4 h-4" />Descargar</button>}
                        {one && <button onClick={() => setLink(one)} className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md hover:bg-muted"><Share2 className="w-4 h-4" />Compartir</button>}
                        <button onClick={() => setMoving(sel)} className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md hover:bg-muted"><FolderInput className="w-4 h-4" />Mover</button>
                        {one && <button onClick={() => startRename(one)} className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md hover:bg-muted"><Pencil className="w-4 h-4" />Renombrar</button>}
                        <button onClick={() => star(sel, !sel.every(i => i.data.starred))} className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md hover:bg-muted"><Star className="w-4 h-4" />Favorito</button>
                        <button onClick={() => setTrashing(sel)} className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md text-red-600 hover:bg-red-500/10"><Trash2 className="w-4 h-4" />Papelera</button>
                    </div>
                )}

                <DriveDocuments folderId={folderId} viewMode={view} />

                {/* Items */}
                <div className="flex-1 px-3 sm:px-4 py-4" onClick={() => setSelected(new Set())} onContextMenu={bgMenu}>
                    {loading ? (
                        view === "grid"
                            ? <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-3">{Array.from({ length: 12 }).map((_, i) => <div key={i} className="h-40 rounded-xl bg-muted/50 animate-pulse" />)}</div>
                            : <div className="space-y-1">{Array.from({ length: 10 }).map((_, i) => <div key={i} className="h-11 rounded-lg bg-muted/40 animate-pulse" />)}</div>
                    ) : items.length === 0 ? (
                        <div className="h-[45vh] flex flex-col items-center justify-center text-center">
                            <div className="w-16 h-16 rounded-2xl bg-muted flex items-center justify-center"><FolderOpen className="w-8 h-8 text-muted-foreground" /></div>
                            <p className="mt-4 font-medium">{searchQuery ? "Nada coincide con la búsqueda" : "Esta carpeta está vacía"}</p>
                            <p className="text-sm text-muted-foreground mt-1">{searchQuery ? "Prueba con otro nombre." : "Arrastra archivos aquí o usa el botón Nuevo."}</p>
                            {!searchQuery && canUpload && <Button className="mt-5 rounded-lg" onClick={e => { e.stopPropagation(); setUpload({ open: true, files: [] }); }}><Upload className="w-4 h-4 mr-1.5" />Subir archivos</Button>}
                        </div>
                    ) : view === "grid" ? (
                        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-3">
                            {items.map(it => {
                                const s = selected.has(it.id);
                                return (
                                    <div key={it.id} draggable onDragStart={e => dragStart(e, it)} {...(it.kind === "folder" ? folderDrag(it.id) : {})}
                                        onClick={e => clickItem(e, it)} onDoubleClick={() => open(it)} onContextMenu={e => { if (!selected.has(it.id)) { setSelected(new Set([it.id])); setAnchor(it.id); } menu.open(e, itemMenu(it), it.name); }}
                                        className={cn("group relative rounded-xl border bg-card cursor-pointer select-none transition-[box-shadow,border-color]",
                                            s ? "border-primary ring-2 ring-primary/25" : "border-border hover:border-foreground/20 hover:shadow-sm",
                                            dropTarget === it.id && "ring-2 ring-primary bg-primary/5")}>
                                        <div className={cn("h-28 rounded-t-xl flex items-center justify-center overflow-hidden", it.kind === "folder" ? "bg-sky-500/5" : "bg-muted/40")}>{thumb(it, true)}</div>
                                        <div className="flex items-center gap-2 px-3 py-2.5 border-t border-border/60">
                                            {it.kind === "file" && thumb(it, false)}
                                            <div className="min-w-0 flex-1">
                                                <p className="text-[13px] font-medium truncate" title={it.name}>{it.name}</p>
                                                <p className="text-[11px] text-muted-foreground">{it.kind === "file" ? `${formatSize(it.size)} · ${when(it.date)}` : when(it.date)}</p>
                                            </div>
                                            {it.data.starred && <Star className="w-3.5 h-3.5 text-amber-500 fill-current shrink-0" />}
                                        </div>
                                        <button onClick={e => { e.stopPropagation(); toggle(it); }} className={cn("absolute top-2 left-2 w-5 h-5 rounded-md border flex items-center justify-center transition-opacity",
                                            s ? "bg-primary border-primary text-primary-foreground opacity-100" : "bg-background/90 border-border opacity-0 group-hover:opacity-100")} aria-label="Seleccionar">{s && <Check className="w-3.5 h-3.5" />}</button>
                                        <button onClick={e => { e.stopPropagation(); if (!selected.has(it.id)) setSelected(new Set([it.id])); menu.openAt(e.currentTarget, itemMenu(it), it.name); }}
                                            className="absolute top-2 right-2 p-1 rounded-md bg-background/90 text-muted-foreground opacity-0 group-hover:opacity-100 hover:text-foreground" aria-label="Acciones"><MoreVertical className="w-4 h-4" /></button>
                                    </div>
                                );
                            })}
                        </div>
                    ) : (
                        <div className="rounded-xl border border-border overflow-hidden">
                            <div className="hidden sm:grid grid-cols-[minmax(0,1fr)_9rem_7rem_5rem] gap-3 px-4 h-9 items-center text-[12px] text-muted-foreground bg-muted/40 border-b border-border">
                                {sortHeader("name", "Nombre")}{sortHeader("date", "Modificado")}{sortHeader("size", "Tamaño", "justify-end")}<span />
                            </div>
                            {items.map(it => {
                                const s = selected.has(it.id);
                                return (
                                    <div key={it.id} draggable onDragStart={e => dragStart(e, it)} {...(it.kind === "folder" ? folderDrag(it.id) : {})}
                                        onClick={e => clickItem(e, it)} onDoubleClick={() => open(it)} onContextMenu={e => { if (!selected.has(it.id)) { setSelected(new Set([it.id])); setAnchor(it.id); } menu.open(e, itemMenu(it), it.name); }}
                                        className={cn("group grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,1fr)_9rem_7rem_5rem] gap-3 px-4 h-11 items-center text-sm cursor-pointer select-none border-b border-border/60 last:border-0",
                                            s ? "bg-primary/10" : "hover:bg-muted/50", dropTarget === it.id && "bg-primary/10 ring-1 ring-inset ring-primary")}>
                                        <span className="flex items-center gap-3 min-w-0">
                                            <button onClick={e => { e.stopPropagation(); toggle(it); }} className={cn("w-4 h-4 rounded border flex items-center justify-center shrink-0", s ? "bg-primary border-primary text-primary-foreground" : "border-border opacity-0 group-hover:opacity-100")} aria-label="Seleccionar">{s && <Check className="w-3 h-3" />}</button>
                                            {thumb(it, false)}
                                            <span className="truncate">{it.name}</span>
                                            {it.data.starred && <Star className="w-3.5 h-3.5 text-amber-500 fill-current shrink-0" />}
                                        </span>
                                        <span className="hidden sm:block text-muted-foreground text-[13px]">{when(it.date)}</span>
                                        <span className="hidden sm:block text-muted-foreground text-[13px] text-right tabular-nums">{it.kind === "file" ? formatSize(it.size) : "—"}</span>
                                        <span className="flex justify-end">
                                            <button onClick={e => { e.stopPropagation(); if (!selected.has(it.id)) setSelected(new Set([it.id])); menu.openAt(e.currentTarget, itemMenu(it), it.name); }} className="p-1 rounded-md text-muted-foreground opacity-0 group-hover:opacity-100 hover:text-foreground" aria-label="Acciones"><MoreVertical className="w-4 h-4" /></button>
                                        </span>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>
                <div className="px-4 py-2 border-t border-border text-[12px] text-muted-foreground flex items-center gap-3">
                    <span>{folders.length} carpeta{folders.length === 1 ? "" : "s"} · {files.length} archivo{files.length === 1 ? "" : "s"} · {formatSize(totalSize)}</span>
                    <span className="ml-auto hidden sm:inline">Arrastra para mover · Ctrl/Mayús para seleccionar varios · Supr para eliminar</span>
                </div>
            </div>

            {/* Details panel */}
            {details && (
                <aside className="hidden md:flex w-72 shrink-0 flex-col border-l border-border bg-card/40">
                    {one ? (
                        <div className="p-4 space-y-4 overflow-y-auto">
                            <div className="aspect-video rounded-xl bg-muted/50 flex items-center justify-center overflow-hidden">{thumb(one, true)}</div>
                            <div><p className="font-medium break-words">{one.name}</p><p className="text-xs text-muted-foreground mt-0.5">{one.kind === "folder" ? "Carpeta" : typeOf(one.mime, one.name).label}</p></div>
                            <dl className="text-sm space-y-2">
                                {one.kind === "file" && <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Tamaño</dt><dd className="tabular-nums">{formatSize(one.size)}</dd></div>}
                                <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Modificado</dt><dd>{new Date(one.date).toLocaleString("es-ES", { dateStyle: "medium", timeStyle: "short" })}</dd></div>
                                <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Creado</dt><dd>{new Date(one.data.createdAt).toLocaleDateString("es-ES", { dateStyle: "medium" })}</dd></div>
                                <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Ubicación</dt><dd className="truncate">{trail[trail.length - 1]?.name}</dd></div>
                                {one.kind === "file" && <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Tipo</dt><dd className="truncate">{one.mime || "—"}</dd></div>}
                            </dl>
                            <div className="grid grid-cols-2 gap-2">
                                <button onClick={() => open(one)} className="h-9 rounded-lg border border-border text-sm hover:bg-muted inline-flex items-center justify-center gap-1.5">{one.kind === "folder" ? <FolderOpen className="w-4 h-4" /> : <Eye className="w-4 h-4" />}Abrir</button>
                                <button onClick={() => setLink(one)} className="h-9 rounded-lg border border-border text-sm hover:bg-muted inline-flex items-center justify-center gap-1.5"><Share2 className="w-4 h-4" />Compartir</button>
                            </div>
                        </div>
                    ) : (
                        <div className="p-6 text-center text-sm text-muted-foreground my-auto">
                            <Info className="w-6 h-6 mx-auto mb-2" />
                            {sel.length > 1 ? `${sel.length} elementos seleccionados · ${formatSize(sel.reduce((a, i) => a + (i.kind === "file" ? i.size : 0), 0))}` : "Selecciona un elemento para ver sus detalles."}
                        </div>
                    )}
                </aside>
            )}

            {dragOS && canUpload && (
                <div className="pointer-events-none absolute inset-2 z-30 rounded-2xl border-2 border-dashed border-primary bg-primary/5 backdrop-blur-[1px] flex flex-col items-center justify-center">
                    <Upload className="w-10 h-10 text-primary" />
                    <p className="mt-3 font-medium">Suelta para subir a «{trail[trail.length - 1]?.name}»</p>
                </div>
            )}
            {toast && <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-[70] px-4 py-2 rounded-xl bg-foreground text-background text-sm shadow-lg" role="status">{toast}</div>}

            <input ref={folderInput} type="file" multiple className="hidden" {...({ webkitdirectory: "", directory: "" } as any)}
                onChange={e => { const fl = Array.from(e.target.files || []); if (fl.length) setUpload({ open: true, files: fl.map(f => ({ file: f, path: (f as any).webkitRelativePath?.split("/").slice(0, -1).join("/") || "" })) as ScannedFile[] }); e.target.value = ""; }} />
            {menu.element}
            <UploadModal isOpen={upload.open} onClose={() => setUpload({ open: false, files: [] })} onUploadComplete={() => load(true)} currentFolderId={folderId} initialFiles={upload.files} />
            <PreviewModal isOpen={!!preview} file={preview as any} onClose={() => {
                setPreview(null);
                if (previewParam) { const n = new URLSearchParams(params.toString()); n.delete("preview"); router.replace(`/dashboard/files${n.toString() ? `?${n}` : ""}`); }
            }} />
            {link && <CreateLinkModal isOpen onClose={() => setLink(null)} fileId={link.id} targetType={link.kind} itemName={link.name} mimeType={link.kind === "file" ? link.mime : undefined} />}
            <CreateFolderModal isOpen={newFolder} onClose={() => setNewFolder(false)} currentFolderId={folderId} onSuccess={() => { load(true); window.dispatchEvent(new CustomEvent("folderUpdate")); }} />
            <FolderPicker open={!!moving} onClose={() => setMoving(null)} title={moving && moving.length > 1 ? `Mover ${moving.length} elementos` : `Mover «${moving?.[0]?.name || ""}»`} confirmLabel="Mover aquí"
                allowNone noneLabel="Mover a Mi unidad" currentId={folderId} disabledIds={(moving || []).filter(i => i.kind === "folder").map(i => i.id)}
                onPick={id => move(moving || [], id)} />
            <ConfirmModal isOpen={!!trashing} onClose={() => !busy && setTrashing(null)} onConfirm={trash} isLoading={busy} type="warning" confirmText="Mover a la papelera"
                title={trashing && trashing.length > 1 ? `¿Mover ${trashing.length} elementos a la papelera?` : `¿Mover «${trashing?.[0]?.name || ""}» a la papelera?`}
                message="Podrás restaurarlos desde la Papelera durante 30 días." />
            <Modal isOpen={!!renaming} onClose={() => setRenaming(null)} title="Cambiar nombre" width="max-w-md">
                <form onSubmit={e => { e.preventDefault(); rename(); }} className="space-y-4">
                    <input autoFocus value={newName} onChange={e => setNewName(e.target.value)} onFocus={e => { const v = e.target.value; const dot = renaming?.kind === "file" ? v.lastIndexOf(".") : -1; e.target.setSelectionRange(0, dot > 0 ? dot : v.length); }}
                        className="w-full h-10 rounded-lg border border-border bg-background px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring" />
                    <div className="flex justify-end gap-2"><Button type="button" variant="ghost" className="rounded-lg" onClick={() => setRenaming(null)}>Cancelar</Button><Button type="submit" className="rounded-lg" disabled={!newName.trim()}>Guardar</Button></div>
                </form>
            </Modal>
        </div>
    );
}
