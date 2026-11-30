"use client";

import { Suspense, useState, useEffect, useCallback, useRef } from "react";
import { useAuth } from "@/context/AuthContext";
import {
    Loader2, LogOut, HardDrive, Link as LinkIcon,
    Menu, X, Cloud, Database, Folder, ChevronDown, ChevronRight,
    StickyNote, Calendar, MoreHorizontal, Search, Home, BarChart3, Settings, Image as ImageIcon, Video, MessageSquare, Activity, Zap, Puzzle,
    PanelLeftClose, PanelLeftOpen
} from "lucide-react";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Skeleton";
import { cn } from "@/lib/utils";
import { motion, AnimatePresence } from "framer-motion";
import axios from "axios";
import { API_ENDPOINTS } from "@/lib/api";
import { CommandPalette } from "@/components/CommandPalette";
import { BrandMark } from "@/components/brand/Logo";
import { visibleSections, isActive } from "@/lib/navigation";
import { useSidebarLayout, applyLayout, moveItem } from "@/lib/sidebarLayout";
import { SidebarCustomizer } from "@/components/SidebarCustomizer";
import { useContextMenu } from "@/components/ui/ContextMenu";
import { Pin as PinIcon, PinOff, EyeOff, ExternalLink as ExternalLinkIcon, ChevronUp as ChevronUpIcon, ChevronDown as ChevronDownIcon, SlidersHorizontal } from "lucide-react";
import { PwaInstallPrompt } from "@/components/PwaInstallPrompt";
import { NotificationPanel } from "@/components/NotificationPanel";
import { UploadProgress } from "@/components/UploadProgress";
import { GlobalAccessDeniedModal } from "@/components/GlobalAccessDeniedModal";
import { UserMenu } from "@/components/UserMenu";
import { useTranslation } from "@/lib/i18n";
import { usePermission } from "@/hooks/usePermission";
import { useBranding } from "@/lib/branding";

