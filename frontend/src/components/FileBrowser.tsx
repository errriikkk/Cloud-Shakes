"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { createPortal } from "react-dom";
import axios from "axios";
import { useTranslation } from "@/lib/i18n";
import { useAuth } from "@/context/AuthContext";

import {
    File as FileIcon, Trash2, Link as LinkIcon, FileText,
    Image as ImageIcon, Video, Music, Download, Copy,
    CheckCircle, Search, Clock, Edit2, Check, X, Loader2
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { DriveDocuments } from "@/components/drive/DriveDocuments";
import { cn } from "@/lib/utils";
import { Modal, ModalFooter } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Skeleton";
import { PreviewModal } from "@/components/PreviewModal";
import { CreateFolderModal } from "@/components/CreateFolderModal";
import { UploadModal } from "@/components/UploadModal";
import { CreateLinkModal } from "@/components/CreateLinkModal";
import {
    Folder as FolderIcon, ChevronRight, ChevronLeft, Plus,
    MoreHorizontal, Grid, List as ListIcon, Upload
} from "lucide-react";
import { useSearchParams, useRouter } from "next/navigation";
import { API_ENDPOINTS } from "@/lib/api";
import { scanItems, ScannedFile } from "@/lib/fileScanner";
import { UploadProgress } from "./UploadProgress";
import { showPermissionDenied } from "@/lib/permissionFeedback";
import { ConfirmModal } from "@/components/ConfirmModal";
import { ArrowDownUp, Home as HomeIcon, FolderPlus, SearchX, Check as CheckIcon, MoreHorizontal as MoreIcon } from "lucide-react";



interface FileItem {
    id: string;
    originalName: string;
    storedName: string;
    size: number;
    mimeType: string;
    createdAt: string;
    folderId?: string;
    owner?: {
        id: string;
        username: string;
        displayName?: string;
    };
}

interface ActivityItem {
    id: string;
    type: string;
    action: string;
    resourceId: string | null;
    resourceType: string | null;
    resourceName: string | null;
    createdAt: string;
}

interface FolderItem {
    id: string;
    name: string;
    parentId: string | null;
    createdAt: string;
}

type ContextTarget =
    | { id: string; type: 'file'; name: string }
    | { id: string; type: 'folder'; name: string };

interface FileBrowserProps {
    refreshTrigger: number;
    searchQuery?: string;
}

const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000';

export function FileBrowser({ refreshTrigger, searchQuery = "" }: FileBrowserProps) {
    const { t } = useTranslation();
    const { user } = useAuth();
    const canRename = !!(user?.isAdmin || user?.permissions?.includes('rename_files'));
    const canDelete = !!(user?.isAdmin || user?.permissions?.includes('delete_files'));
    const canCreateFolders = !!(user?.isAdmin || user?.permissions?.includes('create_folders'));
    const canUploadFiles = !!(user?.isAdmin || user?.permissions?.includes('upload_files'));
    const canShareFiles = !!(user?.isAdmin || user?.permissions?.includes('share_files'));
    const [files, setFiles] = useState<FileItem[]>([]);
    const [folders, setFolders] = useState<FolderItem[]>([]);
    const [loading, setLoading] = useState(true);
    const [viewMode, setViewMode] = useState<"grid" | "list">(() => {
        if (typeof window !== 'undefined') {
            return (localStorage.getItem('viewMode') as "grid" | "list") || "grid";
        }
        return "grid";
    });

    useEffect(() => {
        localStorage.setItem('viewMode', viewMode);
    }, [viewMode]);
    const [selectedFile, setSelectedFile] = useState<string | null>(null);
    const [previewFile, setPreviewFile] = useState<FileItem | null>(null);
    const [previews, setPreviews] = useState<Record<string, string>>({});
    const [loadingPreviews, setLoadingPreviews] = useState<Record<string, boolean>>({});
    const [previewFailed, setPreviewFailed] = useState<Record<string, boolean>>({});
    const previewFallbackTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

    // Navigation state
    const router = useRouter();
    const searchParams = useSearchParams();
    const folderParam = searchParams.get('folder');
    const previewParam = searchParams.get('preview');
    const actionParam = searchParams.get('action');
    const [path, setPath] = useState<{ id: string | null, name: string }[]>([{ id: null, name: t("files.myUnit") }]);

    // Modal states
    const [deleteModalOpen, setDeleteModalOpen] = useState(false);
    const [itemToDelete, setItemToDelete] = useState<{ id: string, name: string, type: 'file' | 'folder' } | null>(null);
    const [createLinkModalOpen, setCreateLinkModalOpen] = useState(false);
    const [linkFileId, setLinkFileId] = useState<string | null>(null);
    const [linkTargetType, setLinkTargetType] = useState<'file' | 'folder'>('file');
    const [successModalOpen, setSuccessModalOpen] = useState(false);
    const [createdLink, setCreatedLink] = useState("");
    const [createFolderOpen, setCreateFolderOpen] = useState(false);
    const [isUploadOpen, setIsUploadOpen] = useState(false);
    
    // Rename state
    const [renameModalOpen, setRenameModalOpen] = useState(false);
    const [itemToRename, setItemToRename] = useState<{ id: string, name: string, type: 'file' | 'folder' } | null>(null);
    const [newName, setNewName] = useState("");

    // Delete state with progress
    const [deleteProgress, setDeleteProgress] = useState<{ current: number; total: number; item: string } | null>(null);
    const [deleteError, setDeleteError] = useState<string | null>(null);

    const [uploadInitialFiles, setUploadInitialFiles] = useState<(File | ScannedFile)[]>([]);

    const [dragOverFolderId, setDragOverFolderId] = useState<string | null>(null);
    const [globalDragActive, setGlobalDragActive] = useState(false);
    const [selectedItems, setSelectedItems] = useState<{ id: string, type: 'file' | 'folder' }[]>([]);
    const [bulkConfirmOpen, setBulkConfirmOpen] = useState(false);
    type SortKey = 'name' | 'date' | 'size' | 'type';
    const [sort, setSort] = useState<{ key: SortKey; dir: 'asc' | 'desc' }>(() => {
        try { return JSON.parse(localStorage.getItem('fileSort') || '') || { key: 'name', dir: 'asc' }; } catch { return { key: 'name', dir: 'asc' }; }
    });
    useEffect(() => { try { localStorage.setItem('fileSort', JSON.stringify(sort)); } catch { /* ignore */ } }, [sort]);
    const [mounted, setMounted] = useState(false);
    const [contextMenu, setContextMenu] = useState<{ x: number; y: number; target: ContextTarget } | null>(null);
    const [draggingItem, setDraggingItem] = useState<{ id: string; type: 'file' | 'folder'; name?: string } | null>(null);
    const [movingItemIds, setMovingItemIds] = useState<string[]>([]);
    const [activities, setActivities] = useState<Record<string, ActivityItem[]>>({});
    const [hoverActivityId, setHoverActivityId] = useState<string | null>(null);
    const dragDepthRef = useRef(0);
    const internalDragRef = useRef(false);
    const dragBundleRef = useRef<{ id: string; type: 'file' | 'folder' }[]>([]);
    const interactionLocked =
        !!previewFile ||
        deleteModalOpen ||
        renameModalOpen ||
        createLinkModalOpen ||
        successModalOpen ||
        createFolderOpen ||
        isUploadOpen;

    // Limpiar el estado de drag cuando se abre/cierra el modal de subida
    useEffect(() => {
        if (!isUploadOpen) {
            setGlobalDragActive(false);
            setUploadInitialFiles([]);
        }
    }, [isUploadOpen]);

    useEffect(() => {
        setMounted(true);
        return () => setMounted(false);
    }, []);

    useEffect(() => {
        if (!contextMenu) return;
        const closeMenu = () => setContextMenu(null);
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setContextMenu(null);
        };
        window.addEventListener('click', closeMenu);
        window.addEventListener('resize', closeMenu);
        window.addEventListener('scroll', closeMenu, true);
        window.addEventListener('keydown', onKeyDown);
        return () => {
            window.removeEventListener('click', closeMenu);
            window.removeEventListener('resize', closeMenu);
            window.removeEventListener('scroll', closeMenu, true);
            window.removeEventListener('keydown', onKeyDown);
        };
    }, [contextMenu]);

    // Selection Marquee state
    const [selectionBox, setSelectionBox] = useState<{ startX: number, startY: number, endX: number, endY: number } | null>(null);
    const [isSelecting, setIsSelecting] = useState(false);
    const containerRef = useRef<HTMLDivElement>(null);
    const itemRefs = useRef<Map<string, HTMLDivElement>>(new Map());

    const fetchItems = async (silent = false) => {
        try {
            if (!silent) {
                setLoading(true);
                // Clear current items to avoid showing stale content
                setFiles([]);
                setFolders([]);
            }
            const [filesRes, foldersRes] = await Promise.all([
                axios.get(`${API}/api/files`, {
                    params: { folderId: folderParam },
                    withCredentials: true
                }),
                axios.get(`${API}/api/folders`, {
                    params: { parentId: folderParam },
                    withCredentials: true
                })
            ]);
            // Handle both old array and new {data, pagination} format
            const files = filesRes.data.data || filesRes.data || [];
            setFiles(files);
            setFolders(foldersRes.data);
            // After files load, fetch activities for these resources
            const ids = files.map((f: any) => f.id);
            if (ids.length > 0) {
                try {
                    const actRes = await axios.get(`${API}/api/activity`, {
                        params: { limit: 200 },
                        withCredentials: true
                    });
                    const byResource: Record<string, ActivityItem[]> = {};
                    (actRes.data as ActivityItem[]).forEach((a) => {
                        if (a.resourceId) {
                            if (!byResource[a.resourceId]) byResource[a.resourceId] = [];
                            byResource[a.resourceId].push(a);
                        }
                    });
                    setActivities(byResource);
                } catch (e) {
                    // ignore activity errors
                }
            }
        } catch (err) {
            console.error(err);
        } finally {
            if (!silent) setLoading(false);
        }
    };


    const clearPreviewTimer = useCallback((fileId: string) => {
        const t = previewFallbackTimers.current[fileId];
        if (t) {
            clearTimeout(t);
            delete previewFallbackTimers.current[fileId];
        }
    }, []);

    const schedulePreviewFallback = useCallback(
        (fileId: string) => {
            clearPreviewTimer(fileId);
            previewFallbackTimers.current[fileId] = setTimeout(() => {
                delete previewFallbackTimers.current[fileId];
                setLoadingPreviews((prev) => (prev[fileId] ? { ...prev, [fileId]: false } : prev));
                setPreviewFailed((prev) => (prev[fileId] ? prev : { ...prev, [fileId]: true }));
            }, 3000);
        },
        [clearPreviewTimer]
    );

    useEffect(() => {
        return () => {
            Object.values(previewFallbackTimers.current).forEach(clearTimeout);
            previewFallbackTimers.current = {};
        };
    }, []);

    useEffect(() => {
        const previewable = files.filter(
            (f) => f.mimeType.startsWith('image/') || f.mimeType.startsWith('video/')
        );
        const toSchedule: string[] = [];
        setPreviews((prev) => {
            const merged = { ...prev };
            for (const file of previewable) {
                if (!merged[file.id]) {
                    merged[file.id] = `${API}/api/files/${file.id}/preview`;
                    toSchedule.push(file.id);
                }
            }
            return toSchedule.length > 0 ? merged : prev;
        });
        if (toSchedule.length > 0) {
            setLoadingPreviews((lp) => {
                const next = { ...lp };
                for (const id of toSchedule) next[id] = true;
                return next;
            });
            toSchedule.forEach((id) => schedulePreviewFallback(id));
        }
    }, [files, schedulePreviewFallback]);

    useEffect(() => {
        const syncPath = async () => {
            if (folderParam) {
                try {
                    const res = await axios.get(API_ENDPOINTS.FOLDERS.DETAIL(folderParam), { withCredentials: true });
                    if (res.data.trail) {
                        setPath(res.data.trail);
                    }
                } catch (err) {
                    console.error("Failed to sync folder path:", err);
                }
            } else {
                setPath([{ id: null, name: t("files.myUnit") }]);
            }
        };
        syncPath();
        fetchItems();

        const handleUploadComplete = () => {
            fetchItems(true);
        };
        window.addEventListener('uploadComplete', handleUploadComplete);
        return () => window.removeEventListener('uploadComplete', handleUploadComplete);
    }, [folderParam, refreshTrigger]);


    useEffect(() => {
        if (!previewParam) { setPreviewFile(null); return; }
        if (loading) return;
        const file = files.find(f => f.id === previewParam);
        if (file) { setPreviewFile(file); return; }
        // Not on the current page (large folder, or opened from Recent/Favourites): fetch it.
        let alive = true;
        axios.get(`${API}/api/files/${previewParam}`, { withCredentials: true })
            .then(res => { if (alive) setPreviewFile({ ...res.data, size: Number(res.data.size) }); })
            .catch(() => {});
        return () => { alive = false; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [previewParam, files, loading]);

    const toggleStar = async (type: 'file' | 'folder', id: string) => {
        const current = type === 'file' ? (files.find(f => f.id === id) as any)?.starred : (folders.find(f => f.id === id) as any)?.starred;
        const starred = !current;
        try {
            await axios.post(`${API}/api/drive/star`, { type, id, starred }, { withCredentials: true });
            if (type === 'file') setFiles(prev => prev.map(f => f.id === id ? ({ ...f, starred } as any) : f));
            else setFolders(prev => prev.map(f => f.id === id ? ({ ...f, starred } as any) : f));
        } catch { /* ignore: not the owner */ }
    };
    const isStarred = (type: 'file' | 'folder', id: string) =>
        !!(type === 'file' ? (files.find(f => f.id === id) as any)?.starred : (folders.find(f => f.id === id) as any)?.starred);

    const navigateToFolder = (folder: FolderItem) => {
        setSelectedItems([]); // Clear selection on navigate
        router.push(`/dashboard/files?folder=${folder.id}`);
    };

    const navigateBack = (index: number) => {
        setSelectedItems([]); // Clear selection on navigate
        const target = path[index];
        if (target.id) {
            router.push(`/dashboard/files?folder=${target.id}`);
        } else {
            router.push("/dashboard/files");
        }
    };

    const toggleItemSelection = (id: string, type: 'file' | 'folder', e?: React.MouseEvent) => {
        if (e) {
            e.stopPropagation();
            e.preventDefault();
        }
        setSelectedItems(prev => {
            const isSelected = prev.find(i => i.id === id);
            if (isSelected) {
                return prev.filter(i => i.id !== id);
            } else {
                return [...prev, { id, type }];
            }
        });
    };

    const handleMouseDown = (e: MouseEvent) => {
        // Disable marquee selection while any modal/preview is open.
        if (interactionLocked) return;

        // Only start if left click and not on an interactive element
        if (e.button !== 0) return;

        // Check if clicking on an ignored element (like menu toggle or sidebar)
        const target = e.target as HTMLElement;
        if (target.closest('[data-marquee-ignore="true"]')) return;

        // Check if clicking on the background container or something that isn't a file/folder card
        const interactiveSelectors = ['button', 'a', 'input', 'select', 'textarea', '[role="button"]'];
        const isInteractive = interactiveSelectors.some(selector => target.closest(selector));

        // If clicking on a checkbox or specific action button, don't start marquee
        if (isInteractive) return;

        // If clicking on a draggable item (file/folder), don't start marquee
        if (target.closest('[draggable]')) return;

        const rect = containerRef.current?.getBoundingClientRect();
        if (!rect) return;

        const startX = e.clientX + (containerRef.current?.scrollLeft || 0) - rect.left;
        const startY = e.clientY + (containerRef.current?.scrollTop || 0) - rect.top;

        setIsSelecting(true);
        setSelectionBox({ startX, startY, endX: startX, endY: startY });

        // Clear selection if not holding shift/cmd
        if (!e.shiftKey && !e.metaKey && !e.ctrlKey) {
            setSelectedItems([]);
        }
    };

    const handleMouseMove = (e: MouseEvent) => {
        if (!isSelecting || !selectionBox || !containerRef.current) return;

        const rect = containerRef.current.getBoundingClientRect();
        const currentX = e.clientX + (containerRef.current.scrollLeft || 0) - rect.left;
        const currentY = e.clientY + (containerRef.current.scrollTop || 0) - rect.top;

        const newBox = {
            ...selectionBox,
            endX: currentX,
            endY: currentY
        };
        setSelectionBox(newBox);

        // Calculate intersections
        const boxLeft = Math.min(newBox.startX, newBox.endX);
        const boxTop = Math.min(newBox.startY, newBox.endY);
        const boxRight = Math.max(newBox.startX, newBox.endX);
        const boxBottom = Math.max(newBox.startY, newBox.endY);

        const newlySelected: { id: string, type: 'file' | 'folder' }[] = [];

        const containerRect = containerRef.current.getBoundingClientRect();

        itemRefs.current.forEach((el, id) => {
            const elRect = el.getBoundingClientRect();

            // Calculate item coordinates relative to the container (scroll-aware)
            const itemLeft = elRect.left - containerRect.left + containerRef.current!.scrollLeft;
            const itemTop = elRect.top - containerRect.top + containerRef.current!.scrollTop;
            const itemRight = itemLeft + elRect.width;
            const itemBottom = itemTop + elRect.height;

            const intersects = (
                itemLeft < boxRight &&
                itemRight > boxLeft &&
                itemTop < boxBottom &&
                itemBottom > boxTop
            );

            if (intersects) {
                const folder = folders.find(f => f.id === id);
                const file = files.find(f => f.id === id);
                if (folder) newlySelected.push({ id, type: 'folder' });
                if (file) newlySelected.push({ id, type: 'file' });
            }
        });

        // Combine with existing selection if modifier keys are pressed
        if (e.shiftKey || e.metaKey || e.ctrlKey) {
            setSelectedItems(prev => {
                const combined = [...prev];
                newlySelected.forEach(item => {
                    if (!combined.find(i => i.id === item.id)) {
                        combined.push(item);
                    }
                });
                return combined;
            });
        } else {
            setSelectedItems(newlySelected);
        }
    };


    const handleMouseUp = () => {
        setIsSelecting(false);
        setSelectionBox(null);
    };

    useEffect(() => {
        if (interactionLocked) return;

        const onMouseDown = (e: MouseEvent) => {
            handleMouseDown(e);
        };

        window.addEventListener('mousedown', onMouseDown);
        return () => window.removeEventListener('mousedown', onMouseDown);
    }, [handleMouseDown, interactionLocked]);

    useEffect(() => {
        if (isSelecting) {
            const onMouseMove = (e: MouseEvent) => {
                handleMouseMove(e);
            };
            const onMouseUp = () => {
                handleMouseUp();
            };

            window.addEventListener('mousemove', onMouseMove);
            window.addEventListener('mouseup', onMouseUp);
            return () => {
                window.removeEventListener('mousemove', onMouseMove);
                window.removeEventListener('mouseup', onMouseUp);
            };
        }
    }, [isSelecting, selectionBox, handleMouseMove, handleMouseUp]);

    const handleBulkDelete = async () => {
        if (selectedItems.length === 0) return;
        
        setDeleteProgress({ current: 0, total: selectedItems.length, item: `${selectedItems.length} elementos` });
        setDeleteError(null);
        
        try {
            const fileIds = selectedItems.filter(i => i.type === 'file').map(i => i.id);
            const folderIds = selectedItems.filter(i => i.type === 'folder').map(i => i.id);

            let successCount = 0;
            let errorCount = 0;
            let errors: string[] = [];

            // Delete files one by one to handle individual errors
            for (const id of fileIds) {
                try {
                    await axios.delete(`${API}/api/files/${id}`, { withCredentials: true });
                    successCount++;
                } catch (err: any) {
                    errorCount++;
                    const msg = err.response?.data?.message || err.message || 'Error';
                    if (!msg.includes('NotFound') && !errors.includes(msg)) {
                        errors.push(msg);
                    }
                }
                setDeleteProgress({ current: successCount + errorCount, total: fileIds.length + folderIds.length, item: 'Eliminando archivos...' });
            }

            // Delete folders one by one
            for (const id of folderIds) {
                try {
                    await axios.delete(`${API}/api/folders/${id}`, { withCredentials: true });
                    successCount++;
                } catch (err: any) {
                    errorCount++;
                    const msg = err.response?.data?.message || err.message || 'Error';
                    if (!errors.includes(msg)) {
                        errors.push(msg);
                    }
                }
                setDeleteProgress({ current: successCount + errorCount, total: fileIds.length + folderIds.length, item: 'Eliminando carpetas...' });
            }

            fetchItems(true);
            setSelectedItems([]);
            window.dispatchEvent(new CustomEvent('folderUpdate'));
            
            if (errorCount > 0 && successCount > 0) {
                setDeleteError(`Eliminados ${successCount}. Errores: ${errorCount}`);
            } else if (errorCount > 0) {
                setDeleteError(errors[0] || 'Error al eliminar algunos archivos');
            }
            
            setDeleteProgress({ current: successCount + errorCount, total: fileIds.length + folderIds.length, item: 'Completado' });
            
            setTimeout(() => {
                setDeleteModalOpen(false);
                setDeleteProgress(null);
                setDeleteError(null);
            }, 1500);
        } catch (err: any) {
            const message = err.response?.data?.message || err.message || 'Error al eliminar';
            setDeleteError(message);
            console.error("Bulk delete failed:", err);
        }
    };

    // Handle Delete
    const confirmDelete = (id: string, name: string, type: 'file' | 'folder') => {
        setItemToDelete({ id, name, type });
        setDeleteModalOpen(true);
    };

    const handleDelete = async () => {
        if (!itemToDelete) return;
        
        setDeleteProgress({ current: 0, total: 1, item: itemToDelete.name });
        setDeleteError(null);
        
        try {
            const endpoint = itemToDelete.type === 'file' ? `files` : `folders`;
            await axios.delete(`${API}/api/${endpoint}/${itemToDelete.id}`, { withCredentials: true });
            
            if (itemToDelete.type === 'file') {
                setFiles(files.filter(f => f.id !== itemToDelete.id));
            } else {
                setFolders(folders.filter(f => f.id !== itemToDelete.id));
                window.dispatchEvent(new CustomEvent('folderUpdate'));
            }
            setSelectedFile(null);
            setDeleteProgress({ current: 1, total: 1, item: itemToDelete.name });
            
            // Close after short delay to show completion
            setTimeout(() => {
                setDeleteModalOpen(false);
                setItemToDelete(null);
                setDeleteProgress(null);
            }, 500);
        } catch (err: any) {
            // Handle different error types
            let message = 'Error al eliminar';
            
            if (err.response?.data?.message) {
                message = err.response.data.message;
            } else if (err.code === 'ERR_NETWORK' || err.message.includes('Network')) {
                message = 'Error de conexión. Inténtalo de nuevo.';
            } else if (err.message?.includes('NotFound') || err.message?.includes('S3Error')) {
                message = 'El archivo no existe en el almacenamiento. Puede que ya haya sido eliminado.';
            } else if (err.message) {
                message = err.message;
            }
            
            setDeleteError(message);
            console.error("Delete failed:", err);
        }
    };

    // Handle Rename
    const confirmRename = (id: string, name: string, type: 'file' | 'folder') => {
        setItemToRename({ id, name, type });
        setNewName(name); // Default to current name
        setRenameModalOpen(true);
    };

    const handleRename = async () => {
        if (!itemToRename || !newName.trim()) return;
        try {
            const endpoint = itemToRename.type === 'file' ? 'files' : 'folders';
            await axios.patch(`${API}/api/${endpoint}/${itemToRename.id}/rename`, { newName }, { withCredentials: true });
            
            if (itemToRename.type === 'file') {
                setFiles(files.map(f => f.id === itemToRename.id ? { ...f, originalName: newName } : f));
            } else {
                setFolders(folders.map(f => f.id === itemToRename.id ? { ...f, name: newName } : f));
                window.dispatchEvent(new CustomEvent('folderUpdate'));
            }
            
            setRenameModalOpen(false);
            setItemToRename(null);
            setNewName("");
        } catch (err: any) {
             const message = err.response?.data?.message || err.message;
             console.error("Failed to rename:", err);
             // Use a more elegant notification if possible, otherwise alert
             alert(`${t("common.updateFailed")}: ${message}`);
        }
    };

    // Handle Create Link
    const confirmCreateLink = (id: string, type: 'file' | 'folder' = 'file') => {
        setLinkFileId(id);
        setLinkTargetType(type);
        setCreateLinkModalOpen(true);
    };

    const handleLinkSuccess = async (link: string) => {
        setCreatedLink(link);
        setCreateLinkModalOpen(false);
        setSuccessModalOpen(true);

        // Copy to clipboard automatically
        if (navigator.clipboard && window.isSecureContext) {
            await navigator.clipboard.writeText(link);
        }
    };

    const handleDownload = (id: string) => {
        // Native download (no blank tab); the API sends Content-Disposition: attachment
        // and supports Range, so the browser can pause/resume large files.
        const a = document.createElement("a");
        a.href = `${API}/api/files/${id}/download`;
        a.rel = "noopener";
        document.body.appendChild(a);
        a.click();
        a.remove();
    };

    const notifyBlocked = (message: string, permission: string) => {
        showPermissionDenied(message, permission);
    };

    // Drag and Drop Handlers
    const handleDragStart = (e: React.DragEvent, id: string, type: 'file' | 'folder') => {
        internalDragRef.current = true;
        e.dataTransfer.setData("itemId", id);
        e.dataTransfer.setData("itemType", type);
        const name =
            type === "file"
                ? files.find((f) => f.id === id)?.originalName
                : folders.find((f) => f.id === id)?.name;
        setDraggingItem({ id, type, name });
        const bundle =
            selectedItems.some((it) => it.id === id)
                ? selectedItems
                : [{ id, type }];
        dragBundleRef.current = bundle;
    };

    const handleDragEnd = () => {
        internalDragRef.current = false;
        dragDepthRef.current = 0;
        setGlobalDragActive(false);
        setDragOverFolderId(null);
        setDraggingItem(null);
        dragBundleRef.current = [];
    };

    const handleDragOver = (e: React.DragEvent) => {
        e.preventDefault();
    };

    const handleDrop = async (e: React.DragEvent, targetFolderId: string | null) => {
        e.preventDefault();
        e.stopPropagation();
        setDragOverFolderId(null);

        const id = e.dataTransfer.getData("itemId");
        const type = e.dataTransfer.getData("itemType") as 'file' | 'folder';

        // Check if it's an external drop
        if (!id && e.dataTransfer.items && e.dataTransfer.items.length > 0) {
            const items = await scanItems(e.dataTransfer.items);
            if (items.length > 0) {
                // If dropping on a folder, we upload to that folder
                // This is slightly tricky because isUploadOpen might be already set 
                // but we need to pass a different folderId than folderParam.
                // For now, let's navigate to that folder or just pass it as currentFolderId override.
                // The current UploadModal uses currentFolderId. 
                // Let's just set the initial files and open it, but we need to ensure the ID is correct.
                // Actually, UploadModal takes currentFolderId. Let's make it work.

                // We'll use a temporary state or just pass it to the modal.
                // The simplest way is to update currentFolderId in the modal call.
                // But the modal is already bound to folderParam.

                // Let's improve the logic: if we drop on a folder, we might want to upload INTO it.
                // For simplicity, let's just use the current global drop behavior for now 
                // but if we want to be precise, we'd need another state for "target upload folder".

                setUploadInitialFiles(items);
                // We could navigate, but that's disruptive. 
                // Let's just pass the targetFolderId to the modal eventually.
                // For now, let's stay consistent with the current behavior which is uploading to current directory.
                setIsUploadOpen(true);
                return;
            }
        }

        const rawBundle = dragBundleRef.current.length > 0
            ? dragBundleRef.current
            : (id ? [{ id, type }] : []);
        const bundle = rawBundle.filter((item) => {
            if (!item.id) return false;
            if (item.id === targetFolderId) return false;
            // Moving to the same parent/root should do nothing.
            if (targetFolderId === folderParam) return false;
            return true;
        });
        if (bundle.length === 0) return;

        const movingIds = bundle.map((b) => b.id);
        setMovingItemIds(movingIds);
        // Quick coordinated animation before items disappear from current folder.
        await new Promise((resolve) => setTimeout(resolve, 130));
        const movingFileIds = new Set(bundle.filter((b) => b.type === "file").map((b) => b.id));
        const movingFolderIds = new Set(bundle.filter((b) => b.type === "folder").map((b) => b.id));
        if (movingFileIds.size > 0) {
            setFiles(prev => prev.filter(f => !movingFileIds.has(f.id)));
        }
        if (movingFolderIds.size > 0) {
            setFolders(prev => prev.filter(f => !movingFolderIds.has(f.id)));
        }

        try {
            await Promise.all(
                bundle.map((item) => {
                    const endpoint = item.type === 'file' ? 'files' : 'folders';
                    return axios.patch(
                        `${API}/api/${endpoint}/${item.id}/move`,
                        { targetFolderId },
                        { withCredentials: true }
                    );
                })
            );

            // Background refresh to ensure consistency without flickering
            fetchItems(true);
            if (bundle.some((b) => b.type === 'folder')) {
                window.dispatchEvent(new CustomEvent('folderUpdate'));
            }
        } catch (err) {
            console.error("Failed to move item:", err);
            // Revert state on error by doing a full refresh
            fetchItems();
        } finally {
            setDraggingItem(null);
            internalDragRef.current = false;
            setMovingItemIds([]);
            dragBundleRef.current = [];
        }
    };


    const handleGlobalDrag = (e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();

        // Never show "drop files" overlay while moving internal items
        if (internalDragRef.current) return;

        const hasExternalFiles =
            Array.from(e.dataTransfer.items || []).some((i) => i.kind === "file") ||
            e.dataTransfer.types.includes("Files");

        if (!hasExternalFiles) return;

        if (e.type === "dragenter") {
            dragDepthRef.current += 1;
            setGlobalDragActive(true);
            return;
        }

        if (e.type === "dragover") {
            if (!globalDragActive) {
                setGlobalDragActive(true);
            }
            return;
        }

        if (e.type === "dragleave") {
            dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
            if (dragDepthRef.current === 0) {
                setGlobalDragActive(false);
            }
        }
    };

    const handleGlobalDrop = async (e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        setGlobalDragActive(false);
        dragDepthRef.current = 0;

        if (e.dataTransfer.items && e.dataTransfer.items.length > 0) {
            const items = await scanItems(e.dataTransfer.items);
            setUploadInitialFiles(items);
            setIsUploadOpen(true);
        } else if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
            setUploadInitialFiles(Array.from(e.dataTransfer.files));
            setIsUploadOpen(true);
        }
        
        // Limpiar cualquier estado residual del drag
        setTimeout(() => {
            setGlobalDragActive(false);
        }, 100);
    };


    const getFileIcon = (mimeType: string, customClass?: string) => {
        const iconClass = customClass || "w-10 h-10";
        if (mimeType.startsWith('image/')) return <ImageIcon className={`${iconClass} text-blue-500`} />;
        if (mimeType.startsWith('video/')) return <Video className={`${iconClass} text-purple-500`} />;
        if (mimeType.startsWith('audio/')) return <Music className={`${iconClass} text-pink-500`} />;
        if (mimeType.includes('pdf')) return <FileText className={`${iconClass} text-orange-500`} />;
        return <FileText className={`${iconClass} text-muted-foreground/40`} />;
    };

    const formatSize = (bytes: number) => {
        if (bytes < 1024) return `${bytes} B`;
        if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
        return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
    };

    const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
    const dirMul = sort.dir === 'asc' ? 1 : -1;
    const extOf = (n: string) => (n.includes('.') ? n.split('.').pop()!.toLowerCase() : '');
    const filteredFolders = folders.filter(f =>
        f.name.toLowerCase().includes(searchQuery.toLowerCase())
    );

    const filteredFiles = files.filter(f =>
        f.originalName.toLowerCase().includes(searchQuery.toLowerCase())
    );
    filteredFolders.sort((a: any, b: any) => dirMul * (sort.key === 'date'
        ? (+new Date(a.createdAt || 0) - +new Date(b.createdAt || 0))
        : collator.compare(a.name, b.name)));
    filteredFiles.sort((a, b) => {
        let r = 0;
        if (sort.key === 'date') r = +new Date(a.createdAt) - +new Date(b.createdAt);
        else if (sort.key === 'size') r = Number(a.size) - Number(b.size);
        else if (sort.key === 'type') r = collator.compare(extOf(a.originalName), extOf(b.originalName)) || collator.compare(a.originalName, b.originalName);
        else r = collator.compare(a.originalName, b.originalName);
        return dirMul * r;
    });
    const parentFolderId = path.length > 1 ? path[path.length - 2].id : null;
    const backTargetIndex = path.length > 1 ? path.length - 2 : 0;
    const showBackFolderItem = !!folderParam;

    const openContextMenu = (
        e: React.MouseEvent,
        target: ContextTarget
    ) => {
        e.preventDefault();
        e.stopPropagation();
        setContextMenu({
            x: e.clientX,
            y: e.clientY,
            target,
        });
    };

    // Deep links from the command palette: ?action=upload | new-folder
    useEffect(() => {
        if (!actionParam) return;
        if (actionParam === 'upload' && canUploadFiles) setIsUploadOpen(true);
        if (actionParam === 'new-folder' && canCreateFolders) setCreateFolderOpen(true);
        const params = new URLSearchParams(searchParams.toString());
        params.delete('action');
        router.replace(`/dashboard/files${params.toString() ? `?${params}` : ''}`);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [actionParam]);

    // Keyboard navigation: Backspace = up, Ctrl/Cmd+A = select all, Delete = delete selection,
    // Enter = open the single selected item, Escape = clear selection.
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            const el = e.target as HTMLElement;
            if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
            if (document.querySelector('[role="dialog"]')) return;
            if ((e.key === 'Backspace' || (e.altKey && e.key === 'ArrowLeft')) && path.length > 1) {
                e.preventDefault(); navigateBack(path.length - 2);
            } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
                e.preventDefault();
                setSelectedItems([
                    ...filteredFolders.map(f => ({ id: f.id, type: 'folder' as const })),
                    ...filteredFiles.map(f => ({ id: f.id, type: 'file' as const })),
                ]);
            } else if (e.key === 'Delete' && selectedItems.length > 0 && canDelete) {
                e.preventDefault(); setBulkConfirmOpen(true);
            } else if (e.key === 'Escape' && selectedItems.length > 0) {
                setSelectedItems([]);
            } else if (e.key === 'Enter' && selectedItems.length === 1) {
                const sel = selectedItems[0];
                if (sel.type === 'folder') { const f = folders.find(x => x.id === sel.id); if (f) navigateToFolder(f); }
                else { const f = files.find(x => x.id === sel.id); if (f) setPreviewFile(f); }
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    });

    return (
        <div
            className="relative min-h-[400px] select-none"
            onDragEnter={handleGlobalDrag}
            onDragOver={handleGlobalDrag}
            onDragLeave={handleGlobalDrag}
            onDrop={handleGlobalDrop}
            ref={containerRef}
        >
            {/* Selection Marquee Overlay */}
            {
                selectionBox && (
                    <div
                        className="absolute border border-primary bg-primary/10 pointer-events-none z-40 transition-none"
                        style={{
                            left: Math.min(selectionBox.startX, selectionBox.endX),
                            top: Math.min(selectionBox.startY, selectionBox.endY),
                            width: Math.abs(selectionBox.startX - selectionBox.endX),
                            height: Math.abs(selectionBox.startY - selectionBox.endY)
                        }}
                    />
                )
            }
            <AnimatePresence>
                {globalDragActive && (
                    <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className="absolute inset-0 z-50 rounded-3xl bg-primary/10 border-4 border-dashed border-primary/40 backdrop-blur-[2px] flex flex-col items-center justify-center gap-4 pointer-events-none"
                    >
                        <div className="w-20 h-20 bg-primary/20 rounded-full flex items-center justify-center shadow-lg shadow-primary/20">
                            <Upload className="w-10 h-10 text-primary animate-bounce" />
                        </div>
                        <h2 className="text-2xl font-bold text-primary tracking-tight">{t("files.dropHere")}</h2>
                        <p className="text-sm font-medium text-primary/60">{t("files.releaseFiles")}</p>
                    </motion.div>
                )}
            </AnimatePresence>

            {/* Explorer header (enterprise, sticky) */}
            <div className="sticky top-0 z-20 border-b border-border bg-background/90 backdrop-blur">
                <div className="flex flex-col gap-3 px-4 py-4 sm:px-6">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar max-w-full">
                    <button
                        onClick={() => {
                            if (path.length <= 1) return;
                            navigateBack(path.length - 2);
                        }}
                        disabled={path.length <= 1}
                        className={cn(
                            "inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border/60 transition-colors shrink-0",
                            path.length > 1
                                ? "bg-background text-foreground hover:bg-muted/40"
                                : "bg-muted/30 text-muted-foreground/50 cursor-not-allowed"
                        )}
                        title={t("common.back")}
                    >
                        <ChevronLeft className="w-4 h-4" />
                    </button>
                    {path.map((p, i) => (
                        <div
                            key={p.id || 'root'}
                            className={cn(
                                "flex items-center shrink-0 rounded-lg transition-all border border-transparent",
                                dragOverFolderId === p.id && "bg-primary/10 px-1 border-primary/30 scale-[1.02]",
                                draggingItem && p.id === null && "bg-muted/40 border-border/60"
                            )}
                            onDragOver={handleDragOver}
                            onDragOverCapture={() => setDragOverFolderId(p.id)}
                            onDragEnter={() => setDragOverFolderId(p.id)}
                            onDrop={(e) => handleDrop(e, p.id)}
                        >
                            {i > 0 && <ChevronRight className="w-3.5 h-3.5 text-muted-foreground/50 mx-0.5" />}
                            <button
                                onClick={() => navigateBack(i)}
                                className={cn(
                                    "px-2 py-1 rounded-lg text-sm font-semibold transition-colors",
                                    i === path.length - 1 ? "text-foreground cursor-default" : "text-muted-foreground hover:text-foreground hover:bg-muted/40"
                                )}
                            >
                                {i === 0 ? <span className="inline-flex items-center gap-1.5"><HomeIcon className="w-3.5 h-3.5" />{p.name}</span> : p.name}
                            </button>
                        </div>
                    ))}
                </div>

                        <div className="flex items-center gap-2">
                            <span className="hidden lg:inline text-xs text-muted-foreground tabular-nums whitespace-nowrap mr-1">
                                {filteredFolders.length + filteredFiles.length} {filteredFolders.length + filteredFiles.length === 1 ? 'elemento' : 'elementos'}
                            </span>
                            <label className="relative inline-flex items-center h-9 rounded-lg border border-border bg-background hover:bg-muted/40 text-sm text-foreground" title="Ordenar">
                                <ArrowDownUp className="absolute left-2.5 w-4 h-4 text-muted-foreground pointer-events-none" />
                                <select
                                    value={`${sort.key}:${sort.dir}`}
                                    onChange={(e) => { const [key, dir] = e.target.value.split(':') as any; setSort({ key, dir }); }}
                                    className="appearance-none bg-transparent h-full pl-8 pr-3 rounded-lg text-[13px] font-medium cursor-pointer focus:outline-none focus:ring-2 focus:ring-primary/30"
                                    aria-label="Ordenar por"
                                >
                                    <option value="name:asc">Nombre (A–Z)</option>
                                    <option value="name:desc">Nombre (Z–A)</option>
                                    <option value="date:desc">Más recientes</option>
                                    <option value="date:asc">Más antiguos</option>
                                    <option value="size:desc">Más grandes</option>
                                    <option value="size:asc">Más pequeños</option>
                                    <option value="type:asc">Tipo</option>
                                </select>
                            </label>
                            <div className="flex items-center rounded-lg border border-border bg-background p-0.5">
                                <button
                                    onClick={() => setViewMode("grid")}
                                    className={cn(
                                        "inline-flex h-8 w-8 items-center justify-center rounded-md transition-colors",
                                        viewMode === "grid" ? "bg-muted text-foreground" : "text-muted-foreground hover:bg-muted/40 hover:text-foreground"
                                    )}
                                    title={t("files.viewGrid")}
                                >
                                    <Grid className="h-4 w-4" />
                                </button>
                                <button
                                    onClick={() => setViewMode("list")}
                                    className={cn(
                                        "inline-flex h-8 w-8 items-center justify-center rounded-md transition-colors",
                                        viewMode === "list" ? "bg-muted text-foreground" : "text-muted-foreground hover:bg-muted/40 hover:text-foreground"
                                    )}
                                    title={t("files.viewList")}
                                >
                                    <ListIcon className="h-4 w-4" />
                                </button>
                            </div>

                            <button
                                onClick={() => {
                                    if (!canCreateFolders) {
                                        notifyBlocked("No tienes permiso para crear carpetas.", "create_folders");
                                        return;
                                    }
                                    setCreateFolderOpen(true);
                                }}
                                className={cn(
                                    "inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-background px-3.5 text-[13px] font-semibold text-foreground",
                                    canCreateFolders ? "hover:bg-muted/40" : "opacity-50 cursor-not-allowed"
                                )}
                                title={t("files.newFolder")}
                            >
                                <Plus className="h-4 w-4" />
                                <span className="hidden sm:inline">{t("files.newFolder")}</span>
                            </button>

                            <button
                                onClick={() => {
                                    if (!canUploadFiles) {
                                        notifyBlocked("No tienes permiso para subir archivos.", "upload_files");
                                        return;
                                    }
                                    setIsUploadOpen(true);
                                }}
                                className={cn(
                                    "inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-4 text-[13px] font-semibold text-primary-foreground shadow-sm shadow-primary/20",
                                    canUploadFiles ? "hover:opacity-95" : "opacity-50 cursor-not-allowed"
                                )}
                            >
                                <Upload className="h-4 w-4" />
                                <span>{t("files.upload")}</span>
                            </button>
                        </div>
                    </div>
                </div>
            </div>

            <DriveDocuments folderId={folderParam} viewMode={viewMode} />

            {
                loading ? (
                    <div className="px-4 py-6 sm:px-6">
                        <div className="space-y-4">
                        {viewMode === "list" ? (
                            <div className="overflow-hidden rounded-2xl border border-border bg-background">
                                <div className="grid grid-cols-[1fr_120px_140px_140px] gap-4 px-6 py-4 border-b border-border text-[10px] font-bold text-muted-foreground uppercase tracking-widest bg-muted/30">
                                     <span>{t("files.name")}</span>
                                    <span>{t("files.size")}</span>
                                    <span>{t("files.modified")}</span>
                                    <span className="text-right">{t("files.options")}</span>
                                </div>
                                {[...Array(5)].map((_, i) => (
                                    <div key={i} className="grid grid-cols-[1fr_120px_140px_140px] gap-4 px-6 py-4 items-center border-b border-border last:border-0">
                                        <div className="flex items-center gap-4">
                                            <Skeleton className="w-10 h-10 rounded-xl" />
                                            <Skeleton className="h-4 w-32" />
                                        </div>
                                        <Skeleton className="h-3 w-16" />
                                        <Skeleton className="h-3 w-24" />
                                        <div className="flex justify-end">
                                            <Skeleton className="w-8 h-8 rounded-lg" />
                                        </div>
                                    </div>
                                ))}
                            </div>
                        ) : (
                            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-3 sm:gap-6">
                                {[...Array(12)].map((_, i) => (
                                    <div key={i} className="rounded-2xl border border-border bg-background overflow-hidden">
                                        <Skeleton className="w-full aspect-square" />
                                        <div className="w-full px-3 py-4 space-y-2">
                                            <Skeleton className="h-4 w-3/4 mx-auto" />
                                            <Skeleton className="h-3 w-1/2 mx-auto" />
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                        </div>
                    </div>
                ) : files.length === 0 && folders.length === 0 ? (
                    <div className="px-4 py-20 text-center sm:px-6">
                        <div className="relative w-20 h-20 mx-auto mb-6">
                            <div className="absolute inset-0 rounded-3xl bg-primary/10 rotate-6" />
                            <div className="absolute inset-0 rounded-3xl bg-background border border-border flex items-center justify-center shadow-sm">
                                <FolderIcon className="w-9 h-9 text-primary/70" />
                            </div>
                        </div>
                        <h3 className="text-lg font-semibold text-foreground">{t("files.emptyFolder.title")}</h3>
                        <p className="text-muted-foreground text-sm mt-1.5 max-w-sm mx-auto">Arrastra archivos o carpetas aquí, o usa los botones.</p>
                        <div className="flex flex-wrap justify-center gap-2 mt-6">
                            {canUploadFiles && (
                                <button onClick={() => setIsUploadOpen(true)} className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-4 text-[13px] font-semibold text-primary-foreground">
                                    <Upload className="w-4 h-4" /> {t("files.upload")}
                                </button>
                            )}
                            {canCreateFolders && (
                                <button onClick={() => setCreateFolderOpen(true)} className="inline-flex h-9 items-center gap-2 rounded-lg border border-border px-4 text-[13px] font-semibold hover:bg-muted/40">
                                    <FolderPlus className="w-4 h-4" /> {t("files.newFolder")}
                                </button>
                            )}
                        </div>
                    </div>
                ) : filteredFiles.length === 0 && filteredFolders.length === 0 ? (
                    <div className="px-4 py-20 text-center sm:px-6">
                        <SearchX className="w-10 h-10 mx-auto text-muted-foreground/50" />
                        <h3 className="text-base font-semibold text-foreground mt-4">Sin resultados</h3>
                        <p className="text-sm text-muted-foreground mt-1">Nada en esta carpeta coincide con “{searchQuery}”.</p>
                    </div>
                ) : (
                    <div className="px-4 py-5 sm:px-6">
                        {/* Items Rendering */}
                        {(() => {
                            const isSel = (id: string) => selectedItems.some(i => i.id === id);
                            const extOf = (n: string) => (n.includes('.') ? n.split('.').pop()!.slice(0, 4).toUpperCase() : 'FILE');
                            const fmtDate = (d: string) => new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
                            const allSelected = selectedItems.length > 0 && selectedItems.length === filteredFiles.length + filteredFolders.length;
                            const toggleAll = () => setSelectedItems(allSelected ? [] : [
                                ...filteredFolders.map(f => ({ id: f.id, type: 'folder' as const })),
                                ...filteredFiles.map(f => ({ id: f.id, type: 'file' as const })),
                            ]);

                            const tick = (on: boolean, onClick: (e: React.MouseEvent) => void, className?: string) => (
                                <button
                                    type="button"
                                    onClick={(e) => { e.stopPropagation(); onClick(e); }}
                                    aria-pressed={on}
                                    aria-label="Seleccionar"
                                    className={cn(
                                        "w-[18px] h-[18px] rounded-[5px] border flex items-center justify-center transition-all shrink-0",
                                        on ? "bg-primary border-primary text-primary-foreground" : "bg-background/90 border-muted-foreground/40 hover:border-primary",
                                        className
                                    )}
                                >
                                    {on && <CheckIcon className="w-3 h-3" strokeWidth={3} />}
                                </button>
                            );

                            const thumb = (file: FileItem, size: 'sm' | 'lg') => {
                                const src = previews[file.id];
                                const failed = previewFailed[file.id];
                                const isImg = file.mimeType.startsWith('image/');
                                const isVid = file.mimeType.startsWith('video/');
                                const done = () => { clearPreviewTimer(file.id); setPreviewFailed(p => ({ ...p, [file.id]: false })); setLoadingPreviews(p => ({ ...p, [file.id]: false })); };
                                const fail = () => { clearPreviewTimer(file.id); setPreviewFailed(p => ({ ...p, [file.id]: true })); setLoadingPreviews(p => ({ ...p, [file.id]: false })); };
                                if (src && !failed && (isImg || isVid)) {
                                    return isImg ? (
                                        <img src={src} alt="" crossOrigin="use-credentials" draggable={false} loading="lazy" onLoad={done} onError={fail}
                                            className={cn("w-full h-full object-cover", size === 'lg' && "transition-transform duration-300 group-hover:scale-[1.03]", loadingPreviews[file.id] && "opacity-0")} />
                                    ) : (
                                        <video src={src} crossOrigin="use-credentials" muted playsInline preload="metadata" onLoadedData={done} onError={fail}
                                            className={cn("w-full h-full object-cover bg-black", loadingPreviews[file.id] && "opacity-0")} />
                                    );
                                }
                                return (
                                    <div className="w-full h-full flex items-center justify-center">
                                        {getFileIcon(file.mimeType || '', size === 'lg' ? "w-11 h-11" : "w-[18px] h-[18px]")}
                                    </div>
                                );
                            };

                            const fileActions = (file: FileItem, compact?: boolean) => {
                                const btn = compact ? "p-1.5 rounded-md" : "p-2 rounded-lg";
                                return (
                                    <>
                                        <button onClick={(e) => { e.stopPropagation(); handleDownload(file.id); }} className={cn(btn, "text-muted-foreground hover:text-foreground hover:bg-muted")} title="Descargar" aria-label="Descargar">
                                            <Download className="w-4 h-4" />
                                        </button>
                                        <button onClick={(e) => {
                                            e.stopPropagation();
                                            if (!canShareFiles) return notifyBlocked("No tienes permiso para compartir archivos.", "share_files");
                                            confirmCreateLink(file.id);
                                        }} className={cn(btn, canShareFiles ? "text-muted-foreground hover:text-primary hover:bg-muted" : "text-muted-foreground/40 cursor-not-allowed")} title="Compartir" aria-label="Compartir">
                                            <LinkIcon className="w-4 h-4" />
                                        </button>
                                        <button onClick={(e) => { e.stopPropagation(); openContextMenu(e as any, { id: file.id, type: 'file', name: file.originalName }); }}
                                            className={cn(btn, "text-muted-foreground hover:text-foreground hover:bg-muted")} title="Más" aria-label="Más acciones">
                                            <MoreIcon className="w-4 h-4" />
                                        </button>
                                    </>
                                );
                            };

                            // ---------------------------------------------------------------- LIST
                            if (viewMode === "list") {
                                const COLS = "grid grid-cols-[18px_minmax(0,1fr)_auto] sm:grid-cols-[18px_minmax(0,1fr)_96px_auto] lg:grid-cols-[18px_minmax(0,1fr)_96px_140px_112px] gap-3 sm:gap-4 items-center";
                                const rowBase = cn(COLS, "relative px-3 sm:px-4 h-[52px] rounded-lg transition-colors group");
                                return (
                                    <div className="rounded-xl border border-border bg-background selection-zone p-1.5">
                                        <div className={cn(COLS, "px-3 sm:px-4 h-9 text-[11px] font-medium text-muted-foreground selection-zone")}>
                                            {tick(allSelected, toggleAll)}
                                            <button className="text-left hover:text-foreground" onClick={() => setSort(s => ({ key: 'name', dir: s.key === 'name' && s.dir === 'asc' ? 'desc' : 'asc' }))}>
                                                Nombre {sort.key === 'name' && (sort.dir === 'asc' ? '↑' : '↓')}
                                            </button>
                                            <button className="hidden sm:block text-left hover:text-foreground" onClick={() => setSort(s => ({ key: 'size', dir: s.key === 'size' && s.dir === 'desc' ? 'asc' : 'desc' }))}>
                                                Tamaño {sort.key === 'size' && (sort.dir === 'asc' ? '↑' : '↓')}
                                            </button>
                                            <button className="hidden lg:block text-left hover:text-foreground" onClick={() => setSort(s => ({ key: 'date', dir: s.key === 'date' && s.dir === 'desc' ? 'asc' : 'desc' }))}>
                                                Modificado {sort.key === 'date' && (sort.dir === 'asc' ? '↑' : '↓')}
                                            </button>
                                            <span className="text-right sr-only lg:not-sr-only">Acciones</span>
                                        </div>
                                        <div className="h-px bg-border/70 mx-2 mb-1" />

                                        {showBackFolderItem && (
                                            <div
                                                key="__folder_back__"
                                                onDragOver={handleDragOver}
                                                onDragOverCapture={() => setDragOverFolderId(parentFolderId)}
                                                onDragEnter={() => setDragOverFolderId(parentFolderId)}
                                                onDrop={(e) => handleDrop(e, parentFolderId)}
                                                onClick={() => navigateBack(backTargetIndex)}
                                                className={cn(rowBase, "cursor-pointer hover:bg-muted/50", dragOverFolderId === parentFolderId && "bg-primary/10 ring-1 ring-primary/40")}
                                            >
                                                <span />
                                                <div className="flex items-center gap-3 min-w-0">
                                                    <div className="w-8 h-8 rounded-lg bg-muted flex items-center justify-center text-muted-foreground"><ChevronLeft className="w-4 h-4" /></div>
                                                    <span className="text-sm text-muted-foreground">Carpeta superior</span>
                                                </div>
                                            </div>
                                        )}

                                        {filteredFolders.map(folder => {
                                            const on = isSel(folder.id);
                                            return (
                                                <div
                                                    key={folder.id}
                                                    draggable
                                                    onDragStartCapture={(e) => handleDragStart(e, folder.id, 'folder')}
                                                    onDragEnd={handleDragEnd}
                                                    onDragOver={handleDragOver}
                                                    onDragOverCapture={() => setDragOverFolderId(folder.id)}
                                                    onDragEnter={() => setDragOverFolderId(folder.id)}
                                                    onDrop={(e) => handleDrop(e, folder.id)}
                                                    ref={(el) => { if (el) itemRefs.current.set(folder.id, el); else itemRefs.current.delete(folder.id); }}
                                                    onClick={() => navigateToFolder(folder)}
                                                    onContextMenu={(e) => openContextMenu(e, { id: folder.id, type: 'folder', name: folder.name })}
                                                    className={cn(rowBase, "cursor-pointer",
                                                        on ? "bg-primary/[0.07]" : "hover:bg-muted/50",
                                                        dragOverFolderId === folder.id && "bg-primary/10 ring-1 ring-primary/40",
                                                        movingItemIds.includes(folder.id) && "opacity-40")}
                                                >
                                                    {tick(on, (e) => toggleItemSelection(folder.id, 'folder', e as any), cn(!on && "sm:opacity-0 sm:group-hover:opacity-100"))}
                                                    <div className="flex items-center gap-3 min-w-0">
                                                        <div className="w-8 h-8 rounded-lg bg-amber-500/10 flex items-center justify-center shrink-0">
                                                            <FolderIcon className="w-[18px] h-[18px] text-amber-500 fill-amber-500/20" />
                                                        </div>
                                                        <span className="text-sm font-medium text-foreground truncate">{folder.name}</span>
                                                    </div>
                                                    <span className="hidden sm:block text-xs text-muted-foreground">—</span>
                                                    <span className="hidden lg:block text-xs text-muted-foreground">{fmtDate(folder.createdAt)}</span>
                                                    <div className="flex items-center justify-end gap-0.5 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                                                        <button onClick={(e) => { e.stopPropagation(); openContextMenu(e as any, { id: folder.id, type: 'folder', name: folder.name }); }}
                                                            className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted" aria-label="Más acciones">
                                                            <MoreIcon className="w-4 h-4" />
                                                        </button>
                                                    </div>
                                                </div>
                                            );
                                        })}

                                        {filteredFiles.map(file => {
                                            const on = isSel(file.id);
                                            return (
                                                <div
                                                    key={file.id}
                                                    draggable
                                                    onDragStartCapture={(e) => handleDragStart(e, file.id, 'file')}
                                                    onDragEnd={handleDragEnd}
                                                    ref={(el) => { if (el) itemRefs.current.set(file.id, el); else itemRefs.current.delete(file.id); }}
                                                    onClick={() => setPreviewFile(file)}
                                                    onContextMenu={(e) => openContextMenu(e, { id: file.id, type: 'file', name: file.originalName })}
                                                    className={cn(rowBase, "cursor-pointer",
                                                        on ? "bg-primary/[0.07]" : "hover:bg-muted/50",
                                                        movingItemIds.includes(file.id) && "opacity-40")}
                                                >
                                                    {tick(on, (e) => toggleItemSelection(file.id, 'file', e as any), cn(!on && "sm:opacity-0 sm:group-hover:opacity-100"))}
                                                    <div className="flex items-center gap-3 min-w-0">
                                                        <div className="w-8 h-8 rounded-lg overflow-hidden bg-muted/60 shrink-0 ring-1 ring-border/40">
                                                            {thumb(file, "sm")}
                                                        </div>
                                                        <div className="min-w-0">
                                                            <p className="text-sm font-medium text-foreground truncate" title={file.originalName}>{file.originalName}</p>
                                                            <p className="text-[11px] text-muted-foreground truncate sm:hidden">{formatSize(file.size)} · {fmtDate(file.createdAt)}</p>
                                                            {file.owner && (file.owner.displayName || file.owner.username) && (
                                                                <p className="hidden sm:block text-[11px] text-muted-foreground truncate">{file.owner.displayName || file.owner.username}</p>
                                                            )}
                                                        </div>
                                                    </div>
                                                    <span className="hidden sm:block text-xs text-muted-foreground tabular-nums">{formatSize(file.size)}</span>
                                                    <span className="hidden lg:block text-xs text-muted-foreground">{fmtDate(file.createdAt)}</span>
                                                    <div className="flex items-center justify-end gap-0.5 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                                                        {fileActions(file, true)}
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                );
                            }

                            // ---------------------------------------------------------------- GRID
                            return (
                                <div className="space-y-8 selection-zone">
                                    {(filteredFolders.length > 0 || showBackFolderItem) && (
                                        <section>
                                            <h2 className="text-xs font-semibold text-muted-foreground mb-3 px-0.5">Carpetas</h2>
                                            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-3">
                                                {showBackFolderItem && (
                                                    <div
                                                        key="__folder_back_grid__"
                                                        onDragOver={handleDragOver}
                                                        onDragOverCapture={() => setDragOverFolderId(parentFolderId)}
                                                        onDragEnter={() => setDragOverFolderId(parentFolderId)}
                                                        onDrop={(e) => handleDrop(e, parentFolderId)}
                                                        onClick={() => navigateBack(backTargetIndex)}
                                                        className={cn("flex items-center gap-3 h-14 px-3 rounded-xl border border-dashed border-border cursor-pointer text-muted-foreground hover:bg-muted/40 hover:text-foreground transition-colors",
                                                            dragOverFolderId === parentFolderId && "border-primary bg-primary/10 text-primary")}
                                                    >
                                                        <ChevronLeft className="w-4 h-4" />
                                                        <span className="text-sm font-medium">{dragOverFolderId === parentFolderId ? 'Soltar aquí' : 'Atrás'}</span>
                                                    </div>
                                                )}
                                                {filteredFolders.map(folder => {
                                                    const on = isSel(folder.id);
                                                    const over = dragOverFolderId === folder.id;
                                                    return (
                                                        <div
                                                            key={folder.id}
                                                            draggable
                                                            onDragStartCapture={(e) => handleDragStart(e, folder.id, 'folder')}
                                                            onDragEnd={handleDragEnd}
                                                            onDragOver={handleDragOver}
                                                            onDragOverCapture={() => setDragOverFolderId(folder.id)}
                                                            onDragEnter={() => setDragOverFolderId(folder.id)}
                                                            onDrop={(e) => handleDrop(e, folder.id)}
                                                            ref={(el) => { if (el) itemRefs.current.set(folder.id, el); else itemRefs.current.delete(folder.id); }}
                                                            onClick={() => navigateToFolder(folder)}
                                                            onContextMenu={(e) => openContextMenu(e, { id: folder.id, type: 'folder', name: folder.name })}
                                                            className={cn(
                                                                "group relative flex items-center gap-3 h-14 pl-3 pr-1.5 rounded-xl border bg-background cursor-pointer transition-all",
                                                                on ? "border-primary/60 bg-primary/[0.06] ring-1 ring-primary/30" : "border-border hover:border-foreground/20 hover:shadow-sm",
                                                                over && "border-primary bg-primary/10 ring-2 ring-primary/40",
                                                                movingItemIds.includes(folder.id) && "opacity-40"
                                                            )}
                                                        >
                                                            <div className="relative w-8 h-8 shrink-0">
                                                                <FolderIcon className={cn("w-8 h-8 text-amber-500 fill-amber-500/25 transition-opacity", on && "opacity-0")} />
                                                                {tick(on, (e) => toggleItemSelection(folder.id, 'folder', e as any), cn("absolute inset-0 m-auto", !on && "opacity-0 group-hover:opacity-100"))}
                                                            </div>
                                                            <div className="min-w-0 flex-1">
                                                                <p className="text-sm font-medium text-foreground truncate" title={folder.name}>{over ? 'Soltar para mover aquí' : folder.name}</p>
                                                                <p className="text-[11px] text-muted-foreground">{fmtDate(folder.createdAt)}</p>
                                                            </div>
                                                            <button onClick={(e) => { e.stopPropagation(); openContextMenu(e as any, { id: folder.id, type: 'folder', name: folder.name }); }}
                                                                className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted md:opacity-0 md:group-hover:opacity-100 transition-opacity" aria-label="Más acciones">
                                                                <MoreIcon className="w-4 h-4" />
                                                            </button>
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        </section>
                                    )}

                                    {filteredFiles.length > 0 && (
                                        <section>
                                            <h2 className="text-xs font-semibold text-muted-foreground mb-3 px-0.5">Archivos</h2>
                                            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-3 sm:gap-4">
                                                {filteredFiles.map(file => {
                                                    const on = isSel(file.id);
                                                    return (
                                                        <div
                                                            key={file.id}
                                                            draggable
                                                            onDragStartCapture={(e) => handleDragStart(e, file.id, 'file')}
                                                            onDragEnd={handleDragEnd}
                                                            ref={(el) => { if (el) itemRefs.current.set(file.id, el); else itemRefs.current.delete(file.id); }}
                                                            onClick={() => setPreviewFile(file)}
                                                            onContextMenu={(e) => openContextMenu(e, { id: file.id, type: 'file', name: file.originalName })}
                                                            className={cn(
                                                                "group relative rounded-xl border bg-background overflow-hidden cursor-pointer transition-all",
                                                                on ? "border-primary/60 ring-2 ring-primary/30" : "border-border hover:border-foreground/20 hover:shadow-md hover:-translate-y-px",
                                                                movingItemIds.includes(file.id) && "opacity-40"
                                                            )}
                                                        >
                                                            <div className="relative aspect-[4/3] bg-muted/40 overflow-hidden">
                                                                {thumb(file, "lg")}
                                                                {loadingPreviews[file.id] && <div className="absolute inset-0 bg-muted animate-pulse" />}
                                                                <span className="absolute bottom-2 left-2 px-1.5 py-0.5 rounded-md bg-background/85 backdrop-blur text-[10px] font-semibold tracking-wide text-foreground/80 ring-1 ring-border/50">
                                                                    {extOf(file.originalName)}
                                                                </span>
                                                                {tick(on, (e) => toggleItemSelection(file.id, 'file', e as any), cn("absolute top-2 left-2 shadow-sm", !on && "md:opacity-0 md:group-hover:opacity-100"))}
                                                                <div className="absolute top-1.5 right-1.5 flex gap-0.5 p-0.5 rounded-lg bg-background/90 backdrop-blur shadow-sm ring-1 ring-border/50 md:opacity-0 md:group-hover:opacity-100 transition-opacity">
                                                                    {fileActions(file, true)}
                                                                </div>
                                                            </div>
                                                            <div className="px-3 py-2.5">
                                                                <p className="text-[13px] font-medium text-foreground truncate" title={file.originalName}>{file.originalName}</p>
                                                                <p className="text-[11px] text-muted-foreground mt-0.5 tabular-nums">{formatSize(file.size)} · {fmtDate(file.createdAt)}</p>
                                                            </div>
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        </section>
                                    )}
                                </div>
                            );
                        })()}
                    </div>
                )
            }

            {/* Modals */}
            {
                previewFile && (
                    <PreviewModal
                        isOpen={!!previewFile}
                        file={previewFile}
                        onClose={() => {
                            setPreviewFile(null);
                            if (previewParam) {
                                const newParams = new URLSearchParams(searchParams.toString());
                                newParams.delete('preview');
                                router.push(`/dashboard/files?${newParams.toString()}`);
                            }
                        }}
                    />
                )
            }
            <Modal
                isOpen={deleteModalOpen}
                onClose={() => { setDeleteModalOpen(false); setDeleteProgress(null); setDeleteError(null); }}
                title={t("common.renameItem").replace("{type}", itemToDelete?.type === 'file' ? t("common.itemType.file") : t("common.itemType.folder"))}
            >
                <div className="space-y-4">
                    {deleteProgress && !deleteError ? (
                        <div className="space-y-3">
                            <div className="flex items-center gap-3">
                                <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center">
                                    {deleteProgress.current === deleteProgress.total ? (
                                        <Check className="w-4 h-4 text-green-500" />
                                    ) : (
                                        <Loader2 className="w-4 h-4 animate-spin text-primary" />
                                    )}
                                </div>
                                <div className="flex-1">
                                    <p className="text-sm font-medium">
                                        {deleteProgress.current === deleteProgress.total 
                                            ? "Eliminado correctamente"
                                            : "Eliminando..."
                                        }
                                    </p>
                                    <p className="text-xs text-muted-foreground truncate">{deleteProgress.item}</p>
                                </div>
                            </div>
                            <div className="w-full h-1.5 bg-muted rounded-full overflow-hidden">
                                <motion.div 
                                    initial={{ width: 0 }}
                                    animate={{ width: '100%' }}
                                    className="h-full bg-primary rounded-full"
                                />
                            </div>
                        </div>
                    ) : deleteError ? (
                        <div className="p-4 bg-red-500/10 border border-red-500/20 rounded-xl">
                            <div className="flex items-center gap-3">
                                <div className="w-10 h-10 rounded-full bg-red-500/20 flex items-center justify-center">
                                    <X className="w-5 h-5 text-red-500" />
                                </div>
                                <div className="flex-1">
                                    <p className="text-sm font-medium text-red-500">Error</p>
                                    <p className="text-xs text-muted-foreground">{deleteError}</p>
                                </div>
                            </div>
                        </div>
                    ) : (
                        <>
                            <p className="text-sm text-muted-foreground font-medium">
                                “{itemToDelete?.name}” se moverá a la papelera
                                {itemToDelete?.type === 'folder' ? ' junto con todo su contenido' : ''}.
                                {' '}Podrás restaurarlo durante 30 días desde Drive → Papelera.
                            </p>
                        </>
                    )}
                    <ModalFooter>
                        <Button 
                            variant="ghost" 
                            className="rounded-xl" 
                            onClick={() => { setDeleteModalOpen(false); setDeleteProgress(null); setDeleteError(null); }}
                            disabled={!!deleteProgress && deleteProgress.current !== deleteProgress.total}
                        >
                            {deleteProgress?.current === deleteProgress?.total ? "Cerrar" : t("common.cancel")}
                        </Button>
                        {!deleteError && !deleteProgress?.current && (
                            <Button 
                                variant="destructive" 
                                className="rounded-xl" 
                                onClick={handleDelete}
                            >
                                {t("common.deletePermanently")}
                            </Button>
                        )}
                    </ModalFooter>
                </div>
            </Modal>

            {/* Rename Modal */}
            <Modal
                isOpen={renameModalOpen}
                onClose={() => setRenameModalOpen(false)}
                title={t("common.renameItem").replace("{type}", itemToRename?.type === 'file' ? t("common.itemType.file") : t("common.itemType.folder"))}
            >
                <div className="space-y-6">
                    <div className="flex items-center gap-4 p-4 bg-primary/5 rounded-2xl border border-primary/10">
                        <div className="w-12 h-12 bg-primary/10 rounded-xl flex items-center justify-center text-primary">
                            {itemToRename?.type === 'file' ? <FileIcon className="w-6 h-6" /> : <FolderIcon className="w-6 h-6" />}
                        </div>
                        <div className="min-w-0">
                            <p className="text-[10px] font-bold text-primary uppercase tracking-widest">{itemToRename?.type === 'file' ? t("files.currentName") : t("files.currentName")}</p>
                            <p className="text-sm font-semibold text-foreground truncate">{itemToRename?.name}</p>
                        </div>
                    </div>

                    <div className="space-y-2">
                        <label className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider px-1">{t("common.newName")}</label>
                        <div className="relative group">
                            <input
                                type="text"
                                value={newName}
                                onChange={(e) => setNewName(e.target.value)}
                                onKeyDown={(e) => e.key === 'Enter' && handleRename()}
                                className="w-full bg-muted/30 p-4 pl-12 rounded-2xl border border-border/60 focus:border-primary focus:ring-4 focus:ring-primary/5 outline-none transition-all font-medium text-foreground"
                                placeholder={t("common.enterNewName")}
                                autoFocus
                            />
                            <div className="absolute left-4 top-1/2 -translate-y-1/2 text-muted-foreground/40 group-focus-within:text-primary transition-colors">
                                <Edit2 className="w-5 h-5" />
                            </div>
                        </div>
                    </div>

                    <ModalFooter className="pt-2">
                        <Button 
                            variant="ghost" 
                            className="rounded-xl h-12 px-6 font-bold" 
                            onClick={() => setRenameModalOpen(false)}
                        >
                            {t("common.cancel")}
                        </Button>
                        <Button 
                            className="rounded-xl px-8 h-12 font-bold shadow-lg shadow-primary/20" 
                            onClick={handleRename}
                            disabled={!newName.trim() || newName === itemToRename?.name}
                        >
                            {t("common.saveChanges")}
                        </Button>
                    </ModalFooter>
                </div>
            </Modal>

            {/* Link Success Modal */}
            <Modal isOpen={successModalOpen} onClose={() => setSuccessModalOpen(false)} title={t("share.success.title")}>
                <div className="space-y-6">
                    <p className="text-sm text-muted-foreground font-medium leading-relaxed">
                        {t("share.success.subtitle")}
                    </p>
                    <div className="flex items-center gap-2">
                        <input
                            type="text"
                            readOnly
                            value={createdLink}
                            className="flex-1 bg-muted/60 border border-border/40 rounded-xl px-4 py-3 text-sm text-foreground font-mono select-all focus:outline-none focus:border-primary/40 focus:bg-background transition-all"
                            onClick={(e) => (e.target as HTMLInputElement).select()}
                        />
                        <button
                            onClick={() => {
                                navigator.clipboard.writeText(createdLink);
                            }}
                            className="p-3 rounded-xl bg-primary/10 text-primary hover:bg-primary/20 transition-all shrink-0 shadow-sm shadow-primary/5"
                            title={t("common.copyAgain")}
                        >
                            <Copy className="w-5 h-5" />
                        </button>
                    </div>
                    <ModalFooter>
                        <Button className="rounded-xl w-full h-11 font-bold" onClick={() => setSuccessModalOpen(false)}>{t("common.done")}</Button>
                    </ModalFooter>
                </div>
            </Modal>

            {/* Advanced Link Creation Modal */}
            {
                linkFileId && (
                    <CreateLinkModal
                        isOpen={createLinkModalOpen}
                        onClose={() => setCreateLinkModalOpen(false)}
                        fileId={linkFileId}
                        targetType={linkTargetType}
                        itemName={linkTargetType === 'folder'
                            ? folders.find((f: any) => f.id === linkFileId)?.name
                            : files.find((f: any) => f.id === linkFileId)?.originalName}
                        mimeType={linkTargetType === 'file' ? files.find((f: any) => f.id === linkFileId)?.mimeType : undefined}
                    />
                )
            }

            {mounted && contextMenu && createPortal(
                <div
                    className="fixed z-[11000] min-w-[220px] rounded-xl border border-border bg-background/95 backdrop-blur shadow-2xl p-1.5"
                    style={{
                        left: Math.min(contextMenu.x, window.innerWidth - 240),
                        top: Math.min(contextMenu.y, window.innerHeight - 280),
                    }}
                    onClick={(e) => e.stopPropagation()}
                >
                    <div className="px-2.5 py-2 border-b border-border/60">
                        <p className="text-[11px] font-bold text-foreground truncate">{contextMenu.target.name}</p>
                        <p className="text-[10px] text-muted-foreground uppercase tracking-wider">
                            {contextMenu.target.type === 'file' ? t("common.itemType.file") : t("common.itemType.folder")}
                        </p>
                    </div>

                    {contextMenu.target.type === 'folder' ? (
                        <div className="py-1">
                            <button
                                onClick={() => {
                                    const folder = folders.find((f) => f.id === contextMenu.target.id);
                                    if (folder) navigateToFolder(folder);
                                    setContextMenu(null);
                                }}
                                className="w-full text-left px-2.5 py-2 text-sm rounded-lg hover:bg-muted/40"
                            >
                                Abrir carpeta
                            </button>
                            <button
                                onClick={() => { toggleStar(contextMenu.target.type as any, contextMenu.target.id); setContextMenu(null); }}
                                className="w-full text-left px-2.5 py-2 text-sm rounded-lg hover:bg-muted/40"
                            >
                                {isStarred(contextMenu.target.type as any, contextMenu.target.id) ? 'Quitar de favoritos' : 'Añadir a favoritos'}
                            </button>
                            <button
                                onClick={() => {
                                    if (!canRename) return notifyBlocked("No tienes permiso para renombrar carpetas.", "rename_files");
                                    confirmRename(contextMenu.target.id, contextMenu.target.name, 'folder');
                                    setContextMenu(null);
                                }}
                                className="w-full text-left px-2.5 py-2 text-sm rounded-lg hover:bg-muted/40"
                            >
                                Renombrar
                            </button>
                            <button
                                onClick={() => {
                                    if (!canShareFiles) return notifyBlocked("No tienes permiso para compartir.", "share_files");
                                    confirmCreateLink(contextMenu.target.id, 'folder');
                                    setContextMenu(null);
                                }}
                                className="w-full text-left px-2.5 py-2 text-sm rounded-lg hover:bg-muted/40"
                            >
                                Compartir
                            </button>
                            <button
                                onClick={() => {
                                    if (!canDelete) return notifyBlocked("No tienes permiso para eliminar carpetas.", "delete_files");
                                    confirmDelete(contextMenu.target.id, contextMenu.target.name, 'folder');
                                    setContextMenu(null);
                                }}
                                className="w-full text-left px-2.5 py-2 text-sm rounded-lg text-red-500 hover:bg-red-50"
                            >
                                Eliminar
                            </button>
                        </div>
                    ) : (
                        <div className="py-1">
                            <button
                                onClick={() => {
                                    const file = files.find((f) => f.id === contextMenu.target.id);
                                    if (file) setPreviewFile(file);
                                    setContextMenu(null);
                                }}
                                className="w-full text-left px-2.5 py-2 text-sm rounded-lg hover:bg-muted/40"
                            >
                                Abrir vista previa
                            </button>
                            <button
                                onClick={() => { toggleStar(contextMenu.target.type as any, contextMenu.target.id); setContextMenu(null); }}
                                className="w-full text-left px-2.5 py-2 text-sm rounded-lg hover:bg-muted/40"
                            >
                                {isStarred(contextMenu.target.type as any, contextMenu.target.id) ? 'Quitar de favoritos' : 'Añadir a favoritos'}
                            </button>
                            <button
                                onClick={() => {
                                    handleDownload(contextMenu.target.id);
                                    setContextMenu(null);
                                }}
                                className="w-full text-left px-2.5 py-2 text-sm rounded-lg hover:bg-muted/40"
                            >
                                Descargar
                            </button>
                            <button
                                onClick={() => {
                                    if (!canShareFiles) return notifyBlocked("No tienes permiso para compartir archivos.", "share_files");
                                    confirmCreateLink(contextMenu.target.id);
                                    setContextMenu(null);
                                }}
                                className="w-full text-left px-2.5 py-2 text-sm rounded-lg hover:bg-muted/40"
                            >
                                Compartir
                            </button>
                            <button
                                onClick={() => {
                                    if (!canRename) return notifyBlocked("No tienes permiso para renombrar archivos.", "rename_files");
                                    confirmRename(contextMenu.target.id, contextMenu.target.name, 'file');
                                    setContextMenu(null);
                                }}
                                className="w-full text-left px-2.5 py-2 text-sm rounded-lg hover:bg-muted/40"
                            >
                                Renombrar
                            </button>
                            <button
                                onClick={() => {
                                    if (!canDelete) return notifyBlocked("No tienes permiso para eliminar archivos.", "delete_files");
                                    confirmDelete(contextMenu.target.id, contextMenu.target.name, 'file');
                                    setContextMenu(null);
                                }}
                                className="w-full text-left px-2.5 py-2 text-sm rounded-lg text-red-500 hover:bg-red-50"
                            >
                                Eliminar
                            </button>
                        </div>
                    )}
                </div>,
                document.body
            )}


            <ConfirmModal
                isOpen={bulkConfirmOpen}
                onClose={() => setBulkConfirmOpen(false)}
                onConfirm={() => { setBulkConfirmOpen(false); handleBulkDelete(); }}
                type="danger"
                title={`¿Mover ${selectedItems.length} ${selectedItems.length === 1 ? 'elemento' : 'elementos'} a la papelera?`}
                message={selectedItems.some(i => i.type === 'folder')
                    ? 'Las carpetas se moverán con todo su contenido. Podrás restaurarlas desde la Papelera durante 30 días.'
                    : 'Podrás restaurarlos desde la Papelera durante 30 días.'}
                confirmText="Mover a la papelera"
            />

            {/* Bulk Actions Floating Bar */}
            {mounted && createPortal(
                <AnimatePresence>
                    {selectedItems.length > 0 && (
                        <motion.div
                            initial={{ opacity: 0, y: 50, x: "-50%" }}
                            animate={{ opacity: 1, y: 0, x: "-50%" }}
                            exit={{ opacity: 0, y: 50, x: "-50%" }}
                            className="fixed bottom-6 left-1/2 z-[10000] px-6 py-3 bg-background/80 backdrop-blur-xl border border-primary/20 rounded-2xl shadow-2xl flex items-center gap-6"
                        >
                            <div className="flex items-center gap-2 border-r border-border/40 pr-6 mr-2">
                                <span className="text-[10px] font-bold text-primary bg-primary/10 px-2 py-0.5 rounded-full">
                                    {selectedItems.length}
                                </span>
                                <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-widest">{t("common.selected")}</span>
                            </div>

                            <div className="flex items-center gap-4">
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => setBulkConfirmOpen(true)}
                                    className="h-9 px-4 rounded-xl hover:bg-red-500/10 hover:text-red-500 transition-all gap-2"
                                >
                                    <Trash2 className="w-4 h-4" />
                                    <span className="text-[11px] font-bold uppercase tracking-widest">{t("common.delete")}</span>
                                </Button>

                                <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => setSelectedItems([])}
                                    className="h-9 px-4 rounded-xl transition-all font-bold uppercase tracking-widest text-[11px]"
                                >
                                    {t("common.cancel")}
                                </Button>
                            </div>
                        </motion.div>
                    )}
                </AnimatePresence>,
                document.body
            )}

            <CreateFolderModal
                isOpen={createFolderOpen}
                onClose={() => setCreateFolderOpen(false)}
                currentFolderId={folderParam}
                onSuccess={fetchItems}
            />

            <UploadModal
                isOpen={isUploadOpen}
                onClose={() => {
                    setIsUploadOpen(false);
                    setUploadInitialFiles([]);
                }}
                onUploadComplete={fetchItems}
                currentFolderId={folderParam}
                initialFiles={uploadInitialFiles}
            />

            {/* UploadProgress is rendered globally in dashboard layout */}
        </div >

    );
}
