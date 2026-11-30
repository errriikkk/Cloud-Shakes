"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import axios from "axios";
import { io, Socket } from "socket.io-client";
import type { Editor } from "@tiptap/react";
import {
  Type as TypeIcon, FileText, Globe, Lock, Unlock, Copy as CopyIcon, FolderInput, FileBox, Link2, Folder as FolderIcon, ArrowLeft, Star, BookOpen, PenLine, Presentation, PanelRight, MoreHorizontal, FileDown, FileCode2, FileJson,
  Printer, Upload, History, Users, MessageSquare, GitPullRequestArrow, ListTree, Check, AlertCircle, Loader2,
  X, ImagePlus, Smile, Tag, ChevronLeft, ChevronRight, Maximize2, RotateCcw, Trash2, CircleDot,
} from "lucide-react";
import { API_ENDPOINTS } from "@/lib/api";
import { PermissionGuard } from "@/components/PermissionGuard";
import { TipTapEditor } from "@/components/editor/TipTapEditor";
import { ConfirmModal } from "@/components/ConfirmModal";
import { usePermission } from "@/hooks/usePermission";
import { useAuth } from "@/context/AuthContext";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { docToMarkdown, markdownToHtml, wordCount } from "@/lib/markdown";
import { cn } from "@/lib/utils";
import { DOC_COVERS as COVERS, DOC_LANDSCAPES, coverImage, coverStyle } from "@/lib/docTemplates";
import { DOC_COLORS, DOC_ICONS, DocIcon, parseDocIcon } from "@/lib/docIcons";
import { buildSdoc, DocSettings, SDOC_MIME } from "@/lib/sdoc";
import { FolderPicker } from "@/components/drive/FolderPicker";
import type { FileAction } from "@/components/editor/WordRibbon";
import { paginate, clearPagination, PAGE_GAP } from "@/lib/paginate";

