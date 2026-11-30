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
import TextStyle from "@tiptap/extension-text-style";
import Color from "@tiptap/extension-color";
import Subscript from "@tiptap/extension-subscript";
import Superscript from "@tiptap/extension-superscript";
import FontFamily from "@tiptap/extension-font-family";
import { createPortal } from "react-dom";
import { useEffect, useCallback, useRef, useState, useMemo } from "react";
import axios from "axios";
import {
    Bold, Italic, Underline as UnderlineIcon, Strikethrough, Heading1, Heading2, Heading3, List, ListOrdered,
    CheckSquare, Quote, Code, Link as LinkIcon, Image as ImageIcon, Table as TableIcon, Undo, Redo, Minus,
    Highlighter, Type, Lightbulb, SquareCode, Loader2, AlignLeft, AlignCenter, AlignRight, AlignJustify,
    Subscript as SubIcon, Superscript as SupIcon, RemoveFormatting, Palette, Rows3, Columns3, Trash2, Merge, Split,
    ArrowUpToLine, ArrowDownToLine, ArrowLeftToLine, ArrowRightToLine, PanelTop, Info, CheckCircle2, AlertTriangle, OctagonAlert,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Callout, BlockOps, FontSize, LineHeight, Indent, PageBreak, Pagination } from "./extensions";
import { WordRibbon, type FileAction } from "./WordRibbon";
import type { DocSettings } from "@/lib/sdoc";

const TEXT_COLORS = [
    { name: "Por defecto", value: "" }, { name: "Gris", value: "#64748b" }, { name: "Rojo", value: "#dc2626" }, { name: "Naranja", value: "#ea580c" },
    { name: "Ámbar", value: "#ca8a04" }, { name: "Verde", value: "#16a34a" }, { name: "Azul", value: "#2563eb" }, { name: "Violeta", value: "#7c3aed" }, { name: "Rosa", value: "#db2777" },
];
const HIGHLIGHTS = [
    { name: "Sin resaltado", value: "" }, { name: "Amarillo", value: "#fef08a" }, { name: "Verde", value: "#bbf7d0" }, { name: "Azul", value: "#bfdbfe" },
    { name: "Violeta", value: "#ddd6fe" }, { name: "Rosa", value: "#fbcfe8" }, { name: "Gris", value: "#e2e8f0" },
];
const TONES = [
    { id: "info", label: "Información", icon: Info }, { id: "success", label: "Correcto", icon: CheckCircle2 },
    { id: "warning", label: "Atención", icon: AlertTriangle }, { id: "danger", label: "Importante", icon: OctagonAlert }, { id: "neutral", label: "Idea", icon: Lightbulb },
];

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
    /** Where to render the Word-style ribbon (a slot above the page); inline when not given. */
    ribbonTarget?: HTMLElement | null;
    docSettings?: DocSettings;
    onDocSettings?: (s: DocSettings) => void;
    onComments?: () => void;
    onFile?: (a: FileAction) => void;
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

function Swatches({ items, current, kind, onPick }: { items: { name: string; value: string }[]; current: string; kind: "text" | "highlight"; onPick: (v: string) => void }) {
    return (
        <div className="absolute top-9 left-0 z-50 w-44 rounded-lg border border-border bg-background shadow-xl p-1.5">
            <p className="px-1 pb-1 text-[10px] uppercase tracking-wide text-muted-foreground">{kind === "text" ? "Color del texto" : "Resaltado"}</p>
            <div className="grid grid-cols-5 gap-1">
                {items.map(c => (
                    <button key={c.name} type="button" title={c.name} onMouseDown={e => e.preventDefault()} onClick={() => onPick(c.value)}
                        className={cn("h-7 rounded-md border flex items-center justify-center text-xs font-semibold", current === c.value ? "ring-2 ring-foreground/40" : "border-border")}
                        style={kind === "text" ? { color: c.value || undefined } : { background: c.value || undefined }}>
                        {kind === "text" ? "A" : c.value ? "" : <span className="block w-4 h-px bg-muted-foreground rotate-45" />}
                    </button>
                ))}
            </div>
        </div>
    );
}

