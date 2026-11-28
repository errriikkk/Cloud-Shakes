import { useState, useRef, useCallback, useEffect, useMemo } from "react";
import { X, File as FileIcon, CloudUpload, FolderUp, FilePlus2, AlertTriangle, Folder } from "lucide-react";
import axios from "axios";
import { Button } from "./ui/Button";
import { Modal } from "./ui/Modal";
import { cn } from "@/lib/utils";
import { scanItems, ScannedFile } from "@/lib/fileScanner";
import { useUploads } from "@/context/UploadContext";
import { useTranslation } from "@/lib/i18n";
import { API_ENDPOINTS } from "@/lib/api";
import { formatBytes } from "./UploadProgress";

interface UploadModalProps {
    isOpen: boolean;
    onClose: () => void;
    onUploadComplete: () => void;
    currentFolderId: string | null;
    initialFiles?: (File | ScannedFile)[] | null;
}

const toScanned = (f: File | ScannedFile): ScannedFile => ('file' in f ? f : { file: f, path: '' });
const keyOf = (s: ScannedFile) => `${s.path}/${s.file.name}:${s.file.size}:${s.file.lastModified}`;

/** "report.pdf" -> "report (2).pdf", skipping names already taken. */
function uniqueName(name: string, taken: Set<string>): string {
    const dot = name.lastIndexOf('.');
    const base = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : '';
    for (let i = 2; i < 10000; i++) {
        const candidate = `${base} (${i})${ext}`;
        if (!taken.has(candidate)) return candidate;
    }
    return `${base} (${Date.now()})${ext}`;
}