function formatBytes(bytes: number): string {
    if (!Number.isFinite(bytes)) return "∞";
    if (bytes === 0) return "0 B";
    const k = 1024;
    const sizes = ["B", "KB", "MB", "GB", "TB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + " " + sizes[i];
}

interface SidebarContentProps {
    logoUrl: string | null;
    cloudName: string;
    t: any;
    setIsSearchOpen: (val: boolean) => void;
    setMobileSidebarOpen: (val: boolean) => void;
    user: any;
    filesFolders: any[];
    loading: boolean;
    storagePercent: number;
    isCritical: boolean;
    isWarning: boolean;
    storageUsed: number;
    storageLimit: number | null;
    logout: () => void;
    pluginSidebarSections: { pluginName: string; title: string; href: string }[];
    pluginSidebarWidgets: { pluginName: string; html: string; styles?: string }[];
    collapsed?: boolean;
    onToggleCollapsed?: () => void;
}

function SidebarContent({
    logoUrl,
    cloudName,
    t,
    setIsSearchOpen,
    setMobileSidebarOpen,
    user,
    loading,
    storagePercent,
    isCritical,
    isWarning,
    storageUsed,
    storageLimit,
    logout,
    pluginSidebarSections,
    pluginSidebarWidgets,
    collapsed = false,
    onToggleCollapsed,
}: SidebarContentProps) {
    const pathname = usePathname();
    const base = visibleSections(user);
    const { layout, save, update, reset } = useSidebarLayout(user?.id);
    const sections = applyLayout(base, layout);
    const menu = useContextMenu();
    const [customizing, setCustomizing] = useState(false);
    const close = () => setMobileSidebarOpen(false);
    const itemMenu = (e: React.MouseEvent, href: string, label: string) => {
        const pinned = layout.pinned.includes(href);
        menu.open(e, [
            { label: "Abrir en una pestaña nueva", icon: ExternalLinkIcon, onSelect: () => window.open(href, "_blank") },
            { type: "separator" },
            { label: pinned ? "Desfijar" : "Fijar arriba", icon: pinned ? PinOff : PinIcon, onSelect: () => update(l => ({ ...l, pinned: pinned ? l.pinned.filter(h => h !== href) : [...l.pinned, href] })) },
            { label: "Subir", icon: ChevronUpIcon, onSelect: () => save(moveItem(layout, sections, href, -1)) },
            { label: "Bajar", icon: ChevronDownIcon, onSelect: () => save(moveItem(layout, sections, href, 1)) },
            { label: "Ocultar de la barra", icon: EyeOff, onSelect: () => update(l => ({ ...l, hidden: [...l.hidden, href] })), disabled: href === "/dashboard/settings" },
            { type: "separator" },
            { label: "Personalizar barra lateral…", icon: SlidersHorizontal, onSelect: () => setCustomizing(true) },
        ], label);
    };

    return (
        <div className="flex flex-col h-full">
            {/* Brand */}
            <div className={cn("h-14 flex items-center shrink-0", collapsed ? "justify-center px-2" : "justify-between pl-4 pr-2")}>
                <Link href="/dashboard/home" className="flex items-center gap-2.5 min-w-0" onClick={close} title={cloudName}>
                    <BrandMark logoUrl={logoUrl} className="w-7 h-7" />
                    {!collapsed && (
                        /^(shakes|cloud shakes)$/i.test(cloudName)
                            ? <span className="text-[12px] font-semibold tracking-[0.2em] text-foreground">SHAKES</span>
                            : <span className="text-sm font-semibold truncate">{cloudName}</span>
                    )}
                </Link>
                {!collapsed && (
                    <>
                        <button onClick={close} className="md:hidden p-2 text-muted-foreground hover:text-foreground rounded-md hover:bg-muted" aria-label="Cerrar menú">
                            <X className="w-5 h-5" />
                        </button>
                        {onToggleCollapsed && (
                            <button onClick={onToggleCollapsed} className="hidden md:inline-flex p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted" aria-label="Contraer barra lateral" title="Contraer barra lateral">
                                <PanelLeftClose className="w-4 h-4" />
                            </button>
                        )}
                    </>
                )}
            </div>

            {/* Search / command palette */}
            <div className={cn("shrink-0 mb-2", collapsed ? "px-2" : "px-3")}>
                <button
                    onClick={() => { setIsSearchOpen(true); close(); }}
                    title="Buscar (Ctrl+K)"
                    className={cn("w-full flex items-center gap-2 h-8 rounded-md text-[13px] text-muted-foreground border border-border bg-background hover:text-foreground hover:border-foreground/20 transition-colors",
                        collapsed ? "justify-center" : "px-2.5")}
                >
                    <Search className="w-3.5 h-3.5" />
                    {!collapsed && <><span className="flex-1 text-left">Buscar</span><kbd className="kbd hidden md:inline-flex">Ctrl K</kbd></>}
                </button>
            </div>

            {/* Navigation by category */}
            <nav className={cn("flex-1 overflow-y-auto no-scrollbar pb-3", collapsed ? "px-2" : "px-2.5")} aria-label="Principal">
                {sections.map((section, si) => (
                    <div key={section.id} className={cn(si > 0 && "mt-4")}>
                        {collapsed
                            ? si > 0 && <div className="h-px bg-border mx-2 mb-3" />
                            : <p className="px-2.5 mb-1 text-[11px] font-medium text-muted-foreground/80">{section.label}</p>}
                        <ul className="space-y-px">
                            {section.items.map(item => {
                                const active = isActive(pathname, item.href);
                                const Icon = item.icon;
                                return (
                                    <li key={item.href}>
                                        <Link
                                            href={item.href}
                                            onClick={close}
                                            onContextMenu={(e) => itemMenu(e, item.href, item.label)}
                                            title={collapsed ? item.label : undefined}
                                            aria-current={active ? "page" : undefined}
                                            className={cn(
                                                "relative flex items-center gap-2.5 h-8 rounded-md text-[13.5px] transition-colors",
                                                collapsed ? "justify-center" : "px-2.5",
                                                active ? "bg-muted text-foreground font-medium" : "text-muted-foreground hover:text-foreground hover:bg-muted/60",
                                            )}
                                        >
                                            {active && !collapsed && <span className="absolute -left-2.5 top-1.5 bottom-1.5 w-[2px] rounded-full bg-foreground" />}
                                            <Icon className={cn("w-4 h-4 shrink-0", active ? "text-foreground" : "text-muted-foreground")} strokeWidth={active ? 2.2 : 1.8} />
                                            {!collapsed && <span className="truncate">{item.label}</span>}
                                        </Link>
                                        {item.href === "/dashboard/plugins" && !collapsed && pluginSidebarSections.length > 0 && (
                                            <ul className="ml-6 mt-px border-l border-border pl-2 space-y-px">
                                                {pluginSidebarSections.map(section => (
                                                    <li key={`${section.pluginName}:${section.href}`}>
                                                        <Link href={section.href} onClick={close}
                                                            className={cn("flex items-center h-7 px-2 rounded-md text-[12.5px] truncate transition-colors",
                                                                pathname === section.href ? "text-foreground bg-muted" : "text-muted-foreground hover:text-foreground hover:bg-muted/60")}>
                                                            {section.title}
                                                        </Link>
                                                    </li>
                                                ))}
                                            </ul>
                                        )}
                                    </li>
                                );
                            })}
                        </ul>
                    </div>
                ))}

                <button onClick={() => setCustomizing(true)} title="Personalizar barra lateral"
                    className={cn("mt-4 flex items-center gap-2 h-8 rounded-md text-[12.5px] text-muted-foreground/80 hover:text-foreground hover:bg-muted/60 w-full", collapsed ? "justify-center" : "px-2.5")}>
                    <SlidersHorizontal className="w-3.5 h-3.5" />{!collapsed && "Personalizar"}
                </button>
                {menu.element}
                <SidebarCustomizer open={customizing} onClose={() => setCustomizing(false)} sections={base} layout={layout} save={save} reset={reset} />

                {!collapsed && pluginSidebarWidgets.length > 0 && (
                    <div className="mt-4 space-y-2 px-1">
                        {pluginSidebarWidgets.map((widget) => {
                            const iframeSrcDoc = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{margin:0;padding:0;font-family:-apple-system,system-ui,sans-serif;}${widget.styles || ''}</style><script>window.cloudLocal={invoke:function(action,payload){window.parent.postMessage({type:'PLUGIN_ACTION',plugin:'${widget.pluginName}',action,payload},'*')}};<\/script></head><body>${widget.html}</body></html>`;
                            return (
                                <div key={widget.pluginName} className="rounded-lg border border-border bg-muted/30 overflow-hidden h-40">
                                    <iframe sandbox="allow-scripts allow-popups" className="w-full h-full border-0 bg-transparent" srcDoc={iframeSrcDoc} title={`${widget.pluginName} widget`} />
                                </div>
                            );
                        })}
                    </div>
                )}
            </nav>

            {/* Storage + user */}
            <div className={cn("border-t border-border shrink-0 space-y-2", collapsed ? "p-2" : "p-2.5")}>
                {loading ? (
                    <Skeleton className="h-14 w-full rounded-lg" />
                ) : collapsed ? (
                    <>
                        <Link href="/dashboard/statistics" title={`${t("nav.storage")}: ${Math.round(storagePercent)}%`} className="flex justify-center py-1">
                            <div className="relative w-7 h-7">
                                <svg viewBox="0 0 36 36" className="w-7 h-7 -rotate-90">
                                    <circle cx="18" cy="18" r="15" fill="none" className="stroke-muted" strokeWidth="4" />
                                    <circle cx="18" cy="18" r="15" fill="none" strokeWidth="4" strokeLinecap="round"
                                        className={isCritical ? "stroke-red-500" : isWarning ? "stroke-amber-500" : "stroke-foreground"}
                                        strokeDasharray={`${(storagePercent / 100) * 94.2} 94.2`} />
                                </svg>
                            </div>
                        </Link>
                        {onToggleCollapsed && (
                            <button onClick={onToggleCollapsed} className="w-full flex justify-center p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted" aria-label="Expandir barra lateral" title="Expandir barra lateral">
                                <PanelLeftOpen className="w-4 h-4" />
                            </button>
                        )}
                    </>
                ) : (
                    <>
                        <Link href="/dashboard/statistics" onClick={close} className="block rounded-lg px-2.5 py-2 hover:bg-muted/60 transition-colors">
                            <div className="flex items-center justify-between text-[12px]">
                                <span className="text-muted-foreground">{t("nav.storage")}</span>
                                <span className={cn("tabular-nums font-medium", isCritical ? "text-red-600" : isWarning ? "text-amber-600" : "text-foreground")}>
                                    {formatBytes(storageUsed)} <span className="text-muted-foreground font-normal">/ {storageLimit === null ? "—" : formatBytes(storageLimit)}</span>
                                </span>
                            </div>
                            <div className="mt-1.5 w-full h-1 bg-muted rounded-full overflow-hidden">
                                <motion.div
                                    initial={{ width: 0 }}
                                    animate={{ width: `${storagePercent}%` }}
                                    transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }}
                                    className={cn("h-full rounded-full", isCritical ? "bg-red-500" : isWarning ? "bg-amber-500" : "bg-foreground")}
                                />
                            </div>
                        </Link>
                        <UserMenu user={user} logout={logout} onNavigate={close} />
                    </>
                )}
            </div>
        </div>
    );
}

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
    const { user, loading, logout } = useAuth();
    const pathname = usePathname();
    const { t } = useTranslation();
    const { cloudName, logoUrl } = useBranding();
    const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
    const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
    useEffect(() => { setSidebarCollapsed(localStorage.getItem("shakes-sidebar") === "collapsed"); }, []);
    const toggleSidebar = useCallback(() => {
        setSidebarCollapsed(c => { localStorage.setItem("shakes-sidebar", c ? "expanded" : "collapsed"); return !c; });
    }, []);
    const [storageUsed, setStorageUsed] = useState<number>(0);
    const [storageLimit, setStorageLimit] = useState<number | null>(null);
    const [isSearchOpen, setIsSearchOpen] = useState(false);
    const [filesFolders, setFilesFolders] = useState<any[]>([]);
    const [pluginSidebarSections, setPluginSidebarSections] = useState<{ pluginName: string; title: string; href: string }[]>([]);
    const [pluginSidebarWidgets, setPluginSidebarWidgets] = useState<{ pluginName: string; html: string; styles?: string }[]>([]);
    // Generic plugin iframe modal — UI is 100% defined by the plugin, not the host
    const [pluginIframeModal, setPluginIframeModal] = useState<{ pluginName: string; title: string; html: string; styles: string } | null>(null);
    const pluginIframeRef = useRef<HTMLIFrameElement>(null);

    useEffect(() => {
        const fetchUsage = async () => {
            try {
                const res = await axios.get(API_ENDPOINTS.FILES.USAGE, { withCredentials: true });
                setStorageUsed(Number(res.data.used));
                setStorageLimit(res.data.limit === null ? Number.POSITIVE_INFINITY : Number(res.data.limit));
            } catch (err) {
                setStorageLimit(null);
            }
        };
        if (user) fetchUsage();

        // Listen for mobile menu trigger from chat
        const handleOpenMobileMenu = () => setMobileSidebarOpen(true);
        window.addEventListener('openMobileMenu', handleOpenMobileMenu);
        return () => window.removeEventListener('openMobileMenu', handleOpenMobileMenu);
    }, [user, pathname]);

    const fetchFolders = useCallback(async () => {
        if (!user) return;
        try {
            const filesRes = await axios.get(`${API_ENDPOINTS.FOLDERS.BASE}`, {
                params: { parentId: null },
                withCredentials: true
            });
            const files = filesRes.data.data || filesRes.data || [];
            setFilesFolders(files);
        } catch (err) {
            console.error("Sidebar fetch failed:", err);
        }
    }, [user]);

    const fetchPluginSidebarSections = useCallback(async () => {
        if (!user) return;
        try {
            const res = await axios.get(API_ENDPOINTS.PLUGINS.INSTALLED, { withCredentials: true });
            const installed = res.data?.plugins || [];
            const sections = installed
                .filter((p: any) => p?.isActive && Array.isArray(p?.slots) && p.slots.some((s: any) => s?.name === 'sidebar'))
                .map((p: any) => ({
                    pluginName: p.name,
                    title: p.displayName || p.name,
                    href: `/dashboard/plugins/${p.name}`,
                }));
            setPluginSidebarSections(sections);
        } catch {
            setPluginSidebarSections([]);
        }
    }, [user]);

    const fetchPluginSidebarWidgets = useCallback(async () => {
        if (!user) return;
        try {
            const res = await axios.get(API_ENDPOINTS.PLUGINS.SIDEBAR, { withCredentials: true });
            const widgets = Array.isArray(res.data?.widgets) ? res.data.widgets : [];
            setPluginSidebarWidgets(
                widgets
                    .filter((w: any) => typeof w?.pluginName === "string" && typeof w?.html === "string")
                    .map((w: any) => ({
                        pluginName: w.pluginName,
                        html: w.html,
                        styles: typeof w.styles === "string" ? w.styles : undefined,
                    }))
            );
        } catch {
            setPluginSidebarWidgets([]);
        }
    }, [user]);

    useEffect(() => {
        fetchFolders();
        fetchPluginSidebarSections();
        fetchPluginSidebarWidgets();
    }, [fetchFolders, fetchPluginSidebarSections, fetchPluginSidebarWidgets, pathname]);

    // Escuchar mensajes postMessage desde los Iframes de los plugins
    useEffect(() => {
        const handlePluginMessage = async (event: MessageEvent) => {
            if (event.data?.type === 'PLUGIN_ACTION') {
                const { plugin, action, payload } = event.data;
                console.log(`[Plugin Host] Accion recibida de ${plugin}:`, action, payload);
                
                const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000';
                const relayToPlugin = (msg: object) =>
                    pluginIframeRef.current?.contentWindow?.postMessage(msg, '*');

                if (action === 'open_chat') {
                    // Fetch the plugin's modal slot HTML from the backend
                    try {
                        const res = await axios.get(`${API}/api/plugins/modal/${plugin}`, { withCredentials: true });
                        setPluginIframeModal({
                            pluginName: plugin,
                            title: payload?.title || 'Plugin',
                            html: res.data.html || '',
                            styles: res.data.styles || '',
                        });
                    } catch {
                        console.warn('[Plugin Host] Could not fetch modal slot for', plugin);
                    }

                } else if (action === 'call_backend') {
                    // Generic relay to the plugin's self-registered backend routes
                    const { path, method, data, requestId } = payload;
                    try {
                        const res = await axios({
                            method: method || 'GET',
                            url: `${API}/api/plugins/p/${plugin}${path}`,
                            data,
                            withCredentials: true
                        });
                        relayToPlugin({ 
                            type: 'BACKEND_RESPONSE', 
                            requestId, 
                            data: res.data,
                            success: true 
                        });
                    } catch (e: any) {
                        const errorMsg = e.response?.data?.error || e.response?.data?.message || e.message || 'Error';
                        relayToPlugin({ 
                            type: 'BACKEND_RESPONSE', 
                            requestId, 
                            error: errorMsg,
                            success: false 
                        });
                    }
                }
            }
        };
        window.addEventListener('message', handlePluginMessage);
        return () => window.removeEventListener('message', handlePluginMessage);
    }, []);

    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            const k = e.key.toLowerCase();
            if ((e.ctrlKey || e.metaKey) && (k === 'k' || (e.shiftKey && k === 'p'))) {
                e.preventDefault();
                setIsSearchOpen(o => !o);
            }
        };
        const handleFolderUpdate = () => {
            fetchFolders();
        };
        const handlePluginsChanged = () => {
            fetchFolders();
            fetchPluginSidebarSections();
            fetchPluginSidebarWidgets();
        };
        window.addEventListener('keydown', handleKeyDown);
        window.addEventListener('folderUpdate', handleFolderUpdate);
        window.addEventListener('pluginsChanged', handlePluginsChanged);
        if ('serviceWorker' in navigator) {
            navigator.serviceWorker.register('/sw.js').catch(err => console.log('SW registration failed:', err));
        }
        return () => {
            window.removeEventListener('keydown', handleKeyDown);
            window.removeEventListener('folderUpdate', handleFolderUpdate);
            window.removeEventListener('pluginsChanged', handlePluginsChanged);
        };
    }, [fetchFolders, fetchPluginSidebarSections, fetchPluginSidebarWidgets]);

    if (loading) {
        return (
            <div className="h-screen-dvh flex items-center justify-center bg-background">
                <motion.div initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} className="flex flex-col items-center gap-4">
                    <Loader2 className="w-10 h-10 animate-spin text-primary/40" />
                </motion.div>
            </div>
        );
    }

    if (!user) return null;

    const isFullBleedRoute = /^\/dashboard\/(chat)(\/|$)/.test(pathname) || /^\/dashboard\/documents\/[^/]+$/.test(pathname);

    const isOfficeEditor = false;

    const bottomNavItems = [
        { href: "/dashboard/home", icon: Home, label: t("nav.home") },
        { href: "/dashboard/files", icon: HardDrive, label: t("nav.files") },
        { href: "/dashboard/notes", icon: StickyNote, label: t("nav.notes") },
        { href: "/dashboard/calendar", icon: Calendar, label: t("nav.calendar") },
    ];

    const effectiveLimit = storageLimit ?? 0;
    const storagePercent = effectiveLimit > 0 ? Math.min((storageUsed / effectiveLimit) * 100, 100) : 0;
    const isCritical = storagePercent > 90;
    const isWarning = storagePercent > 70;

    return (
        <div className="h-full bg-background text-foreground flex flex-col md:flex-row font-sans overflow-hidden">
            <AnimatePresence>
                {mobileSidebarOpen && (
                    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setMobileSidebarOpen(false)} className="fixed inset-0 bg-black/40 backdrop-blur-[1px] z-40 md:hidden" />
                )}
            </AnimatePresence>
            <AnimatePresence>
                {mobileSidebarOpen && (
                    <motion.aside initial={{ x: -288 }} animate={{ x: 0 }} exit={{ x: -288 }} transition={{ ease: [0.22, 1, 0.36, 1], duration: 0.22 }} className="fixed inset-y-0 left-0 w-72 bg-sidebar border-r border-border z-50 md:hidden flex flex-col" data-marquee-ignore="true">
                        <SidebarContent logoUrl={logoUrl} cloudName={cloudName} t={t} setIsSearchOpen={setIsSearchOpen} setMobileSidebarOpen={setMobileSidebarOpen} user={user} filesFolders={filesFolders} loading={loading} storagePercent={storagePercent} isCritical={isCritical} isWarning={isWarning} storageUsed={storageUsed} storageLimit={storageLimit} logout={logout} pluginSidebarSections={pluginSidebarSections} pluginSidebarWidgets={pluginSidebarWidgets} />
                    </motion.aside>
                )}
            </AnimatePresence>
            <aside className={cn("hidden md:flex bg-sidebar border-r border-border flex-col shrink-0 h-full transition-[width] duration-200 ease-out", sidebarCollapsed ? "w-[60px]" : "w-60")} data-marquee-ignore="true">
                <SidebarContent logoUrl={logoUrl} cloudName={cloudName} t={t} setIsSearchOpen={setIsSearchOpen} setMobileSidebarOpen={setMobileSidebarOpen} user={user} filesFolders={filesFolders} loading={loading} storagePercent={storagePercent} isCritical={isCritical} isWarning={isWarning} storageUsed={storageUsed} storageLimit={storageLimit} logout={logout} pluginSidebarSections={pluginSidebarSections} pluginSidebarWidgets={pluginSidebarWidgets} collapsed={sidebarCollapsed} onToggleCollapsed={toggleSidebar} />
            </aside>
            <main className="flex-1 flex flex-col min-w-0 overflow-hidden">
                <header className={cn("h-12 border-b border-border flex items-center px-4 md:hidden bg-background shrink-0", isFullBleedRoute && "hidden")} data-marquee-ignore="true">
                    {!isFullBleedRoute && (
                        <>
                            <button onClick={() => setMobileSidebarOpen(true)} className="text-muted-foreground hover:text-foreground p-1 -ml-1" data-marquee-ignore="true">
                                <Menu className="w-5 h-5" data-marquee-ignore="true" />
                            </button>
                            <span className="ml-3 flex-1 flex items-center gap-2"><BrandMark logoUrl={logoUrl} className="w-6 h-6" /><span className="text-[12px] font-semibold tracking-[0.2em]">SHAKES</span></span>
                            <button onClick={() => setIsSearchOpen(true)} className="text-muted-foreground hover:text-foreground p-1">
                                <Search className="w-5 h-5" />
                            </button>
                        </>
                    )}
                </header>
                <div
                    className={cn(
                        "flex-1 min-h-0",
                        isOfficeEditor || isFullBleedRoute ? "p-0 overflow-hidden" : "content-with-nav p-4 md:p-8 overflow-y-auto"
                    )}
                >
                    <Suspense fallback={<div className="py-20 text-center text-muted-foreground text-sm font-medium">{t("common.loadingContent")}</div>}>
                        <div className={cn(isFullBleedRoute && "h-full min-h-0", !(isOfficeEditor || isFullBleedRoute) && "mx-auto w-full max-w-[1400px]")}>
                            <DashboardContent isFullBleedRoute={isFullBleedRoute}>{children}</DashboardContent>
                        </div>
                    </Suspense>
                </div>
            </main>
            <CommandPalette open={isSearchOpen} onClose={() => setIsSearchOpen(false)} />
            <PwaInstallPrompt />

            {/* Generic Plugin Modal — UI fully injected by the plugin via its modal slot */}
            <AnimatePresence>
                {pluginIframeModal && (
                    <motion.div
                        className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center sm:p-4 bg-black/70 backdrop-blur-md"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        onClick={(e) => { if (e.target === e.currentTarget) setPluginIframeModal(null); }}
                    >
                        <motion.div
                            className="bg-background border border-border/60 rounded-t-2xl sm:rounded-2xl shadow-2xl w-full sm:max-w-lg flex flex-col overflow-hidden"
                            style={{ height: '80vh', maxHeight: '680px' }}
                            initial={{ y: 60, opacity: 0 }}
                            animate={{ y: 0, opacity: 1 }}
                            exit={{ y: 60, opacity: 0 }}
                            transition={{ type: 'spring', damping: 22, stiffness: 280 }}
                        >
                            {/* Minimal host chrome — just plugin identity + close button */}
                            <div className="flex items-center gap-2.5 px-4 py-3 border-b border-border/40 shrink-0 bg-muted/20">
                                <div className="w-6 h-6 rounded-lg bg-gradient-to-br from-primary to-indigo-500 flex items-center justify-center shrink-0">
                                    <Puzzle className="w-3 h-3 text-white" />
                                </div>
                                <span className="text-xs font-semibold text-foreground flex-1 truncate">{pluginIframeModal.title}</span>
                                <span className="text-[10px] text-muted-foreground bg-muted px-1.5 py-0.5 rounded font-mono">{pluginIframeModal.pluginName}</span>
                                <button
                                    onClick={() => setPluginIframeModal(null)}
                                    className="w-6 h-6 rounded-md flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors ml-1"
                                >
                                    <X className="w-3.5 h-3.5" />
                                </button>
                            </div>

                            {/* Plugin-defined UI — fully sandboxed Iframe */}
                            <div className="flex-1 relative">
                                <iframe
                                    ref={pluginIframeRef}
                                    sandbox="allow-scripts allow-popups"
                                    className="absolute inset-0 w-full h-full border-0 bg-transparent"
                                    title={pluginIframeModal.title}
                                    srcDoc={`<!DOCTYPE html><html><head><meta charset="utf-8"><style>*{box-sizing:border-box;margin:0;padding:0}${pluginIframeModal.styles}</style><script>window.cloudLocal={invoke:function(a,p){window.parent.postMessage({type:'PLUGIN_ACTION',plugin:'${pluginIframeModal.pluginName}',action:a,payload:p},'*')}};<\/script></head><body>${pluginIframeModal.html}</body></html>`}
                                />
                            </div>
                        </motion.div>
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    );
}

function SubItem({ folder, href, pathname, onSelect }: { folder: any; href: string; pathname: string; onSelect: () => void }) {
    const searchParams = useSearchParams();
    const currentFolderParam = searchParams.get("folder");
    return (
        <Link href={`${href}?folder=${folder.id}`} className={cn("flex items-center gap-2 px-3 py-1.5 rounded-lg text-[13px] font-medium transition-colors", currentFolderParam === folder.id ? "text-primary bg-primary/5" : "text-muted-foreground hover:text-foreground hover:bg-muted/40")} onClick={onSelect}>
            <Folder className={cn("w-3.5 h-3.5", pathname.includes(folder.id) ? "fill-current/10" : "opacity-40")} />
            <span className="truncate">{folder.name}</span>
        </Link>
    );
}

function ContentWrapper({ children, pathname }: { children: React.ReactNode; pathname: string }) {
    const searchParams = useSearchParams();
    const [isLoading, setIsLoading] = useState(false);
    const folderParam = searchParams.get('folder');
    const previewParam = searchParams.get('preview');
    const contentKey = `${pathname}?folder=${folderParam || ''}&preview=${previewParam || ''}`;
    useEffect(() => {
        setIsLoading(true);
        const timer = setTimeout(() => setIsLoading(false), 100);
        return () => clearTimeout(timer);
    }, [contentKey]);
    return (
        <AnimatePresence mode="wait">
            <motion.div key={contentKey} initial={{ opacity: 0, x: 8 }} animate={{ opacity: isLoading ? 0.5 : 1, x: 0 }} exit={{ opacity: 0, x: -8 }} transition={{ duration: 0.25, ease: [0.4, 0, 0.2, 1] }} style={{ willChange: 'transform, opacity' }} className="min-h-full">{children}</motion.div>
        </AnimatePresence>
    );
}

function DashboardContent({ children, isFullBleedRoute }: { children: React.ReactNode; isFullBleedRoute: boolean }) {
    return (
        <div className={cn("relative", isFullBleedRoute && "h-full min-h-0")}>
            {children}
            {!isFullBleedRoute && <NotificationPanel />}
            <UploadProgress />
            <GlobalAccessDeniedModal />
        </div>
    );
}
