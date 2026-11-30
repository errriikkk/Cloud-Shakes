"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/react";
import {
    Undo, Redo, Bold, Italic, Underline as UnderlineIcon, Strikethrough, Subscript, Superscript, RemoveFormatting,
    AlignLeft, AlignCenter, AlignRight, AlignJustify, List, ListOrdered, ListChecks, IndentIncrease, IndentDecrease,
    Highlighter, Baseline, ChevronDown, Table as TableIcon, Image as ImageIcon, Link as LinkIcon, Minus, FileDown,
    CalendarDays, Lightbulb, SquareCode, Quote, Search, Replace, FileText, Globe, Lock, Unlock, MessageSquare,
    AArrowUp, AArrowDown, Loader2, X, ChevronUp, ScanText, Paintbrush, Omega, FilePlus2, History, Printer, FileType2, FileCode2,
    FileBox, FileUp, ListTree, ChevronsUp, ChevronsDown,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { DocSettings } from "@/lib/sdoc";

const FONTS = [
    { label: "Predeterminada", value: "" }, { label: "Arial", value: "Arial, Helvetica, sans-serif" }, { label: "Calibri", value: "Calibri, Carlito, 'Segoe UI', sans-serif" },
    { label: "Cambria", value: "Cambria, Caladea, Georgia, serif" }, { label: "Georgia", value: "Georgia, serif" }, { label: "Garamond", value: "Garamond, 'EB Garamond', serif" },
    { label: "Helvetica", value: "Helvetica, Arial, sans-serif" }, { label: "Times New Roman", value: "'Times New Roman', Times, serif" }, { label: "Trebuchet MS", value: "'Trebuchet MS', sans-serif" },
    { label: "Verdana", value: "Verdana, sans-serif" }, { label: "Courier New", value: "'Courier New', Courier, monospace" },
];
const SIZES = [8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 60, 72];
const TEXT_COLORS = ["#000000", "#404040", "#7f7f7f", "#c00000", "#e36c09", "#b58900", "#00b050", "#0070c0", "#002060", "#7030a0", "#d6336c", "#ffffff"];
const HIGHLIGHTS = ["#fff59d", "#c5e1a5", "#b3e5fc", "#e1bee7", "#ffccbc", "#cfd8dc"];
const SPACING = [{ label: "1,0", v: "1" }, { label: "1,15", v: "1.15" }, { label: "1,5", v: "1.5" }, { label: "2,0", v: "2" }, { label: "2,5", v: "2.5" }];
const STYLES = [
    { id: "p", label: "Normal", cls: "text-sm" }, { id: "h1", label: "Título 1", cls: "text-lg font-bold" }, { id: "h2", label: "Título 2", cls: "text-base font-semibold" },
    { id: "h3", label: "Título 3", cls: "text-sm font-semibold" }, { id: "quote", label: "Cita", cls: "text-sm italic text-muted-foreground" }, { id: "code", label: "Código", cls: "text-xs font-mono" },
];
const SPECIAL = ["©", "®", "™", "°", "±", "×", "÷", "€", "£", "¥", "§", "¶", "†", "‡", "•", "…", "—", "–", "«", "»", "¿", "¡", "→", "←", "↑", "↓", "≤", "≥", "≠", "≈", "∞", "√", "π", "Ω", "µ", "½", "¼", "¾"];

type Tab = "file" | "home" | "insert" | "layout" | "review";
export type FileAction = "new" | "version" | "print" | "export:docx" | "export:pdf" | "export:md" | "export:html" | "export:sdoc" | "import:docx" | "import:md";

function Btn({ icon: Icon, label, onClick, active, disabled, wide, children }: { icon?: any; label: string; onClick: () => void; active?: boolean; disabled?: boolean; wide?: boolean; children?: React.ReactNode }) {
    return (
        <button type="button" title={label} aria-label={label} aria-pressed={active} disabled={disabled} onMouseDown={e => e.preventDefault()} onClick={onClick}
            className={cn("h-8 inline-flex items-center justify-center gap-1.5 rounded-md text-[13px] transition-colors disabled:opacity-35 disabled:cursor-not-allowed",
                wide ? "px-2.5" : "w-8", active ? "bg-primary/12 text-foreground ring-1 ring-primary/25" : "text-foreground/80 hover:bg-muted")}>
            {Icon && <Icon className="w-4 h-4" strokeWidth={1.9} />}{children}
        </button>
    );
}

function Group({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <div className="flex flex-col items-center px-2 border-r border-border/70 last:border-r-0">
            <div className="flex items-center gap-0.5 flex-wrap justify-center min-h-[2.25rem]">{children}</div>
            <span className="hidden md:block text-[10px] text-muted-foreground mt-0.5 select-none">{label}</span>
        </div>
    );
}

/**
 * Popover anchored under its trigger. Rendered in a portal with fixed positioning so the ribbon's
 * horizontal scroll container can never clip it; closes on outside click, Escape, scroll or resize.
 */
function Pop({ trigger, children, width = "w-56", open, setOpen }: { trigger: React.ReactNode; children: React.ReactNode; width?: string; open: boolean; setOpen: (v: boolean) => void }) {
    const anchor = useRef<HTMLDivElement>(null);
    const panel = useRef<HTMLDivElement>(null);
    const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

    useLayoutEffect(() => {
        if (!open || !anchor.current) { setPos(null); return; }
        const place = () => {
            const r = anchor.current!.getBoundingClientRect();
            const w = panel.current?.offsetWidth || 240;
            const h = panel.current?.offsetHeight || 200;
            let top = r.bottom + 6;
            if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 6);
            setPos({ left: Math.max(8, Math.min(r.left, window.innerWidth - w - 8)), top });
        };
        place();
        const raf = requestAnimationFrame(place); // re-measure once the panel has its real size
        return () => cancelAnimationFrame(raf);
    }, [open]);

    useEffect(() => {
        if (!open) return;
        const down = (e: MouseEvent) => { const t = e.target as Node; if (!anchor.current?.contains(t) && !panel.current?.contains(t)) setOpen(false); };
        const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
        const away = (e: Event) => { if (!panel.current?.contains(e.target as Node)) setOpen(false); };
        window.addEventListener("mousedown", down);
        window.addEventListener("keydown", key);
        window.addEventListener("scroll", away, true);
        window.addEventListener("resize", away);
        return () => { window.removeEventListener("mousedown", down); window.removeEventListener("keydown", key); window.removeEventListener("scroll", away, true); window.removeEventListener("resize", away); };
    }, [open, setOpen]);

    return (
        <div ref={anchor} className="relative">
            {trigger}
            {open && typeof document !== "undefined" && createPortal(
                <div ref={panel} className={cn("fixed z-[300] rounded-xl border border-border bg-popover text-popover-foreground shadow-2xl p-2 shakes-pop", width)}
                    style={{ left: pos?.left ?? -9999, top: pos?.top ?? -9999 }}>
                    {children}
                </div>,
                document.body,
            )}
        </div>
    );
}

