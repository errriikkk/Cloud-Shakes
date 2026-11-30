"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import axios from "axios";
import { FileText, Plus, Search, Star, Trash2, LayoutGrid, List, Users, MessageSquare, Loader2, Upload, X, Clock3, Folder, ExternalLink, Copy, FolderInput, Download } from "lucide-react";
import { API_ENDPOINTS } from "@/lib/api";
import { PermissionGuard } from "@/components/PermissionGuard";
import { ConfirmModal } from "@/components/ConfirmModal";
import { Modal } from "@/components/ui/Modal";
import { usePermission } from "@/hooks/usePermission";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { DOC_TEMPLATES, coverStyle } from "@/lib/docTemplates";
import { cn } from "@/lib/utils";
import { DocIcon } from "@/lib/docIcons";
import { isSdocFile, parseSdoc, buildSdoc, SDOC_MIME } from "@/lib/sdoc";
import { useContextMenu, type MenuItem } from "@/components/ui/ContextMenu";
import { FolderPicker } from "@/components/drive/FolderPicker";

type Person = { id: string; username: string; displayName?: string } | null;
type DocItem = {
  id: string; title: string; icon: string | null; coverUrl: string | null; tags: string[]; starred: boolean;
  createdAt: string; updatedAt: string; owner?: Person; lastModifiedBy?: Person; mine: boolean; folder?: { id: string; name: string } | null;
  commentsCount: number; suggestionsCount: number; excerpt: string; words: number;
};
type Filter = "all" | "starred" | "mine" | "shared";

const ago = (iso: string) => {
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "ahora";
  if (s < 3600) return `hace ${Math.floor(s / 60)} min`;
  if (s < 86400) return `hace ${Math.floor(s / 3600)} h`;
  if (s < 7 * 86400) return `hace ${Math.floor(s / 86400)} d`;
  return new Date(iso).toLocaleDateString("es-ES", { day: "numeric", month: "short", year: "numeric" });
};
const who = (p?: Person) => p?.displayName || p?.username || "—";

