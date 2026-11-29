"use client";

import { useEditor, EditorContent, BubbleMenu, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Underline from "@tiptap/extension-underline";
import Link from "@tiptap/extension-link";
import Image from "@tiptap/extension-image";
import Placeholder from "@tiptap/extension-placeholder";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import Table from "@tiptap/extension-table";
import TableRow from "@tiptap/extension-table-row";
import TableCell from "@tiptap/extension-table-cell";
import TableHeader from "@tiptap/extension-table-header";
import TextAlign from "@tiptap/extension-text-align";
import Highlight from "@tiptap/extension-highlight";
import { useEffect, useCallback, useRef, useState, useMemo } from "react";
import axios from "axios";
import {
    Bold, Italic, Underline as UnderlineIcon, Strikethrough, Heading1, Heading2, Heading3, List, ListOrdered,
    CheckSquare, Quote, Code, Link as LinkIcon, Image as ImageIcon, Table as TableIcon, Undo, Redo, Minus,
    Highlighter, Type, Lightbulb, SquareCode, Loader2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Callout, BlockOps } from "./extensions";

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000";

interface TipTapEditorProps {
    content: any;
    onChange: (content: any) => void;
    editable?: boolean;
    placeholder?: string;
    /** Receives the editor instance (export, outline navigation, import…). */
    onReady?: (editor: Editor) => void;
    /** Bump to force-apply `content` (remote collaborator edits). */
    externalVersion?: number;
    /** Hide the fixed toolbar (reading mode / distraction free). */
    minimal?: boolean;
}

/** Only a valid ProseMirror doc is passed to the editor; server metadata (__acl, __comments…) is dropped. */
function docBody(c: any): any {
    if (typeof c === "string") return c;
    if (!c || typeof c !== "object" || c.type !== "doc") return "";
    return { type: "doc", content: Array.isArray(c.content) && c.content.length ? c.content : [{ type: "paragraph" }] };
}

interface SlashItem { id: string; label: string; hint: string; icon: any; keywords: string; run: (e: Editor) => void }

function ToolbarButton({ icon: Icon, onClick, label, isActive, disabled }: { icon: any; onClick: () => void; label: string; isActive?: boolean; disabled?: boolean }) {
    return (
        <button type="button" onMouseDown={e => e.preventDefault()} onClick={onClick} disabled={disabled} title={label} aria-label={label}
            className={cn("p-1.5 rounded-md transition-colors", isActive ? "bg-foreground text-background" : "text-muted-foreground hover:bg-muted hover:text-foreground", disabled && "opacity-40 cursor-not-allowed")}>
            <Icon className="w-4 h-4" />
        </button>
    );
}

export function TipTapEditor({ content, onChange, editable = true, placeholder = "Escribe, o pulsa “/” para insertar un bloque…", onReady, externalVersion, minimal }: TipTapEditorProps) {
    const [isMounted, setIsMounted] = useState(false);
    const [slash, setSlash] = useState<{ query: string; from: number; to: number; top: number; left: number } | null>(null);
    const [slashIndex, setSlashIndex] = useState(0);
    const [uploading, setUploading] = useState(false);
    const fileRef = useRef<HTMLInputElement>(null);
    const slashRef = useRef<typeof slash>(null);
    const indexRef = useRef(0);
    const itemsRef = useRef<SlashItem[]>([]);
    slashRef.current = slash;
    indexRef.current = slashIndex;

    useEffect(() => setIsMounted(true), []);

    const uploadImage = useCallback(async (file: File, editor: Editor) => {
        setUploading(true);
        try {
            const fd = new FormData();
            fd.append("file", file);
            const { data } = await axios.post(`${API}/api/files/upload`, fd, { withCredentials: true });
            editor.chain().focus().setImage({ src: `${API}/api/files/${data.id}/preview`, alt: file.name }).run();
        } catch (e: any) {
            alert(e?.response?.data?.message || "No se pudo subir la imagen");
        } finally { setUploading(false); }
    }, []);

    const items: SlashItem[] = useMemo(() => [
        { id: "p", label: "Texto", hint: "Párrafo normal", icon: Type, keywords: "texto text parrafo", run: e => e.chain().focus().setParagraph().run() },
        { id: "h1", label: "Título 1", hint: "Encabezado grande", icon: Heading1, keywords: "h1 titulo heading", run: e => e.chain().focus().setHeading({ level: 1 }).run() },
        { id: "h2", label: "Título 2", hint: "Encabezado mediano", icon: Heading2, keywords: "h2 titulo heading", run: e => e.chain().focus().setHeading({ level: 2 }).run() },
        { id: "h3", label: "Título 3", hint: "Encabezado pequeño", icon: Heading3, keywords: "h3 titulo heading", run: e => e.chain().focus().setHeading({ level: 3 }).run() },
        { id: "ul", label: "Lista", hint: "Lista con viñetas", icon: List, keywords: "lista bullet ul", run: e => e.chain().focus().toggleBulletList().run() },
        { id: "ol", label: "Lista numerada", hint: "1, 2, 3…", icon: ListOrdered, keywords: "numerada ordered ol", run: e => e.chain().focus().toggleOrderedList().run() },
        { id: "todo", label: "Checklist", hint: "Tareas con casilla", icon: CheckSquare, keywords: "todo tareas checklist check", run: e => e.chain().focus().toggleTaskList().run() },
        { id: "quote", label: "Cita", hint: "Bloque de cita", icon: Quote, keywords: "cita quote", run: e => e.chain().focus().toggleBlockquote().run() },
        { id: "callout", label: "Destacado", hint: "Nota con icono", icon: Lightbulb, keywords: "callout destacado nota aviso", run: e => (e.chain().focus() as any).setCallout().run() },
        { id: "code", label: "Código", hint: "Bloque de código", icon: SquareCode, keywords: "codigo code", run: e => e.chain().focus().toggleCodeBlock().run() },
        { id: "table", label: "Tabla", hint: "3 × 3 con cabecera", icon: TableIcon, keywords: "tabla table", run: e => e.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
        { id: "image", label: "Imagen", hint: "Subir desde el equipo", icon: ImageIcon, keywords: "imagen image foto", run: () => fileRef.current?.click() },
        { id: "hr", label: "Separador", hint: "Línea divisoria", icon: Minus, keywords: "separador divider hr linea", run: e => e.chain().focus().setHorizontalRule().run() },
    ], []);

    const filtered = useMemo(() => {
        if (!slash) return [];
        const q = slash.query.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
        return items.filter(i => !q || `${i.label} ${i.keywords}`.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").includes(q));
    }, [slash, items]);
    itemsRef.current = filtered;

    const detectSlash = (editor: Editor) => {
        const { state, view } = editor;
        const { $from, empty } = state.selection;
        if (!empty || !$from.parent.isTextblock || $from.parent.type.name === "codeBlock") { setSlash(null); return; }
        const before = $from.parent.textBetween(0, $from.parentOffset, undefined, "￼");
        const m = /(?:^|\s)\/([\p{L}\d]{0,20})$/u.exec(before);
        if (!m) { setSlash(null); return; }
        const from = $from.pos - m[1].length - 1;
        const coords = view.coordsAtPos(from);
        const box = view.dom.getBoundingClientRect();
        setSlash({ query: m[1], from, to: $from.pos, top: coords.bottom - box.top + 6, left: coords.left - box.left });
        setSlashIndex(0);
    };

    const runSlash = (editor: Editor, item?: SlashItem) => {
        const s = slashRef.current;
        if (!s || !item) return;
        editor.chain().focus().deleteRange({ from: s.from, to: s.to }).run();
        setSlash(null);
        item.run(editor);
    };

    const editor = useEditor({
        immediatelyRender: false,
        extensions: [
            StarterKit.configure({ heading: { levels: [1, 2, 3] } }),
            Underline,
            Link.configure({ openOnClick: !editable, autolink: true, HTMLAttributes: { class: "text-foreground underline underline-offset-2", rel: "noopener noreferrer nofollow" } }),
            Image.configure({ HTMLAttributes: { class: "rounded-lg max-w-full" } }),
            Placeholder.configure({ placeholder: ({ node }) => (node.type.name === "heading" ? `Título ${node.attrs.level}` : placeholder) }),
            TaskList,
            TaskItem.configure({ nested: true }),
            Table.configure({ resizable: true }),
            TableRow, TableHeader, TableCell,
            TextAlign.configure({ types: ["heading", "paragraph"] }),
            Highlight,
            Callout,
            BlockOps,
        ],
        content: docBody(content),
        editable,
        onUpdate: ({ editor }) => { onChange(editor.getJSON()); detectSlash(editor); },
        onSelectionUpdate: ({ editor }) => detectSlash(editor),
        editorProps: {
            attributes: { class: "shakes-prose prose prose-neutral dark:prose-invert max-w-none focus:outline-none min-h-[50vh]" },
            handleKeyDown: (view, event) => {
                if (!slashRef.current) return false;
                const list = itemsRef.current;
                if (event.key === "ArrowDown") { setSlashIndex(i => (i + 1) % Math.max(1, list.length)); return true; }
                if (event.key === "ArrowUp") { setSlashIndex(i => (i - 1 + list.length) % Math.max(1, list.length)); return true; }
                if (event.key === "Enter" && list.length) { event.preventDefault(); runSlashRef.current(list[indexRef.current]); return true; }
                if (event.key === "Escape") { setSlash(null); return true; }
                return false;
            },
            handleDrop: (view, event) => {
                const file = (event as DragEvent).dataTransfer?.files?.[0];
                if (file && file.type.startsWith("image/") && editorRef.current) { event.preventDefault(); uploadImage(file, editorRef.current); return true; }
                return false;
            },
            handlePaste: (view, event) => {
                const file = event.clipboardData?.files?.[0];
                if (file && file.type.startsWith("image/") && editorRef.current) { uploadImage(file, editorRef.current); return true; }
                return false;
            },
        },
    });

    const editorRef = useRef<Editor | null>(null);
    editorRef.current = editor;
    const runSlashRef = useRef<(item?: SlashItem) => void>(() => {});
    runSlashRef.current = (item?: SlashItem) => editor && runSlash(editor, item);

    useEffect(() => { if (editor && onReady) onReady(editor); }, [editor, onReady]);
    useEffect(() => { editor?.setEditable(editable); }, [editor, editable]);

    // Apply remote (collaborator) content without clobbering the local caret when nothing changed
    useEffect(() => {
        if (!editor || externalVersion === undefined) return;
        const next = docBody(content);
        if (JSON.stringify(editor.getJSON()) === JSON.stringify(next)) return;
        const { from, to } = editor.state.selection;
        editor.commands.setContent(next, false);
        const max = editor.state.doc.content.size;
        editor.commands.setTextSelection({ from: Math.min(from, max), to: Math.min(to, max) });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [externalVersion]);

    const setLink = useCallback(() => {
        if (!editor) return;
        const prev = editor.getAttributes("link").href;
        const url = window.prompt("Enlace (URL)", prev || "https://");
        if (url === null) return;
        if (url === "") { editor.chain().focus().extendMarkRange("link").unsetLink().run(); return; }
        if (!/^(https?:|mailto:|\/)/i.test(url)) { alert("Usa una URL que empiece por https://"); return; }
        editor.chain().focus().extendMarkRange("link").setLink({ href: url }).run();
    }, [editor]);

    if (!isMounted || !editor) return <div className="min-h-[50vh] animate-pulse bg-muted/30 rounded-lg" />;

    return (
        <div className="relative">
            <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) uploadImage(f, editor); e.target.value = ""; }} />

            {editable && !minimal && (
                <div className="sticky top-0 z-10 -mx-1 mb-6 flex flex-wrap items-center gap-0.5 px-1 py-1.5 bg-background/90 backdrop-blur border-b border-border">
                    <ToolbarButton icon={Undo} label="Deshacer (Ctrl+Z)" onClick={() => editor.chain().focus().undo().run()} disabled={!editor.can().undo()} />
                    <ToolbarButton icon={Redo} label="Rehacer (Ctrl+Shift+Z)" onClick={() => editor.chain().focus().redo().run()} disabled={!editor.can().redo()} />
                    <span className="w-px h-5 bg-border mx-1" />
                    <ToolbarButton icon={Heading1} label="Título 1" isActive={editor.isActive("heading", { level: 1 })} onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()} />
                    <ToolbarButton icon={Heading2} label="Título 2" isActive={editor.isActive("heading", { level: 2 })} onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()} />
                    <ToolbarButton icon={Heading3} label="Título 3" isActive={editor.isActive("heading", { level: 3 })} onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()} />
                    <span className="w-px h-5 bg-border mx-1" />
                    <ToolbarButton icon={List} label="Lista" isActive={editor.isActive("bulletList")} onClick={() => editor.chain().focus().toggleBulletList().run()} />
                    <ToolbarButton icon={ListOrdered} label="Lista numerada" isActive={editor.isActive("orderedList")} onClick={() => editor.chain().focus().toggleOrderedList().run()} />
                    <ToolbarButton icon={CheckSquare} label="Checklist" isActive={editor.isActive("taskList")} onClick={() => editor.chain().focus().toggleTaskList().run()} />
                    <ToolbarButton icon={Quote} label="Cita" isActive={editor.isActive("blockquote")} onClick={() => editor.chain().focus().toggleBlockquote().run()} />
                    <ToolbarButton icon={Lightbulb} label="Destacado" isActive={editor.isActive("callout")} onClick={() => (editor.chain().focus() as any).setCallout().run()} />
                    <ToolbarButton icon={SquareCode} label="Bloque de código" isActive={editor.isActive("codeBlock")} onClick={() => editor.chain().focus().toggleCodeBlock().run()} />
                    <span className="w-px h-5 bg-border mx-1" />
                    <ToolbarButton icon={TableIcon} label="Tabla" onClick={() => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()} />
                    <ToolbarButton icon={uploading ? Loader2 : ImageIcon} label="Imagen" onClick={() => fileRef.current?.click()} disabled={uploading} />
                    <ToolbarButton icon={Minus} label="Separador" onClick={() => editor.chain().focus().setHorizontalRule().run()} />
                    <span className="ml-auto hidden md:inline text-[11px] text-muted-foreground pr-1">“/” bloques · Alt+↑↓ mover · Ctrl+D duplicar</span>
                </div>
            )}

            {editable && (
                <BubbleMenu editor={editor} tippyOptions={{ duration: 120, placement: "top" }} shouldShow={({ editor: e, from, to }) => from !== to && !e.isActive("codeBlock") && !e.isActive("image")}>
                    <div className="flex items-center gap-0.5 rounded-lg border border-border bg-background shadow-lg p-1">
                        <ToolbarButton icon={Bold} label="Negrita (Ctrl+B)" isActive={editor.isActive("bold")} onClick={() => editor.chain().focus().toggleBold().run()} />
                        <ToolbarButton icon={Italic} label="Cursiva (Ctrl+I)" isActive={editor.isActive("italic")} onClick={() => editor.chain().focus().toggleItalic().run()} />
                        <ToolbarButton icon={UnderlineIcon} label="Subrayado (Ctrl+U)" isActive={editor.isActive("underline")} onClick={() => editor.chain().focus().toggleUnderline().run()} />
                        <ToolbarButton icon={Strikethrough} label="Tachado" isActive={editor.isActive("strike")} onClick={() => editor.chain().focus().toggleStrike().run()} />
                        <ToolbarButton icon={Code} label="Código" isActive={editor.isActive("code")} onClick={() => editor.chain().focus().toggleCode().run()} />
                        <ToolbarButton icon={Highlighter} label="Resaltar" isActive={editor.isActive("highlight")} onClick={() => editor.chain().focus().toggleHighlight().run()} />
                        <span className="w-px h-5 bg-border mx-0.5" />
                        <ToolbarButton icon={LinkIcon} label="Enlace (Ctrl+K)" isActive={editor.isActive("link")} onClick={setLink} />
                        <ToolbarButton icon={Heading2} label="Convertir en título" isActive={editor.isActive("heading", { level: 2 })} onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()} />
                    </div>
                </BubbleMenu>
            )}

            <EditorContent editor={editor} />

            {slash && filtered.length > 0 && (
                <div className="absolute z-30 w-72 max-h-80 overflow-y-auto rounded-xl border border-border bg-background shadow-xl p-1" style={{ top: slash.top, left: Math.max(0, slash.left) }} role="listbox">
                    <p className="px-2.5 pt-1.5 pb-1 text-[11px] text-muted-foreground">Bloques</p>
                    {filtered.map((it, i) => (
                        <button key={it.id} role="option" aria-selected={i === slashIndex}
                            onMouseDown={e => { e.preventDefault(); runSlash(editor, it); }} onMouseEnter={() => setSlashIndex(i)}
                            className={cn("w-full flex items-center gap-3 px-2.5 py-1.5 rounded-lg text-left", i === slashIndex ? "bg-muted" : "")}>
                            <span className="w-8 h-8 rounded-md border border-border bg-background flex items-center justify-center shrink-0"><it.icon className="w-4 h-4" /></span>
                            <span className="min-w-0"><span className="block text-sm">{it.label}</span><span className="block text-xs text-muted-foreground truncate">{it.hint}</span></span>
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}
