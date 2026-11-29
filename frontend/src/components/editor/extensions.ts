import { Extension, Node, mergeAttributes } from "@tiptap/core";

/** Callout: highlighted note block with an emoji and a tone. */
export const Callout = Node.create({
    name: "callout",
    group: "block",
    content: "block+",
    defining: true,
    addAttributes() {
        return {
            emoji: { default: "💡", parseHTML: el => el.getAttribute("data-emoji") || "💡", renderHTML: a => ({ "data-emoji": a.emoji }) },
            tone: { default: "neutral", parseHTML: el => el.getAttribute("data-tone") || "neutral", renderHTML: a => ({ "data-tone": a.tone }) },
        };
    },
    parseHTML() { return [{ tag: 'div[data-type="callout"]' }]; },
    renderHTML({ HTMLAttributes, node }) {
        return ["div", mergeAttributes(HTMLAttributes, { "data-type": "callout", class: "shakes-callout" }),
            ["span", { class: "shakes-callout-emoji", contenteditable: "false" }, node.attrs.emoji],
            ["div", { class: "shakes-callout-body" }, 0]];
    },
    addCommands() {
        return {
            setCallout: (attrs?: { emoji?: string; tone?: string }) => ({ commands }: any) => commands.wrapIn(this.name, attrs),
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
