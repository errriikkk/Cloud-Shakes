"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import axios from "axios";
import { useEditor, EditorContent, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import Link from "@tiptap/extension-link";
import Highlight from "@tiptap/extension-highlight";
import Underline from "@tiptap/extension-underline";
import {
    StickyNote, Plus, Search, Pin, PinOff, Lock, Users, Trash2, Copy, Download, ArrowLeft, Bold, Italic, Underline as UnderlineIcon,
    Strikethrough, List, ListOrdered, ListChecks, Heading2, Quote, Code, Highlighter, LayoutGrid, Rows3, Check, Loader2, AlertCircle,
    Palette, MoreHorizontal, X,
} from "lucide-react";
import { API_ENDPOINTS } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { usePermission } from "@/hooks/usePermission";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { PermissionGuard } from "@/components/PermissionGuard";
import { ConfirmModal } from "@/components/ConfirmModal";
import { Modal } from "@/components/ui/Modal";
import { useContextMenu, type MenuItem } from "@/components/ui/ContextMenu";
import { cn } from "@/lib/utils";

type Note = { id: string; title: string; content: string; scope: "private" | "workspace"; color: string; pinned: boolean; ownerId: string; createdAt: string; updatedAt: string; owner?: { id: string; username: string; displayName?: string } | null };
type Filter = "all" | "pinned" | "private" | "workspace";

const COLORS: Record<string, { label: string; dot: string; card: string; bar: string }> = {
    default: { label: "Sin color", dot: "bg-muted-foreground/40", card: "bg-card", bar: "bg-transparent" },
    yellow: { label: "Amarillo", dot: "bg-amber-400", card: "bg-amber-50 dark:bg-amber-500/10", bar: "bg-amber-400" },
    green: { label: "Verde", dot: "bg-emerald-500", card: "bg-emerald-50 dark:bg-emerald-500/10", bar: "bg-emerald-500" },
    blue: { label: "Azul", dot: "bg-sky-500", card: "bg-sky-50 dark:bg-sky-500/10", bar: "bg-sky-500" },
    purple: { label: "Violeta", dot: "bg-violet-500", card: "bg-violet-50 dark:bg-violet-500/10", bar: "bg-violet-500" },
    red: { label: "Rojo", dot: "bg-rose-500", card: "bg-rose-50 dark:bg-rose-500/10", bar: "bg-rose-500" },
};
const colorOf = (c: string) => COLORS[c] || COLORS.default;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** Notes used to be plain text; new ones are HTML from the editor. */
const toHtml = (c: string) => (/^\s*</.test(c || "") ? c : (c || "").split(/\n{2,}/).map(p => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`).join(""));
const plain = (c: string) => (/^\s*</.test(c || "") ? (c || "").replace(/<li[^>]*>/g, "\n• ").replace(/<\/(p|h\d|li|blockquote)>/g, "\n").replace(/<br\s*\/?>/g, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">") : c || "").trim();
const when = (iso: string) => {
    const d = new Date(iso), now = new Date();
    if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });
    const diff = (now.getTime() - d.getTime()) / 86400000;
    if (diff < 7) return d.toLocaleDateString("es-ES", { weekday: "long" });
    return d.toLocaleDateString("es-ES", { day: "numeric", month: "short", year: d.getFullYear() === now.getFullYear() ? undefined : "numeric" });
};

function Tool({ icon: Icon, label, on, active }: { icon: any; label: string; on: () => void; active?: boolean }) {
    return <button type="button" title={label} aria-label={label} onMouseDown={e => e.preventDefault()} onClick={on}
        className={cn("p-1.5 rounded-md", active ? "bg-foreground text-background" : "text-muted-foreground hover:bg-muted hover:text-foreground")}><Icon className="w-4 h-4" /></button>;
}

/** Editor pane: title + rich text, autosaves (one request at a time, latest wins). */
function NoteEditor({ note, canEdit, onSaved, onBack, onAction }: { note: Note; canEdit: boolean; onSaved: (n: Note) => void; onBack?: () => void; onAction: (a: "pin" | "color" | "scope" | "delete" | "duplicate" | "export", v?: string) => void }) {
    const [title, setTitle] = useState(note.title);
    const [state, setState] = useState<"idle" | "dirty" | "saving" | "saved" | "error">("idle");
    const [colorOpen, setColorOpen] = useState(false);
    const pending = useRef<{ title?: string; content?: string }>({});
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const flight = useRef(false);

    const flush = useCallback(async () => {
        if (flight.current || !Object.keys(pending.current).length) return;
        const body = pending.current; pending.current = {};
        flight.current = true; setState("saving");
        try {
            const { data } = await axios.put(API_ENDPOINTS.NOTES.DETAIL(note.id), body, { withCredentials: true });
            onSaved(data);
            flight.current = false;
            if (Object.keys(pending.current).length) flush(); else setState("saved");
        } catch { flight.current = false; pending.current = { ...body, ...pending.current }; setState("error"); }
    }, [note.id, onSaved]);
    const queue = useCallback((patch: { title?: string; content?: string }) => {
        pending.current = { ...pending.current, ...patch }; setState("dirty");
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(flush, 600);
    }, [flush]);
    useEffect(() => () => { if (timer.current) clearTimeout(timer.current); if (Object.keys(pending.current).length) flush(); }, [flush]);

    const editor = useEditor({
        immediatelyRender: false,
        editable: canEdit,
        extensions: [StarterKit.configure({ heading: { levels: [2, 3] } }), Underline, Highlight, TaskList, TaskItem.configure({ nested: true }),
            Link.configure({ openOnClick: !canEdit, autolink: true }), Placeholder.configure({ placeholder: "Escribe tu nota…" })],
        content: toHtml(note.content),
        editorProps: { attributes: { class: "note-prose prose prose-neutral dark:prose-invert max-w-none focus:outline-none min-h-[40vh]" } },
        onUpdate: ({ editor: ed }) => queue({ content: ed.getHTML() }),
    }, [note.id]);
    useEffect(() => { setTitle(note.title); setState("idle"); }, [note.id]); // eslint-disable-line react-hooks/exhaustive-deps

    const e = editor?.chain().focus();
    const c = colorOf(note.color);
    return (
        <div className="h-full flex flex-col min-h-0">
            <div className={cn("h-1 shrink-0", c.bar)} />
            <div className="flex items-center gap-1 px-3 sm:px-5 h-12 border-b border-border shrink-0">
                {onBack && <button onClick={onBack} className="p-1.5 -ml-1 rounded-md hover:bg-muted" aria-label="Volver"><ArrowLeft className="w-5 h-5" /></button>}
                <span className="text-xs text-muted-foreground inline-flex items-center gap-1.5 mr-auto">
                    {state === "saving" ? <><Loader2 className="w-3.5 h-3.5 animate-spin" />Guardando…</> : state === "dirty" ? "Sin guardar" : state === "error" ? <button onClick={flush} className="inline-flex items-center gap-1 text-red-600"><AlertCircle className="w-3.5 h-3.5" />Error · Reintentar</button>
                        : state === "saved" ? <><Check className="w-3.5 h-3.5 text-emerald-600" />Guardado</> : `Editada ${when(note.updatedAt)}`}
                </span>
                {canEdit && <>
                    <button onClick={() => onAction("pin")} className={cn("p-2 rounded-lg hover:bg-muted", note.pinned ? "text-foreground" : "text-muted-foreground")} title={note.pinned ? "Desfijar" : "Fijar"}>{note.pinned ? <PinOff className="w-4 h-4" /> : <Pin className="w-4 h-4" />}</button>
                    <div className="relative">
                        <button onClick={() => setColorOpen(o => !o)} className="p-2 rounded-lg hover:bg-muted text-muted-foreground" title="Color"><Palette className="w-4 h-4" /></button>
                        {colorOpen && <>
                            <div className="fixed inset-0 z-30" onClick={() => setColorOpen(false)} />
                            <div className="absolute right-0 mt-1 z-40 flex gap-1.5 rounded-xl border border-border bg-popover shadow-xl p-2 shakes-pop">
                                {Object.entries(COLORS).map(([k, v]) => <button key={k} title={v.label} onClick={() => { onAction("color", k); setColorOpen(false); }} className={cn("w-6 h-6 rounded-full border border-black/10", v.dot, note.color === k && "ring-2 ring-offset-2 ring-offset-popover ring-foreground/40")} />)}
                            </div>
                        </>}
                    </div>
                    <button onClick={() => onAction("scope")} className="h-8 px-2.5 rounded-lg hover:bg-muted text-xs text-muted-foreground inline-flex items-center gap-1.5" title="Cambiar visibilidad">
                        {note.scope === "workspace" ? <><Users className="w-3.5 h-3.5" />Equipo</> : <><Lock className="w-3.5 h-3.5" />Privada</>}
                    </button>
                </>}
                <button onClick={() => onAction("export")} className="p-2 rounded-lg hover:bg-muted text-muted-foreground" title="Descargar como texto"><Download className="w-4 h-4" /></button>
                {canEdit && <button onClick={() => onAction("delete")} className="p-2 rounded-lg hover:bg-muted text-muted-foreground hover:text-red-600" title="Eliminar"><Trash2 className="w-4 h-4" /></button>}
            </div>
            {canEdit && editor && (
                <div className="flex items-center gap-0.5 px-3 sm:px-5 py-1.5 border-b border-border/70 overflow-x-auto no-scrollbar shrink-0">
                    <Tool icon={Heading2} label="Título" active={editor.isActive("heading", { level: 2 })} on={() => e!.toggleHeading({ level: 2 }).run()} />
                    <Tool icon={Bold} label="Negrita" active={editor.isActive("bold")} on={() => e!.toggleBold().run()} />
                    <Tool icon={Italic} label="Cursiva" active={editor.isActive("italic")} on={() => e!.toggleItalic().run()} />
                    <Tool icon={UnderlineIcon} label="Subrayado" active={editor.isActive("underline")} on={() => e!.toggleUnderline().run()} />
                    <Tool icon={Strikethrough} label="Tachado" active={editor.isActive("strike")} on={() => e!.toggleStrike().run()} />
                    <Tool icon={Highlighter} label="Resaltar" active={editor.isActive("highlight")} on={() => e!.toggleHighlight().run()} />
                    <span className="w-px h-5 bg-border mx-1" />
                    <Tool icon={ListChecks} label="Lista de tareas" active={editor.isActive("taskList")} on={() => e!.toggleTaskList().run()} />
                    <Tool icon={List} label="Viñetas" active={editor.isActive("bulletList")} on={() => e!.toggleBulletList().run()} />
                    <Tool icon={ListOrdered} label="Numerada" active={editor.isActive("orderedList")} on={() => e!.toggleOrderedList().run()} />
                    <Tool icon={Quote} label="Cita" active={editor.isActive("blockquote")} on={() => e!.toggleBlockquote().run()} />
                    <Tool icon={Code} label="Código" active={editor.isActive("codeBlock")} on={() => e!.toggleCodeBlock().run()} />
                </div>
            )}
            <div className="flex-1 overflow-y-auto">
                <div className="max-w-3xl mx-auto px-5 sm:px-10 py-6">
                    <input value={title} readOnly={!canEdit} onChange={ev => { setTitle(ev.target.value); queue({ title: ev.target.value }); }}
                        onKeyDown={ev => { if (ev.key === "Enter") { ev.preventDefault(); editor?.commands.focus("start"); } }}
                        placeholder="Título" className="w-full bg-transparent text-2xl sm:text-3xl font-semibold tracking-tight outline-none placeholder:text-muted-foreground/40 mb-4" />
                    <EditorContent editor={editor} />
                    <p className="mt-10 text-xs text-muted-foreground">
                        {note.owner ? `Creada por ${note.owner.displayName || note.owner.username}` : ""} · {new Date(note.createdAt).toLocaleString("es-ES", { dateStyle: "long", timeStyle: "short" })}
                    </p>
                </div>
            </div>
        </div>
    );
}

export default function NotesPage() {
    const { user } = useAuth();
    const { canCreateNotes, canEditNotes, canDeleteNotes } = usePermission();
    const [notes, setNotes] = useState<Note[] | null>(null);
    const [filter, setFilter] = useState<Filter>("all");
    const [color, setColor] = useState<string | null>(null);
    const [q, setQ] = useState("");
    const [view, setView] = useState<"list" | "board">("list");
    const [activeId, setActiveId] = useState<string | null>(null);
    const [boardOpen, setBoardOpen] = useState(false);
    const [deleting, setDeleting] = useState<Note | null>(null);
    const menu = useContextMenu();
    useDocumentTitle("Notas");

    useEffect(() => { const v = localStorage.getItem("notes:view"); if (v === "list" || v === "board") setView(v); }, []);
    useEffect(() => { localStorage.setItem("notes:view", view); }, [view]);

    const load = useCallback(async () => {
        const all: Note[] = [];
        try {
            for (let page = 1; page <= 50; page++) {
                const { data } = await axios.get(API_ENDPOINTS.NOTES.BASE, { params: { page, limit: 100, scope: "all" }, withCredentials: true });
                all.push(...(data.data || []));
                if (!data.pagination || page >= data.pagination.totalPages) break;
            }
            setNotes(all);
        } catch { setNotes(n => n || []); }
    }, []);
    useEffect(() => { if (user) load(); }, [user, load]);

    const mine = (n: Note) => n.ownerId === user?.id;
    const canEdit = (n: Note) => canEditNotes() && (mine(n) || n.scope === "workspace");
    const visible = useMemo(() => {
        const s = q.trim().toLowerCase();
        return (notes || []).filter(n =>
            (filter === "all" || (filter === "pinned" && n.pinned) || (filter === "private" && n.scope === "private") || (filter === "workspace" && n.scope === "workspace")) &&
            (!color || n.color === color) &&
            (!s || `${n.title} ${plain(n.content)}`.toLowerCase().includes(s)),
        ).sort((a, b) => Number(b.pinned) - Number(a.pinned) || new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
    }, [notes, filter, color, q]);
    const active = (notes || []).find(n => n.id === activeId) || null;
    const counts = useMemo(() => ({
        all: notes?.length || 0, pinned: notes?.filter(n => n.pinned).length || 0,
        private: notes?.filter(n => n.scope === "private").length || 0, workspace: notes?.filter(n => n.scope === "workspace").length || 0,
    }), [notes]);

    // Pick the first note on desktop list view
    useEffect(() => {
        if (view === "list" && !activeId && visible.length && window.matchMedia("(min-width: 1024px)").matches) setActiveId(visible[0].id);
    }, [view, visible, activeId]);

    const patchLocal = useCallback((n: Note) => setNotes(list => (list || []).map(x => (x.id === n.id ? { ...x, ...n } : x))), []);
    const update = async (n: Note, body: Partial<Note>) => {
        patchLocal({ ...n, ...body } as Note);
        try { const { data } = await axios.put(API_ENDPOINTS.NOTES.DETAIL(n.id), body, { withCredentials: true }); patchLocal(data); } catch { load(); }
    };
    const create = async () => {
        try {
            const { data } = await axios.post(API_ENDPOINTS.NOTES.BASE, { title: "", content: "", scope: filter === "workspace" ? "workspace" : "private", color: color || "default" }, { withCredentials: true });
            setNotes(list => [data, ...(list || [])]);
            setActiveId(data.id);
            if (view === "board") setBoardOpen(true);
        } catch { /* permission feedback is global */ }
    };
    const duplicate = async (n: Note) => {
        const { data } = await axios.post(API_ENDPOINTS.NOTES.BASE, { title: n.title ? `${n.title} (copia)` : "", content: n.content, scope: n.scope, color: n.color }, { withCredentials: true });
        setNotes(list => [data, ...(list || [])]); setActiveId(data.id);
    };
    const remove = async () => {
        if (!deleting) return;
        await axios.delete(API_ENDPOINTS.NOTES.DETAIL(deleting.id), { withCredentials: true }).catch(() => {});
        setNotes(list => (list || []).filter(n => n.id !== deleting.id));
        if (activeId === deleting.id) { setActiveId(null); setBoardOpen(false); }
        setDeleting(null);
    };
    const exportNote = (n: Note) => {
        const url = URL.createObjectURL(new Blob([`${n.title ? `${n.title}\n\n` : ""}${plain(n.content)}\n`], { type: "text/plain;charset=utf-8" }));
        const a = document.createElement("a"); a.href = url; a.download = `${(n.title || "nota").replace(/[\\/:*?"<>|]/g, "_").slice(0, 80)}.txt`; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    const action = (n: Note) => (a: "pin" | "color" | "scope" | "delete" | "duplicate" | "export", v?: string) => {
        if (a === "pin") update(n, { pinned: !n.pinned });
        else if (a === "color" && v) update(n, { color: v });
        else if (a === "scope") { if (mine(n)) update(n, { scope: n.scope === "private" ? "workspace" : "private" }); }
        else if (a === "delete") setDeleting(n);
        else if (a === "duplicate") duplicate(n);
        else if (a === "export") exportNote(n);
    };
    const noteMenu = (n: Note): MenuItem[] => [
        { label: n.pinned ? "Desfijar" : "Fijar arriba", icon: n.pinned ? PinOff : Pin, onSelect: () => update(n, { pinned: !n.pinned }), disabled: !canEdit(n) },
        { label: n.scope === "private" ? "Compartir con el equipo" : "Hacer privada", icon: n.scope === "private" ? Users : Lock, onSelect: () => update(n, { scope: n.scope === "private" ? "workspace" : "private" }), disabled: !mine(n) || !canEditNotes() },
        { type: "label", label: "Color" },
        ...Object.entries(COLORS).map(([k, v]) => ({ label: v.label, onSelect: () => update(n, { color: k }), disabled: !canEdit(n) || n.color === k } as MenuItem)),
        { type: "separator" },
        { label: "Duplicar", icon: Copy, onSelect: () => duplicate(n), disabled: !canCreateNotes() },
        { label: "Descargar .txt", icon: Download, onSelect: () => exportNote(n) },
        { type: "separator" },
        { label: "Eliminar", icon: Trash2, danger: true, onSelect: () => setDeleting(n), disabled: !mine(n) || !canDeleteNotes() },
    ];

    const filters: { id: Filter; label: string; icon: any }[] = [
        { id: "all", label: "Todas", icon: StickyNote }, { id: "pinned", label: "Fijadas", icon: Pin },
        { id: "private", label: "Privadas", icon: Lock }, { id: "workspace", label: "Del equipo", icon: Users },
    ];

    const listItem = (n: Note) => {
        const c = colorOf(n.color);
        const text = plain(n.content);
        return (
            <button key={n.id} onClick={() => { setActiveId(n.id); if (view === "board") setBoardOpen(true); }} onContextMenu={e => menu.open(e, noteMenu(n), n.title || "Nota")}
                className={cn("w-full text-left rounded-xl px-3 py-2.5 transition-colors relative", activeId === n.id && view === "list" ? "bg-primary/10" : "hover:bg-muted/60")}>
                <span className="flex items-center gap-2">
                    {n.color !== "default" && <span className={cn("w-2 h-2 rounded-full shrink-0", c.dot)} />}
                    <span className="flex-1 min-w-0 truncate text-sm font-semibold">{n.title || text.split("\n")[0] || "Nota sin título"}</span>
                    {n.pinned && <Pin className="w-3.5 h-3.5 text-muted-foreground shrink-0" />}
                </span>
                <span className="mt-0.5 flex gap-2 text-[12.5px] text-muted-foreground">
                    <span className="shrink-0">{when(n.updatedAt)}</span>
                    <span className="truncate">{(n.title ? text : text.split("\n").slice(1).join(" ")) || "Sin texto"}</span>
                </span>
                <span className="mt-1 flex items-center gap-1 text-[11px] text-muted-foreground">
                    {n.scope === "workspace" ? <><Users className="w-3 h-3" />Equipo{!mine(n) && n.owner ? ` · ${n.owner.displayName || n.owner.username}` : ""}</> : <><Lock className="w-3 h-3" />Privada</>}
                </span>
            </button>
        );
    };

    return (
        <PermissionGuard permission="view_notes" redirectUrl="/dashboard/home">
            <div className="flex h-[calc(100dvh-7.5rem)] md:h-[calc(100dvh-5rem)] gap-4">
                {/* Filters */}
                <aside className="hidden xl:flex flex-col gap-4 w-52 shrink-0">
                    <button onClick={create} disabled={!canCreateNotes()} className="h-11 rounded-2xl bg-primary text-primary-foreground text-sm font-medium inline-flex items-center justify-center gap-2 shadow-sm hover:opacity-95 disabled:opacity-50"><Plus className="w-4 h-4" />Nueva nota</button>
                    <nav className="space-y-0.5">
                        {filters.map(f => (
                            <button key={f.id} onClick={() => setFilter(f.id)} className={cn("w-full flex items-center gap-2.5 h-9 px-3 rounded-lg text-sm", filter === f.id ? "bg-muted font-medium" : "text-muted-foreground hover:bg-muted/60 hover:text-foreground")}>
                                <f.icon className="w-4 h-4" /><span className="flex-1 text-left">{f.label}</span><span className="text-xs tabular-nums text-muted-foreground">{counts[f.id]}</span>
                            </button>
                        ))}
                    </nav>
                    <div>
                        <p className="px-3 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Colores</p>
                        <div className="flex flex-wrap gap-2 px-3">
                            {Object.entries(COLORS).filter(([k]) => k !== "default").map(([k, v]) => (
                                <button key={k} title={v.label} onClick={() => setColor(color === k ? null : k)} className={cn("w-6 h-6 rounded-full border border-black/10", v.dot, color === k && "ring-2 ring-offset-2 ring-offset-background ring-foreground/40")} />
                            ))}
                            {color && <button onClick={() => setColor(null)} className="text-xs text-muted-foreground hover:text-foreground">Quitar</button>}
                        </div>
                    </div>
                </aside>

                {/* List / board */}
                <section className={cn("flex flex-col min-h-0 rounded-2xl border border-border bg-background overflow-hidden",
                    view === "board" ? "flex-1" : "w-full lg:w-80 xl:w-[22rem] shrink-0", view === "list" && active && "hidden lg:flex")}>
                    <div className="p-3 space-y-2.5 border-b border-border">
                        <div className="flex items-center gap-2">
                            <h1 className="text-lg font-semibold tracking-tight flex-1">Notas</h1>
                            <div className="flex rounded-lg border border-border p-0.5">
                                <button onClick={() => setView("list")} className={cn("p-1.5 rounded-md", view === "list" ? "bg-muted" : "text-muted-foreground")} aria-label="Lista"><Rows3 className="w-4 h-4" /></button>
                                <button onClick={() => setView("board")} className={cn("p-1.5 rounded-md", view === "board" ? "bg-muted" : "text-muted-foreground")} aria-label="Tablero"><LayoutGrid className="w-4 h-4" /></button>
                            </div>
                            <button onClick={create} disabled={!canCreateNotes()} className="xl:hidden h-8 w-8 rounded-lg bg-primary text-primary-foreground inline-flex items-center justify-center disabled:opacity-50" aria-label="Nueva nota"><Plus className="w-4 h-4" /></button>
                        </div>
                        <div className="relative">
                            <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar en notas" className="w-full h-9 pl-8 pr-7 rounded-lg bg-muted/50 border border-transparent focus:border-border focus:bg-background text-sm outline-none" />
                            {q && <button onClick={() => setQ("")} className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground" aria-label="Limpiar"><X className="w-3.5 h-3.5" /></button>}
                        </div>
                        <div className="xl:hidden flex gap-1 overflow-x-auto no-scrollbar">
                            {filters.map(f => <button key={f.id} onClick={() => setFilter(f.id)} className={cn("h-7 px-2.5 rounded-full text-xs whitespace-nowrap border", filter === f.id ? "bg-foreground text-background border-foreground" : "border-border text-muted-foreground")}>{f.label}</button>)}
                        </div>
                    </div>
                    <div className="flex-1 overflow-y-auto p-2">
                        {notes === null ? <div className="space-y-2 p-1">{Array.from({ length: 6 }).map((_, i) => <div key={i} className="h-16 rounded-xl bg-muted/40 animate-pulse" />)}</div>
                            : visible.length === 0 ? (
                                <div className="py-16 text-center px-4">
                                    <StickyNote className="w-8 h-8 mx-auto text-muted-foreground/50" />
                                    <p className="mt-3 text-sm font-medium">{q || color || filter !== "all" ? "Ninguna nota coincide" : "Todavía no hay notas"}</p>
                                    {!q && canCreateNotes() && <button onClick={create} className="mt-3 text-sm text-primary hover:underline">Crear la primera</button>}
                                </div>
                            ) : view === "list" ? <div className="space-y-0.5">{visible.map(listItem)}</div> : (
                                <div className="columns-1 sm:columns-2 xl:columns-3 2xl:columns-4 gap-3 p-1 [&>*]:mb-3">
                                    {visible.map(n => {
                                        const c = colorOf(n.color);
                                        const text = plain(n.content);
                                        return (
                                            <button key={n.id} onClick={() => { setActiveId(n.id); setBoardOpen(true); }} onContextMenu={e => menu.open(e, noteMenu(n), n.title || "Nota")}
                                                className={cn("group w-full break-inside-avoid text-left rounded-2xl border border-border/70 p-4 hover:shadow-md transition-shadow relative", c.card)}>
                                                {n.pinned && <Pin className="absolute top-3 right-3 w-3.5 h-3.5 text-muted-foreground" />}
                                                {n.title && <p className="font-semibold mb-1.5 pr-5">{n.title}</p>}
                                                <p className="text-sm text-foreground/80 whitespace-pre-line line-clamp-[10]">{text || "Sin texto"}</p>
                                                <p className="mt-3 text-[11px] text-muted-foreground flex items-center gap-1">
                                                    {n.scope === "workspace" ? <Users className="w-3 h-3" /> : <Lock className="w-3 h-3" />}{when(n.updatedAt)}
                                                </p>
                                                <span onClick={e => { e.stopPropagation(); menu.openAt(e.currentTarget as HTMLElement, noteMenu(n), n.title || "Nota"); }} className="absolute bottom-3 right-3 p-1 rounded-md opacity-0 group-hover:opacity-100 hover:bg-black/5 text-muted-foreground"><MoreHorizontal className="w-4 h-4" /></span>
                                            </button>
                                        );
                                    })}
                                </div>
                            )}
                    </div>
                </section>

                {/* Editor (list view) */}
                {view === "list" && (
                    <section className={cn("flex-1 min-w-0 rounded-2xl border border-border bg-background overflow-hidden", !active && "hidden lg:flex lg:items-center lg:justify-center")}>
                        {active ? <NoteEditor key={active.id} note={active} canEdit={canEdit(active)} onSaved={patchLocal} onBack={() => setActiveId(null)} onAction={action(active)} />
                            : <div className="text-center text-sm text-muted-foreground"><StickyNote className="w-8 h-8 mx-auto mb-2 opacity-50" />Selecciona una nota o crea una nueva.</div>}
                    </section>
                )}
            </div>

            <Modal isOpen={view === "board" && boardOpen && !!active} onClose={() => setBoardOpen(false)} width="max-w-3xl">
                {active && <div className="-mx-5 sm:-mx-6 -mt-5 -mb-5 sm:-mb-6 h-[75dvh]"><NoteEditor key={active.id} note={active} canEdit={canEdit(active)} onSaved={patchLocal} onAction={action(active)} /></div>}
            </Modal>
            {menu.element}
            <ConfirmModal isOpen={!!deleting} onClose={() => setDeleting(null)} onConfirm={remove} type="danger" confirmText="Eliminar"
                title="¿Eliminar nota?" message={deleting ? `«${deleting.title || "Nota sin título"}» se eliminará de forma permanente.` : ""} />
        </PermissionGuard>
    );
}
