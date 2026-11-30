"use client";

import { useState } from "react";
import { Eye, EyeOff, GripVertical, Pin, PinOff, RotateCcw, ChevronUp, ChevronDown } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import type { NavSection } from "@/lib/navigation";
import { SidebarLayout, applyLayout, reorder } from "@/lib/sidebarLayout";
import { cn } from "@/lib/utils";

/** Drag to reorder sections and items, hide or pin items. Changes apply immediately. */
export function SidebarCustomizer({ open, onClose, sections, layout, save, reset }: {
    open: boolean; onClose: () => void; sections: NavSection[]; layout: SidebarLayout; save: (l: SidebarLayout) => void; reset: () => void;
}) {
    const [drag, setDrag] = useState<{ kind: "section" | "item"; section: string; index: number } | null>(null);
    const [over, setOver] = useState<string | null>(null);
    const view = applyLayout(sections, layout);
    // Full ordered lists including pinned items, so pinning does not lose the original position
    const fullView = applyLayout(sections, { ...layout, pinned: [] }, true);

    const setSectionOrder = (ids: string[]) => save({ ...layout, sectionOrder: ids });
    const setItemOrder = (sid: string, hrefs: string[]) => save({ ...layout, itemOrder: { ...layout.itemOrder, [sid]: hrefs } });
    const toggle = (list: "hidden" | "pinned", href: string) => save({ ...layout, [list]: layout[list].includes(href) ? layout[list].filter(h => h !== href) : [...layout[list], href] });

    const dropSection = (to: number) => {
        if (!drag || drag.kind !== "section") return;
        setSectionOrder(reorder(fullView.map(s => s.id), drag.index, to));
    };
    const dropItem = (sid: string, to: number) => {
        if (!drag || drag.kind !== "item" || drag.section !== sid) return;
        const s = fullView.find(x => x.id === sid)!;
        setItemOrder(sid, reorder(s.items.map(i => i.href), drag.index, to));
    };

    return (
        <Modal isOpen={open} onClose={onClose} title="Personalizar barra lateral" description="Arrastra para ordenar. Fija lo que más uses y oculta lo que no necesites." width="max-w-lg">
            <div className="space-y-4">
                {layout.pinned.length > 0 && (
                    <div className="rounded-xl border border-border p-2">
                        <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Fijados</p>
                        {layout.pinned.map((href, i) => {
                            const item = fullView.flatMap(s => s.items).find(x => x.href === href);
                            if (!item) return null;
                            const Icon = item.icon;
                            return (
                                <div key={href} className="flex items-center gap-2 h-9 px-2 rounded-lg hover:bg-muted/50">
                                    <Icon className="w-4 h-4 text-muted-foreground" /><span className="flex-1 text-sm">{item.label}</span>
                                    <button disabled={i === 0} onClick={() => save({ ...layout, pinned: reorder(layout.pinned, i, i - 1) })} className="p-1 rounded text-muted-foreground hover:text-foreground disabled:opacity-30" aria-label="Subir"><ChevronUp className="w-4 h-4" /></button>
                                    <button disabled={i === layout.pinned.length - 1} onClick={() => save({ ...layout, pinned: reorder(layout.pinned, i, i + 1) })} className="p-1 rounded text-muted-foreground hover:text-foreground disabled:opacity-30" aria-label="Bajar"><ChevronDown className="w-4 h-4" /></button>
                                    <button onClick={() => toggle("pinned", href)} className="p-1 rounded text-muted-foreground hover:text-foreground" title="Desfijar"><PinOff className="w-4 h-4" /></button>
                                </div>
                            );
                        })}
                    </div>
                )}
                <div className="space-y-2 max-h-[55vh] overflow-y-auto pr-1">
                    {fullView.map((s, si) => (
                        <div key={s.id} draggable onDragStart={() => setDrag({ kind: "section", section: s.id, index: si })} onDragEnd={() => { setDrag(null); setOver(null); }}
                            onDragOver={e => { if (drag?.kind === "section") { e.preventDefault(); setOver(`s:${s.id}`); } }} onDrop={() => dropSection(si)}
                            className={cn("rounded-xl border p-2 bg-background", over === `s:${s.id}` ? "border-primary/50" : "border-border")}>
                            <div className="flex items-center gap-2 px-1 pb-1 cursor-grab active:cursor-grabbing">
                                <GripVertical className="w-4 h-4 text-muted-foreground" />
                                <p className="flex-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{s.label}</p>
                            </div>
                            {s.items.map((item, ii) => {
                                const Icon = item.icon;
                                const hidden = layout.hidden.includes(item.href);
                                const pinned = layout.pinned.includes(item.href);
                                return (
                                    <div key={item.href} draggable onDragStart={e => { e.stopPropagation(); setDrag({ kind: "item", section: s.id, index: ii }); }} onDragEnd={() => { setDrag(null); setOver(null); }}
                                        onDragOver={e => { if (drag?.kind === "item" && drag.section === s.id) { e.preventDefault(); e.stopPropagation(); setOver(`i:${item.href}`); } }}
                                        onDrop={e => { e.stopPropagation(); dropItem(s.id, ii); }}
                                        className={cn("flex items-center gap-2 h-9 px-2 rounded-lg cursor-grab active:cursor-grabbing", over === `i:${item.href}` ? "bg-primary/10" : "hover:bg-muted/50", hidden && "opacity-50")}>
                                        <GripVertical className="w-3.5 h-3.5 text-muted-foreground/60" />
                                        <Icon className="w-4 h-4 text-muted-foreground" />
                                        <span className={cn("flex-1 text-sm", hidden && "line-through")}>{item.label}</span>
                                        <button onClick={() => toggle("pinned", item.href)} className={cn("p-1 rounded hover:text-foreground", pinned ? "text-foreground" : "text-muted-foreground")} title={pinned ? "Desfijar" : "Fijar arriba"}>{pinned ? <PinOff className="w-4 h-4" /> : <Pin className="w-4 h-4" />}</button>
                                        <button onClick={() => toggle("hidden", item.href)} className="p-1 rounded text-muted-foreground hover:text-foreground" title={hidden ? "Mostrar" : "Ocultar"}>{hidden ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}</button>
                                    </div>
                                );
                            })}
                        </div>
                    ))}
                </div>
                {view.length === 0 && <p className="text-sm text-muted-foreground">Has ocultado todo. Ajustes siempre está disponible en el menú de usuario.</p>}
                <div className="flex justify-between gap-2 pt-2 border-t border-border">
                    <Button variant="ghost" className="rounded-lg" onClick={reset}><RotateCcw className="w-4 h-4 mr-1.5" />Restablecer</Button>
                    <Button className="rounded-lg" onClick={onClose}>Listo</Button>
                </div>
            </div>
        </Modal>
    );
}