export function UploadModal({ isOpen, onClose, currentFolderId, initialFiles }: UploadModalProps) {
    const [items, setItems] = useState<ScannedFile[]>([]);
    const [dragActive, setDragActive] = useState(false);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const folderInputRef = useRef<HTMLInputElement>(null);
    const { addUploads } = useUploads();
    const { locale } = useTranslation();
    const es = locale !== 'en';
    const [existing, setExisting] = useState<Map<string, string>>(new Map()); // name -> id (current folder)
    const [conflicts, setConflicts] = useState<string[] | null>(null);

    // Names already present in the destination folder (top level only).
    useEffect(() => {
        if (!isOpen) return;
        let alive = true;
        (async () => {
            const map = new Map<string, string>();
            try {
                for (let page = 1; page <= 20; page++) {
                    const res = await axios.get(API_ENDPOINTS.FILES.BASE, {
                        params: { folderId: currentFolderId || undefined, page, limit: 100 },
                        withCredentials: true,
                    });
                    const list = res.data?.data || [];
                    for (const f of list) map.set(f.originalName, f.id);
                    if (!res.data?.pagination || page >= res.data.pagination.totalPages) break;
                }
            } catch { /* no collision check if this fails */ }
            if (alive) setExisting(map);
        })();
        return () => { alive = false; };
    }, [isOpen, currentFolderId]);

    useEffect(() => {
        if (initialFiles && initialFiles.length > 0) setItems(initialFiles.map(toScanned));
    }, [initialFiles]);

    useEffect(() => { if (!isOpen) { setConflicts(null); } }, [isOpen]);

    const addItems = useCallback((incoming: ScannedFile[]) => {
        setItems(prev => {
            const seen = new Set(prev.map(keyOf));
            return [...prev, ...incoming.filter(i => !seen.has(keyOf(i)))];
        });
    }, []);

    const onPickFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
        if (e.target.files?.length) addItems(Array.from(e.target.files).map(f => ({ file: f, path: '' })));
        e.target.value = '';
    };

    const onPickFolder = (e: React.ChangeEvent<HTMLInputElement>) => {
        if (e.target.files?.length) {
            addItems(Array.from(e.target.files).map(f => {
                const rel = (f as any).webkitRelativePath as string || f.name;
                return { file: f, path: rel.split('/').slice(0, -1).join('/') };
            }));
        }
        e.target.value = '';
    };

    const handleDrag = useCallback((e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.type === "dragenter" || e.type === "dragover") setDragActive(true);
        else if (e.type === "dragleave" && e.currentTarget === e.target) setDragActive(false);
    }, []);

    const handleDrop = useCallback(async (e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        setDragActive(false);
        if (e.dataTransfer.items?.length) addItems(await scanItems(e.dataTransfer.items));
        else if (e.dataTransfer.files?.length) addItems(Array.from(e.dataTransfer.files).map(f => ({ file: f, path: '' })));
    }, [addItems]);

    const totals = useMemo(() => ({
        size: items.reduce((a, i) => a + i.file.size, 0),
        folders: new Set(items.filter(i => i.path).map(i => i.path.split('/')[0])).size,
    }), [items]);

    const start = (list: ScannedFile[]) => {
        addUploads(list, currentFolderId);
        setItems([]);
        setConflicts(null);
        onClose();
    };

    const handleUpload = () => {
        if (!items.length) return;
        // Only top-level files can collide with files in the current folder; files inside
        // dropped folders go into (new) subfolders.
        const clash = items.filter(i => !i.path && existing.has(i.file.name)).map(i => i.file.name);
        if (clash.length) setConflicts(Array.from(new Set(clash)));
        else start(items);
    };

    const resolve = (mode: 'replace' | 'keep') => {
        const taken = new Set([...existing.keys(), ...items.filter(i => !i.path).map(i => i.file.name)]);
        start(items.map(i => {
            if (i.path || !existing.has(i.file.name)) return i;
            if (mode === 'replace') return { ...i, replaceFileId: existing.get(i.file.name) };
            const name = uniqueName(i.file.name, taken);
            taken.add(name);
            return { ...i, name };
        }));
    };

    return (
        <Modal isOpen={isOpen} onClose={onClose} title={es ? 'Subir archivos' : 'Upload files'} width="max-w-xl">
            <input type="file" ref={fileInputRef} className="hidden" onChange={onPickFiles} multiple />
            <input type="file" ref={folderInputRef} className="hidden" onChange={onPickFolder} {...({ webkitdirectory: '', directory: '' } as any)} />

            {conflicts ? (
                <div className="space-y-4">
                    <div className="flex items-start gap-3">
                        <div className="w-10 h-10 rounded-xl bg-amber-500/10 text-amber-600 flex items-center justify-center shrink-0"><AlertTriangle className="w-5 h-5" /></div>
                        <div className="min-w-0">
                            <p className="font-semibold text-foreground">
                                {es ? `${conflicts.length === 1 ? 'Ya existe un archivo' : `Ya existen ${conflicts.length} archivos`} con el mismo nombre`
                                    : `${conflicts.length} file${conflicts.length === 1 ? '' : 's'} already exist${conflicts.length === 1 ? 's' : ''}`}
                            </p>
                            <ul className="mt-2 text-sm text-muted-foreground max-h-32 overflow-y-auto space-y-0.5">
                                {conflicts.slice(0, 20).map(n => <li key={n} className="truncate">· {n}</li>)}
                                {conflicts.length > 20 && <li>… +{conflicts.length - 20}</li>}
                            </ul>
                        </div>
                    </div>
                    <div className="grid gap-2">
                        <button onClick={() => resolve('keep')} className="text-left rounded-xl border border-border/60 p-3 hover:bg-muted/40">
                            <p className="text-sm font-medium">{es ? 'Mantener ambos' : 'Keep both'}</p>
                            <p className="text-xs text-muted-foreground">{es ? 'Los nuevos se guardan como “nombre (2)”.' : 'New files are saved as “name (2)”.'}</p>
                        </button>
                        <button onClick={() => resolve('replace')} className="text-left rounded-xl border border-border/60 p-3 hover:bg-muted/40">
                            <p className="text-sm font-medium">{es ? 'Reemplazar' : 'Replace'}</p>
                            <p className="text-xs text-muted-foreground">{es ? 'El archivo anterior se elimina cuando el nuevo termine de subirse.' : 'The old file is removed once the new one has finished uploading.'}</p>
                        </button>
                    </div>
                    <div className="flex justify-end">
                        <Button variant="ghost" onClick={() => setConflicts(null)}>{es ? 'Volver' : 'Back'}</Button>
                    </div>
                </div>
            ) : (
                <div className="space-y-4">
                    <div
                        className={cn(
                            "border-2 border-dashed rounded-2xl transition-colors",
                            dragActive ? "border-primary bg-primary/5" : "border-border/70 hover:border-primary/40",
                            items.length ? "p-3" : "p-10"
                        )}
                        onDragEnter={handleDrag}
                        onDragLeave={handleDrag}
                        onDragOver={handleDrag}
                        onDrop={handleDrop}
                    >
                        {items.length === 0 ? (
                            <div className="text-center">
                                <div className="w-12 h-12 rounded-2xl bg-primary/10 text-primary flex items-center justify-center mx-auto mb-3"><CloudUpload className="w-6 h-6" /></div>
                                <p className="text-sm font-medium text-foreground">{es ? 'Arrastra archivos o carpetas aquí' : 'Drag files or folders here'}</p>
                                <p className="text-xs text-muted-foreground mt-1">{es ? 'Sin límite de tamaño por archivo · subida en paralelo y con reintentos' : 'No per-file size limit · parallel, resumable parts'}</p>
                                <div className="flex flex-wrap justify-center gap-2 mt-5">
                                    <Button type="button" variant="outline" className="rounded-lg" onClick={() => fileInputRef.current?.click()}>
                                        <FilePlus2 className="w-4 h-4 mr-1.5" /> {es ? 'Elegir archivos' : 'Choose files'}
                                    </Button>
                                    <Button type="button" variant="outline" className="rounded-lg" onClick={() => folderInputRef.current?.click()}>
                                        <FolderUp className="w-4 h-4 mr-1.5" /> {es ? 'Elegir carpeta' : 'Choose folder'}
                                    </Button>
                                </div>
                            </div>
                        ) : (
                            <div>
                                <div className="flex items-center justify-between px-1 pb-2">
                                    <p className="text-xs text-muted-foreground">
                                        <span className="font-medium text-foreground">{items.length}</span> {es ? (items.length === 1 ? 'archivo' : 'archivos') : 'files'}
                                        {totals.folders > 0 && <> · {totals.folders} {es ? (totals.folders === 1 ? 'carpeta' : 'carpetas') : 'folders'}</>}
                                        {' · '}{formatBytes(totals.size)}
                                    </p>
                                    <div className="flex items-center gap-1">
                                        <button onClick={() => fileInputRef.current?.click()} className="text-xs font-medium text-primary px-2 py-1 rounded-md hover:bg-primary/10">{es ? '+ Archivos' : '+ Files'}</button>
                                        <button onClick={() => folderInputRef.current?.click()} className="text-xs font-medium text-primary px-2 py-1 rounded-md hover:bg-primary/10">{es ? '+ Carpeta' : '+ Folder'}</button>
                                        <button onClick={() => setItems([])} className="text-xs font-medium text-muted-foreground px-2 py-1 rounded-md hover:bg-muted">{es ? 'Vaciar' : 'Clear'}</button>
                                    </div>
                                </div>
                                <ul className="max-h-[300px] overflow-y-auto custom-scrollbar divide-y divide-border/40 rounded-xl border border-border/50 bg-background">
                                    {items.slice(0, 200).map((it) => (
                                        <li key={keyOf(it)} className="group flex items-center gap-3 px-3 py-2">
                                            <FileIcon className="w-4 h-4 shrink-0 text-muted-foreground" />
                                            <div className="min-w-0 flex-1">
                                                <p className="text-sm text-foreground truncate">{it.file.name}</p>
                                                <p className="text-[11px] text-muted-foreground truncate flex items-center gap-1">
                                                    {formatBytes(it.file.size)}
                                                    {it.path && <><span>·</span><Folder className="w-3 h-3" />{it.path}</>}
                                                    {!it.path && existing.has(it.file.name) && <span className="text-amber-600">· {es ? 'ya existe' : 'exists'}</span>}
                                                </p>
                                            </div>
                                            <button
                                                onClick={() => setItems(prev => prev.filter(p => keyOf(p) !== keyOf(it)))}
                                                className="p-1.5 rounded-md text-muted-foreground hover:text-red-600 hover:bg-red-500/10 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100"
                                                aria-label={es ? 'Quitar' : 'Remove'}
                                            >
                                                <X className="w-3.5 h-3.5" />
                                            </button>
                                        </li>
                                    ))}
                                    {items.length > 200 && (
                                        <li className="px-3 py-2 text-xs text-center text-muted-foreground">+{items.length - 200} {es ? 'más' : 'more'}</li>
                                    )}
                                </ul>
                            </div>
                        )}
                    </div>

                    <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
                        <Button variant="ghost" className="rounded-lg" onClick={onClose}>{es ? 'Cancelar' : 'Cancel'}</Button>
                        <Button className="rounded-lg px-6" onClick={handleUpload} disabled={!items.length}>
                            {es ? `Subir ${items.length || ''}`.trim() : `Upload ${items.length || ''}`.trim()}
                        </Button>
                    </div>
                </div>
            )}
        </Modal>
    );
}
