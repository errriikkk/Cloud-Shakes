"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import axios from "axios";
import { FilePlus2, FileUp, ExternalLink, FolderInput, Copy, Download, Trash2, MoreVertical, Loader2, Star } from "lucide-react";
import { API_ENDPOINTS } from "@/lib/api";
import { DocIcon } from "@/lib/docIcons";
import { buildSdoc, parseSdoc, SDOC_MIME } from "@/lib/sdoc";
import { usePermission } from "@/hooks/usePermission";
import { useContextMenu, type MenuItem } from "@/components/ui/ContextMenu";
import { ConfirmModal } from "@/components/ConfirmModal";
import { FolderPicker } from "./FolderPicker";
import { cn } from "@/lib/utils";

type Doc = { id: string; title: string; icon: string | null; updatedAt: string; words: number; excerpt: string; mine: boolean; starred: boolean; owner?: { displayName?: string; username: string } | null };

const ago = (iso: string) => {
    const s = (Date.now() - new Date(iso).getTime()) / 1000;
    if (s < 60) return "ahora";
    if (s < 3600) return `hace ${Math.floor(s / 60)} min`;
    if (s < 86400) return `hace ${Math.floor(s / 3600)} h`;
    return new Date(iso).toLocaleDateString("es-ES", { day: "numeric", month: "short" });
};

