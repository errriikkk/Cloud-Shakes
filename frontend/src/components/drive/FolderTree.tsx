"use client";

import { useCallback, useEffect, useState } from "react";
import axios from "axios";
import { ChevronRight, Folder, FolderOpen, Loader2 } from "lucide-react";
import { API_ENDPOINTS } from "@/lib/api";
import { cn } from "@/lib/utils";

type Node = { id: string; name: string; parentId: string | null };

/** Lazy Drive folder tree; expands the ancestors of the current folder automatically. */
export function FolderTree({ currentId, onOpen, refreshKey = 0 }: { currentId: string | null; onOpen: (id: string | null) => void; refreshKey?: number }) {
    const [children, setChildren] = useState<Record<string, Node[] | undefined>>({});
    const [expanded, setExpanded] = useState<Set<string>>(new Set(["root"]));
    const [loading, setLoading] = useState<Set<string>>(new Set());

    const fetchChildren = useCallback(async (id: string) => {
        setLoading(l => new Set(l).add(id));
        try {
            const { data } = await axios.get(API_ENDPOINTS.FOLDERS.BASE, { params: id === "root" ? {} : { parentId: id }, withCredentials: true });
            const list: Node[] = (Array.isArray(data) ? data : []).sort((a: Node, b: Node) => a.name.localeCompare(b.name, "es"));
            setChildren(c => ({ ...c, [id]: list }));
        } catch { setChildren(c => ({ ...c, [id]: [] })); }
        finally { setLoading(l => { const n = new Set(l); n.delete(id); return n; }); }
    }, []);

    // Reload what is visible when something changes in the Drive
    useEffect(() => { setChildren({}); fetchChildren("root"); expanded.forEach(id => id !== "root" && fetchChildren(id)); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [refreshKey, fetchChildren]);

    // Open the path to the current folder
    useEffect(() => {
        if (!currentId) return;
        axios.get(API_ENDPOINTS.FOLDERS.DETAIL(currentId), { withCredentials: true }).then(({ data }) => {
            const ids: string[] = (data?.trail || []).map((t: any) => t.id).filter(Boolean);
            setExpanded(e => { const n = new Set(e); ids.slice(0, -1).forEach(id => n.add(id)); return n; });
            ids.slice(0, -1).forEach(id => { if (!children[id]) fetchChildren(id); });
        }).catch(() => {});
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [currentId]);

    const toggle = (id: string) => {
        setExpanded(e => { const n = new Set(e); if (n.has(id)) n.delete(id); else { n.add(id); if (!children[id]) fetchChildren(id); } return n; });
    };

    const render = (parent: string, depth: number) => {
        const list = children[parent];
        if (!list) return loading.has(parent) ? <div className="py-1 flex" style={{ paddingLeft: 12 + depth * 14 }}><Loader2 className="w-3.5 h-3.5 animate-spin text-muted-foreground" /></div> : null;
        if (list.length === 0 && parent === "root") return <p className="px-3 py-1.5 text-xs text-muted-foreground">Sin carpetas todavía</p>;
        return list.map(f => {
            const open = expanded.has(f.id);
            const active = currentId === f.id;
            const leaf = children[f.id]?.length === 0;
            return (
                <div key={f.id}>
                    <div className={cn("group flex items-center h-8 rounded-lg pr-2 text-[13px] cursor-pointer", active ? "bg-primary/10 text-foreground font-medium" : "text-muted-foreground hover:bg-muted hover:text-foreground")}
                        style={{ paddingLeft: 4 + depth * 14 }} onClick={() => onOpen(f.id)}>
                        <button onClick={e => { e.stopPropagation(); toggle(f.id); }} className={cn("w-5 h-5 flex items-center justify-center rounded shrink-0", leaf && "invisible")} aria-label={open ? "Contraer" : "Expandir"}>
                            <ChevronRight className={cn("w-3.5 h-3.5 transition-transform", open && "rotate-90")} />
                        </button>
                        {open || active ? <FolderOpen className="w-4 h-4 mr-2 shrink-0 text-sky-600 dark:text-sky-400" strokeWidth={1.75} /> : <Folder className="w-4 h-4 mr-2 shrink-0 text-sky-600/80 dark:text-sky-400/80" strokeWidth={1.75} />}
                        <span className="truncate">{f.name}</span>
                    </div>
                    {open && render(f.id, depth + 1)}
                </div>
            );
        });
    };

    return <div className="space-y-px">{render("root", 0)}</div>;
}