function Select({ value, options, onChange, width, label }: { value: string; options: { label: string; value: string; style?: React.CSSProperties; cls?: string }[]; onChange: (v: string) => void; width: string; label: string }) {
    const [open, setOpen] = useState(false);
    const current = options.find(o => o.value === value);
    return (
        <Pop open={open} setOpen={setOpen} width="w-60"
            trigger={
                <button type="button" title={label} onMouseDown={e => e.preventDefault()} onClick={() => setOpen(!open)}
                    className={cn("h-8 px-2 inline-flex items-center justify-between gap-1 rounded-md border border-border bg-background text-[13px] hover:border-foreground/25", width)}>
                    <span className="truncate" style={current?.style}>{current?.label ?? value}</span><ChevronDown className="w-3.5 h-3.5 shrink-0 text-muted-foreground" />
                </button>
            }>
            <div className="max-h-72 overflow-y-auto">
                {options.map(o => (
                    <button key={o.value + o.label} type="button" onMouseDown={e => e.preventDefault()} onClick={() => { onChange(o.value); setOpen(false); }}
                        className={cn("w-full text-left px-2.5 py-1.5 rounded-md hover:bg-muted truncate", o.value === value && "bg-muted", o.cls)} style={o.style}>{o.label}</button>
                ))}
            </div>
        </Pop>
    );
}

