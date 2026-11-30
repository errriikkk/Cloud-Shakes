"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export type MenuItem =
    | { type?: "item"; label: string; icon?: LucideIcon; onSelect: () => void; danger?: boolean; disabled?: boolean; hint?: string }
    | { type: "separator" }
    | { type: "label"; label: string };

/**
 * Right-click menu. Usage:
 *   const menu = useContextMenu();
 *   <div onContextMenu={e => menu.open(e, [...items])} />  ...  {menu.element}
 * Also opens from the keyboard (Shift+F10 / ContextMenu key) when wired with `menu.openAt`.
 */
export function useContextMenu() {
    const [state, setState] = useState<{ x: number; y: number; items: MenuItem[]; title?: string } | null>(null);
    const close = useCallback(() => setState(null), []);
    const open = useCallback((e: React.MouseEvent | MouseEvent, items: MenuItem[], title?: string) => {
        e.preventDefault();
        e.stopPropagation();
        setState({ x: e.clientX, y: e.clientY, items, title });
    }, []);
    const openAt = useCallback((el: HTMLElement, items: MenuItem[], title?: string) => {
        const r = el.getBoundingClientRect();
        setState({ x: r.left + 8, y: r.bottom - 4, items, title });
    }, []);
    const element = state ? <ContextMenuView {...state} onClose={close} /> : null;
    return { open, openAt, close, element, isOpen: !!state };
}

function ContextMenuView({ x, y, items, title, onClose }: { x: number; y: number; items: MenuItem[]; title?: string; onClose: () => void }) {
    const ref = useRef<HTMLDivElement>(null);
    const [pos, setPos] = useState({ left: x, top: y });
    const [active, setActive] = useState(-1);
    const actionable = items.map((it, i) => ((it.type === undefined || it.type === "item") && !(it as any).disabled ? i : -1)).filter(i => i >= 0);

    useEffect(() => {
        const el = ref.current;
        if (!el) return;
        const { width, height } = el.getBoundingClientRect();
        setPos({ left: Math.max(8, Math.min(x, window.innerWidth - width - 8)), top: Math.max(8, Math.min(y, window.innerHeight - height - 8)) });
        el.focus();
    }, [x, y]);

    useEffect(() => {
        const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
        const key = (e: KeyboardEvent) => {
            if (e.key === "Escape") { e.preventDefault(); onClose(); }
            else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                const idx = actionable.indexOf(active);
                const next = e.key === "ArrowDown" ? actionable[(idx + 1) % actionable.length] : actionable[(idx - 1 + actionable.length) % actionable.length];
                setActive(next ?? -1);
            } else if (e.key === "Enter" && active >= 0) {
                e.preventDefault();
                const it = items[active] as any; onClose(); it.onSelect();
            }
        };
        const away = () => onClose();
        window.addEventListener("mousedown", down, true);
        window.addEventListener("keydown", key, true);
        window.addEventListener("resize", away);
        window.addEventListener("scroll", away, true);
        window.addEventListener("blur", away);
        return () => {
            window.removeEventListener("mousedown", down, true);
            window.removeEventListener("keydown", key, true);
            window.removeEventListener("resize", away);
            window.removeEventListener("scroll", away, true);
            window.removeEventListener("blur", away);
        };
    }, [onClose, active, actionable, items]);

    return createPortal(
        <div ref={ref} role="menu" tabIndex={-1} onContextMenu={e => e.preventDefault()}
            className="fixed z-[200] min-w-[210px] max-w-[280px] rounded-xl border border-border bg-popover/95 backdrop-blur-md shadow-2xl shadow-black/10 p-1 text-sm outline-none shakes-pop"
            style={{ left: pos.left, top: pos.top }}>
            {title && <p className="px-2.5 pt-1.5 pb-1 text-[11px] font-medium text-muted-foreground truncate">{title}</p>}
            {items.map((it, i) => {
                if (it.type === "separator") return <div key={i} className="my-1 h-px bg-border/70" />;
                if (it.type === "label") return <p key={i} className="px-2.5 pt-1.5 pb-0.5 text-[10px] uppercase tracking-wide text-muted-foreground">{it.label}</p>;
                const Icon = it.icon;
                return (
                    <button key={i} role="menuitem" disabled={it.disabled} onMouseEnter={() => setActive(i)}
                        onClick={() => { onClose(); it.onSelect(); }}
                        className={cn("w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-left disabled:opacity-40 disabled:cursor-not-allowed",
                            active === i && "bg-muted", it.danger ? "text-red-600 dark:text-red-400" : "text-foreground")}>
                        {Icon ? <Icon className={cn("w-4 h-4 shrink-0", it.danger ? "" : "text-muted-foreground")} /> : <span className="w-4" />}
                        <span className="flex-1 truncate">{it.label}</span>
                        {it.hint && <span className="text-[11px] text-muted-foreground">{it.hint}</span>}
                    </button>
                );
            })}
        </div>,
        document.body,
    );
}
