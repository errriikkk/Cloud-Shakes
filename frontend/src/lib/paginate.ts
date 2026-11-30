// Page layout for the document "print view": pushes top-level blocks that would cross the bottom
// margin (or that follow a manual page break) to the top of the next page, Word-style.
// Blocks taller than a whole page are left in place (they flow across the gap).
import type { Editor } from "@tiptap/react";
import { paginationKey } from "@/components/editor/extensions";

export const PAGE_GAP = 28; // grey space between sheets, px

function topWithin(el: HTMLElement, root: HTMLElement) {
    let y = 0;
    let e: HTMLElement | null = el;
    while (e && e !== root) { y += e.offsetTop; e = e.offsetParent as HTMLElement | null; }
    return e === root ? y : NaN;
}

/** Returns the number of pages; dispatches new spacer heights when the layout changed. */
export function paginate(editor: Editor, sheet: HTMLElement, geo: { H: number; my: number }): number {
    const view = editor.view;
    const span = geo.H + PAGE_GAP;
    const contentTop = (p: number) => p * span + geo.my;
    const contentBottom = (p: number) => p * span + geo.H - geo.my;
    const usable = geo.H - 2 * geo.my;
    const current = paginationKey.getState(view.state)?.offsets || {};

    const next: Record<number, number> = {};
    let oldShift = 0;   // spacer height currently rendered before this block
    let added = 0;      // spacer height in the new layout before this block
    let lastBottom = 0;
    let breakPage = -1; // page of a manual page break; the next block starts after it

    view.state.doc.forEach((node, offset) => {
        const el = view.nodeDOM(offset) as HTMLElement | null;
        if (!el || !(el instanceof HTMLElement)) return;
        oldShift += current[offset] || 0;
        const natural = topWithin(el, sheet) - oldShift;
        if (Number.isNaN(natural)) return;
        const h = el.offsetHeight;
        const y = natural + added;
        const p = Math.max(0, Math.floor(y / span));
        let gap = 0;
        if (breakPage >= 0) gap = Math.max(0, contentTop(breakPage + 1) - y);
        else if (y + h > contentBottom(p) && h <= usable) gap = contentTop(p + 1) - y;
        else if (p > 0 && y < contentTop(p)) gap = contentTop(p) - y; // started in the gap / top margin
        breakPage = node.type.name === "pageBreak" ? Math.floor((y + gap) / span) : -1;
        if (gap > 0.5) { next[offset] = Math.round(gap); added += Math.round(gap); }
        lastBottom = y + gap + h;
    });

    const changed = Object.keys(next).length !== Object.keys(current).length
        || Object.entries(next).some(([k, v]) => Math.abs((current as any)[k] - v) > 1);
    if (changed) view.dispatch(view.state.tr.setMeta(paginationKey, { offsets: next }).setMeta("addToHistory", false));
    return Math.max(1, Math.floor(Math.max(0, lastBottom + geo.my - 1) / span) + 1);
}

export function clearPagination(editor: Editor) {
    const st = paginationKey.getState(editor.view.state);
    if (st && Object.keys(st.offsets).length) editor.view.dispatch(editor.view.state.tr.setMeta(paginationKey, { offsets: {} }).setMeta("addToHistory", false));
}