function ColorButton({ icon: Icon, label, colors, current, onPick, onClear, bar }: { icon: any; label: string; colors: string[]; current?: string; onPick: (c: string) => void; onClear: () => void; bar: string }) {
    const [open, setOpen] = useState(false);
    const custom = useRef<HTMLInputElement>(null);
    return (
        <Pop open={open} setOpen={setOpen} width="w-52"
            trigger={
                <button type="button" title={label} aria-label={label} onMouseDown={e => e.preventDefault()} onClick={() => setOpen(!open)} className="h-8 w-10 inline-flex flex-col items-center justify-center rounded-md hover:bg-muted">
                    <Icon className="w-4 h-4" strokeWidth={1.9} />
                    <span className="mt-0.5 h-1 w-5 rounded-sm" style={{ background: current || bar }} />
                </button>
            }>
            <p className="px-1 pb-1.5 text-[11px] text-muted-foreground">{label}</p>
            <div className="grid grid-cols-6 gap-1.5">
                {colors.map(c => <button key={c} type="button" onMouseDown={e => e.preventDefault()} onClick={() => { onPick(c); setOpen(false); }} className={cn("w-6 h-6 rounded-md border border-black/10", current === c && "ring-2 ring-primary ring-offset-1")} style={{ background: c }} title={c} />)}
            </div>
            <div className="mt-2 flex gap-1">
                <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => { onClear(); setOpen(false); }} className="flex-1 h-7 rounded-md text-xs hover:bg-muted">Automático</button>
                <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => custom.current?.click()} className="flex-1 h-7 rounded-md text-xs hover:bg-muted">Más colores…</button>
                <input ref={custom} type="color" className="sr-only" onChange={e => { onPick(e.target.value); setOpen(false); }} />
            </div>
        </Pop>
    );
}

function TablePicker({ onPick }: { onPick: (r: number, c: number) => void }) {
    const [open, setOpen] = useState(false);
    const [h, setH] = useState<[number, number]>([0, 0]);
    return (
        <Pop open={open} setOpen={setOpen} width="w-auto"
            trigger={<Btn icon={TableIcon} label="Tabla" wide onClick={() => setOpen(!open)}>Tabla<ChevronDown className="w-3 h-3" /></Btn>}>
            <p className="px-1 pb-1.5 text-[11px] text-muted-foreground">{h[0] ? `Tabla de ${h[1]} × ${h[0]}` : "Insertar tabla"}</p>
            <div className="grid grid-cols-8 gap-0.5" onMouseLeave={() => setH([0, 0])}>
                {Array.from({ length: 64 }).map((_, i) => {
                    const r = Math.floor(i / 8) + 1, c = (i % 8) + 1;
                    return <button key={i} type="button" onMouseEnter={() => setH([r, c])} onMouseDown={e => e.preventDefault()} onClick={() => { onPick(r, c); setOpen(false); }}
                        className={cn("w-4 h-4 border", r <= h[0] && c <= h[1] ? "bg-primary/30 border-primary/60" : "border-border bg-background")} />;
                })}
            </div>
        </Pop>
    );
}