type Level = "read" | "edit" | "review" | "full";
type Version = { id: string; title: string; createdAt: string };
type Person = { id?: string; username?: string; displayName?: string };
type Comment = { id: string; text: string; resolved?: boolean; createdAt: string; createdBy?: Person };
type Suggestion = { id: string; suggestedText?: string; originalText?: string; reason?: string; status?: string; createdAt: string; createdBy?: Person };
type Presence = { socketId?: string; userId: string; username: string; displayName?: string };
type AccessItem = { userId: string; permission: Level; user?: { id: string; username: string; displayName?: string } | null };
type SaveState = "idle" | "dirty" | "saving" | "saved" | "error";
type Panel = "outline" | "comments" | "suggestions" | "versions" | "access";

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000";
const RANK: Record<Level, number> = { read: 1, edit: 2, review: 3, full: 4 };
const LEVEL_LABEL: Record<Level, string> = { read: "Lectura", edit: "Edición", review: "Revisión", full: "Total" };
const SAVE_DELAY = 800;
/** Only the ProseMirror body: server metadata (`__acl`, `__comments`…) never round-trips through the client. */
const bodyOf = (c: any) => (c && typeof c === "object" && c.type === "doc" ? { type: "doc", content: Array.isArray(c.content) ? c.content : [] } : { type: "doc", content: [{ type: "paragraph" }] });
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const fileSafe = (s: string) => (s || "documento").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(0, 120);
const ago = (iso: string) => {
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "hace un momento";
  if (s < 3600) return `hace ${Math.floor(s / 60)} min`;
  if (s < 86400) return `hace ${Math.floor(s / 3600)} h`;
  return new Date(iso).toLocaleString("es-ES", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
};
const who = (p?: Person | null) => p?.displayName || p?.username || "Usuario";
const initials = (s: string) => s.split(/\s+/).map(w => w[0]).join("").slice(0, 2).toUpperCase();

function download(name: string, data: string, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function standaloneHtml(title: string, body: string, st: DocSettings = {}) {
  const g = pageGeometry(st);
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>body{font:16px/1.7 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;color:#0f172a;max-width:760px;margin:48px auto;padding:0 24px}
h1,h2,h3{line-height:1.25;margin:1.6em 0 .5em}h1.doc-title{font-size:2.3em;margin-top:0}img{max-width:100%;border-radius:8px}
pre{background:#0f172a;color:#e2e8f0;padding:14px 16px;border-radius:10px;overflow:auto;font-size:.88em}code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
:not(pre)>code{background:#f1f5f9;padding:.1em .35em;border-radius:5px;font-size:.9em}blockquote{border-left:3px solid #cbd5e1;margin:1em 0;padding-left:1em;color:#475569}
table{border-collapse:collapse;width:100%;margin:1em 0}th,td{border:1px solid #e2e8f0;padding:6px 10px;text-align:left;vertical-align:top}th{background:#f8fafc}
ul[data-type=taskList]{list-style:none;padding-left:0}ul[data-type=taskList] li{display:flex;gap:.5em}ul[data-type=taskList] li>label{margin-top:.15em}
.shakes-callout{display:flex;gap:.75em;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:.8em 1em}mark{background:#fef08a}hr{border:0;border-top:1px solid #e2e8f0;margin:2em 0}
.shakes-page-break{height:0;border:0}@page{size:${(st.pageSize || "a4") === "a4" ? "A4" : "letter"} ${st.orientation === "landscape" ? "landscape" : "portrait"};margin:${(g.my / 96 * 2.54).toFixed(2)}cm ${(g.mx / 96 * 2.54).toFixed(2)}cm}@media print{body{margin:0;max-width:none}a{color:inherit}.shakes-page-break{break-after:page}}</style></head>
<body><h1 class="doc-title">${esc(title)}</h1>${body}</body></html>`;
}

// Page view geometry (96 dpi): A4 210x297 mm, Letter 8.5x11 in. Margins: Word presets.
const PAGE = { a4: [794, 1123], letter: [816, 1056] } as const;
const MARGINS = { normal: [96, 96], narrow: [48, 48], moderate: [96, 72], wide: [96, 192] } as const; // [top/bottom, left/right]
function pageGeometry(st: DocSettings) {
  const [w, h] = PAGE[st.pageSize || "a4"];
  const [W, H] = st.orientation === "landscape" ? [h, w] : [w, h];
  const [my, mx] = MARGINS[st.margins || "normal"];
  return { W, H, my, mx };
}

/** Split the rendered document into slides at H1/H2 or horizontal rules. */
function buildSlides(html: string, title: string): string[] {
  const root = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html").body.firstElementChild!;
  const slides: string[] = [];
  let cur: string[] = [];
  const push = () => { if (cur.join("").replace(/<p><\/p>/g, "").trim()) slides.push(cur.join("")); cur = []; };
  for (const el of Array.from(root.children)) {
    if (el.tagName === "HR") { push(); continue; }
    if ((el.tagName === "H1" || el.tagName === "H2") && cur.length) push();
    cur.push(el.outerHTML);
  }
  push();
  return [`<h1>${esc(title)}</h1>`, ...slides];
}

export default function DocumentDetailPage() {
  const params = useParams<{ id: string }>();
  const docId = params?.id as string;
  const { user } = useAuth();
  const { canEditDocuments, canCommentDocuments, canReviewDocuments, canShareDocuments } = usePermission();

  const [loadError, setLoadError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [ownerId, setOwnerId] = useState<string | null>(null);
  const [acl, setAcl] = useState<AccessItem[]>([]);
  const [title, setTitle] = useState("");
  const [icon, setIcon] = useState<string | null>(null);
  const [coverUrl, setCoverUrl] = useState<string | null>(null);
  const [tags, setTags] = useState<string[]>([]);
  const [starred, setStarred] = useState(false);
  const [content, setContent] = useState<any>(null);
  const [externalVersion, setExternalVersion] = useState(0);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);

  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const [versions, setVersions] = useState<Version[]>([]);
  const [comments, setComments] = useState<Comment[]>([]);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [presence, setPresence] = useState<Presence[]>([]);
  const [remoteNote, setRemoteNote] = useState<string | null>(null);

  const [mode, setMode] = useState<"edit" | "read">("edit");
  const [panel, setPanel] = useState<Panel | null>("outline");
  const [menuOpen, setMenuOpen] = useState(false);
  const [iconOpen, setIconOpen] = useState(false);
  const [coverOpen, setCoverOpen] = useState(false);
  const [coverTab, setCoverTab] = useState<"landscapes" | "colors" | "image">("landscapes");
  const [pageOpen, setPageOpen] = useState(false);
  const [settings, setSettings] = useState<DocSettings>({});
  const [folderId, setFolderId] = useState<string | null>(null);
  const [folderName, setFolderName] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [ribbonEl, setRibbonEl] = useState<HTMLDivElement | null>(null);
  const [wide, setWide] = useState(true);
  const [pages, setPages] = useState(1);
  const sheetRef = useRef<HTMLDivElement>(null);
  const docxRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1000px)");
    const f = () => setWide(mq.matches); f();
    mq.addEventListener("change", f);
    return () => mq.removeEventListener("change", f);
  }, []);
  const [tagDraft, setTagDraft] = useState("");
  const [slides, setSlides] = useState<string[] | null>(null);
  const [slide, setSlide] = useState(0);
  const [restoreTarget, setRestoreTarget] = useState<Version | null>(null);
  const [toast, setToast] = useState<{ text: string; tone: "ok" | "err" } | null>(null);

  const [commentText, setCommentText] = useState("");
  const [suggestText, setSuggestText] = useState("");
  const [shareUsername, setShareUsername] = useState("");
  const [sharePermission, setSharePermission] = useState<Level>("read");
  const [busy, setBusy] = useState(false);

  const [editor, setEditor] = useState<Editor | null>(null);
  const socketRef = useRef<Socket | null>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const coverFileRef = useRef<HTMLInputElement>(null);
  const presentRef = useRef<HTMLDivElement>(null);

  // ---- Autosave: one request in flight, latest state always wins, retries with backoff
  const stateRef = useRef({ title: "", content: null as any, icon: null as string | null, coverUrl: null as string | null, tags: [] as string[], settings: {} as DocSettings });
  const dirtyRef = useRef<{ content: boolean; meta: boolean }>({ content: false, meta: false });
  const inFlightRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryRef = useRef(0);
  const broadcastRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useDocumentTitle(loaded ? `${title || "Sin título"} · Documentos` : "Documento · Documentos");

  const flash = useCallback((text: string, tone: "ok" | "err" = "ok") => {
    setToast({ text, tone });
    setTimeout(() => setToast(t => (t?.text === text ? null : t)), 2600);
  }, []);

  const myLevel: Level | null = useMemo(() => {
    if (!user) return null;
    if (user.isAdmin || user.id === ownerId) return "full";
    return acl.find(a => a.userId === user.id)?.permission || null;
  }, [acl, ownerId, user]);
  const atLeast = (l: Level) => !!myLevel && RANK[myLevel] >= RANK[l];
  const canEdit = canEditDocuments() && atLeast("edit");
  const canComment = canCommentDocuments() && atLeast("edit");
  const canReview = canReviewDocuments() && atLeast("review");
  const canShare = canShareDocuments() && atLeast("full");
  const editing = canEdit && mode === "edit" && !settings.locked;

  const flush = useCallback(async (opts: { saveVersion?: boolean } = {}): Promise<boolean> => {
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
    if (inFlightRef.current) { if (opts.saveVersion) setTimeout(() => flush(opts), 300); return false; }
    const dirty = dirtyRef.current;
    if (!dirty.content && !dirty.meta && !opts.saveVersion) return true;
    const s = stateRef.current;
    const payload: any = { title: s.title.trim() || "Sin título", icon: s.icon, coverUrl: s.coverUrl, tags: s.tags, settings: s.settings };
    if (dirty.content || opts.saveVersion) payload.content = bodyOf(s.content);
    if (opts.saveVersion) payload.saveVersion = true;
    dirtyRef.current = { content: false, meta: false };
    inFlightRef.current = true;
    setSaveState("saving");
    try {
      const { data } = await axios.put(API_ENDPOINTS.DOCUMENTS.DETAIL(docId), payload, { withCredentials: true, timeout: 20000 });
      retryRef.current = 0;
      setUpdatedAt(data?.updatedAt || new Date().toISOString());
      setLastSavedAt(Date.now());
      inFlightRef.current = false;
      if (dirtyRef.current.content || dirtyRef.current.meta) { setSaveState("dirty"); timerRef.current = setTimeout(() => flush(), 150); }
      else setSaveState("saved");
      return true;
    } catch (e: any) {
      inFlightRef.current = false;
      // Put the unsent changes back so nothing typed is lost
      dirtyRef.current = { content: dirtyRef.current.content || dirty.content || !!opts.saveVersion, meta: true };
      setSaveState("error");
      const status = e?.response?.status;
      if (status === 401 || status === 403 || status === 404) {
        flash(status === 404 ? "El documento ya no existe" : "Ya no tienes permiso para editar este documento", "err");
        return false;
      }
      const wait = Math.min(30000, 2000 * 2 ** retryRef.current++);
      timerRef.current = setTimeout(() => flush(), wait);
      return false;
    }
  }, [docId, flash]);

  const markDirty = useCallback((part: "content" | "meta") => {
    dirtyRef.current[part] = true;
    setSaveState(s => (s === "saving" ? s : "dirty"));
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => flush(), SAVE_DELAY);
  }, [flush]);

  const broadcast = useCallback(() => {
    if (broadcastRef.current) clearTimeout(broadcastRef.current);
    broadcastRef.current = setTimeout(() => {
      const s = stateRef.current;
      socketRef.current?.emit("doc:content", { docId, content: bodyOf(s.content), title: s.title });
    }, 250);
  }, [docId]);

  // ---- Load
  const loadSide = useCallback(async () => {
    const [v, a] = await Promise.allSettled([
      axios.get(API_ENDPOINTS.DOCUMENTS.VERSIONS(docId), { withCredentials: true }),
      axios.get(API_ENDPOINTS.DOCUMENTS.ACCESS(docId), { withCredentials: true }),
    ]);
    if (v.status === "fulfilled") setVersions(v.value.data?.versions || []);
    if (a.status === "fulfilled") setAcl(a.value.data?.access || []);
  }, [docId]);

  const load = useCallback(async () => {
    try {
      const { data } = await axios.get(API_ENDPOINTS.DOCUMENTS.DETAIL(docId), { withCredentials: true });
      setOwnerId(data.ownerId);
      setTitle(data.title || "");
      setIcon(data.icon || null);
      setCoverUrl(data.coverUrl || null);
      setTags(Array.isArray(data.tags) ? data.tags : []);
      setStarred(!!data.starred);
      setUpdatedAt(data.updatedAt);
      const c = data.content || {};
      setComments(Array.isArray(c.__comments) ? c.__comments : []);
      setSuggestions(Array.isArray(c.__suggestions) ? c.__suggestions : []);
      if (Array.isArray(c.__acl)) setAcl(c.__acl);
      const body = bodyOf(c);
      stateRef.current = { title: data.title || "", content: body, icon: data.icon || null, coverUrl: data.coverUrl || null, tags: data.tags || [], settings: data.settings || {} };
      setSettings(data.settings || {});
      setFolderId(data.folderId || null);
      if (data.folderId) axios.get(API_ENDPOINTS.FOLDERS.DETAIL(data.folderId), { withCredentials: true }).then(r => setFolderName(r.data?.name || r.data?.folder?.name || null)).catch(() => setFolderName(null));
      else setFolderName(null);
      setContent(body);
      setExternalVersion(v => v + 1);
      setLoaded(true);
      loadSide();
    } catch (e: any) {
      const s = e?.response?.status;
      setLoadError(s === 404 ? "Este documento no existe o fue eliminado." : s === 403 ? "No tienes acceso a este documento." : "No se pudo cargar el documento.");
    }
  }, [docId, loadSide]);

  useEffect(() => { if (docId) load(); }, [docId, load]);

  // ---- Realtime presence and remote edits
  useEffect(() => {
    if (!docId) return;
    const socket = io(API, { withCredentials: true, transports: ["websocket"] });
    socketRef.current = socket;
    socket.on("connect", () => socket.emit("doc:join", { docId }));
    socket.on("doc:presence", (users: Presence[]) => setPresence(users || []));
    socket.on("doc:content", ({ content: incoming, title: incomingTitle }: { content: any; title: string }) => {
      const body = bodyOf(incoming);
      stateRef.current.content = body;
      if (typeof incomingTitle === "string") { stateRef.current.title = incomingTitle; setTitle(incomingTitle); }
      setContent(body);
      setExternalVersion(v => v + 1);
      setRemoteNote("Actualizado por otra persona");
      setTimeout(() => setRemoteNote(null), 2500);
    });
    return () => { socket.emit("doc:leave", { docId }); socket.disconnect(); socketRef.current = null; };
  }, [docId]);

  // ---- Leaving with unsaved changes
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (dirtyRef.current.content || dirtyRef.current.meta || inFlightRef.current) { e.preventDefault(); e.returnValue = ""; }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      if (dirtyRef.current.content || dirtyRef.current.meta) flush(); // in-app navigation: send what is pending
    };
  }, [flush]);

  // ---- Edits
  const onEditorChange = useCallback((next: any) => {
    stateRef.current.content = next;
    setContent(next);
    markDirty("content");
    broadcast();
  }, [broadcast, markDirty]);

  const onTitle = (v: string) => { setTitle(v); stateRef.current.title = v; markDirty("meta"); broadcast(); };
  const onIcon = (v: string | null) => { setIcon(v); stateRef.current.icon = v; setIconOpen(false); markDirty("meta"); };
  const onIconKeep = (v: string) => { setIcon(v); stateRef.current.icon = v; markDirty("meta"); };
  const onCover = (v: string | null, close = false) => { setCoverUrl(v); stateRef.current.coverUrl = v; if (close) setCoverOpen(false); markDirty("meta"); };
  const onSettings = (patch: DocSettings) => { const next = { ...stateRef.current.settings, ...patch }; stateRef.current.settings = next; setSettings(next); markDirty("meta"); };
  const moveTo = async (target: string | null) => {
    await axios.put(API_ENDPOINTS.DOCUMENTS.DETAIL(docId), { folderId: target }, { withCredentials: true });
    setFolderId(target);
    if (target) { const r = await axios.get(API_ENDPOINTS.FOLDERS.DETAIL(target), { withCredentials: true }).catch(() => null); setFolderName(r?.data?.name || r?.data?.folder?.name || null); }
    else setFolderName(null);
    flash(target ? "Guardado en la carpeta" : "Ahora solo está en Documentos");
  };
  const duplicate = async () => {
    setMenuOpen(false);
    try { await flush(); const { data } = await axios.post(`${API_ENDPOINTS.DOCUMENTS.DETAIL(docId)}/duplicate`, {}, { withCredentials: true }); window.location.href = `/dashboard/documents/${data.id}`; }
    catch (e: any) { flash(e?.response?.data?.message || "No se pudo duplicar", "err"); }
  };
  const copyLink = async () => { setMenuOpen(false); await navigator.clipboard.writeText(window.location.href); flash("Enlace copiado"); };
  const addTag = () => {
    const t = tagDraft.trim().replace(/^#/, "").slice(0, 40);
    setTagDraft("");
    if (!t || tags.includes(t) || tags.length >= 20) return;
    const next = [...tags, t]; setTags(next); stateRef.current.tags = next; markDirty("meta");
  };
  const removeTag = (t: string) => { const next = tags.filter(x => x !== t); setTags(next); stateRef.current.tags = next; markDirty("meta"); };

  const toggleStar = async () => {
    const next = !starred;
    setStarred(next);
    try { await axios.put(API_ENDPOINTS.DOCUMENTS.DETAIL(docId), { starred: next }, { withCredentials: true }); }
    catch { setStarred(!next); flash("No se pudo actualizar favorito", "err"); }
  };

  const uploadCover = async (file: File) => {
    if (!file.type.startsWith("image/")) return flash("Elige una imagen", "err");
    setBusy(true);
    try {
      const fd = new FormData(); fd.append("file", file);
      const { data } = await axios.post(`${API}/api/files/upload`, fd, { withCredentials: true });
      onCover(`${API}/api/files/${data.id}/preview`);
      onSettings({ coverY: 50 });
    } catch (e: any) { flash(e?.response?.data?.message || "No se pudo subir la portada", "err"); }
    finally { setBusy(false); }
  };

  const saveVersion = async () => {
    stateRef.current.content = editor ? editor.getJSON() : stateRef.current.content;
    if (await flush({ saveVersion: true })) { flash("Versión guardada"); loadSide(); }
  };

  const doRestore = async () => {
    if (!restoreTarget) return;
    setBusy(true);
    try {
      await flush();
      await axios.post(API_ENDPOINTS.DOCUMENTS.RESTORE(docId, restoreTarget.id), {}, { withCredentials: true });
      setRestoreTarget(null);
      await load();
      broadcast();
      flash("Versión restaurada");
    } catch (e: any) { flash(e?.response?.data?.message || "No se pudo restaurar", "err"); }
    finally { setBusy(false); }
  };

  // ---- Comments / suggestions / access
  const addComment = async () => {
    const text = commentText.trim(); if (!text) return;
    try {
      const { data } = await axios.post(API_ENDPOINTS.DOCUMENTS.COMMENTS(docId), { text }, { withCredentials: true });
      setComments(data?.comments || []); setCommentText("");
    } catch (e: any) { flash(e?.response?.data?.message || "No se pudo comentar", "err"); }
  };
  const resolveComment = async (id: string) => {
    try {
      const { data } = await axios.patch(API_ENDPOINTS.DOCUMENTS.RESOLVE_COMMENT(docId, id), {}, { withCredentials: true });
      setComments(data?.comments || []);
    } catch { flash("No se pudo resolver", "err"); }
  };
  const addSuggestion = async () => {
    const suggestedText = suggestText.trim(); if (!suggestedText) return;
    const sel = editor ? editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to, " ") : "";
    try {
      const { data } = await axios.post(API_ENDPOINTS.DOCUMENTS.SUGGESTIONS(docId), { suggestedText, originalText: sel || undefined }, { withCredentials: true });
      setSuggestions(data?.suggestions || []); setSuggestText("");
    } catch (e: any) { flash(e?.response?.data?.message || "No se pudo proponer", "err"); }
  };
  const reviewSuggestion = async (id: string, action: "accept" | "reject") => {
    try {
      const { data } = await axios.patch(API_ENDPOINTS.DOCUMENTS.REVIEW_SUGGESTION(docId, id), { action }, { withCredentials: true });
      setSuggestions(data?.suggestions || []);
    } catch { flash("No se pudo actualizar la sugerencia", "err"); }
  };
  const addAccess = async () => {
    const targetUsername = shareUsername.trim(); if (!targetUsername) return;
    try {
      await axios.post(API_ENDPOINTS.DOCUMENTS.ACCESS(docId), { targetUsername, permission: sharePermission }, { withCredentials: true });
      setShareUsername(""); loadSide(); flash("Acceso concedido");
    } catch (e: any) { flash(e?.response?.data?.message || "No se pudo compartir", "err"); }
  };
  const removeAccess = async (userId: string) => {
    try { await axios.delete(API_ENDPOINTS.DOCUMENTS.ACCESS_USER(docId, userId), { withCredentials: true }); loadSide(); }
    catch { flash("No se pudo quitar el acceso", "err"); }
  };

  // ---- Export / import
  const currentDoc = () => (editor ? editor.getJSON() : bodyOf(content));
  const exportAs = (kind: "md" | "html" | "json" | "pdf" | "sdoc") => {
    setMenuOpen(false);
    const name = fileSafe(title);
    if (kind === "sdoc") return download(`${name}.sdoc`, JSON.stringify(buildSdoc({ title, icon, coverUrl, tags, settings, content: currentDoc() }), null, 2), SDOC_MIME);
    if (kind === "md") return download(`${name}.md`, docToMarkdown(currentDoc() as any, title || "Sin título"), "text/markdown;charset=utf-8");
    if (kind === "json") return download(`${name}.json`, JSON.stringify({ title, icon, tags, content: currentDoc(), exportedAt: new Date().toISOString() }, null, 2), "application/json");
    const html = standaloneHtml(title || "Sin título", editor?.getHTML() || "", settings);
    if (kind === "html") return download(`${name}.html`, html, "text/html;charset=utf-8");
    const w = window.open("", "_blank");
    if (!w) return flash("Permite las ventanas emergentes para imprimir", "err");
    w.document.open(); w.document.write(html); w.document.close();
    const go = () => { w.focus(); w.print(); };
    const imgs = Array.from(w.document.images);
    Promise.all(imgs.map(i => (i.complete ? Promise.resolve() : new Promise(r => { i.onload = i.onerror = r; })))).then(() => setTimeout(go, 150));
  };
  const importMarkdown = async (file: File) => {
    if (!editor) return;
    if (file.size > 5 * 1024 * 1024) return flash("Archivo demasiado grande (máx. 5 MB)", "err");
    const md = await file.text();
    const isEmpty = editor.state.doc.textContent.trim() === "";
    let src = md;
    const m = /^#\s+(.+)\n/.exec(md);
    if (m && isEmpty && (!title || title === "Sin título")) { onTitle(m[1].trim()); src = md.slice(m[0].length); }
    if (isEmpty) editor.commands.setContent(markdownToHtml(src), true);
    else editor.chain().focus().insertContent(markdownToHtml(src)).run();
    flash("Markdown importado");
  };

  // ---- Word (.docx) and file menu
  const exportDocx = async () => {
    setMenuOpen(false);
    try {
      flash("Generando documento de Word…");
      const { docToDocx } = await import("@/lib/docx");
      const blob = await docToDocx(currentDoc() as any, title || "Sin título", settings);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a"); a.href = url; a.download = `${fileSafe(title)}.docx`; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    } catch (e: any) { flash(e?.message || "No se pudo exportar a Word", "err"); }
  };
  const importDocx = async (file: File) => {
    if (!editor) return;
    if (file.size > 25 * 1024 * 1024) return flash("Archivo demasiado grande (máx. 25 MB)", "err");
    try {
      flash("Importando documento de Word…");
      const { docxToHtml } = await import("@/lib/docx");
      let { html } = await docxToHtml(file);
      // Embedded images arrive as data: URIs; store them in Drive instead of inside the document
      const imgs = Array.from(new Set(html.match(/data:image\/[a-z+]+;base64,[A-Za-z0-9+/=]+/g) || []));
      for (let i = 0; i < imgs.length; i++) {
        const blob = await (await fetch(imgs[i])).blob();
        const fd = new FormData(); fd.append("file", new File([blob], `${fileSafe(file.name.replace(/\.docx$/i, ""))}-${i + 1}.${blob.type.split("/")[1] || "png"}`, { type: blob.type }));
        try {
          const { data } = await axios.post(`${API}/api/files/upload`, fd, { withCredentials: true });
          html = html.split(imgs[i]).join(`${API}/api/files/${data.id}/preview`);
        } catch { html = html.split(imgs[i]).join(""); }
      }
      const isEmpty = editor.state.doc.textContent.trim() === "";
      if (isEmpty && (!title || title === "Sin título")) onTitle(file.name.replace(/\.docx$/i, "").slice(0, 240));
      if (isEmpty) editor.commands.setContent(html, true); else editor.chain().focus().insertContent(html).run();
      flash(imgs.length ? `Word importado (${imgs.length} imágenes guardadas en Drive)` : "Word importado");
    } catch (e: any) { flash(e?.message || "No se pudo leer el archivo de Word", "err"); }
  };
  const newDocument = async () => {
    try { const { data } = await axios.post(API_ENDPOINTS.DOCUMENTS.BASE, { title: "Sin título", folderId }, { withCredentials: true }); window.open(`/dashboard/documents/${data.id}`, "_blank"); }
    catch (e: any) { flash(e?.response?.data?.message || "No se pudo crear", "err"); }
  };
  const onFile = (a: FileAction) => {
    if (a === "new") return newDocument();
    if (a === "version") return saveVersion();
    if (a === "print" || a === "export:pdf") return exportAs("pdf");
    if (a === "export:docx") return exportDocx();
    if (a === "export:md") return exportAs("md");
    if (a === "export:html") return exportAs("html");
    if (a === "export:sdoc") return exportAs("sdoc");
    if (a === "import:docx") return docxRef.current?.click();
    if (a === "import:md") return importRef.current?.click();
  };

  // ---- Presentation
  const startPresentation = () => {
    setMenuOpen(false);
    setSlides(buildSlides(editor?.getHTML() || "", title || "Sin título"));
    setSlide(0);
    setTimeout(() => presentRef.current?.requestFullscreen?.().catch(() => {}), 30);
  };
  const stopPresentation = useCallback(() => { setSlides(null); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); }, []);
  useEffect(() => {
    if (!slides) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") stopPresentation();
      else if (["ArrowRight", "PageDown", " ", "Enter"].includes(e.key)) { e.preventDefault(); setSlide(s => Math.min(slides.length - 1, s + 1)); }
      else if (["ArrowLeft", "PageUp", "Backspace"].includes(e.key)) { e.preventDefault(); setSlide(s => Math.max(0, s - 1)); }
      else if (e.key === "Home") setSlide(0);
      else if (e.key === "End") setSlide(slides.length - 1);
    };
    const onFs = () => { if (!document.fullscreenElement) setSlides(null); };
    window.addEventListener("keydown", onKey);
    document.addEventListener("fullscreenchange", onFs);
    return () => { window.removeEventListener("keydown", onKey); document.removeEventListener("fullscreenchange", onFs); };
  }, [slides, stopPresentation]);

  // ---- Shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && !e.shiftKey && e.key.toLowerCase() === "p") { e.preventDefault(); exportAs("pdf"); return; }
      if (mod && e.key.toLowerCase() === "s") { e.preventDefault(); if (e.shiftKey) saveVersion(); else flush().then(ok => ok && flash("Guardado")); }
      if (mod && e.shiftKey && e.key.toLowerCase() === "e" && canEdit) { e.preventDefault(); setMode(m => (m === "edit" ? "read" : "edit")); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // ---- Derived
  const outline = useMemo(() => {
    const nodes: any[] = Array.isArray(content?.content) ? content.content : [];
    return nodes.filter(n => n?.type === "heading").map((n, i) => ({
      i, level: n.attrs?.level || 1,
      text: (n.content || []).map((c: any) => c.text || "").join("").trim() || "Sin título",
    }));
  }, [content]);
  const stats = useMemo(() => wordCount(content || { type: "doc" }), [content]);
  const readMin = Math.max(1, Math.round(stats.words / 220));
  const openComments = comments.filter(c => !c.resolved);
  const pendingSuggestions = suggestions.filter(s => !s.status || s.status === "pending");
  const others = presence.filter((p, i, arr) => p.userId !== user?.id && arr.findIndex(x => x.userId === p.userId) === i);

  const pageView = (settings.view || "page") === "page" && wide && mode !== "read";
  const geo = pageGeometry(settings);
  const zoom = Math.max(50, Math.min(200, settings.zoom || 100));
  // Word-like pagination: blocks that do not fit move to the top of the next sheet
  useEffect(() => {
    if (!editor) return;
    if (!pageView) { clearPagination(editor); return; }
    let raf = 0;
    const run = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => { const el = sheetRef.current; if (el && !editor.isDestroyed) setPages(paginate(editor, el, { H: geo.H, my: geo.my })); });
    };
    run();
    editor.on("update", run);
    const ro = new ResizeObserver(run);
    if (sheetRef.current) ro.observe(sheetRef.current);
    const onLoad = (e: Event) => { if ((e.target as HTMLElement)?.tagName === "IMG") run(); };
    const dom = editor.view.dom;
    dom.addEventListener("load", onLoad, true);
    (document as any).fonts?.ready?.then(run);
    return () => { cancelAnimationFrame(raf); editor.off("update", run); ro.disconnect(); dom.removeEventListener("load", onLoad, true); };
  }, [editor, pageView, geo.H, geo.W, geo.my, geo.mx, title, coverUrl, icon, tags.length, settings.font, settings.size]);
  const sheetHeight = pages * (geo.H + PAGE_GAP) - PAGE_GAP;

  const jumpTo = (i: number) => {
    const el = editor?.view.dom.querySelectorAll("h1, h2, h3, h4, h5, h6")[i] as HTMLElement | undefined;
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "start" });
    el.classList.add("doc-heading-flash");
    setTimeout(() => el.classList.remove("doc-heading-flash"), 1200);
  };

  // ------------------------------------------------------------------ render
  if (loadError) {
    return (
      <div className="h-full flex items-center justify-center">
        <div className="text-center max-w-sm">
          <AlertCircle className="w-10 h-10 mx-auto text-muted-foreground mb-3" />
          <p className="font-semibold">{loadError}</p>
          <Link href="/dashboard/documents" className="inline-flex items-center gap-1.5 mt-4 text-sm text-primary hover:underline"><ArrowLeft className="w-4 h-4" /> Volver a documentos</Link>
        </div>
      </div>
    );
  }

  const cover = coverStyle(coverUrl, settings.coverY ?? 50);
  const fontCls = settings.font === "serif" ? "doc-font-serif" : settings.font === "mono" ? "doc-font-mono" : "";
  const sizeCls = settings.size === "sm" ? "doc-size-sm" : settings.size === "lg" ? "doc-size-lg" : "";
  const widthCls = settings.width === "full" ? "max-w-none" : settings.width === "wide" ? "max-w-[1120px]" : mode === "read" ? "max-w-[720px]" : "max-w-[860px]";
  const savePill = (() => {
    if (!canEdit) return <span className="text-xs text-muted-foreground inline-flex items-center gap-1.5"><BookOpen className="w-3.5 h-3.5" /> Solo lectura</span>;
    switch (saveState) {
      case "dirty": return <span className="text-xs text-muted-foreground inline-flex items-center gap-1.5"><CircleDot className="w-3.5 h-3.5 text-amber-500" /> Sin guardar</span>;
      case "saving": return <span className="text-xs text-muted-foreground inline-flex items-center gap-1.5"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Guardando…</span>;
      case "error": return <button onClick={() => { retryRef.current = 0; flush(); }} className="text-xs text-red-600 inline-flex items-center gap-1.5 hover:underline"><AlertCircle className="w-3.5 h-3.5" /> Error al guardar · Reintentar</button>;
      case "saved": return <span className="text-xs text-muted-foreground inline-flex items-center gap-1.5" title={lastSavedAt ? new Date(lastSavedAt).toLocaleTimeString() : ""}><Check className="w-3.5 h-3.5 text-emerald-500" /> Guardado</span>;
      default: return updatedAt ? <span className="text-xs text-muted-foreground">Editado {ago(updatedAt)}</span> : null;
    }
  })();

  const tabs: { id: Panel; label: string; icon: any; count?: number; show: boolean }[] = [
    { id: "outline", label: "Índice", icon: ListTree, show: true },
    { id: "comments", label: "Comentarios", icon: MessageSquare, count: openComments.length, show: true },
    { id: "suggestions", label: "Sugerencias", icon: GitPullRequestArrow, count: pendingSuggestions.length, show: canReview || suggestions.length > 0 },
    { id: "versions", label: "Versiones", icon: History, show: true },
    { id: "access", label: "Acceso", icon: Users, show: true },
  ];

  return (
    <PermissionGuard permission="view_documents" fallback={<div className="text-sm text-muted-foreground">Sin acceso.</div>}>
      <div className="h-full flex flex-col min-h-0 bg-background">
        {/* Top bar */}
        <div className="shrink-0 z-20 flex items-center gap-2 px-3 md:px-5 h-12 border-b border-border/60 bg-background">
          <Link href="/dashboard/documents" className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground" aria-label="Volver a documentos"><ArrowLeft className="w-4 h-4" /></Link>
          <div className="min-w-0 flex items-center gap-1.5 text-sm">
            <Link href="/dashboard/documents" className="text-muted-foreground hover:text-foreground hidden sm:inline">Documentos</Link>
            <span className="text-muted-foreground/50 hidden sm:inline">/</span>
            {folderName && <>
              <button onClick={() => setPickerOpen(true)} className="hidden sm:inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"><FolderIcon className="w-3.5 h-3.5" />{folderName}</button>
              <span className="text-muted-foreground/50 hidden sm:inline">/</span>
            </>}
            <DocIcon value={icon} size="sm" />
            <span className="truncate font-medium">{title || "Sin título"}</span>
            {settings.locked && <Lock className="w-3.5 h-3.5 text-muted-foreground shrink-0" aria-label="Bloqueado" />}
          </div>
          <div className="ml-2 hidden md:block">{savePill}</div>
          {remoteNote && <span className="text-xs text-primary hidden lg:inline">{remoteNote}</span>}
          <div className="ml-auto flex items-center gap-1">
            {others.length > 0 && (
              <div className="flex -space-x-1.5 mr-2" title={others.map(p => p.displayName || p.username).join(", ")}>
                {others.slice(0, 4).map(p => (
                  <span key={p.userId} className="w-7 h-7 rounded-full bg-primary/15 text-primary text-[10px] font-semibold flex items-center justify-center ring-2 ring-background">{initials(p.displayName || p.username)}</span>
                ))}
                {others.length > 4 && <span className="w-7 h-7 rounded-full bg-muted text-[10px] flex items-center justify-center ring-2 ring-background">+{others.length - 4}</span>}
              </div>
            )}
            {canEdit && (
              <div className="relative">
                <button onClick={() => setPageOpen(o => !o)} className={cn("p-2 rounded-lg hover:bg-muted", pageOpen ? "text-foreground" : "text-muted-foreground")} title="Estilo de página"><TypeIcon className="w-4 h-4" /></button>
                {pageOpen && (
                  <>
                    <div className="fixed inset-0 z-30" onClick={() => setPageOpen(false)} />
                    <div className="absolute right-0 mt-1 z-40 w-72 rounded-xl border border-border/60 bg-popover shadow-xl p-3 space-y-3 text-sm">
                      <div>
                        <p className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1.5">Tipografía</p>
                        <div className="grid grid-cols-3 gap-1.5">
                          {([["sans", "Sans", "font-sans"], ["serif", "Serif", "font-serif"], ["mono", "Mono", "font-mono"]] as const).map(([id, label, cls]) => (
                            <button key={id} onClick={() => onSettings({ font: id })} className={cn("rounded-lg border py-2 flex flex-col items-center", (settings.font || "sans") === id ? "border-foreground/50 bg-muted" : "border-border hover:bg-muted/50")}>
                              <span className={cn("text-lg leading-none", cls)}>Ag</span><span className="text-[11px] text-muted-foreground mt-1">{label}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                      <div>
                        <p className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1.5">Tamaño del texto</p>
                        <div className="flex rounded-lg border border-border p-0.5">
                          {([["sm", "Pequeño"], ["md", "Normal"], ["lg", "Grande"]] as const).map(([id, label]) => (
                            <button key={id} onClick={() => onSettings({ size: id })} className={cn("flex-1 py-1 rounded-md text-xs", (settings.size || "md") === id ? "bg-muted font-medium" : "text-muted-foreground")}>{label}</button>
                          ))}
                        </div>
                      </div>
                      <div>
                        <p className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1.5">Ancho de página</p>
                        <div className="flex rounded-lg border border-border p-0.5">
                          {([["normal", "Normal"], ["wide", "Ancho"], ["full", "Completo"]] as const).map(([id, label]) => (
                            <button key={id} onClick={() => onSettings({ width: id })} className={cn("flex-1 py-1 rounded-md text-xs", (settings.width || "normal") === id ? "bg-muted font-medium" : "text-muted-foreground")}>{label}</button>
                          ))}
                        </div>
                      </div>
                      <button onClick={() => { onSettings({ locked: !settings.locked }); setPageOpen(false); }} className="w-full flex items-center gap-2 rounded-lg border border-border px-3 py-2 hover:bg-muted/50">
                        {settings.locked ? <Unlock className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
                        <span className="flex-1 text-left">{settings.locked ? "Desbloquear edición" : "Bloquear edición"}</span>
                      </button>
                      <p className="text-[11px] text-muted-foreground">Bloquear evita cambios accidentales; cualquier editor puede desbloquearlo.</p>
                    </div>
                  </>
                )}
              </div>
            )}
            {canEdit && <button onClick={toggleStar} className={cn("p-2 rounded-lg hover:bg-muted", starred ? "text-amber-500" : "text-muted-foreground")} aria-label={starred ? "Quitar de favoritos" : "Añadir a favoritos"} title="Favorito">
              <Star className={cn("w-4 h-4", starred && "fill-current")} />
            </button>}
            {canEdit && (
              <button onClick={() => setMode(m => (m === "edit" ? "read" : "edit"))} className="p-2 rounded-lg hover:bg-muted text-muted-foreground" title={mode === "edit" ? "Modo lectura (Ctrl+Shift+E)" : "Volver a editar (Ctrl+Shift+E)"}>
                {mode === "edit" ? <BookOpen className="w-4 h-4" /> : <PenLine className="w-4 h-4" />}
              </button>
            )}
            <button onClick={startPresentation} className="p-2 rounded-lg hover:bg-muted text-muted-foreground" title="Presentar"><Presentation className="w-4 h-4" /></button>
            <button onClick={() => setPanel(p => (p ? null : "outline"))} className={cn("p-2 rounded-lg hover:bg-muted", panel ? "text-foreground" : "text-muted-foreground")} title="Panel lateral"><PanelRight className="w-4 h-4" /></button>
            <div className="relative">
              <button onClick={() => setMenuOpen(o => !o)} className="p-2 rounded-lg hover:bg-muted text-muted-foreground" aria-haspopup="menu" aria-expanded={menuOpen} title="Más"><MoreHorizontal className="w-4 h-4" /></button>
              {menuOpen && (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setMenuOpen(false)} />
                  <div role="menu" className="absolute right-0 mt-1 z-40 w-60 rounded-xl border border-border/60 bg-popover shadow-xl p-1 text-sm">
                    {canEdit && <MenuItem icon={History} label="Guardar versión" hint="Ctrl+Shift+S" onClick={() => { setMenuOpen(false); saveVersion(); }} />}
                    {canEdit && <MenuItem icon={Upload} label="Importar Markdown…" onClick={() => { setMenuOpen(false); importRef.current?.click(); }} />}
                    {canEdit && <MenuItem icon={FolderInput} label={folderId ? "Mover a otra carpeta…" : "Guardar en una carpeta…"} onClick={() => { setMenuOpen(false); setPickerOpen(true); }} />}
                    <MenuItem icon={CopyIcon} label="Duplicar" onClick={duplicate} />
                    <MenuItem icon={Link2} label="Copiar enlace" onClick={copyLink} />
                    <div className="h-px bg-border/60 my-1" />
                    <p className="px-2.5 pt-1 pb-0.5 text-[11px] uppercase tracking-wide text-muted-foreground">Exportar</p>
                    <MenuItem icon={FileText} label="Word (.docx)" onClick={exportDocx} />
                    <MenuItem icon={FileBox} label="Documento SHAKES (.sdoc)" onClick={() => exportAs("sdoc")} />
                    <MenuItem icon={Printer} label="PDF (imprimir)" onClick={() => exportAs("pdf")} />
                    <MenuItem icon={FileDown} label="Markdown (.md)" onClick={() => exportAs("md")} />
                    <MenuItem icon={FileCode2} label="HTML (.html)" onClick={() => exportAs("html")} />
                    <MenuItem icon={FileJson} label="JSON (.json)" onClick={() => exportAs("json")} />
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
        <input ref={importRef} type="file" accept=".md,.markdown,.txt,text/markdown,text/plain" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) importMarkdown(f); e.target.value = ""; }} />
        <input ref={coverFileRef} type="file" accept="image/*" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) uploadCover(f); e.target.value = ""; }} />
        <input ref={docxRef} type="file" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) importDocx(f); e.target.value = ""; }} />
        <div ref={setRibbonEl} className="shrink-0 z-10" />

        <div className="flex-1 flex min-h-0">
          {/* Document */}
          <div className={cn("flex-1 min-w-0 overflow-auto", pageView && "bg-[var(--sheet-gap)]")}>
           <div className={cn(pageView && "py-10 px-6 w-fit min-w-full")}>
           <div className={cn(pageView && "mx-auto")} style={pageView ? { width: geo.W * zoom / 100, height: sheetHeight * zoom / 100 } : undefined}>
           <div ref={sheetRef} className={cn(pageView && "doc-sheet relative")}
             style={pageView ? {
               width: geo.W, minHeight: sheetHeight, transform: `scale(${zoom / 100})`, transformOrigin: "top left",
               backgroundImage: `repeating-linear-gradient(to bottom, var(--sheet) 0, var(--sheet) ${geo.H}px, var(--sheet-gap) ${geo.H}px, var(--sheet-gap) ${geo.H + PAGE_GAP}px)`,
             } : undefined}>
            {cover && (
              <div className="relative h-44 md:h-56 group" style={cover}>
                {editing && (
                  <div className="absolute right-4 bottom-3 flex gap-1.5 md:opacity-0 md:group-hover:opacity-100 focus-within:opacity-100 transition">
                    <button onClick={() => setCoverOpen(true)} className="px-2.5 py-1.5 rounded-md text-xs font-medium bg-black/55 text-white backdrop-blur hover:bg-black/70">Cambiar portada</button>
                    <button onClick={() => onCover(null)} className="px-2.5 py-1.5 rounded-md text-xs font-medium bg-black/55 text-white backdrop-blur hover:bg-black/70">Quitar</button>
                  </div>
                )}
              </div>
            )}

            <div className={cn(!pageView && cn("mx-auto px-5 md:px-10 pb-24", widthCls))} style={pageView ? { padding: `${cover ? 24 : geo.my}px ${geo.mx}px ${geo.my}px` } : undefined}>
              {!loaded ? (
                <div className="pt-16 space-y-4 animate-pulse">
                  <div className="h-10 w-2/3 rounded-lg bg-muted" />
                  <div className="h-4 w-1/3 rounded bg-muted" />
                  <div className="h-4 w-full rounded bg-muted mt-10" /><div className="h-4 w-5/6 rounded bg-muted" /><div className="h-4 w-4/6 rounded bg-muted" />
                </div>
              ) : (
                <>
                  <div className={cn("relative", cover ? "-mt-9" : pageView ? "" : "pt-12")}>
                    {icon && parseDocIcon(icon) && (
                      <button disabled={!editing} onClick={() => setIconOpen(o => !o)} className={cn("mb-3 rounded-2xl ring-4 ring-background disabled:cursor-default", cover && "shadow-lg")} aria-label="Cambiar icono"><DocIcon value={icon} size="xl" className="bg-background" /></button>
                    )}
                    {editing && (
                      <div className="flex flex-wrap gap-1 mb-2 text-xs text-muted-foreground opacity-70 hover:opacity-100 transition">
                        {!parseDocIcon(icon) && <button onClick={() => setIconOpen(o => !o)} className="inline-flex items-center gap-1 px-2 py-1 rounded-md hover:bg-muted"><Smile className="w-3.5 h-3.5" /> Añadir icono</button>}
                        {!cover && <button onClick={() => setCoverOpen(true)} className="inline-flex items-center gap-1 px-2 py-1 rounded-md hover:bg-muted"><ImagePlus className="w-3.5 h-3.5" /> Añadir portada</button>}
                      </div>
                    )}
                    {iconOpen && editing && (
                      <>
                        <div className="fixed inset-0 z-30" onClick={() => setIconOpen(false)} />
                        <div className="absolute z-40 mt-1 w-80 rounded-xl border border-border/60 bg-popover shadow-xl p-3">
                          <p className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1.5">Color</p>
                          <div className="flex gap-1.5 mb-3">
                            {Object.entries(DOC_COLORS).map(([c, v]) => {
                              const cur = parseDocIcon(icon);
                              return <button key={c} onClick={() => onIconKeep(`${cur?.name || "file-text"}:${c}`)} className={cn("w-6 h-6 rounded-full", v.swatch, (cur?.color || "slate") === c && "ring-2 ring-offset-2 ring-offset-popover ring-foreground/40")} aria-label={c} />;
                            })}
                          </div>
                          <p className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1.5">Icono</p>
                          <div className="grid grid-cols-8 gap-1 max-h-56 overflow-y-auto">
                            {Object.entries(DOC_ICONS).map(([name, I]) => {
                              const cur = parseDocIcon(icon);
                              return (
                                <button key={name} onClick={() => onIcon(`${name}:${cur?.color || "slate"}`)} title={name}
                                  className={cn("h-9 rounded-md flex items-center justify-center hover:bg-muted", cur?.name === name && "bg-muted ring-1 ring-foreground/20", DOC_COLORS[cur?.color || "slate"].fg)}>
                                  <I className="w-4 h-4" strokeWidth={1.75} />
                                </button>
                              );
                            })}
                          </div>
                          {icon && <button onClick={() => onIcon(null)} className="mt-2 w-full text-xs text-muted-foreground hover:text-foreground py-1 rounded-md hover:bg-muted">Quitar icono</button>}
                        </div>
                      </>
                    )}

                    <textarea
                      value={title}
                      onChange={e => onTitle(e.target.value.replace(/\n/g, "").slice(0, 240))}
                      onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); editor?.commands.focus("start"); } }}
                      readOnly={!editing}
                      rows={1}
                      placeholder="Sin título"
                      aria-label="Título del documento"
                      className="w-full resize-none bg-transparent text-3xl md:text-[2.5rem] font-bold tracking-tight leading-tight outline-none placeholder:text-muted-foreground/40 [field-sizing:content]"
                    />

                    <div className="flex flex-wrap items-center gap-1.5 mt-3">
                      {tags.map(t => (
                        <span key={t} className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-md bg-muted text-xs">
                          #{t}
                          {editing && <button onClick={() => removeTag(t)} className="p-0.5 rounded hover:bg-background" aria-label={`Quitar ${t}`}><X className="w-3 h-3" /></button>}
                        </span>
                      ))}
                      {editing && tags.length < 20 && (
                        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                          <Tag className="w-3.5 h-3.5" />
                          <input value={tagDraft} onChange={e => setTagDraft(e.target.value)} onKeyDown={e => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); addTag(); } }} onBlur={addTag}
                            placeholder={tags.length ? "Añadir" : "Añadir etiqueta"} className="bg-transparent outline-none w-28 placeholder:text-muted-foreground/60" maxLength={40} />
                        </span>
                      )}
                      <span className="ml-auto text-xs text-muted-foreground tabular-nums">{stats.words.toLocaleString("es-ES")} palabras · {readMin} min de lectura</span>
                    </div>
                    <div className="md:hidden mt-2">{savePill}</div>
                  </div>

                  {settings.locked && canEdit && (
                    <div className="mt-5 flex items-center gap-3 rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm">
                      <Lock className="w-4 h-4 text-muted-foreground" />
                      <span className="flex-1">Documento bloqueado para evitar cambios.</span>
                      <button onClick={() => onSettings({ locked: false })} className="text-sm font-medium hover:underline">Desbloquear</button>
                    </div>
                  )}
                  <div className={cn("mt-6 doc-surface", mode === "read" && "doc-reading", fontCls, sizeCls)}>
                    {content && (
                      <TipTapEditor content={content} onChange={onEditorChange} editable={editing} onReady={setEditor} externalVersion={externalVersion} minimal={!editing}
                        ribbonTarget={ribbonEl} docSettings={settings} onDocSettings={onSettings} onComments={() => setPanel("comments")} onFile={onFile} />
                    )}
                  </div>
                </>
              )}
            </div>
           </div>
           </div>
           </div>
          </div>

          {/* Side panel */}
          {panel && loaded && (
            <aside className="hidden lg:flex w-[320px] shrink-0 border-l border-border/60 flex-col bg-card/40 min-h-0">
              <div className="flex items-center gap-0.5 p-1.5 border-b border-border/60 overflow-x-auto">
                {tabs.filter(t => t.show).map(t => (
                  <button key={t.id} onClick={() => setPanel(t.id)} title={t.label}
                    className={cn("relative flex items-center gap-1.5 px-2 py-1.5 rounded-md text-xs whitespace-nowrap", panel === t.id ? "bg-muted text-foreground font-medium" : "text-muted-foreground hover:bg-muted/60")}>
                    <t.icon className="w-3.5 h-3.5" />
                    {panel === t.id && t.label}
                    {!!t.count && <span className="min-w-4 h-4 px-1 rounded-full bg-primary text-primary-foreground text-[10px] leading-4 text-center">{t.count}</span>}
                  </button>
                ))}
              </div>
              <div className="flex-1 overflow-y-auto p-3 text-sm">
                {panel === "outline" && (
                  outline.length ? (
                    <nav className="space-y-0.5">
                      {outline.map(h => (
                        <button key={h.i} onClick={() => jumpTo(h.i)} className="block w-full text-left truncate rounded-md px-2 py-1 hover:bg-muted text-muted-foreground hover:text-foreground"
                          style={{ paddingLeft: `${0.5 + (h.level - 1) * 0.85}rem`, fontWeight: h.level === 1 ? 600 : 400 }}>{h.text}</button>
                      ))}
                    </nav>
                  ) : <Empty text="Añade títulos (escribe “/” → Título) y aparecerán aquí para navegar." />
                )}

                {panel === "comments" && (
                  <div className="space-y-3">
                    {canComment && (
                      <div className="space-y-2">
                        <textarea value={commentText} onChange={e => setCommentText(e.target.value)} rows={3} maxLength={5000} placeholder="Escribe un comentario…"
                          onKeyDown={e => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) addComment(); }}
                          className="w-full rounded-lg border border-border/60 bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary/30 resize-none" />
                        <button onClick={addComment} disabled={!commentText.trim()} className="w-full h-8 rounded-lg bg-primary text-primary-foreground text-xs font-medium disabled:opacity-50">Comentar</button>
                      </div>
                    )}
                    {comments.length === 0 && <Empty text="Sin comentarios todavía." />}
                    {[...openComments, ...comments.filter(c => c.resolved)].map(c => (
                      <div key={c.id} className={cn("rounded-lg border border-border/60 p-2.5", c.resolved && "opacity-55")}>
                        <div className="flex items-center gap-2 text-xs">
                          <span className="w-6 h-6 rounded-full bg-primary/15 text-primary text-[10px] font-semibold flex items-center justify-center">{initials(who(c.createdBy))}</span>
                          <span className="font-medium truncate">{who(c.createdBy)}</span>
                          <span className="text-muted-foreground ml-auto shrink-0">{ago(c.createdAt)}</span>
                        </div>
                        <p className="mt-1.5 text-sm whitespace-pre-wrap break-words">{c.text}</p>
                        {c.resolved ? <p className="mt-1 text-[11px] text-emerald-600 inline-flex items-center gap-1"><Check className="w-3 h-3" /> Resuelto</p>
                          : canReview && <button onClick={() => resolveComment(c.id)} className="mt-1.5 text-xs text-muted-foreground hover:text-foreground inline-flex items-center gap-1"><Check className="w-3 h-3" /> Resolver</button>}
                      </div>
                    ))}
                  </div>
                )}

                {panel === "suggestions" && (
                  <div className="space-y-3">
                    {canReview && (
                      <div className="space-y-2">
                        <p className="text-xs text-muted-foreground">Selecciona texto en el documento y propone un cambio.</p>
                        <textarea value={suggestText} onChange={e => setSuggestText(e.target.value)} rows={3} placeholder="Texto propuesto…"
                          className="w-full rounded-lg border border-border/60 bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary/30 resize-none" />
                        <button onClick={addSuggestion} disabled={!suggestText.trim()} className="w-full h-8 rounded-lg bg-primary text-primary-foreground text-xs font-medium disabled:opacity-50">Proponer cambio</button>
                      </div>
                    )}
                    {suggestions.length === 0 && <Empty text="Sin sugerencias." />}
                    {[...suggestions].reverse().map(s => (
                      <div key={s.id} className="rounded-lg border border-border/60 p-2.5 space-y-1.5">
                        <div className="flex items-center gap-2 text-xs">
                          <span className="font-medium truncate">{who(s.createdBy)}</span>
                          <span className={cn("ml-auto px-1.5 py-0.5 rounded text-[10px] font-medium",
                            s.status === "accepted" ? "bg-emerald-500/10 text-emerald-600" : s.status === "rejected" ? "bg-red-500/10 text-red-600" : "bg-amber-500/10 text-amber-600")}>
                            {s.status === "accepted" ? "Aceptada" : s.status === "rejected" ? "Rechazada" : "Pendiente"}
                          </span>
                        </div>
                        {s.originalText && <p className="text-xs line-through text-muted-foreground break-words">{s.originalText}</p>}
                        {s.suggestedText && <p className="text-sm break-words">{s.suggestedText}</p>}
                        {canReview && (!s.status || s.status === "pending") && (
                          <div className="flex gap-1.5 pt-0.5">
                            <button onClick={() => reviewSuggestion(s.id, "accept")} className="flex-1 h-7 rounded-md text-xs bg-emerald-600 text-white hover:bg-emerald-700">Aceptar</button>
                            <button onClick={() => reviewSuggestion(s.id, "reject")} className="flex-1 h-7 rounded-md text-xs border border-border/60 hover:bg-muted">Rechazar</button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {panel === "versions" && (
                  <div className="space-y-2">
                    {canEdit && <button onClick={saveVersion} className="w-full h-8 rounded-lg border border-border/60 text-xs font-medium hover:bg-muted inline-flex items-center justify-center gap-1.5"><History className="w-3.5 h-3.5" /> Guardar versión ahora</button>}
                    <p className="text-[11px] text-muted-foreground">Se guarda una versión automáticamente cada 10 minutos de edición.</p>
                    {versions.length === 0 && <Empty text="Aún no hay versiones." />}
                    {versions.map((v, i) => (
                      <div key={v.id} className="flex items-center gap-2 rounded-lg border border-border/60 px-2.5 py-2">
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-medium truncate">{v.title || "Sin título"}</p>
                          <p className="text-[11px] text-muted-foreground">{new Date(v.createdAt).toLocaleString("es-ES", { dateStyle: "medium", timeStyle: "short" })}{i === 0 && " · más reciente"}</p>
                        </div>
                        {canEdit && <button onClick={() => setRestoreTarget(v)} className="p-1.5 rounded-md hover:bg-muted text-muted-foreground" title="Restaurar esta versión"><RotateCcw className="w-3.5 h-3.5" /></button>}
                      </div>
                    ))}
                  </div>
                )}

                {panel === "access" && (
                  <div className="space-y-3">
                    <div>
                      <p className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1.5">Ahora mismo</p>
                      {presence.length === 0 ? <Empty text="Nadie conectado." /> : (
                        <div className="space-y-1">
                          {presence.filter((p, i, arr) => arr.findIndex(x => x.userId === p.userId) === i).map(p => (
                            <div key={p.userId} className="flex items-center gap-2 text-xs">
                              <span className="w-2 h-2 rounded-full bg-emerald-500" />{p.displayName || p.username}{p.userId === user?.id && <span className="text-muted-foreground">(tú)</span>}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                    <div>
                      <p className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1.5">Personas con acceso</p>
                      <p className="text-xs text-muted-foreground mb-2">Tu nivel: <span className="font-medium text-foreground">{myLevel ? LEVEL_LABEL[myLevel] : "—"}</span></p>
                      {acl.length === 0 && <Empty text="Solo tú (y los administradores)." />}
                      <div className="space-y-1.5">
                        {acl.map(a => (
                          <div key={a.userId} className="flex items-center gap-2 rounded-lg border border-border/60 px-2.5 py-1.5">
                            <span className="w-6 h-6 rounded-full bg-muted text-[10px] font-semibold flex items-center justify-center">{initials(a.user?.displayName || a.user?.username || "?")}</span>
                            <span className="text-xs truncate flex-1">{a.user?.displayName || a.user?.username || a.userId.slice(0, 8)}</span>
                            <span className="text-[11px] text-muted-foreground">{LEVEL_LABEL[a.permission]}</span>
                            {canShare && <button onClick={() => removeAccess(a.userId)} className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-red-600" title="Quitar acceso"><Trash2 className="w-3.5 h-3.5" /></button>}
                          </div>
                        ))}
                      </div>
                    </div>
                    {canShare && (
                      <div className="space-y-2 pt-1">
                        <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Compartir</p>
                        <input value={shareUsername} onChange={e => setShareUsername(e.target.value)} onKeyDown={e => e.key === "Enter" && addAccess()} placeholder="Nombre de usuario"
                          className="w-full h-8 rounded-lg border border-border/60 bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-primary/30" />
                        <div className="flex gap-1.5">
                          <select value={sharePermission} onChange={e => setSharePermission(e.target.value as Level)} className="flex-1 h-8 rounded-lg border border-border/60 bg-background px-2 text-xs">
                            {(Object.keys(LEVEL_LABEL) as Level[]).map(l => <option key={l} value={l}>{LEVEL_LABEL[l]}</option>)}
                          </select>
                          <button onClick={addAccess} disabled={!shareUsername.trim()} className="h-8 px-3 rounded-lg bg-primary text-primary-foreground text-xs font-medium disabled:opacity-50">Añadir</button>
                        </div>
                        <p className="text-[11px] text-muted-foreground leading-relaxed">Lectura: ver · Edición: editar y comentar · Revisión: además resolver y aceptar sugerencias · Total: además compartir y eliminar.</p>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </aside>
          )}
        </div>

        {/* Status bar (Word-like) */}
        {loaded && (
          <div className="shrink-0 h-8 flex items-center gap-4 px-3 md:px-4 border-t border-border bg-background text-[12px] text-muted-foreground select-none">
            {pageView && <span className="tabular-nums">{pages === 1 ? "1 página" : `${pages} páginas`}</span>}
            <span className="tabular-nums">{stats.words.toLocaleString("es-ES")} palabras</span>
            <span className="hidden sm:inline tabular-nums">{stats.chars.toLocaleString("es-ES")} caracteres</span>
            <span className="hidden md:inline">Español (España)</span>
            <div className="ml-auto flex items-center gap-1">
              <button onClick={() => onSettings({ view: "page" })} disabled={!canEdit} title="Diseño de impresión" className={cn("hidden lg:inline-flex p-1 rounded hover:bg-muted", pageView && "text-foreground bg-muted")}><FileText className="w-3.5 h-3.5" /></button>
              <button onClick={() => onSettings({ view: "web" })} disabled={!canEdit} title="Diseño web" className={cn("hidden lg:inline-flex p-1 rounded hover:bg-muted", !pageView && "text-foreground bg-muted")}><Globe className="w-3.5 h-3.5" /></button>
              {pageView && (
                <div className="hidden lg:flex items-center gap-1.5 ml-2">
                  <button onClick={() => onSettings({ zoom: Math.max(50, zoom - 10) })} className="w-5 h-5 rounded hover:bg-muted" aria-label="Alejar">−</button>
                  <input type="range" min={50} max={200} step={10} value={zoom} onChange={e => onSettings({ zoom: Number(e.target.value) })} className="w-24 accent-[var(--primary)]" aria-label="Zoom" />
                  <button onClick={() => onSettings({ zoom: Math.min(200, zoom + 10) })} className="w-5 h-5 rounded hover:bg-muted" aria-label="Acercar">+</button>
                  <button onClick={() => onSettings({ zoom: 100 })} className="w-10 text-right tabular-nums hover:text-foreground" title="Restablecer zoom">{zoom}%</button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Cover picker */}
      {coverOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-[2px] p-4" onClick={() => setCoverOpen(false)}>
          <div className="w-full max-w-2xl rounded-2xl border border-border/60 bg-popover shadow-2xl overflow-hidden" onClick={e => e.stopPropagation()}>
            <div className="relative h-40 bg-muted" style={coverStyle(coverUrl, settings.coverY ?? 50) || undefined}>
              {!coverUrl && <p className="absolute inset-0 flex items-center justify-center text-sm text-muted-foreground">Sin portada</p>}
              <button onClick={() => setCoverOpen(false)} className="absolute top-3 right-3 p-1.5 rounded-lg bg-black/50 text-white hover:bg-black/70" aria-label="Cerrar"><X className="w-4 h-4" /></button>
            </div>
            <div className="p-4 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex rounded-lg border border-border p-0.5 text-sm">
                  {([["landscapes", "Paisajes"], ["colors", "Colores"], ["image", "Tu imagen"]] as const).map(([id, label]) => (
                    <button key={id} onClick={() => setCoverTab(id)} className={cn("px-3 py-1 rounded-md", coverTab === id ? "bg-muted font-medium" : "text-muted-foreground")}>{label}</button>
                  ))}
                </div>
                {coverUrl && <button onClick={() => onCover(null)} className="text-sm text-muted-foreground hover:text-red-600">Quitar portada</button>}
              </div>
              {coverTab === "landscapes" && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 max-h-64 overflow-y-auto pr-1">
                  {DOC_LANDSCAPES.map(l => (
                    <button key={l.id} onClick={() => onCover(`cover:${l.id}`)} className={cn("group rounded-lg overflow-hidden border text-left", coverUrl === `cover:${l.id}` ? "border-foreground ring-2 ring-foreground/20" : "border-border hover:border-foreground/30")}>
                      <img src={coverImage(`cover:${l.id}`)} alt="" className="h-16 w-full object-cover" loading="lazy" />
                      <span className="block px-2 py-1 text-[11px] text-muted-foreground truncate">{l.label}</span>
                    </button>
                  ))}
                </div>
              )}
              {coverTab === "colors" && (
                <div className="grid grid-cols-4 gap-2">
                  {COVERS.map((g, i) => <button key={i} onClick={() => onCover(`gradient:${i}`)} className={cn("h-16 rounded-lg ring-offset-2 ring-offset-popover", coverUrl === `gradient:${i}` && "ring-2 ring-foreground/40")} style={{ background: g }} aria-label={`Degradado ${i + 1}`} />)}
                </div>
              )}
              {coverTab === "image" && (
                <div className="space-y-2">
                  <button onClick={() => coverFileRef.current?.click()} disabled={busy} className="w-full h-24 rounded-xl border-2 border-dashed border-border text-sm hover:bg-muted/50 inline-flex flex-col items-center justify-center gap-1.5 disabled:opacity-50">
                    {busy ? <Loader2 className="w-5 h-5 animate-spin" /> : <ImagePlus className="w-5 h-5" />}<span>Subir una imagen (JPG, PNG, WebP)</span>
                  </button>
                  <p className="text-[11px] text-muted-foreground">Se guarda en tu Drive. Recomendado: 1600 × 500 px o más.</p>
                </div>
              )}
              {coverUrl && !/^gradient:/.test(coverUrl) && (
                <label className="block space-y-1.5">
                  <span className="text-xs text-muted-foreground">Posición vertical · {Math.round(settings.coverY ?? 50)}%</span>
                  <input type="range" min={0} max={100} value={settings.coverY ?? 50} onChange={e => onSettings({ coverY: Number(e.target.value) })} className="w-full accent-[var(--primary)]" />
                </label>
              )}
              <div className="flex justify-end"><button onClick={() => setCoverOpen(false)} className="h-9 px-4 rounded-lg bg-primary text-primary-foreground text-sm font-medium">Listo</button></div>
            </div>
          </div>
        </div>
      )}

      <FolderPicker open={pickerOpen} onClose={() => setPickerOpen(false)} onPick={id => moveTo(id)} title="Guardar documento en una carpeta" allowNone currentId={folderId} />

      {/* Presentation */}
      {slides && (
        <div ref={presentRef} className="fixed inset-0 z-[60] bg-neutral-950 text-white flex flex-col">
          <div className="flex-1 flex items-center justify-center px-8 md:px-20 overflow-hidden" onClick={() => setSlide(s => Math.min(slides.length - 1, s + 1))}>
            <div className="doc-slide w-full max-w-5xl max-h-full overflow-y-auto" dangerouslySetInnerHTML={{ __html: slides[slide] }} />
          </div>
          <div className="flex items-center gap-3 px-5 h-12 text-xs text-white/60">
            <button onClick={() => setSlide(s => Math.max(0, s - 1))} disabled={slide === 0} className="p-1.5 rounded hover:bg-white/10 disabled:opacity-30" aria-label="Anterior"><ChevronLeft className="w-4 h-4" /></button>
            <span className="tabular-nums">{slide + 1} / {slides.length}</span>
            <button onClick={() => setSlide(s => Math.min(slides.length - 1, s + 1))} disabled={slide === slides.length - 1} className="p-1.5 rounded hover:bg-white/10 disabled:opacity-30" aria-label="Siguiente"><ChevronRight className="w-4 h-4" /></button>
            <div className="flex-1 h-0.5 bg-white/10 rounded"><div className="h-full bg-white/60 rounded transition-all" style={{ width: `${((slide + 1) / slides.length) * 100}%` }} /></div>
            <button onClick={() => presentRef.current?.requestFullscreen?.().catch(() => {})} className="p-1.5 rounded hover:bg-white/10" aria-label="Pantalla completa"><Maximize2 className="w-4 h-4" /></button>
            <button onClick={stopPresentation} className="p-1.5 rounded hover:bg-white/10" aria-label="Salir"><X className="w-4 h-4" /></button>
          </div>
        </div>
      )}

      <ConfirmModal
        isOpen={!!restoreTarget}
        onClose={() => !busy && setRestoreTarget(null)}
        onConfirm={doRestore}
        isLoading={busy}
        type="warning"
        title="¿Restaurar esta versión?"
        message={restoreTarget ? `El contenido se sustituirá por la versión del ${new Date(restoreTarget.createdAt).toLocaleString("es-ES")}. El estado actual se guarda antes como versión, así que podrás volver a él.` : ""}
        confirmText="Restaurar"
      />

      {toast && (
        <div className={cn("fixed bottom-5 left-1/2 -translate-x-1/2 z-[70] px-4 py-2 rounded-xl shadow-lg text-sm", toast.tone === "ok" ? "bg-foreground text-background" : "bg-red-600 text-white")} role="status">{toast.text}</div>
      )}
    </PermissionGuard>
  );
}

function MenuItem({ icon: Icon, label, hint, onClick }: { icon: any; label: string; hint?: string; onClick: () => void }) {
  return (
    <button role="menuitem" onClick={onClick} className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg hover:bg-muted text-left">
      <Icon className="w-4 h-4 text-muted-foreground" />
      <span className="flex-1">{label}</span>
      {hint && <span className="text-[10px] text-muted-foreground">{hint}</span>}
    </button>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="text-xs text-muted-foreground py-2">{text}</p>;
}
