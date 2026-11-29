// Single source of truth for app navigation (sidebar + command palette).
// Only modules with a real implementation are listed; planned modules live in
// docs/TRANSFORMATION_PLAN.md until they exist.
import {
    LayoutDashboard, HardDrive, FileText, Image as ImageIcon, Link2, Calendar, StickyNote,
    MessageSquare, Activity, BarChart3, Puzzle, Settings, DatabaseBackup, Users, Rocket, type LucideIcon,
} from "lucide-react";

export interface NavItem {
    href: string;
    label: string;
    icon: LucideIcon;
    /** Any of these permissions grants access (admins always pass). Empty = everyone. */
    perms?: string[];
    keywords?: string;
}

export interface NavSection { id: string; label: string; items: NavItem[] }

export const NAV_SECTIONS: NavSection[] = [
    {
        id: "overview", label: "Overview",
        items: [{ href: "/dashboard/home", label: "Inicio", icon: LayoutDashboard, keywords: "dashboard home inicio" }],
    },
    {
        id: "workspace", label: "Workspace",
        items: [
            { href: "/dashboard/files", label: "Drive", icon: HardDrive, perms: ["view_files"], keywords: "archivos files drive" },
            { href: "/dashboard/documents", label: "Documentos", icon: FileText, perms: ["view_documents"], keywords: "docs documents" },
            { href: "/dashboard/gallery", label: "Fotos", icon: ImageIcon, perms: ["view_gallery"], keywords: "photos galería imágenes" },
            { href: "/dashboard/links", label: "Compartidos", icon: Link2, perms: ["view_links"], keywords: "shared enlaces links" },
        ],
    },
    {
        id: "productivity", label: "Productividad",
        items: [
            { href: "/dashboard/calendar", label: "Calendario", icon: Calendar, perms: ["view_calendar"], keywords: "calendar eventos" },
            { href: "/dashboard/notes", label: "Notas", icon: StickyNote, perms: ["view_notes"], keywords: "notes" },
            { href: "/dashboard/chat", label: "Chat", icon: MessageSquare, perms: ["view_chat"], keywords: "mensajes messages llamadas" },
        ],
    },
    {
        id: "development", label: "Desarrollo",
        items: [
            { href: "/dashboard/deployments", label: "Deployments", icon: Rocket, perms: ["deploy_apis"], keywords: "deploy hosting web proyectos dominios" },
        ],
    },
    {
        id: "infrastructure", label: "Infraestructura",
        items: [
            { href: "/dashboard/settings/backups", label: "Backups", icon: DatabaseBackup, perms: ["manage_backups"], keywords: "copias seguridad backup" },
            { href: "/dashboard/statistics", label: "Uso y estadísticas", icon: BarChart3, perms: ["view_statistics"], keywords: "storage almacenamiento stats" },
        ],
    },
    {
        id: "system", label: "Sistema",
        items: [
            { href: "/dashboard/activity", label: "Actividad", icon: Activity, perms: ["view_activity"], keywords: "audit log registro" },
            { href: "/dashboard/plugins", label: "Plugins", icon: Puzzle, perms: ["view_plugins"], keywords: "extensions" },
            { href: "/dashboard/settings/team", label: "Equipo y roles", icon: Users, perms: ["manage_users", "manage_roles"], keywords: "users usuarios permisos roles" },
            { href: "/dashboard/settings", label: "Ajustes", icon: Settings, keywords: "settings configuración preferencias perfil" },
        ],
    },
];

export function canSee(user: { isAdmin?: boolean; permissions?: string[] } | null | undefined, item: NavItem) {
    if (!user) return false;
    if (!item.perms?.length || user.isAdmin) return true;
    return item.perms.some(p => user.permissions?.includes(p));
}

export function visibleSections(user: any): NavSection[] {
    return NAV_SECTIONS
        .map(s => ({ ...s, items: s.items.filter(i => canSee(user, i)) }))
        .filter(s => s.items.length > 0);
}

/** Active-route matching shared by the sidebar and the mobile nav. */
export function isActive(pathname: string, href: string) {
    if (href === "/dashboard/files") return pathname === "/dashboard" || pathname.startsWith("/dashboard/files");
    if (href === "/dashboard/settings") return pathname === "/dashboard/settings";
    return pathname === href || pathname.startsWith(href + "/");
}
