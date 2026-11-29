"use client";

import { useState, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Search, HardDrive, Clock, Star, Trash2 } from "lucide-react";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { FileBrowser } from "@/components/FileBrowser";
import { DriveCollection, type CollectionView } from "@/components/drive/DriveCollection";
import { cn } from "@/lib/utils";

const TABS: { id: "all" | CollectionView; label: string; icon: any }[] = [
    { id: "all", label: "Mi unidad", icon: HardDrive },
    { id: "recent", label: "Recientes", icon: Clock },
    { id: "starred", label: "Favoritos", icon: Star },
    { id: "trash", label: "Papelera", icon: Trash2 },
];

function DriveContent() {
    const router = useRouter();
    const params = useSearchParams();
    const view = (params.get("view") as "all" | CollectionView) || "all";
    const [searchQuery, setSearchQuery] = useState("");
    useDocumentTitle(view === "all" ? "Drive" : `${TABS.find(t => t.id === view)?.label} · Drive`);

    const setView = (v: string) => {
        const next = new URLSearchParams(params.toString());
        if (v === "all") next.delete("view"); else next.set("view", v);
        next.delete("folder");
        router.push(`/dashboard/files${next.toString() ? `?${next}` : ""}`);
    };

    return (
        <div className="space-y-5">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
                <div>
                    <h1 className="text-2xl font-semibold tracking-tight text-foreground">Drive</h1>
                    <p className="text-sm text-muted-foreground">Tus archivos y carpetas, en tu propio servidor.</p>
                </div>
                {view === "all" && (
                    <div className="relative w-full md:w-64">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                        <input
                            type="text"
                            placeholder="Buscar en esta carpeta"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            className="w-full h-9 bg-background border border-border rounded-lg pl-9 pr-3 text-sm placeholder:text-muted-foreground/70 focus:outline-none focus:ring-2 focus:ring-ring"
                        />
                    </div>
                )}
            </div>

            <nav className="flex gap-1 border-b border-border -mb-px overflow-x-auto no-scrollbar" aria-label="Vistas de Drive">
                {TABS.map(t => (
                    <button key={t.id} onClick={() => setView(t.id)} aria-current={view === t.id ? "page" : undefined}
                        className={cn("relative inline-flex items-center gap-2 h-10 px-3 text-[13.5px] whitespace-nowrap transition-colors",
                            view === t.id ? "text-foreground font-medium" : "text-muted-foreground hover:text-foreground")}>
                        <t.icon className="w-4 h-4" /> {t.label}
                        {view === t.id && <span className="absolute left-2 right-2 -bottom-px h-[2px] rounded-full bg-foreground" />}
                    </button>
                ))}
            </nav>

            {view === "all" ? (
                <FileBrowser refreshTrigger={0} searchQuery={searchQuery} />
            ) : (
                <DriveCollection
                    view={view}
                    onOpenFile={(id, folderId) => router.push(`/dashboard/files?${folderId ? `folder=${folderId}&` : ""}preview=${id}`)}
                />
            )}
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