export default function DocumentsPage() {
  const router = useRouter();
  const { canCreateDocuments, canDeleteDocuments } = usePermission();
  const [documents, setDocuments] = useState<DocItem[]>([]);
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [tag, setTag] = useState<string | null>(null);
  const [view, setView] = useState<"grid" | "list">("grid");
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [creating, setCreating] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<DocItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const importRef = useRef<HTMLInputElement>(null);
  const menu = useContextMenu();
  const [moving, setMoving] = useState<DocItem | null>(null);

  useDocumentTitle("Documentos");
  useEffect(() => { const v = localStorage.getItem("docs:view"); if (v === "list" || v === "grid") setView(v); }, []);
  useEffect(() => { localStorage.setItem("docs:view", view); }, [view]);

  const fetchDocuments = useCallback(async () => {
    setError(null);
    try {
      const res = await axios.get(API_ENDPOINTS.DOCUMENTS.BASE, { params: { q: q.trim() || undefined, limit: 500 }, withCredentials: true });
      setDocuments(res.data?.data || []);
    } catch (e: any) {
      setError(e?.response?.data?.message || "No se pudieron cargar los documentos");
    } finally { setLoading(false); }
  }, [q]);

  useEffect(() => { const t = setTimeout(fetchDocuments, q ? 220 : 0); return () => clearTimeout(t); }, [fetchDocuments, q]);

  const create = useCallback(async (templateId: string) => {
    const tpl = DOC_TEMPLATES.map(f => f()).find(t => t.id === templateId);
    if (!tpl) return;
    setCreating(templateId);
    try {
      const { data } = await axios.post(API_ENDPOINTS.DOCUMENTS.BASE, {
        title: tpl.title, content: tpl.content, icon: tpl.id === "blank" ? null : tpl.icon,
      }, { withCredentials: true });
      if (data?.id) router.push(`/dashboard/documents/${data.id}`);
    } catch (e: any) {
      setError(e?.response?.data?.message || "No se pudo crear el documento");
      setCreating(null);
    }
  }, [router]);

  const importFile = useCallback(async (file: File) => {
    if (file.size > 5 * 1024 * 1024) { setError("Archivo demasiado grande (máx. 5 MB)"); return; }
    setCreating("import");
    if (isSdocFile(file)) {
      try {
        const sdoc = parseSdoc(await file.text());
        const { data } = await axios.post(`${API_ENDPOINTS.DOCUMENTS.BASE}/import`, { sdoc }, { withCredentials: true });
        if (data?.id) router.push(`/dashboard/documents/${data.id}`);
      } catch (e: any) { setError(e?.response?.data?.message || e?.message || "No se pudo importar"); setCreating(null); }
      return;
    }
    try {
      const { markdownToHtml } = await import("@/lib/markdown");
      const md = await file.text();
      const m = /^#\s+(.+)\n/.exec(md);
      const title = (m?.[1] || file.name.replace(/\.(md|markdown|txt)$/i, "")).trim().slice(0, 240) || "Importado";
      const html = markdownToHtml(m ? md.slice(m[0].length) : md);
      // Convert through the editor schema in the browser, so the stored document is valid TipTap JSON
      const [{ generateJSON }, StarterKit, TaskList, TaskItem, Table, TableRow, TableCell, TableHeader, Image, Link2, Highlight, Underline] = await Promise.all([
        import("@tiptap/core"), import("@tiptap/starter-kit"), import("@tiptap/extension-task-list"), import("@tiptap/extension-task-item"),
        import("@tiptap/extension-table"), import("@tiptap/extension-table-row"), import("@tiptap/extension-table-cell"), import("@tiptap/extension-table-header"),
        import("@tiptap/extension-image"), import("@tiptap/extension-link"), import("@tiptap/extension-highlight"), import("@tiptap/extension-underline"),
      ]);
      const { Callout } = await import("@/components/editor/extensions");
      const content = generateJSON(html, [
        StarterKit.default, TaskList.default, TaskItem.default.configure({ nested: true }), Table.default, TableRow.default, TableCell.default, TableHeader.default,
        Image.default, Link2.default, Highlight.default, Underline.default, Callout,
      ]);
      const { data } = await axios.post(API_ENDPOINTS.DOCUMENTS.BASE, { title, content }, { withCredentials: true });
      if (data?.id) router.push(`/dashboard/documents/${data.id}`);
    } catch (e: any) {
      setError(e?.response?.data?.message || "No se pudo importar el archivo");
      setCreating(null);
    }
  }, [router]);

  const toggleStar = async (d: DocItem) => {
    setDocuments(prev => prev.map(x => (x.id === d.id ? { ...x, starred: !d.starred } : x)));
    try { await axios.put(API_ENDPOINTS.DOCUMENTS.DETAIL(d.id), { starred: !d.starred }, { withCredentials: true }); }
    catch { setDocuments(prev => prev.map(x => (x.id === d.id ? { ...x, starred: d.starred } : x))); }
  };

  const confirmDelete = async () => {
    if (!toDelete) return;
    setDeleting(true);
    try {
      await axios.delete(API_ENDPOINTS.DOCUMENTS.DETAIL(toDelete.id), { withCredentials: true });
      setDocuments(prev => prev.filter(d => d.id !== toDelete.id));
      setToDelete(null);
    } catch (e: any) {
      setError(e?.response?.data?.message || "No se pudo eliminar");
    } finally { setDeleting(false); }
  };

  const duplicate = async (d: DocItem) => {
    try { await axios.post(`${API_ENDPOINTS.DOCUMENTS.DETAIL(d.id)}/duplicate`, {}, { withCredentials: true }); fetchDocuments(); }
    catch (e: any) { setError(e?.response?.data?.message || "No se pudo duplicar"); }
  };
  const downloadSdoc = async (d: DocItem) => {
    const { data } = await axios.get(API_ENDPOINTS.DOCUMENTS.DETAIL(d.id), { withCredentials: true });
    const url = URL.createObjectURL(new Blob([JSON.stringify(buildSdoc(data), null, 2)], { type: SDOC_MIME }));
    const a = document.createElement("a"); a.href = url; a.download = `${(d.title || "documento").replace(/[\\/:*?"<>|]/g, "_")}.sdoc`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const docMenu = (d: DocItem): MenuItem[] => [
    { label: "Abrir", icon: ExternalLink, onSelect: () => router.push(`/dashboard/documents/${d.id}`) },
    { label: "Abrir en otra pestaña", icon: ExternalLink, onSelect: () => window.open(`/dashboard/documents/${d.id}`, "_blank") },
    { type: "separator" },
    { label: d.starred ? "Quitar de favoritos" : "Añadir a favoritos", icon: Star, onSelect: () => toggleStar(d) },
    { label: d.folder ? "Mover a otra carpeta…" : "Guardar en una carpeta…", icon: FolderInput, onSelect: () => setMoving(d), disabled: !d.mine },
    { label: "Duplicar", icon: Copy, onSelect: () => duplicate(d), disabled: !canCreateDocuments() },
    { label: "Descargar .sdoc", icon: Download, onSelect: () => downloadSdoc(d) },
    { type: "separator" },
    { label: "Eliminar", icon: Trash2, danger: true, onSelect: () => setToDelete(d), disabled: !d.mine || !canDeleteDocuments() },
  ];

  const allTags = useMemo(() => {
    const m = new Map<string, number>();
    documents.forEach(d => d.tags.forEach(t => m.set(t, (m.get(t) || 0) + 1)));
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 16);
  }, [documents]);

  const visible = useMemo(() => documents.filter(d =>
    (filter === "all" || (filter === "starred" && d.starred) || (filter === "mine" && d.mine) || (filter === "shared" && !d.mine)) &&
    (!tag || d.tags.includes(tag))
  ), [documents, filter, tag]);

  const recent = useMemo(() => (filter === "all" && !tag && !q ? documents.slice(0, 4) : []), [documents, filter, tag, q]);
  const counts = useMemo(() => ({
    all: documents.length, starred: documents.filter(d => d.starred).length,
    mine: documents.filter(d => d.mine).length, shared: documents.filter(d => !d.mine).length,
  }), [documents]);
  const templates = useMemo(() => DOC_TEMPLATES.map(f => f()), []);
  const canCreate = canCreateDocuments();

  return (
    <PermissionGuard permission="view_documents" fallback={<div className="text-sm text-muted-foreground">Sin acceso.</div>}>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Documentos</h1>
            <p className="text-sm text-muted-foreground mt-0.5">Notas, especificaciones y documentación del equipo, con historial y colaboración en tiempo real.</p>
          </div>
          {canCreate && (
            <div className="flex items-center gap-2">
              <button onClick={() => importRef.current?.click()} disabled={!!creating}
                className="h-9 px-3 rounded-lg border border-border/60 text-sm hover:bg-muted inline-flex items-center gap-2 disabled:opacity-50">
                {creating === "import" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />} Importar
              </button>
              <button onClick={() => setTemplatesOpen(true)} className="h-9 px-3 rounded-lg border border-border/60 text-sm hover:bg-muted">Plantillas</button>
              <button onClick={() => create("blank")} disabled={!!creating}
                className="h-9 px-3.5 rounded-lg bg-primary text-primary-foreground text-sm font-medium inline-flex items-center gap-2 hover:opacity-90 disabled:opacity-60">
                {creating === "blank" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} Nuevo
              </button>
            </div>
          )}
          <input ref={importRef} type="file" accept=".sdoc,.md,.markdown,.txt,text/markdown,text/plain" className="hidden"
            onChange={e => { const f = e.target.files?.[0]; if (f) importFile(f); e.target.value = ""; }} />
        </div>

        {/* Template strip */}
        {canCreate && !q && filter === "all" && !tag && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
            {templates.map(t => (
              <button key={t.id} onClick={() => create(t.id)} disabled={!!creating}
                className="group text-left rounded-xl border border-border/60 bg-card px-3 py-2.5 hover:border-primary/40 hover:bg-muted/40 transition disabled:opacity-60">
                <div className="flex items-center gap-2">
                  {creating === t.id ? <span className="w-6 h-6 flex items-center justify-center"><Loader2 className="w-4 h-4 animate-spin" /></span> : <DocIcon value={t.icon} size="sm" />}
                  <span className="text-sm font-medium truncate">{t.name}</span>
                </div>
                <p className="text-[11px] text-muted-foreground mt-1 line-clamp-1">{t.description}</p>
              </button>
            ))}
          </div>
        )}

        {/* Toolbar */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-muted/60">
            {([["all", "Todos"], ["starred", "Favoritos"], ["mine", "Míos"], ["shared", "Compartidos"]] as [Filter, string][]).map(([id, label]) => (
              <button key={id} onClick={() => setFilter(id)}
                className={cn("h-7 px-2.5 rounded-md text-xs font-medium", filter === id ? "bg-background shadow-sm text-foreground" : "text-muted-foreground hover:text-foreground")}>
                {label} <span className="text-muted-foreground tabular-nums">{counts[id]}</span>
              </button>
            ))}
          </div>
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar por título o #etiqueta"
              className="w-full h-9 pl-9 pr-8 rounded-lg border border-border/60 bg-background text-sm outline-none focus:ring-2 focus:ring-primary/25" />
            {q && <button onClick={() => setQ("")} className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded hover:bg-muted text-muted-foreground" aria-label="Limpiar"><X className="w-3.5 h-3.5" /></button>}
          </div>
          <div className="flex items-center gap-0.5 p-0.5 rounded-lg border border-border/60">
            <button onClick={() => setView("grid")} className={cn("p-1.5 rounded-md", view === "grid" ? "bg-muted" : "text-muted-foreground")} aria-label="Cuadrícula"><LayoutGrid className="w-4 h-4" /></button>
            <button onClick={() => setView("list")} className={cn("p-1.5 rounded-md", view === "list" ? "bg-muted" : "text-muted-foreground")} aria-label="Lista"><List className="w-4 h-4" /></button>
          </div>
        </div>
        {allTags.length > 0 && (
          <div className="flex flex-wrap gap-1.5 -mt-3">
            {allTags.map(([t, n]) => (
              <button key={t} onClick={() => setTag(tag === t ? null : t)}
                className={cn("h-6 px-2 rounded-md text-xs", tag === t ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:text-foreground")}>
                #{t} <span className="opacity-60">{n}</span>
              </button>
            ))}
          </div>
        )}

        {error && <div className="rounded-lg border border-red-500/30 bg-red-500/5 text-red-600 text-sm px-3 py-2 flex items-center justify-between">{error}<button onClick={() => setError(null)}><X className="w-4 h-4" /></button></div>}

        {/* Recent */}
        {recent.length > 0 && visible.length > 6 && (
          <section>
            <h2 className="text-xs font-medium uppercase tracking-wide text-muted-foreground mb-2 flex items-center gap-1.5"><Clock3 className="w-3.5 h-3.5" /> Recientes</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
              {recent.map(d => (
                <Link key={d.id} href={`/dashboard/documents/${d.id}`} onContextMenu={e => menu.open(e, docMenu(d), d.title)} className="flex items-center gap-2.5 rounded-xl border border-border/60 bg-card px-3 py-2.5 hover:bg-muted/40 transition">
                  <DocIcon value={d.icon} />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium truncate">{d.title || "Sin título"}</span>
                    <span className="block text-[11px] text-muted-foreground">{ago(d.updatedAt)}</span>
                  </span>
                </Link>
              ))}
            </div>
          </section>
        )}

        {/* All */}
        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {Array.from({ length: 6 }).map((_, i) => <div key={i} className="h-40 rounded-xl border border-border/60 bg-muted/30 animate-pulse" />)}
          </div>
        ) : visible.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border/70 p-12 text-center">
            <FileText className="w-10 h-10 mx-auto text-muted-foreground/40 mb-3" />
            <p className="font-medium">{q || tag || filter !== "all" ? "Nada coincide con este filtro" : "Todavía no hay documentos"}</p>
            <p className="text-sm text-muted-foreground mt-1">{q || tag || filter !== "all" ? "Prueba con otra búsqueda o quita los filtros." : "Empieza con una plantilla o un documento en blanco."}</p>
          </div>
        ) : view === "grid" ? (
          <section>
            {recent.length > 0 && visible.length > 6 && <h2 className="text-xs font-medium uppercase tracking-wide text-muted-foreground mb-2">Todos</h2>}
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {visible.map(d => {
                const cover = coverStyle(d.coverUrl, (d as any).settings?.coverY ?? 50);
                return (
                  <div key={d.id} onContextMenu={e => menu.open(e, docMenu(d), d.title)} className="group relative rounded-xl border border-border/60 bg-card overflow-hidden hover:shadow-md hover:border-border transition">
                    <Link href={`/dashboard/documents/${d.id}`} className="block">
                      <div className="h-14 bg-muted/50" style={cover || undefined} />
                      <div className="px-4 pb-4">
                        <div className="-mt-5 w-fit rounded-xl bg-card p-0.5 shadow-sm"><DocIcon value={d.icon} size="lg" /></div>
                        <p className="mt-2 font-semibold truncate">{d.title || "Sin título"}</p>
                        <p className="text-xs text-muted-foreground line-clamp-2 min-h-[2rem] mt-0.5">{d.excerpt || "Documento vacío"}</p>
                        <div className="mt-3 flex items-center gap-2 text-[11px] text-muted-foreground">
                          <span>{ago(d.updatedAt)}</span>
                          {d.folder && <span className="inline-flex items-center gap-1 truncate max-w-[8rem]"><Folder className="w-3 h-3" /> {d.folder.name}</span>}
                          {!d.mine && <span className="inline-flex items-center gap-1"><Users className="w-3 h-3" /> {who(d.owner)}</span>}
                          {d.commentsCount > 0 && <span className="inline-flex items-center gap-1"><MessageSquare className="w-3 h-3" /> {d.commentsCount}</span>}
                          <span className="ml-auto tabular-nums">{d.words} palabras</span>
                        </div>
                        {d.tags.length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-1">{d.tags.slice(0, 4).map(t => <span key={t} className="px-1.5 py-0.5 rounded bg-muted text-[10px] text-muted-foreground">#{t}</span>)}</div>
                        )}
                      </div>
                    </Link>
                    <RowActions d={d} onStar={toggleStar} onDelete={setToDelete} canDelete={canDeleteDocuments()} className="absolute top-2 right-2" />
                  </div>
                );
              })}
            </div>
          </section>
        ) : (
          <div className="rounded-xl border border-border/60 bg-card divide-y divide-border/60">
            {visible.map(d => (
              <div key={d.id} onContextMenu={e => menu.open(e, docMenu(d), d.title)} className="group flex items-center gap-3 px-3 py-2 hover:bg-muted/40">
                <Link href={`/dashboard/documents/${d.id}`} className="flex items-center gap-3 min-w-0 flex-1">
                  <DocIcon value={d.icon} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium truncate">{d.title || "Sin título"}</span>
                    <span className="block text-xs text-muted-foreground truncate">{d.excerpt || "Documento vacío"}</span>
                  </span>
                  <span className="hidden md:flex gap-1">{d.tags.slice(0, 3).map(t => <span key={t} className="px-1.5 py-0.5 rounded bg-muted text-[10px] text-muted-foreground">#{t}</span>)}</span>
                  <span className="hidden sm:block w-28 text-xs text-muted-foreground truncate">{d.mine ? "Tú" : who(d.owner)}</span>
                  <span className="w-24 text-xs text-muted-foreground text-right">{ago(d.updatedAt)}</span>
                </Link>
                <RowActions d={d} onStar={toggleStar} onDelete={setToDelete} canDelete={canDeleteDocuments()} />
              </div>
            ))}
          </div>
        )}
      </div>

      <Modal isOpen={templatesOpen} onClose={() => setTemplatesOpen(false)} title="Nuevo desde plantilla" width="max-w-2xl">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {templates.map(t => (
            <button key={t.id} onClick={() => { setTemplatesOpen(false); create(t.id); }} disabled={!!creating}
              className="flex items-start gap-3 text-left rounded-xl border border-border/60 p-3 hover:border-primary/40 hover:bg-muted/40 transition">
              <DocIcon value={t.icon} size="lg" />
              <span><span className="block text-sm font-medium">{t.name}</span><span className="block text-xs text-muted-foreground mt-0.5">{t.description}</span></span>
            </button>
          ))}
        </div>
      </Modal>

      {menu.element}
      <FolderPicker open={!!moving} onClose={() => setMoving(null)} title={`Guardar «${moving?.title || ""}» en una carpeta`} allowNone currentId={moving?.folder?.id || null}
        onPick={async id => { await axios.put(API_ENDPOINTS.DOCUMENTS.DETAIL(moving!.id), { folderId: id }, { withCredentials: true }); fetchDocuments(); }} />
      <ConfirmModal
        isOpen={!!toDelete}
        onClose={() => !deleting && setToDelete(null)}
        onConfirm={confirmDelete}
        isLoading={deleting}
        type="danger"
        title="¿Eliminar documento?"
        message={toDelete ? `«${toDelete.title || "Sin título"}» y todo su historial de versiones se eliminarán de forma permanente. No se puede deshacer.` : ""}
        confirmText="Eliminar"
      />
    </PermissionGuard>
  );
}

function RowActions({ d, onStar, onDelete, canDelete, className }: { d: DocItem; onStar: (d: DocItem) => void; onDelete: (d: DocItem) => void; canDelete: boolean; className?: string }) {
  return (
    <div className={cn("flex items-center gap-0.5", className)}>
      <button onClick={() => onStar(d)} aria-label={d.starred ? "Quitar de favoritos" : "Añadir a favoritos"}
        className={cn("p-1.5 rounded-md bg-card/80 backdrop-blur hover:bg-muted", d.starred ? "text-amber-500" : "text-muted-foreground opacity-0 group-hover:opacity-100 focus:opacity-100")}>
        <Star className={cn("w-4 h-4", d.starred && "fill-current")} />
      </button>
      {canDelete && d.mine && (
        <button onClick={() => onDelete(d)} aria-label="Eliminar" className="p-1.5 rounded-md bg-card/80 backdrop-blur hover:bg-muted text-muted-foreground hover:text-red-600 opacity-0 group-hover:opacity-100 focus:opacity-100">
          <Trash2 className="w-4 h-4" />
        </button>
      )}
    </div>
  );
}
