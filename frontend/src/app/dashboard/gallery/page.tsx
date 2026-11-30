"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import axios from "axios";
import {
    Image as ImageIcon, LayoutGrid, Rows3, Loader2, Download, X, ChevronLeft, ChevronRight, Info, FolderOpen, Trash2, Search,
    CheckCircle2, Circle, ZoomIn, ZoomOut, ExternalLink,
} from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { API_ENDPOINTS } from "@/lib/api";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { PermissionGuard } from "@/components/PermissionGuard";
import { ConfirmModal } from "@/components/ConfirmModal";
import { useContextMenu, type MenuItem } from "@/components/ui/ContextMenu";
import { formatSize } from "@/lib/share";
import { cn } from "@/lib/utils";

type Photo = { id: string; originalName: string; size: number; mimeType: string; createdAt: string; folderId: string | null; ownerId: string };
const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000";
const src = (p: Photo) => `${API}/api/files/${p.id}/preview`;
const monthKey = (iso: string) => { const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };
const monthLabel = (key: string) => { const [y, m] = key.split("-").map(Number); return new Date(y, m - 1, 1).toLocaleDateString("es-ES", { month: "long", year: "numeric" }); };

export default function GalleryPage() {
    const { user } = useAuth();
    const router = useRouter();
    const [photos, setPhotos] = useState<Photo[] | null>(null);
    const [error, setError] = useState("");
    const [layout, setLayout] = useState<"grid" | "masonry">("grid");
    const [size, setSize] = useState(2); // 1..4 (tile density)
    const [q, setQ] = useState("");
    const [order, setOrder] = useState<"new" | "old">("new");
    const [viewer, setViewer] = useState<number | null>(null);
    const [selecting, setSelecting] = useState(false);
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [trashing, setTrashing] = useState<Photo[] | null>(null);
    const menu = useContextMenu();
    useDocumentTitle("Fotos");

    useEffect(() => {
        const l = localStorage.getItem("photos:layout"); if (l === "grid" || l === "masonry") setLayout(l);
        const s = Number(localStorage.getItem("photos:size")); if (s >= 1 && s <= 4) setSize(s);
    }, []);
    useEffect(() => { localStorage.setItem("photos:layout", layout); localStorage.setItem("photos:size", String(size)); }, [layout, size]);

    const load = useCallback(async () => {
        try {
            const { data } = await axios.get(`${API_ENDPOINTS.FOLDERS.BASE}/all-content`, { withCredentials: true });
            const list: Photo[] = (data.files || [])
                .filter((f: any) => f.mimeType?.startsWith("image/") && (!user || f.ownerId === user.id))
                .map((f: any) => ({ ...f, size: Number(f.size) }));
            setPhotos(list);
        } catch (e: any) { setError(e.response?.data?.message || "No se pudieron cargar las fotos"); setPhotos([]); }
    }, [user]);
    useEffect(() => { if (user) load(); }, [user, load]);

    const visible = useMemo(() => {
        const needle = q.trim().toLowerCase();
        const list = (photos || []).filter(p => !needle || p.originalName.toLowerCase().includes(needle));
        return list.sort((a, b) => (order === "new" ? 1 : -1) * (new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()));
    }, [photos, q, order]);
    const groups = useMemo(() => {
        const m = new Map<string, Photo[]>();
        visible.forEach(p => { const k = monthKey(p.createdAt); if (!m.has(k)) m.set(k, []); m.get(k)!.push(p); });
        return [...m.entries()];
    }, [visible]);
    const totalBytes = useMemo(() => (photos || []).reduce((a, p) => a + p.size, 0), [photos]);

    const download = async (p: Photo) => {
        const a = document.createElement("a");
        a.href = `${API}/api/files/${p.id}/download`; a.download = p.originalName; a.rel = "noopener";
        document.body.appendChild(a); a.click(); a.remove();
    };
    const downloadMany = async (list: Photo[]) => { for (const p of list) { await download(p); await new Promise(r => setTimeout(r, 350)); } };
    const trash = async () => {
        if (!trashing) return;
        for (const p of trashing) await axios.delete(`${API}/api/files/${p.id}`, { withCredentials: true }).catch(() => {});
        const ids = new Set(trashing.map(p => p.id));
        setPhotos(ps => (ps || []).filter(p => !ids.has(p.id)));
        setTrashing(null); setSelected(new Set()); setSelecting(false); setViewer(null);
    };
    const openInDrive = (p: Photo) => router.push(`/dashboard/files?${p.folderId ? `folder=${p.folderId}&` : ""}preview=${p.id}`);
    const toggleSel = (id: string) => setSelected(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

    const photoMenu = (p: Photo): MenuItem[] => [
        { label: "Ver", icon: ZoomIn, onSelect: () => setViewer(visible.findIndex(x => x.id === p.id)) },
        { label: "Abrir en Drive", icon: FolderOpen, onSelect: () => openInDrive(p) },
        { label: "Abrir en otra pestaña", icon: ExternalLink, onSelect: () => window.open(src(p), "_blank") },
        { label: "Descargar", icon: Download, onSelect: () => download(p) },
        { type: "separator" },
        { label: "Seleccionar", icon: CheckCircle2, onSelect: () => { setSelecting(true); toggleSel(p.id); } },
        { type: "separator" },
        { label: "Mover a la papelera", icon: Trash2, danger: true, onSelect: () => setTrashing([p]) },
    ];

    const cols = layout === "grid"
        ? ["grid-cols-4 sm:grid-cols-6 lg:grid-cols-8 xl:grid-cols-10", "grid-cols-3 sm:grid-cols-4 lg:grid-cols-6 xl:grid-cols-7", "grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5", "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3"][size - 1]
        : ["columns-3 sm:columns-5 lg:columns-7", "columns-2 sm:columns-3 lg:columns-5", "columns-2 sm:columns-2 lg:columns-4", "columns-1 sm:columns-2 lg:columns-3"][size - 1];

    return (
        <PermissionGuard permission="view_gallery" redirectUrl="/dashboard/home">
            <div className="space-y-5">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                    <div>
                        <h1 className="text-2xl font-semibold tracking-tight">Fotos</h1>
                        <p className="text-sm text-muted-foreground">{photos ? `${photos.length} fotos · ${formatSize(totalBytes)}` : "Cargando…"} · de todas tus carpetas</p>
                    </div>
                    <div className="flex items-center gap-2 flex-wrap">
                        <div className="relative flex-1 min-w-[150px] sm:w-56 sm:flex-none">
                            <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar por nombre" className="w-full h-9 pl-8 pr-3 rounded-lg border border-border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring" />
                        </div>
                        <select value={order} onChange={e => setOrder(e.target.value as any)} className="h-9 rounded-lg border border-border bg-background px-2 text-sm" aria-label="Orden">
                            <option value="new">Más recientes</option><option value="old">Más antiguas</option>
                        </select>
                        <div className="flex rounded-lg border border-border p-0.5">
                            <button onClick={() => setLayout("grid")} className={cn("p-1.5 rounded-md", layout === "grid" ? "bg-muted" : "text-muted-foreground")} aria-label="Cuadrícula"><LayoutGrid className="w-4 h-4" /></button>
                            <button onClick={() => setLayout("masonry")} className={cn("p-1.5 rounded-md", layout === "masonry" ? "bg-muted" : "text-muted-foreground")} aria-label="Mosaico"><Rows3 className="w-4 h-4" /></button>
                        </div>
                        <div className="hidden sm:flex items-center rounded-lg border border-border p-0.5">
                            <button onClick={() => setSize(s => Math.max(1, s - 1))} disabled={size === 1} className="p-1.5 rounded-md text-muted-foreground disabled:opacity-30" aria-label="Más pequeñas"><ZoomOut className="w-4 h-4" /></button>
                            <button onClick={() => setSize(s => Math.min(4, s + 1))} disabled={size === 4} className="p-1.5 rounded-md text-muted-foreground disabled:opacity-30" aria-label="Más grandes"><ZoomIn className="w-4 h-4" /></button>
                        </div>
                        <button onClick={() => { setSelecting(s => !s); setSelected(new Set()); }} className={cn("h-9 px-3 rounded-lg border text-sm", selecting ? "bg-foreground text-background border-foreground" : "border-border hover:bg-muted")}>
                            {selecting ? "Cancelar" : "Seleccionar"}
                        </button>
                    </div>
                </div>

                {error && <div className="rounded-lg border border-red-500/30 bg-red-500/5 px-4 py-2.5 text-sm text-red-600">{error}</div>}

                {photos === null ? (
                    <div className={cn("grid gap-1 sm:gap-2", "grid-cols-3 sm:grid-cols-4 lg:grid-cols-6")}>{Array.from({ length: 18 }).map((_, i) => <div key={i} className="aspect-square rounded-lg bg-muted/50 animate-pulse" />)}</div>
                ) : visible.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-border py-20 text-center">
                        <ImageIcon className="w-10 h-10 mx-auto text-muted-foreground/40" />
                        <p className="mt-3 font-medium">{q ? "Ninguna foto coincide" : "Todavía no hay fotos"}</p>
                        <p className="text-sm text-muted-foreground mt-1">{q ? "Prueba con otro nombre." : "Sube imágenes a cualquier carpeta del Drive y aparecerán aquí."}</p>
                    </div>
                ) : groups.map(([key, list]) => (
                    <section key={key}>
                        <h2 className="sticky top-0 z-10 -mx-1 px-1 py-2 text-sm font-semibold capitalize bg-background/90 backdrop-blur">{monthLabel(key)} <span className="font-normal text-muted-foreground">· {list.length}</span></h2>
                        <div className={cn(layout === "grid" ? "grid gap-1 sm:gap-2" : "gap-1 sm:gap-2 [&>*]:mb-1 sm:[&>*]:mb-2", cols)}>
                            {list.map(p => {
                                const idx = visible.indexOf(p);
                                const sel = selected.has(p.id);
                                return (
                                    <button key={p.id} type="button"
                                        onClick={() => (selecting ? toggleSel(p.id) : setViewer(idx))}
                                        onContextMenu={e => menu.open(e, photoMenu(p), p.originalName)}
                                        className={cn("group relative block w-full overflow-hidden rounded-md sm:rounded-lg bg-muted/40 break-inside-avoid focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                            layout === "grid" && "aspect-square", sel && "ring-2 ring-primary ring-offset-2 ring-offset-background")}>
                                        <img src={src(p)} alt={p.originalName} loading="lazy" decoding="async"
                                            className={cn("w-full transition-transform duration-300", layout === "grid" ? "h-full object-cover" : "h-auto", !selecting && "group-hover:scale-[1.03]", sel && "scale-95")} />
                                        <span className="pointer-events-none absolute inset-x-0 bottom-0 p-2 bg-gradient-to-t from-black/60 to-transparent text-left opacity-0 group-hover:opacity-100 transition-opacity hidden sm:block">
                                            <span className="block text-[11px] text-white truncate">{p.originalName}</span>
                                        </span>
                                        {selecting && (
                                            <span className="absolute top-1.5 left-1.5 text-white drop-shadow">{sel ? <CheckCircle2 className="w-5 h-5 fill-primary text-white" /> : <Circle className="w-5 h-5" />}</span>
                                        )}
                                    </button>
                                );
                            })}
                        </div>
                    </section>
                ))}
            </div>

            {selecting && selected.size > 0 && (
                <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-40 flex items-center gap-2 rounded-2xl border border-border bg-popover shadow-2xl px-3 py-2 text-sm">
                    <span className="px-1 font-medium tabular-nums">{selected.size} seleccionadas</span>
                    <button onClick={() => downloadMany(visible.filter(p => selected.has(p.id)))} className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg hover:bg-muted"><Download className="w-4 h-4" />Descargar</button>
                    <button onClick={() => setTrashing(visible.filter(p => selected.has(p.id)))} className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-red-600 hover:bg-red-500/10"><Trash2 className="w-4 h-4" />Papelera</button>
                    <button onClick={() => setSelected(new Set())} className="p-1.5 rounded-lg text-muted-foreground hover:bg-muted" aria-label="Limpiar selección"><X className="w-4 h-4" /></button>
                </div>
            )}

            {viewer !== null && visible[viewer] && (
                <Lightbox photos={visible} index={viewer} onIndex={setViewer} onClose={() => setViewer(null)}
                    onDownload={download} onDrive={openInDrive} onTrash={p => setTrashing([p])} />
            )}
            {menu.element}
            <ConfirmModal isOpen={!!trashing} onClose={() => setTrashing(null)} onConfirm={trash} type="warning" confirmText="Mover a la papelera"
                title={trashing && trashing.length > 1 ? `¿Mover ${trashing.length} fotos a la papelera?` : "¿Mover la foto a la papelera?"}
                message="Podrás restaurarlas desde Drive → Papelera durante 30 días." />
        </PermissionGuard>
    );
}

function Lightbox({ photos, index, onIndex, onClose, onDownload, onDrive, onTrash }: {
    photos: Photo[]; index: number; onIndex: (i: number) => void; onClose: () => void;
    onDownload: (p: Photo) => void; onDrive: (p: Photo) => void; onTrash: (p: Photo) => void;
}) {
    const p = photos[index];
    const [info, setInfo] = useState(false);
    const [zoom, setZoom] = useState(false);
    const [dims, setDims] = useState<{ w: number; h: number } | null>(null);
    const touch = useRef<{ x: number; y: number } | null>(null);
    const prev = useCallback(() => index > 0 && onIndex(index - 1), [index, onIndex]);
    const next = useCallback(() => index < photos.length - 1 && onIndex(index + 1), [index, photos.length, onIndex]);

    useEffect(() => { setZoom(false); setDims(null); }, [index]);
    useEffect(() => {
        const key = (e: KeyboardEvent) => {
            if (e.key === "Escape") onClose();
            else if (e.key === "ArrowLeft") prev();
            else if (e.key === "ArrowRight") next();
            else if (e.key.toLowerCase() === "i") setInfo(v => !v);
        };
        window.addEventListener("keydown", key);
        document.body.style.overflow = "hidden";
        return () => { window.removeEventListener("keydown", key); document.body.style.overflow = ""; };
    }, [onClose, prev, next]);
    // Preload neighbours
    useEffect(() => { [photos[index - 1], photos[index + 1]].forEach(n => { if (n) { const i = new Image(); i.src = src(n); } }); }, [index, photos]);

    return createPortal(
        <div className="fixed inset-0 z-[150] bg-black flex flex-col select-none"
            onTouchStart={e => { touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }; }}
            onTouchEnd={e => {
                const t = touch.current; touch.current = null;
                if (!t || zoom) return;
                const dx = e.changedTouches[0].clientX - t.x, dy = e.changedTouches[0].clientY - t.y;
                if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy)) (dx < 0 ? next : prev)();
                else if (dy > 90) onClose();
            }}>
            <div className="flex items-center gap-1 px-2 sm:px-4 h-14 text-white/90 shrink-0 bg-gradient-to-b from-black/70 to-transparent absolute inset-x-0 top-0 z-10">
                <button onClick={onClose} className="p-2 rounded-lg hover:bg-white/10" aria-label="Cerrar"><X className="w-5 h-5" /></button>
                <p className="flex-1 min-w-0 truncate text-sm px-1">{p.originalName}<span className="text-white/50 ml-2 tabular-nums">{index + 1} / {photos.length}</span></p>
                <button onClick={() => setInfo(v => !v)} className={cn("p-2 rounded-lg hover:bg-white/10", info && "bg-white/15")} aria-label="Información"><Info className="w-5 h-5" /></button>
                <button onClick={() => onDownload(p)} className="p-2 rounded-lg hover:bg-white/10" aria-label="Descargar"><Download className="w-5 h-5" /></button>
                <button onClick={() => onDrive(p)} className="hidden sm:inline-flex p-2 rounded-lg hover:bg-white/10" aria-label="Abrir en Drive"><FolderOpen className="w-5 h-5" /></button>
                <button onClick={() => onTrash(p)} className="p-2 rounded-lg hover:bg-white/10" aria-label="Papelera"><Trash2 className="w-5 h-5" /></button>
            </div>
            <div className="flex-1 flex min-h-0">
                <div className={cn("relative flex-1 flex items-center justify-center overflow-auto", zoom ? "cursor-zoom-out" : "cursor-zoom-in")} onDoubleClick={() => setZoom(z => !z)} onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
                    <img key={p.id} src={src(p)} alt={p.originalName} onLoad={e => setDims({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
                        className={cn("transition-transform duration-200", zoom ? "max-w-none scale-[2] origin-center" : "max-w-full max-h-[100dvh] object-contain")} draggable={false} />
                    {index > 0 && <button onClick={prev} className="hidden sm:flex absolute left-3 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full bg-black/50 hover:bg-black/70 text-white items-center justify-center" aria-label="Anterior"><ChevronLeft className="w-6 h-6" /></button>}
                    {index < photos.length - 1 && <button onClick={next} className="hidden sm:flex absolute right-3 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full bg-black/50 hover:bg-black/70 text-white items-center justify-center" aria-label="Siguiente"><ChevronRight className="w-6 h-6" /></button>}
                </div>
                {info && (
                    <aside className="absolute sm:static inset-x-0 bottom-0 sm:w-80 bg-neutral-900 text-white/90 p-5 pt-16 space-y-4 text-sm sm:border-l border-white/10 rounded-t-2xl sm:rounded-none max-h-[60vh] sm:max-h-none overflow-y-auto">
                        <h3 className="font-medium">Información</h3>
                        <dl className="space-y-3">
                            <div><dt className="text-white/50 text-xs">Nombre</dt><dd className="break-all">{p.originalName}</dd></div>
                            <div><dt className="text-white/50 text-xs">Fecha</dt><dd>{new Date(p.createdAt).toLocaleString("es-ES", { dateStyle: "long", timeStyle: "short" })}</dd></div>
                            <div><dt className="text-white/50 text-xs">Tamaño</dt><dd>{formatSize(p.size)}{dims ? ` · ${dims.w} × ${dims.h} px` : ""}</dd></div>
                            <div><dt className="text-white/50 text-xs">Tipo</dt><dd>{p.mimeType}</dd></div>
                        </dl>
                        <button onClick={() => onDrive(p)} className="w-full h-9 rounded-lg bg-white/10 hover:bg-white/15 inline-flex items-center justify-center gap-2"><FolderOpen className="w-4 h-4" />Ver en su carpeta</button>
                    </aside>
                )}
            </div>
        </div>,
        document.body,
    );
}