export function TipTapEditor({ content, onChange, editable = true, placeholder = "Escribe, o pulsa “/” para insertar un bloque…", onReady, externalVersion, minimal, ribbonTarget, docSettings, onDocSettings, onComments, onFile }: TipTapEditorProps) {
    const [findOpen, setFindOpen] = useState(false);
    const [isMounted, setIsMounted] = useState(false);
    const [slash, setSlash] = useState<{ query: string; from: number; to: number; top: number; left: number } | null>(null);
    const [slashIndex, setSlashIndex] = useState(0);
    const [palette, setPalette] = useState<"text" | "highlight" | null>(null);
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
            Highlight.configure({ multicolor: true }),
            TextStyle, Color, Subscript, Superscript, FontFamily.configure({ types: ["textStyle"] }), FontSize, LineHeight, Indent, PageBreak, Pagination,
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

            {!minimal && (ribbonTarget
                ? createPortal(<WordRibbon editor={editor} settings={docSettings || {}} onSettings={onDocSettings} onImage={() => fileRef.current?.click()} uploading={uploading} onLink={setLink} onComments={onComments} findOpen={findOpen} setFindOpen={setFindOpen} onFile={onFile} />, ribbonTarget)
                : <div className="sticky top-0 z-10 -mx-1 mb-6"><WordRibbon editor={editor} settings={docSettings || {}} onSettings={onDocSettings} onImage={() => fileRef.current?.click()} uploading={uploading} onLink={setLink} onComments={onComments} findOpen={findOpen} setFindOpen={setFindOpen} onFile={onFile} /></div>)}

            {editable && (
                <BubbleMenu editor={editor} tippyOptions={{ duration: 120, placement: "top" }} shouldShow={({ editor: e, from, to }) => from !== to && !e.isActive("codeBlock") && !e.isActive("image")}>
                    <div className="flex items-center gap-0.5 rounded-lg border border-border bg-background shadow-lg p-1">
                        <ToolbarButton icon={Bold} label="Negrita (Ctrl+B)" isActive={editor.isActive("bold")} onClick={() => editor.chain().focus().toggleBold().run()} />
                        <ToolbarButton icon={Italic} label="Cursiva (Ctrl+I)" isActive={editor.isActive("italic")} onClick={() => editor.chain().focus().toggleItalic().run()} />
                        <ToolbarButton icon={UnderlineIcon} label="Subrayado (Ctrl+U)" isActive={editor.isActive("underline")} onClick={() => editor.chain().focus().toggleUnderline().run()} />
                        <ToolbarButton icon={Strikethrough} label="Tachado" isActive={editor.isActive("strike")} onClick={() => editor.chain().focus().toggleStrike().run()} />
                        <ToolbarButton icon={Code} label="Código" isActive={editor.isActive("code")} onClick={() => editor.chain().focus().toggleCode().run()} />
                        <ToolbarButton icon={SubIcon} label="Subíndice" isActive={editor.isActive("subscript")} onClick={() => editor.chain().focus().toggleSubscript().run()} />
                        <ToolbarButton icon={SupIcon} label="Superíndice" isActive={editor.isActive("superscript")} onClick={() => editor.chain().focus().toggleSuperscript().run()} />
                        <span className="w-px h-5 bg-border mx-0.5" />
                        <div className="relative">
                            <ToolbarButton icon={Palette} label="Color del texto" isActive={palette === "text" || !!editor.getAttributes("textStyle").color} onClick={() => setPalette(v => (v === "text" ? null : "text"))} />
                            {palette === "text" && <Swatches items={TEXT_COLORS} current={editor.getAttributes("textStyle").color || ""} kind="text"
                                onPick={v => { (v ? editor.chain().focus().setColor(v) : editor.chain().focus().unsetColor()).run(); setPalette(null); }} />}
                        </div>
                        <div className="relative">
                            <ToolbarButton icon={Highlighter} label="Resaltar" isActive={palette === "highlight" || editor.isActive("highlight")} onClick={() => setPalette(v => (v === "highlight" ? null : "highlight"))} />
                            {palette === "highlight" && <Swatches items={HIGHLIGHTS} current={editor.getAttributes("highlight").color || ""} kind="highlight"
                                onPick={v => { (v ? editor.chain().focus().setHighlight({ color: v }) : editor.chain().focus().unsetHighlight()).run(); setPalette(null); }} />}
                        </div>
                        <span className="w-px h-5 bg-border mx-0.5" />
                        <ToolbarButton icon={AlignLeft} label="Alinear a la izquierda" isActive={editor.isActive({ textAlign: "left" })} onClick={() => editor.chain().focus().setTextAlign("left").run()} />
                        <ToolbarButton icon={AlignCenter} label="Centrar" isActive={editor.isActive({ textAlign: "center" })} onClick={() => editor.chain().focus().setTextAlign("center").run()} />
                        <ToolbarButton icon={AlignRight} label="Alinear a la derecha" isActive={editor.isActive({ textAlign: "right" })} onClick={() => editor.chain().focus().setTextAlign("right").run()} />
                        <ToolbarButton icon={AlignJustify} label="Justificar" isActive={editor.isActive({ textAlign: "justify" })} onClick={() => editor.chain().focus().setTextAlign("justify").run()} />
                        <span className="w-px h-5 bg-border mx-0.5" />
                        <ToolbarButton icon={LinkIcon} label="Enlace (Ctrl+K)" isActive={editor.isActive("link")} onClick={setLink} />
                        <ToolbarButton icon={Heading2} label="Convertir en título" isActive={editor.isActive("heading", { level: 2 })} onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()} />
                        <ToolbarButton icon={RemoveFormatting} label="Quitar formato" onClick={() => editor.chain().focus().unsetAllMarks().clearNodes().run()} />
                    </div>
                </BubbleMenu>
            )}

            {editable && (
                <BubbleMenu editor={editor} pluginKey="tableMenu" tippyOptions={{ duration: 120, placement: "top-start" }} shouldShow={({ editor: e, from, to }) => from === to && e.isActive("table")}>
                    <div className="flex items-center gap-0.5 rounded-lg border border-border bg-background shadow-lg p-1">
                        <ToolbarButton icon={ArrowUpToLine} label="Fila encima" onClick={() => editor.chain().focus().addRowBefore().run()} />
                        <ToolbarButton icon={ArrowDownToLine} label="Fila debajo" onClick={() => editor.chain().focus().addRowAfter().run()} />
                        <ToolbarButton icon={Rows3} label="Eliminar fila" onClick={() => editor.chain().focus().deleteRow().run()} />
                        <span className="w-px h-5 bg-border mx-0.5" />
                        <ToolbarButton icon={ArrowLeftToLine} label="Columna a la izquierda" onClick={() => editor.chain().focus().addColumnBefore().run()} />
                        <ToolbarButton icon={ArrowRightToLine} label="Columna a la derecha" onClick={() => editor.chain().focus().addColumnAfter().run()} />
                        <ToolbarButton icon={Columns3} label="Eliminar columna" onClick={() => editor.chain().focus().deleteColumn().run()} />
                        <span className="w-px h-5 bg-border mx-0.5" />
                        <ToolbarButton icon={PanelTop} label="Fila de cabecera" onClick={() => editor.chain().focus().toggleHeaderRow().run()} />
                        <ToolbarButton icon={Merge} label="Combinar celdas" disabled={!editor.can().mergeCells()} onClick={() => editor.chain().focus().mergeCells().run()} />
                        <ToolbarButton icon={Split} label="Dividir celda" disabled={!editor.can().splitCell()} onClick={() => editor.chain().focus().splitCell().run()} />
                        <span className="w-px h-5 bg-border mx-0.5" />
                        <ToolbarButton icon={Trash2} label="Eliminar tabla" onClick={() => editor.chain().focus().deleteTable().run()} />
                    </div>
                </BubbleMenu>
            )}

            {editable && (
                <BubbleMenu editor={editor} pluginKey="calloutMenu" tippyOptions={{ duration: 120, placement: "top-start" }} shouldShow={({ editor: e, from, to }) => from === to && e.isActive("callout")}>
                    <div className="flex items-center gap-0.5 rounded-lg border border-border bg-background shadow-lg p-1">
                        {TONES.map(t => (
                            <ToolbarButton key={t.id} icon={t.icon} label={t.label} isActive={editor.isActive("callout", { tone: t.id })} onClick={() => (editor.chain().focus() as any).setCalloutTone(t.id).run()} />
                        ))}
                        <span className="w-px h-5 bg-border mx-0.5" />
                        <ToolbarButton icon={Trash2} label="Quitar destacado" onClick={() => editor.chain().focus().lift("callout").run()} />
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