function FindReplace({ editor, onClose }: { editor: Editor; onClose: () => void }) {
    const [q, setQ] = useState("");
    const [r, setR] = useState("");
    const [cs, setCs] = useState(false);
    const [idx, setIdx] = useState(0);
    const matches = useMemo(() => {
        if (!q) return [] as { from: number; to: number }[];
        const out: { from: number; to: number }[] = [];
        const needle = cs ? q : q.toLowerCase();
        editor.state.doc.descendants((node, pos) => {
            if (!node.isText || !node.text) return;
            const text = cs ? node.text : node.text.toLowerCase();
            let i = text.indexOf(needle);
            while (i >= 0) { out.push({ from: pos + i, to: pos + i + q.length }); i = text.indexOf(needle, i + Math.max(1, needle.length)); }
        });
        return out;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [q, cs, editor.state.doc]);
    const go = (i: number) => {
        if (!matches.length) return;
        const n = (i + matches.length) % matches.length;
        setIdx(n);
        editor.chain().focus().setTextSelection(matches[n]).scrollIntoView().run();
    };
    const replaceOne = () => {
        const m = matches[idx]; if (!m) return;
        editor.chain().focus().insertContentAt(m, r).run();
    };
    const replaceAll = () => {
        if (!matches.length) return;
        let chain = editor.chain().focus();
        [...matches].reverse().forEach(m => { chain = chain.insertContentAt(m, r); });
        chain.run();
    };
    return (
        <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-t border-border bg-muted/30 text-sm">
            <Search className="w-4 h-4 text-muted-foreground" />
            <input autoFocus value={q} onChange={e => { setQ(e.target.value); setIdx(0); }} onKeyDown={e => { if (e.key === "Enter") go(e.shiftKey ? idx - 1 : idx + 1); if (e.key === "Escape") onClose(); }}
                placeholder="Buscar" className="h-8 w-48 rounded-md border border-border bg-background px-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-ring" />
            <span className="text-xs text-muted-foreground tabular-nums w-16">{q ? (matches.length ? `${idx + 1} de ${matches.length}` : "Sin resultados") : ""}</span>
            <button type="button" onClick={() => go(idx - 1)} disabled={!matches.length} className="p-1.5 rounded-md hover:bg-muted disabled:opacity-40" aria-label="Anterior"><ChevronUp className="w-4 h-4" /></button>
            <button type="button" onClick={() => go(idx + 1)} disabled={!matches.length} className="p-1.5 rounded-md hover:bg-muted disabled:opacity-40" aria-label="Siguiente"><ChevronDown className="w-4 h-4" /></button>
            <Replace className="w-4 h-4 text-muted-foreground ml-2" />
            <input value={r} onChange={e => setR(e.target.value)} placeholder="Reemplazar por" className="h-8 w-48 rounded-md border border-border bg-background px-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-ring" />
            <button type="button" onClick={replaceOne} disabled={!matches.length || !editor.isEditable} className="h-8 px-2.5 rounded-md border border-border text-xs hover:bg-muted disabled:opacity-40">Reemplazar</button>
            <button type="button" onClick={replaceAll} disabled={!matches.length || !editor.isEditable} className="h-8 px-2.5 rounded-md border border-border text-xs hover:bg-muted disabled:opacity-40">Reemplazar todo</button>
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground"><input type="checkbox" checked={cs} onChange={e => setCs(e.target.checked)} />Mayúsculas</label>
            <button type="button" onClick={onClose} className="ml-auto p-1.5 rounded-md hover:bg-muted" aria-label="Cerrar búsqueda"><X className="w-4 h-4" /></button>
        </div>
    );
}

export function WordRibbon({ editor, settings, onSettings, onImage, uploading, onLink, onComments, findOpen, setFindOpen, onFile }: {
    editor: Editor; settings: DocSettings; onSettings?: (s: DocSettings) => void; onImage: () => void; uploading: boolean; onLink: () => void;
    onComments?: () => void; findOpen: boolean; setFindOpen: (v: boolean) => void; onFile?: (a: FileAction) => void;
}) {
    const [tab, setTab] = useState<Tab>("home");
    const [collapsed, setCollapsed] = useState(false);
    useEffect(() => { setCollapsed(localStorage.getItem("ribbon:collapsed") === "1"); }, []);
    const toggleCollapsed = () => setCollapsed(c => { localStorage.setItem("ribbon:collapsed", c ? "0" : "1"); return !c; });
    const insertToc = () => {
        const heads: { level: number; text: string }[] = [];
        editor.state.doc.descendants(n => { if (n.type.name === "heading" && n.textContent.trim()) heads.push({ level: n.attrs.level, text: n.textContent.trim() }); });
        if (!heads.length) { alert("Añade títulos (estilos Título 1, 2 o 3) para generar el índice."); return; }
        editor.chain().focus().insertContent([
            { type: "paragraph", content: [{ type: "text", text: "Índice", marks: [{ type: "bold" }, { type: "textStyle", attrs: { fontSize: "14pt" } }] }] },
            ...heads.map(h => ({ type: "paragraph", attrs: { indent: h.level - 1 }, content: [{ type: "text", text: h.text }] })),
            { type: "horizontalRule" },
        ]).run();
    };
    const [pop, setPop] = useState<string | null>(null);
    const [painter, setPainter] = useState<{ marks: any[] } | null>(null);
    const ts = editor.getAttributes("textStyle");
    const e = editor.chain().focus() as any;
    const can = editor.isEditable;

    useEffect(() => {
        const k = (ev: KeyboardEvent) => {
            if ((ev.ctrlKey || ev.metaKey) && (ev.key === "f" || ev.key === "h")) { ev.preventDefault(); setFindOpen(true); }
        };
        window.addEventListener("keydown", k);
        return () => window.removeEventListener("keydown", k);
    }, [setFindOpen]);

    // Format painter: apply copied marks to the next selection
    useEffect(() => {
        if (!painter) return;
        const apply = () => {
            const { from, to } = editor.state.selection;
            if (from === to) return;
            let chain = editor.chain().focus().unsetAllMarks();
            painter.marks.forEach(m => { chain = chain.setMark(m.type.name, m.attrs); });
            chain.run();
            setPainter(null);
        };
        editor.on("selectionUpdate", apply);
        return () => { editor.off("selectionUpdate", apply); };
    }, [painter, editor]);

    const style = editor.isActive("heading", { level: 1 }) ? "h1" : editor.isActive("heading", { level: 2 }) ? "h2" : editor.isActive("heading", { level: 3 }) ? "h3"
        : editor.isActive("blockquote") ? "quote" : editor.isActive("codeBlock") ? "code" : "p";
    const setStyle = (id: string) => {
        const c = editor.chain().focus();
        if (id === "p") c.setParagraph().run();
        else if (id === "quote") c.setParagraph().toggleBlockquote().run();
        else if (id === "code") c.toggleCodeBlock().run();
        else c.setHeading({ level: Number(id[1]) as 1 | 2 | 3 }).run();
    };
    const sizeNow = ts.fontSize ? parseFloat(ts.fontSize) : 0;
    const bump = (d: number) => {
        const cur = sizeNow || 11;
        const next = d > 0 ? SIZES.find(s => s > cur) || 72 : [...SIZES].reverse().find(s => s < cur) || 8;
        e.setFontSize(`${next}pt`).run();
    };
    const lh = editor.getAttributes("paragraph").lineHeight || editor.getAttributes("heading").lineHeight || "";
    const today = () => new Date().toLocaleDateString("es-ES", { day: "numeric", month: "long", year: "numeric" });

    const tabs: { id: Tab; label: string }[] = [{ id: "file", label: "Archivo" }, { id: "home", label: "Inicio" }, { id: "insert", label: "Insertar" }, { id: "layout", label: "Diseño" }, { id: "review", label: "Revisar" }];

    return (
        <div className="bg-background border-b border-border">
            <div className="flex items-center gap-1 px-2 pt-1">
                <Btn icon={Undo} label="Deshacer (Ctrl+Z)" onClick={() => editor.chain().focus().undo().run()} disabled={!editor.can().undo()} />
                <Btn icon={Redo} label="Rehacer (Ctrl+Y)" onClick={() => editor.chain().focus().redo().run()} disabled={!editor.can().redo()} />
                <span className="w-px h-5 bg-border mx-1" />
                {tabs.map(t => (
                    <button key={t.id} type="button" onClick={() => { setTab(t.id); if (collapsed) toggleCollapsed(); }}
                        className={cn("relative h-8 px-3 text-[13px] rounded-t-md", tab === t.id ? "text-foreground font-medium" : "text-muted-foreground hover:text-foreground")}>
                        {t.label}{tab === t.id && <span className="absolute left-2 right-2 bottom-0 h-[2px] rounded-full bg-primary" />}
                    </button>
                ))}
                <button type="button" onClick={toggleCollapsed} title={collapsed ? "Mostrar la cinta" : "Contraer la cinta"} className="ml-auto mr-1 p-1.5 rounded-md text-muted-foreground hover:bg-muted hover:text-foreground">
                    {collapsed ? <ChevronsDown className="w-4 h-4" /> : <ChevronsUp className="w-4 h-4" />}
                </button>
            </div>
            {!collapsed && <div className="flex items-stretch overflow-x-auto no-scrollbar px-1 py-1.5 border-t border-border/60">
                {tab === "file" && (<>
                    <Group label="Documento">
                        <Btn icon={FilePlus2} label="Nuevo documento" wide onClick={() => onFile?.("new")}>Nuevo</Btn>
                        <Btn icon={History} label="Guardar versión (Ctrl+Shift+S)" wide onClick={() => onFile?.("version")} disabled={!can}>Guardar versión</Btn>
                        <Btn icon={Printer} label="Imprimir o guardar como PDF (Ctrl+P)" wide onClick={() => onFile?.("print")}>Imprimir</Btn>
                    </Group>
                    <Group label="Exportar">
                        <Btn icon={FileType2} label="Documento de Word (.docx)" wide onClick={() => onFile?.("export:docx")}>Word</Btn>
                        <Btn icon={FileDown} label="PDF" wide onClick={() => onFile?.("export:pdf")}>PDF</Btn>
                        <Btn icon={FileBox} label="Documento SHAKES (.sdoc)" wide onClick={() => onFile?.("export:sdoc")}>.sdoc</Btn>
                        <Btn icon={FileText} label="Markdown (.md)" wide onClick={() => onFile?.("export:md")}>Markdown</Btn>
                        <Btn icon={FileCode2} label="Página web (.html)" wide onClick={() => onFile?.("export:html")}>HTML</Btn>
                    </Group>
                    <Group label="Importar">
                        <Btn icon={FileUp} label="Abrir un documento de Word (.docx) e insertarlo aquí" wide onClick={() => onFile?.("import:docx")} disabled={!can}>Word (.docx)</Btn>
                        <Btn icon={FileUp} label="Insertar Markdown (.md)" wide onClick={() => onFile?.("import:md")} disabled={!can}>Markdown</Btn>
                    </Group>
                </>)}
                {tab === "home" && (<>
                    <Group label="Portapapeles">
                        <Btn icon={Paintbrush} label="Copiar formato (después selecciona el texto destino)" active={!!painter} disabled={!can}
                            onClick={() => setPainter(painter ? null : { marks: [...editor.state.selection.$from.marks()] })} />
                    </Group>
                    <Group label="Fuente">
                        <div className="flex flex-col gap-1">
                            <div className="flex items-center gap-1">
                                <Select label="Fuente" width="w-36" value={ts.fontFamily || ""} onChange={v => (v ? e.setFontFamily(v) : e.unsetFontFamily()).run()}
                                    options={FONTS.map(f => ({ label: f.label, value: f.value, style: f.value ? { fontFamily: f.value } : undefined }))} />
                                <Select label="Tamaño de fuente" width="w-16" value={sizeNow ? String(sizeNow) : ""} onChange={v => (v ? e.setFontSize(`${v}pt`) : e.unsetFontSize()).run()}
                                    options={[{ label: "Auto", value: "" }, ...SIZES.map(s => ({ label: String(s).replace(".", ","), value: String(s) }))]} />
                                <Btn icon={AArrowUp} label="Aumentar tamaño" onClick={() => bump(1)} disabled={!can} />
                                <Btn icon={AArrowDown} label="Reducir tamaño" onClick={() => bump(-1)} disabled={!can} />
                            </div>
                            <div className="flex items-center gap-0.5">
                                <Btn icon={Bold} label="Negrita (Ctrl+B)" active={editor.isActive("bold")} onClick={() => e.toggleBold().run()} disabled={!can} />
                                <Btn icon={Italic} label="Cursiva (Ctrl+I)" active={editor.isActive("italic")} onClick={() => e.toggleItalic().run()} disabled={!can} />
                                <Btn icon={UnderlineIcon} label="Subrayado (Ctrl+U)" active={editor.isActive("underline")} onClick={() => e.toggleUnderline().run()} disabled={!can} />
                                <Btn icon={Strikethrough} label="Tachado" active={editor.isActive("strike")} onClick={() => e.toggleStrike().run()} disabled={!can} />
                                <Btn icon={Subscript} label="Subíndice" active={editor.isActive("subscript")} onClick={() => e.toggleSubscript().run()} disabled={!can} />
                                <Btn icon={Superscript} label="Superíndice" active={editor.isActive("superscript")} onClick={() => e.toggleSuperscript().run()} disabled={!can} />
                                <ColorButton icon={Baseline} label="Color de fuente" colors={TEXT_COLORS} current={ts.color} bar="#c00000" onPick={c => e.setColor(c).run()} onClear={() => e.unsetColor().run()} />
                                <ColorButton icon={Highlighter} label="Color de resaltado" colors={HIGHLIGHTS} current={editor.getAttributes("highlight").color} bar="#fff59d" onPick={c => e.setHighlight({ color: c }).run()} onClear={() => e.unsetHighlight().run()} />
                                <Btn icon={RemoveFormatting} label="Borrar formato" onClick={() => e.unsetAllMarks().clearNodes().run()} disabled={!can} />
                            </div>
                        </div>
                    </Group>
                    <Group label="Párrafo">
                        <div className="flex flex-col gap-1">
                            <div className="flex items-center gap-0.5">
                                <Btn icon={List} label="Viñetas" active={editor.isActive("bulletList")} onClick={() => e.toggleBulletList().run()} disabled={!can} />
                                <Btn icon={ListOrdered} label="Numeración" active={editor.isActive("orderedList")} onClick={() => e.toggleOrderedList().run()} disabled={!can} />
                                <Btn icon={ListChecks} label="Lista de tareas" active={editor.isActive("taskList")} onClick={() => e.toggleTaskList().run()} disabled={!can} />
                                <Btn icon={IndentDecrease} label="Disminuir sangría (Shift+Tab)" onClick={() => (editor.isActive("listItem") ? e.liftListItem("listItem") : e.outdent()).run()} disabled={!can} />
                                <Btn icon={IndentIncrease} label="Aumentar sangría (Tab)" onClick={() => (editor.isActive("listItem") ? e.sinkListItem("listItem") : e.indent()).run()} disabled={!can} />
                            </div>
                            <div className="flex items-center gap-0.5">
                                <Btn icon={AlignLeft} label="Alinear a la izquierda" active={editor.isActive({ textAlign: "left" })} onClick={() => e.setTextAlign("left").run()} disabled={!can} />
                                <Btn icon={AlignCenter} label="Centrar" active={editor.isActive({ textAlign: "center" })} onClick={() => e.setTextAlign("center").run()} disabled={!can} />
                                <Btn icon={AlignRight} label="Alinear a la derecha" active={editor.isActive({ textAlign: "right" })} onClick={() => e.setTextAlign("right").run()} disabled={!can} />
                                <Btn icon={AlignJustify} label="Justificar" active={editor.isActive({ textAlign: "justify" })} onClick={() => e.setTextAlign("justify").run()} disabled={!can} />
                                <Select label="Interlineado" width="w-[4.5rem]" value={lh} onChange={v => e.setLineHeight(v || null).run()}
                                    options={[{ label: "Interl.", value: "" }, ...SPACING.map(s => ({ label: s.label, value: s.v }))]} />
                            </div>
                        </div>
                    </Group>
                    <Group label="Estilos">
                        <div className="flex items-center gap-1">
                            {STYLES.map(s => (
                                <button key={s.id} type="button" onMouseDown={ev => ev.preventDefault()} onClick={() => setStyle(s.id)} disabled={!can}
                                    className={cn("h-[3.75rem] w-[4.5rem] rounded-md border text-left px-2 py-1 flex flex-col justify-between disabled:opacity-40", style === s.id ? "border-primary/60 bg-primary/5" : "border-border hover:bg-muted")}>
                                    <span className={cn("truncate", s.cls)}>AaBb</span><span className="text-[10px] text-muted-foreground truncate">{s.label}</span>
                                </button>
                            ))}
                        </div>
                    </Group>
                    <Group label="Edición">
                        <Btn icon={Search} label="Buscar y reemplazar (Ctrl+F)" wide active={findOpen} onClick={() => setFindOpen(!findOpen)}>Buscar</Btn>
                    </Group>
                </>)}

                {tab === "insert" && (<>
                    <Group label="Páginas">
                        <Btn icon={FileDown} label="Salto de página (Ctrl+Enter)" wide onClick={() => e.setPageBreak().run()} disabled={!can}>Salto de página</Btn>
                    </Group>
                    <Group label="Referencias"><Btn icon={ListTree} label="Insertar índice a partir de los títulos" wide onClick={insertToc} disabled={!can}>Índice</Btn></Group>
                    <Group label="Tablas"><TablePicker onPick={(rows, cols) => e.insertTable({ rows, cols, withHeaderRow: true }).run()} /></Group>
                    <Group label="Ilustraciones">
                        <Btn icon={uploading ? Loader2 : ImageIcon} label="Imagen desde el equipo" wide onClick={onImage} disabled={!can || uploading}>Imagen</Btn>
                    </Group>
                    <Group label="Vínculos"><Btn icon={LinkIcon} label="Vínculo (Ctrl+K)" wide onClick={onLink} disabled={!can}>Vínculo</Btn></Group>
                    <Group label="Texto">
                        <Btn icon={Lightbulb} label="Cuadro destacado" wide onClick={() => e.setCallout().run()} disabled={!can}>Destacado</Btn>
                        <Btn icon={Quote} label="Cita" wide onClick={() => e.toggleBlockquote().run()} disabled={!can}>Cita</Btn>
                        <Btn icon={SquareCode} label="Bloque de código" wide onClick={() => e.toggleCodeBlock().run()} disabled={!can}>Código</Btn>
                        <Btn icon={Minus} label="Línea horizontal" wide onClick={() => e.setHorizontalRule().run()} disabled={!can}>Línea</Btn>
                        <Btn icon={CalendarDays} label="Fecha de hoy" wide onClick={() => e.insertContent(today()).run()} disabled={!can}>Fecha</Btn>
                    </Group>
                    <Group label="Símbolos">
                        <Pop open={pop === "sym"} setOpen={v => setPop(v ? "sym" : null)} width="w-64"
                            trigger={<Btn icon={Omega} label="Símbolo" wide onClick={() => setPop(pop === "sym" ? null : "sym")} disabled={!can}>Símbolo</Btn>}>
                            <div className="grid grid-cols-8 gap-1">
                                {SPECIAL.map(c => <button key={c} type="button" onMouseDown={ev => ev.preventDefault()} onClick={() => { e.insertContent(c).run(); }} className="h-7 rounded-md hover:bg-muted text-base">{c}</button>)}
                            </div>
                        </Pop>
                    </Group>
                </>)}

                {tab === "layout" && (<>
                    <Group label="Vista">
                        <Btn icon={FileText} label="Diseño de impresión" wide active={(settings.view || "page") === "page"} onClick={() => onSettings?.({ view: "page" })}>Página</Btn>
                        <Btn icon={Globe} label="Diseño web" wide active={settings.view === "web"} onClick={() => onSettings?.({ view: "web" })}>Web</Btn>
                    </Group>
                    <Group label="Configurar página">
                        <Select label="Tamaño" width="w-24" value={settings.pageSize || "a4"} onChange={v => onSettings?.({ pageSize: v as any })} options={[{ label: "A4", value: "a4" }, { label: "Carta", value: "letter" }]} />
                        <Select label="Orientación" width="w-28" value={settings.orientation || "portrait"} onChange={v => onSettings?.({ orientation: v as any })} options={[{ label: "Vertical", value: "portrait" }, { label: "Horizontal", value: "landscape" }]} />
                        <Select label="Márgenes" width="w-28" value={settings.margins || "normal"} onChange={v => onSettings?.({ margins: v as any })} options={[{ label: "Normales", value: "normal" }, { label: "Estrechos", value: "narrow" }, { label: "Moderados", value: "moderate" }, { label: "Anchos", value: "wide" }]} />
                    </Group>
                    <Group label="Documento">
                        <Select label="Fuente del documento" width="w-28" value={settings.font || "sans"} onChange={v => onSettings?.({ font: v as any })} options={[{ label: "Sans", value: "sans" }, { label: "Serif", value: "serif" }, { label: "Mono", value: "mono" }]} />
                        <Select label="Tamaño base" width="w-28" value={settings.size || "md"} onChange={v => onSettings?.({ size: v as any })} options={[{ label: "Pequeño", value: "sm" }, { label: "Normal", value: "md" }, { label: "Grande", value: "lg" }]} />
                        {settings.view === "web" && <Select label="Ancho" width="w-28" value={settings.width || "normal"} onChange={v => onSettings?.({ width: v as any })} options={[{ label: "Normal", value: "normal" }, { label: "Ancho", value: "wide" }, { label: "Completo", value: "full" }]} />}
                    </Group>
                </>)}

                {tab === "review" && (<>
                    <Group label="Revisión">
                        <Btn icon={Search} label="Buscar y reemplazar (Ctrl+F)" wide active={findOpen} onClick={() => setFindOpen(!findOpen)}>Buscar y reemplazar</Btn>
                        <WordCountButton editor={editor} />
                    </Group>
                    {onComments && <Group label="Comentarios"><Btn icon={MessageSquare} label="Comentarios" wide onClick={onComments}>Comentarios</Btn></Group>}
                    <Group label="Proteger">
                        <Btn icon={settings.locked ? Unlock : Lock} label={settings.locked ? "Desbloquear edición" : "Bloquear edición"} wide onClick={() => onSettings?.({ locked: !settings.locked })}>{settings.locked ? "Desbloquear" : "Bloquear"}</Btn>
                    </Group>
                </>)}
            </div>}
            {findOpen && <FindReplace editor={editor} onClose={() => setFindOpen(false)} />}
        </div>
    );
}

function WordCountButton({ editor }: { editor: Editor }) {
    const [open, setOpen] = useState(false);
    const text = editor.state.doc.textBetween(0, editor.state.doc.content.size, "\n", " ");
    const words = (text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []).length;
    let paragraphs = 0; editor.state.doc.descendants(n => { if ((n.type.name === "paragraph" || n.type.name === "heading") && n.textContent.trim()) paragraphs++; });
    return (
        <Pop open={open} setOpen={setOpen} width="w-60"
            trigger={<Btn icon={ScanText} label="Contar palabras" wide onClick={() => setOpen(!open)}>Contar palabras</Btn>}>
            <p className="px-1 pb-2 text-sm font-medium">Estadísticas</p>
            <dl className="text-sm space-y-1 px-1">
                {[["Palabras", words], ["Caracteres (sin espacios)", text.replace(/\s/g, "").length], ["Caracteres (con espacios)", text.length], ["Párrafos", paragraphs]].map(([k, v]) => (
                    <div key={k as string} className="flex justify-between gap-3"><dt className="text-muted-foreground">{k}</dt><dd className="tabular-nums">{(v as number).toLocaleString("es-ES")}</dd></div>
                ))}
            </dl>
        </Pop>
    );
}
