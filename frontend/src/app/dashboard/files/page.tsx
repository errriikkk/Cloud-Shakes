"use client";

import { useEffect, useState, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import axios from "axios";
import { Search, HardDrive, Clock, Star, Trash2, PanelLeftClose, PanelLeftOpen, Cloud } from "lucide-react";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { FileBrowser } from "@/components/FileBrowser";
import { DriveCollection, type CollectionView } from "@/components/drive/DriveCollection";
import { FolderTree } from "@/components/drive/FolderTree";
import { API_ENDPOINTS } from "@/lib/api";
import { formatSize } from "@/lib/share";
import { cn } from "@/lib/utils";

const VIEWS: { id: "all" | CollectionView; label: string; icon: any }[] = [
    { id: "all", label: "Mi unidad", icon: HardDrive },
    { id: "recent", label: "Recientes", icon: Clock },
    { id: "starred", label: "Favoritos", icon: Star },
    { id: "trash", label: "Papelera", icon: Trash2 },
];

function StorageMeter() {
    const [u, setU] = useState<{ used: number; limit: number | null } | null>(null);
    useEffect(() => {
        const load = () => axios.get(API_ENDPOINTS.FILES.USAGE, { withCredentials: true }).then(r => setU({ used: Number(r.data.used), limit: r.data.limit === null ? null : Number(r.data.limit) })).catch(() => {});
        load();
        window.addEventListener("uploadComplete", load);
        return () => window.removeEventListener("uploadComplete", load);
    }, []);
    if (!u) return null;
    const pct = u.limit ? Math.min(100, (u.used / u.limit) * 100) : 0;
    return (
        <div className="px-3 py-3 rounded-xl border border-border bg-muted/30">
            <p className="text-xs font-medium flex items-center gap-1.5"><Cloud className="w-3.5 h-3.5" />Almacenamiento</p>
            {u.limit ? <div className="mt-2 h-1.5 rounded-full bg-muted overflow-hidden"><div className={cn("h-full rounded-full", pct > 90 ? "bg-red-500" : pct > 75 ? "bg-amber-500" : "bg-primary")} style={{ width: `${pct}%` }} /></div> : null}
            <p className="mt-1.5 text-[11px] text-muted-foreground tabular-nums">{formatSize(u.used)}{u.limit ? ` de ${formatSize(u.limit)}` : " usados"}</p>
        </div>
    );
}

function DriveContent() {
    const router = useRouter();
    const params = useSearchParams();
    const view = (params.get("view") as "all" | CollectionView) || "all";
    const folder = params.get("folder");
    const [searchQuery, setSearchQuery] = useState("");
    const [panel, setPanel] = useState(true);
    const [treeKey, setTreeKey] = useState(0);
    useDocumentTitle(view === "all" ? "Drive" : `${VIEWS.find(t => t.id === view)?.label} · Drive`);

    useEffect(() => { const v = localStorage.getItem("drive:panel"); if (v === "0") setPanel(false); }, []);
    useEffect(() => { localStorage.setItem("drive:panel", panel ? "1" : "0"); }, [panel]);
    // Keep the tree in sync with folder creation/renames/moves done in the browser
    useEffect(() => { const r = () => setTreeKey(k => k + 1); window.addEventListener("uploadComplete", r); window.addEventListener("folderUpdate", r); return () => { window.removeEventListener("uploadComplete", r); window.removeEventListener("folderUpdate", r); }; }, []);

    const setView = (v: string) => {
        const next = new URLSearchParams(params.toString());
        if (v === "all") next.delete("view"); else next.set("view", v);
        next.delete("folder");
        router.push(`/dashboard/files${next.toString() ? `?${next}` : ""}`);
    };
    const openFolder = (id: string | null) => router.push(id ? `/dashboard/files?folder=${id}` : "/dashboard/files");

    return (
        <div className="flex gap-6 items-start">
            {/* Side panel (desktop) */}
            <aside className={cn("hidden lg:flex flex-col gap-4 w-60 shrink-0 sticky top-4 max-h-[calc(100vh-6rem)]", !panel && "lg:hidden")}>
                <nav className="space-y-0.5" aria-label="Vistas de Drive">
                    {VIEWS.map(t => {
                        const active = view === t.id && (t.id !== "all" || !folder);
                        return (
                            <button key={t.id} onClick={() => setView(t.id)} aria-current={active ? "page" : undefined}
                                className={cn("w-full flex items-center gap-2.5 h-9 px-3 rounded-lg text-[13.5px] transition-colors", active ? "bg-muted text-foreground font-medium" : "text-muted-foreground hover:bg-muted/60 hover:text-foreground")}>
                                <t.icon className="w-4 h-4" />{t.label}
                            </button>
                        );
                    })}
                </nav>
                <div className="min-h-0 flex-1 flex flex-col">
                    <p className="px-3 mb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Carpetas</p>
                    <div className="overflow-y-auto pr-1 -mr-1 min-h-0"><FolderTree currentId={view === "all" ? folder : null} onOpen={openFolder} refreshKey={treeKey} /></div>
                </div>
                <StorageMeter />
            </aside>

            <div className="flex-1 min-w-0 space-y-4">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                        <button onClick={() => setPanel(p => !p)} className="hidden lg:inline-flex p-2 rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground" title={panel ? "Ocultar panel" : "Mostrar panel"}>
                            {panel ? <PanelLeftClose className="w-4 h-4" /> : <PanelLeftOpen className="w-4 h-4" />}
                        </button>
                        <div>
                            <h1 className="text-2xl font-semibold tracking-tight text-foreground">Drive</h1>
                            <p className="text-sm text-muted-foreground hidden sm:block">Archivos, carpetas y documentos en tu propio servidor.</p>
                        </div>
                    </div>
                    {view === "all" && (
                        <div className="relative w-full md:w-72">
                            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                            <input type="text" placeholder="Buscar en esta carpeta" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)}
                                className="w-full h-10 bg-muted/40 border border-transparent focus:border-border focus:bg-background rounded-xl pl-9 pr-3 text-sm placeholder:text-muted-foreground/70 focus:outline-none focus:ring-2 focus:ring-ring" />
                        </div>
                    )}
                </div>

                {/* Views as tabs on small screens */}
                <nav className="lg:hidden flex gap-1 overflow-x-auto no-scrollbar -mx-1 px-1" aria-label="Vistas de Drive">
                    {VIEWS.map(t => (
                        <button key={t.id} onClick={() => setView(t.id)} className={cn("inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-[13px] whitespace-nowrap border", view === t.id ? "bg-foreground text-background border-foreground" : "border-border text-muted-foreground")}>
                            <t.icon className="w-3.5 h-3.5" />{t.label}
                        </button>
                    ))}
                </nav>

                <div className="rounded-2xl border border-border bg-background overflow-hidden">
                    {view === "all" ? (
                        <FileBrowser refreshTrigger={0} searchQuery={searchQuery} />
                    ) : (
                        <div className="p-4 sm:p-6">
                            <DriveCollection view={view} onOpenFile={(id, folderId) => router.push(`/dashboard/files?${folderId ? `folder=${folderId}&` : ""}preview=${id}`)} />
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}

export default function DrivePage() {
    return (
        <Suspense fallback={<div className="py-20 text-center text-muted-foreground text-sm">Cargando…</div>}>
            <DriveContent />
        </Suspense>
    );
}
