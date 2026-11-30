"use client";
// User-defined sidebar layout: pinned items, hidden items, and the order of sections and items.
// Stored per user in this browser (localStorage) and synchronised across tabs.
import { useCallback, useEffect, useState } from "react";
import type { NavItem, NavSection } from "@/lib/navigation";

export interface SidebarLayout {
    sectionOrder: string[];
    itemOrder: Record<string, string[]>; // sectionId -> hrefs
    hidden: string[];
    pinned: string[];
}

const EMPTY: SidebarLayout = { sectionOrder: [], itemOrder: {}, hidden: [], pinned: [] };
const key = (userId?: string) => `shakes:sidebar:v1:${userId || "anon"}`;
const EVENT = "shakes:sidebar-layout";

function read(userId?: string): SidebarLayout {
    if (typeof window === "undefined") return EMPTY;
    try { return { ...EMPTY, ...JSON.parse(localStorage.getItem(key(userId)) || "{}") }; } catch { return EMPTY; }
}

export function useSidebarLayout(userId?: string) {
    const [layout, setLayout] = useState<SidebarLayout>(EMPTY);
    useEffect(() => {
        setLayout(read(userId));
        const sync = () => setLayout(read(userId));
        window.addEventListener(EVENT, sync);
        window.addEventListener("storage", sync);
        return () => { window.removeEventListener(EVENT, sync); window.removeEventListener("storage", sync); };
    }, [userId]);

    const save = useCallback((next: SidebarLayout) => {
        localStorage.setItem(key(userId), JSON.stringify(next));
        setLayout(next);
        window.dispatchEvent(new Event(EVENT));
    }, [userId]);

    const update = useCallback((fn: (l: SidebarLayout) => SidebarLayout) => save(fn(read(userId))), [save, userId]);
    const reset = useCallback(() => save(EMPTY), [save]);
    return { layout, save, update, reset };
}

const byOrder = <T,>(list: T[], order: string[], id: (x: T) => string) => {
    const pos = new Map(order.map((o, i) => [o, i]));
    return [...list].sort((a, b) => (pos.get(id(a)) ?? 1e3 + list.indexOf(a)) - (pos.get(id(b)) ?? 1e3 + list.indexOf(b)));
};

/** Applies the layout to the permission-filtered sections. `includeHidden` keeps hidden items (for the editor). */
export function applyLayout(sections: NavSection[], layout: SidebarLayout, includeHidden = false): NavSection[] {
    const all = new Map<string, NavItem>();
    sections.forEach(s => s.items.forEach(i => all.set(i.href, i)));
    const pinned = layout.pinned.map(h => all.get(h)).filter((x): x is NavItem => !!x && (includeHidden || !layout.hidden.includes(x.href)));
    const ordered = byOrder(sections, layout.sectionOrder, s => s.id).map(s => ({
        ...s,
        items: byOrder(s.items, layout.itemOrder[s.id] || [], i => i.href)
            .filter(i => !layout.pinned.includes(i.href))
            .filter(i => includeHidden || !layout.hidden.includes(i.href)),
    })).filter(s => s.items.length > 0);
    return pinned.length ? [{ id: "pinned", label: "Fijados", items: pinned }, ...ordered] : ordered;
}

/** Moves an item one position within its section (dir -1 / +1). */
export function moveItem(layout: SidebarLayout, sections: NavSection[], href: string, dir: -1 | 1): SidebarLayout {
    const section = sections.find(s => s.items.some(i => i.href === href));
    if (!section) return layout;
    if (section.id === "pinned") {
        const list = [...layout.pinned]; const i = list.indexOf(href); const j = i + dir;
        if (i < 0 || j < 0 || j >= list.length) return layout;
        [list[i], list[j]] = [list[j], list[i]];
        return { ...layout, pinned: list };
    }
    const list = section.items.map(i => i.href); const i = list.indexOf(href); const j = i + dir;
    if (j < 0 || j >= list.length) return layout;
    [list[i], list[j]] = [list[j], list[i]];
    return { ...layout, itemOrder: { ...layout.itemOrder, [section.id]: list } };
}

export function reorder<T>(list: T[], from: number, to: number) {
    const next = [...list];
    const [x] = next.splice(from, 1);
    next.splice(to, 0, x);
    return next;
}
