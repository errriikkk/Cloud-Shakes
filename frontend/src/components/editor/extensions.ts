import { Extension, Node, mergeAttributes } from "@tiptap/core";

/** Callout: highlighted note block with a tone (info, success, warning, danger, neutral). The icon is drawn by CSS. */
export const CALLOUT_TONES = ["info", "success", "warning", "danger", "neutral"] as const;
export const Callout = Node.create({
    name: "callout",
    group: "block",
    content: "block+",
    defining: true,
    addAttributes() {
        return {
            tone: {
                default: "info",
                parseHTML: el => { const t = el.getAttribute("data-tone") || "info"; return (CALLOUT_TONES as readonly string[]).includes(t) ? t : "info"; },
                renderHTML: a => ({ "data-tone": a.tone === "neutral" && !a.tone ? "info" : a.tone }),
            },
        };
    },
    parseHTML() { return [{ tag: 'div[data-type="callout"]' }]; },
    renderHTML({ HTMLAttributes }) {
        return ["div", mergeAttributes(HTMLAttributes, { "data-type": "callout", class: "shakes-callout" }),
            ["span", { class: "shakes-callout-icon", contenteditable: "false", "aria-hidden": "true" }],
            ["div", { class: "shakes-callout-body" }, 0]];
    },
    addCommands() {
        return {
            setCallout: (attrs?: { tone?: string }) => ({ commands }: any) => commands.wrapIn(this.name, attrs),
            setCalloutTone: (tone: string) => ({ commands }: any) => commands.updateAttributes(this.name, { tone }),
        } as any;
    },
});

/** Top-level block index containing the selection. */
function currentBlock(state: any) {
    const { $from } = state.selection;
    if ($from.depth < 1) return null;
    const index = $from.index(0);
    const node = state.doc.child(index);
    let pos = 0;
    for (let i = 0; i < index; i++) pos += state.doc.child(i).nodeSize;
    return { index, node, pos };
}

/** Keyboard block operations: Alt+↑/↓ move, Mod+D duplicate. */
export const BlockOps = Extension.create({
    name: "blockOps",
    addKeyboardShortcuts() {
        const move = (dir: -1 | 1) => () => {
            const { state, view } = this.editor;
            const cur = currentBlock(state);
            if (!cur) return false;
            const target = cur.index + dir;
            if (target < 0 || target >= state.doc.childCount) return true;
            const other = state.doc.child(target);
            const offset = state.selection.from - cur.pos;
            let tr = state.tr;
            if (dir === -1) {
                const otherPos = cur.pos - other.nodeSize;
                tr = tr.delete(cur.pos, cur.pos + cur.node.nodeSize).insert(otherPos, cur.node);
                tr = tr.setSelection((state.selection.constructor as any).near(tr.doc.resolve(otherPos + offset)));
            } else {
                const otherEnd = cur.pos + cur.node.nodeSize + other.nodeSize;
                tr = tr.insert(otherEnd, cur.node).delete(cur.pos, cur.pos + cur.node.nodeSize);
                const newPos = cur.pos + other.nodeSize;
                tr = tr.setSelection((state.selection.constructor as any).near(tr.doc.resolve(newPos + offset)));
            }
            view.dispatch(tr.scrollIntoView());
            return true;
        };
        return {
            "Alt-ArrowUp": move(-1),
            "Alt-ArrowDown": move(1),
            "Mod-d": () => {
                const { state, view } = this.editor;
                const cur = currentBlock(state);
                if (!cur) return false;
                view.dispatch(state.tr.insert(cur.pos + cur.node.nodeSize, cur.node.copy(cur.node.content)).scrollIntoView());
                return true;
            },
        };
    },
});

/** Font size on text (textStyle mark), e.g. "12pt". */
export const FontSize = Extension.create({
    name: "fontSize",
    addGlobalAttributes() {
        return [{
            types: ["textStyle"],
            attributes: {
                fontSize: {
                    default: null,
                    parseHTML: el => (el as HTMLElement).style.fontSize || null,
                    renderHTML: a => (a.fontSize ? { style: `font-size: ${a.fontSize}` } : {}),
                },
            },
        }];
    },
    addCommands() {
        return {
            setFontSize: (size: string) => ({ chain }: any) => chain().setMark("textStyle", { fontSize: size }).run(),
            unsetFontSize: () => ({ chain }: any) => chain().setMark("textStyle", { fontSize: null }).removeEmptyTextStyle().run(),
        } as any;
    },
});

/** Paragraph line spacing (1, 1.15, 1.5, 2…). */
export const LineHeight = Extension.create({
    name: "lineHeight",
    addGlobalAttributes() {
        return [{
            types: ["paragraph", "heading"],
            attributes: {
                lineHeight: {
                    default: null,
                    parseHTML: el => (el as HTMLElement).style.lineHeight || null,
                    renderHTML: a => (a.lineHeight ? { style: `line-height: ${a.lineHeight}` } : {}),
                },
            },
        }];
    },
    addCommands() {
        return {
            setLineHeight: (v: string | null) => ({ chain }: any) => chain().updateAttributes("paragraph", { lineHeight: v }).updateAttributes("heading", { lineHeight: v }).run(),
        } as any;
    },
});

/** Paragraph indentation (Tab / Shift+Tab outside lists and tables). */
export const Indent = Extension.create({
    name: "indent",
    priority: 50, // tables and lists handle Tab first
    addGlobalAttributes() {
        return [{
            types: ["paragraph", "heading"],
            attributes: {
                indent: {
                    default: 0,
                    parseHTML: el => parseInt((el as HTMLElement).getAttribute("data-indent") || "0", 10) || 0,
                    renderHTML: a => (a.indent ? { "data-indent": a.indent, style: `margin-left: ${a.indent * 2}em` } : {}),
                },
            },
        }];
    },
    addCommands() {
        const step = (delta: number) => ({ tr, state }: any) => {
            const { from, to } = state.selection;
            let changed = false;
            state.doc.nodesBetween(from, to, (node: any, pos: number) => {
                if (node.type.name !== "paragraph" && node.type.name !== "heading") return;
                const cur = node.attrs.indent || 0;
                const next = Math.max(0, Math.min(8, cur + delta));
                if (next !== cur) { tr.setNodeMarkup(pos, undefined, { ...node.attrs, indent: next }); changed = true; }
            });
            return changed;
        };
        return { indent: () => step(1), outdent: () => step(-1) } as any;
    },
    addKeyboardShortcuts() {
        const item = () => (this.editor.isActive("taskItem") ? "taskItem" : this.editor.isActive("listItem") ? "listItem" : null);
        return {
            Tab: () => { const it = item(); return it ? this.editor.commands.sinkListItem(it) : (this.editor.commands as any).indent(); },
            "Shift-Tab": () => { const it = item(); return it ? this.editor.commands.liftListItem(it) : (this.editor.commands as any).outdent(); },
        };
    },
});

/** Manual page break (Ctrl+Enter). Printed as a real page break. */
export const PageBreak = Node.create({
    name: "pageBreak",
    group: "block",
    atom: true,
    selectable: true,
    parseHTML() { return [{ tag: 'div[data-type="page-break"]' }]; },
    renderHTML() { return ["div", { "data-type": "page-break", class: "shakes-page-break" }]; },
    addCommands() {
        return { setPageBreak: () => ({ commands }: any) => commands.insertContent([{ type: this.name }, { type: "paragraph" }]) } as any;
    },
    addKeyboardShortcuts() { return { "Mod-Enter": () => (this.editor.commands as any).setPageBreak() }; },
});