/** Documents saved in a Drive folder, shown as .sdoc items next to the folder's files. */
export function DriveDocuments({ folderId, viewMode }: { folderId: string | null; viewMode: "grid" | "list" }) {
    const router = useRouter();
    const { canCreateDocuments, canDeleteDocuments, canViewDocuments } = usePermission();
    const canView = canViewDocuments();
    const [docs, setDocs] = useState<Doc[] | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState("");
    const [moving, setMoving] = useState<Doc | null>(null);
    const [deleting, setDeleting] = useState<Doc | null>(null);
    const fileRef = useRef<HTMLInputElement>(null);
    const menu = useContextMenu();

    const load = useCallback(async () => {
        if (!folderId || !canView) { setDocs([]); return; }
        try {
            const { data } = await axios.get(API_ENDPOINTS.DOCUMENTS.BASE, { params: { folderId, limit: 500 }, withCredentials: true });
            setDocs(data?.data || []);
        } catch { setDocs([]); }
    }, [folderId, canView]);
    useEffect(() => { setDocs(null); load(); }, [load]);

    if (!folderId || !canView) return null;

    const open = (d: Doc) => router.push(`/dashboard/documents/${d.id}`);
    const create = async () => {
        setBusy("new"); setError("");
        try {
            const { data } = await axios.post(API_ENDPOINTS.DOCUMENTS.BASE, { title: "Sin título", folderId }, { withCredentials: true });
            open(data);
        } catch (e: any) { setError(e.response?.data?.message || "No se pudo crear el documento"); setBusy(null); }
    };
    const importFiles = async (files: FileList) => {
        setBusy("import"); setError("");
        try {
            for (const f of Array.from(files)) {
                const sdoc = parseSdoc(await f.text());
                await axios.post(`${API_ENDPOINTS.DOCUMENTS.BASE}/import`, { sdoc, folderId }, { withCredentials: true });
            }
            await load();
        } catch (e: any) { setError(e?.response?.data?.message || e?.message || "No se pudo importar"); }
        finally { setBusy(null); if (fileRef.current) fileRef.current.value = ""; }
    };
    const duplicate = async (d: Doc) => {
        try { await axios.post(`${API_ENDPOINTS.DOCUMENTS.DETAIL(d.id)}/duplicate`, {}, { withCredentials: true }); load(); }
        catch (e: any) { setError(e.response?.data?.message || "No se pudo duplicar"); }
    };
    const downloadSdoc = async (d: Doc) => {
        const { data } = await axios.get(API_ENDPOINTS.DOCUMENTS.DETAIL(d.id), { withCredentials: true });
        const blob = new Blob([JSON.stringify(buildSdoc({ ...data, content: data.content }), null, 2)], { type: SDOC_MIME });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a"); a.href = url; a.download = `${(d.title || "documento").replace(/[\\/:*?"<>|]/g, "_")}.sdoc`; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    const remove = async () => {
        if (!deleting) return;
        try { await axios.delete(API_ENDPOINTS.DOCUMENTS.DETAIL(deleting.id), { withCredentials: true }); setDeleting(null); load(); }
        catch (e: any) { setError(e.response?.data?.message || "No se pudo eliminar"); setDeleting(null); }
    };

    const items = (d: Doc): MenuItem[] => [
        { label: "Abrir", icon: ExternalLink, onSelect: () => open(d) },
        { label: "Abrir en otra pestaña", icon: ExternalLink, onSelect: () => window.open(`/dashboard/documents/${d.id}`, "_blank") },
        { type: "separator" },
        { label: "Mover a…", icon: FolderInput, onSelect: () => setMoving(d), disabled: !d.mine },
        { label: "Duplicar", icon: Copy, onSelect: () => duplicate(d), disabled: !canCreateDocuments() },
        { label: "Descargar .sdoc", icon: Download, onSelect: () => downloadSdoc(d) },
        { type: "separator" },
        { label: "Eliminar", icon: Trash2, danger: true, onSelect: () => setDeleting(d), disabled: !d.mine || !canDeleteDocuments() },
    ];

    const header = (
        <div className="flex items-center justify-between gap-3 mb-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Documentos{docs && docs.length > 0 ? ` · ${docs.length}` : ""}</h3>
            {canCreateDocuments() && (
                <div className="flex items-center gap-1">
                    <button onClick={create} disabled={!!busy} className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-[13px] hover:bg-muted disabled:opacity-50">
                        {busy === "new" ? <Loader2 className="w-4 h-4 animate-spin" /> : <FilePlus2 className="w-4 h-4" />}Nuevo documento
                    </button>
                    <button onClick={() => fileRef.current?.click()} disabled={!!busy} className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-[13px] text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50">
                        {busy === "import" ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileUp className="w-4 h-4" />}Importar .sdoc
                    </button>
                    <input ref={fileRef} type="file" accept=".sdoc,application/vnd.shakes.doc+json" multiple className="hidden" onChange={e => e.target.files?.length && importFiles(e.target.files)} />
                </div>
            )}
        </div>
    );

    return (
        <section className="px-4 sm:px-6 pt-5">
            {header}
            {error && <p className="mb-3 text-sm text-red-600">{error}</p>}
            {docs === null ? <div className="h-16 rounded-xl bg-muted/40 animate-pulse" />
                : docs.length === 0 ? <p className="text-sm text-muted-foreground pb-1">Sin documentos en esta carpeta.</p>
                    : viewMode === "grid" ? (
                        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
                            {docs.map(d => (
                                <div key={d.id} onDoubleClick={() => open(d)} onContextMenu={e => menu.open(e, items(d), d.title)}
                                    className="group relative rounded-xl border border-border bg-card hover:border-foreground/20 hover:shadow-sm transition cursor-pointer" onClick={() => open(d)}>
                                    <div className="h-24 rounded-t-xl bg-gradient-to-b from-muted/60 to-muted/20 px-3 pt-3 overflow-hidden">
                                        <p className="text-[10px] leading-snug text-muted-foreground line-clamp-5">{d.excerpt || "Documento vacío"}</p>
                                    </div>
                                    <div className="flex items-center gap-2 px-3 py-2.5 border-t border-border/60">
                                        <DocIcon value={d.icon} size="sm" />
                                        <div className="min-w-0 flex-1">
                                            <p className="text-[13px] font-medium truncate">{d.title || "Sin título"}<span className="text-muted-foreground font-normal">.sdoc</span></p>
                                            <p className="text-[11px] text-muted-foreground">{ago(d.updatedAt)}</p>
                                        </div>
                                        {d.starred && <Star className="w-3.5 h-3.5 text-amber-500 fill-current shrink-0" />}
                                    </div>
                                    <button onClick={e => { e.stopPropagation(); menu.openAt(e.currentTarget, items(d), d.title); }} className="absolute top-2 right-2 p-1 rounded-md bg-background/80 text-muted-foreground opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-foreground" aria-label="Acciones">
                                        <MoreVertical className="w-4 h-4" />
                                    </button>
                                </div>
                            ))}
                        </div>
                    ) : (
                        <div className="rounded-xl border border-border divide-y divide-border/60 overflow-hidden">
                            {docs.map(d => (
                                <div key={d.id} onClick={() => open(d)} onContextMenu={e => menu.open(e, items(d), d.title)} className="group flex items-center gap-3 px-4 py-2.5 hover:bg-muted/40 cursor-pointer">
                                    <DocIcon value={d.icon} size="sm" />
                                    <span className="flex-1 min-w-0 truncate text-sm">{d.title || "Sin título"}<span className="text-muted-foreground">.sdoc</span></span>
                                    <span className="hidden sm:block text-xs text-muted-foreground w-24">{d.words} palabras</span>
                                    <span className="text-xs text-muted-foreground w-24 text-right">{ago(d.updatedAt)}</span>
                                    <button onClick={e => { e.stopPropagation(); menu.openAt(e.currentTarget, items(d), d.title); }} className={cn("p-1 rounded-md text-muted-foreground hover:text-foreground opacity-0 group-hover:opacity-100 focus:opacity-100")} aria-label="Acciones"><MoreVertical className="w-4 h-4" /></button>
                                </div>
                            ))}
                        </div>
                    )}
            {menu.element}
            <FolderPicker open={!!moving} onClose={() => setMoving(null)} title={`Mover «${moving?.title || ""}»`} confirmLabel="Mover aquí" allowNone noneLabel="Sacar del Drive" currentId={folderId}
                onPick={async id => { await axios.put(API_ENDPOINTS.DOCUMENTS.DETAIL(moving!.id), { folderId: id }, { withCredentials: true }); load(); }} />
            <ConfirmModal isOpen={!!deleting} onClose={() => setDeleting(null)} onConfirm={remove} type="danger" confirmText="Eliminar"
                title="¿Eliminar documento?" message={deleting ? `«${deleting.title}» y su historial de versiones se eliminarán de forma permanente.` : ""} />
        </section>
    );
}
