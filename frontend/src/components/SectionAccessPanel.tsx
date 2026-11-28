"use client";

import { useMemo } from "react";
import { usePathname } from "next/navigation";
import { Shield, Check, X, Info } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useTranslation } from "@/lib/i18n";
import { Modal } from "@/components/ui/Modal";
import { cn } from "@/lib/utils";

type AccessItem = {
  permission: string;
  label?: string;
  description?: string;
};

type SectionAccess = {
  key: string;
  title: string;
  items: AccessItem[];
};

function sectionFromPath(pathname: string): string {
  if (pathname.startsWith("/dashboard/files") || pathname === "/dashboard") return "files";
  if (pathname.startsWith("/dashboard/notes")) return "notes";
  if (pathname.startsWith("/dashboard/documents")) return "documents";
  if (pathname.startsWith("/dashboard/calendar")) return "calendar";
  if (pathname.startsWith("/dashboard/links")) return "links";
  if (pathname.startsWith("/dashboard/gallery")) return "gallery";
  if (pathname.startsWith("/dashboard/chat")) return "chat";
  if (pathname.startsWith("/dashboard/statistics")) return "statistics";
  if (pathname.startsWith("/dashboard/activity")) return "activity";
  if (pathname.startsWith("/dashboard/plugins")) return "plugins";
  if (pathname.startsWith("/dashboard/settings")) return "settings";
  if (pathname.startsWith("/dashboard/home")) return "home";
  return "other";
}

function getSectionAccess(sectionKey: string): SectionAccess | null {
  const sections: Record<string, SectionAccess> = {
    home: {
      key: "home",
      title: "Inicio",
      items: [],
    },
    files: {
      key: "files",
      title: "Archivos",
      items: [
        { permission: "view_files" },
        {
          permission: "view_workspace_files",
          label: "Ver archivos de otros usuarios (solo Owner/Admin)",
          description:
            "Sin este permiso solo puedes ver tus archivos y los compartidos contigo.",
        },
        { permission: "preview_files" },
        { permission: "download_files" },
        { permission: "upload_files" },
        { permission: "share_files" },
        { permission: "delete_files" },
        { permission: "create_folders" },
        { permission: "organize_folders" },
        { permission: "delete_folders" },
        { permission: "rename_files" },
      ],
    },
    notes: {
      key: "notes",
      title: "Notas",
      items: [
        { permission: "view_notes" },
        { permission: "create_notes" },
        { permission: "edit_notes" },
        { permission: "delete_notes" },
      ],
    },
    documents: {
      key: "documents",
      title: "Documentos",
      items: [
        { permission: "view_documents" },
        { permission: "create_documents" },
        { permission: "edit_documents" },
        { permission: "comment_documents" },
        { permission: "share_documents" },
        { permission: "review_documents" },
        { permission: "delete_documents" },
      ],
    },
    calendar: {
      key: "calendar",
      title: "Calendario",
      items: [
        { permission: "view_calendar" },
        { permission: "create_events" },
        { permission: "edit_events" },
        { permission: "delete_events" },
      ],
    },
    links: {
      key: "links",
      title: "Enlaces",
      items: [
        { permission: "view_links" },
        { permission: "create_links" },
        { permission: "delete_links" },
      ],
    },
    gallery: {
      key: "gallery",
      title: "Galería",
      items: [
        { permission: "view_gallery" },
        { permission: "upload_images" },
        { permission: "delete_images" },
      ],
    },
    chat: {
      key: "chat",
      title: "Chat",
      items: [
        { permission: "view_chat" },
        { permission: "send_messages" },
        { permission: "edit_messages" },
        { permission: "delete_messages" },
        { permission: "create_chats" },
        { permission: "create_group_chats" },
        { permission: "manage_group_chats" },
        { permission: "delete_conversations" },
        { permission: "mention_users" },
        { permission: "send_attachments" },
        { permission: "create_calls" },
        { permission: "join_calls" },
        { permission: "manage_calls" },
      ],
    },
    statistics: {
      key: "statistics",
      title: "Estadísticas",
      items: [
        { permission: "view_statistics" },
        { permission: "export_statistics" },
      ],
    },
    activity: {
      key: "activity",
      title: "Actividad",
      items: [
        { permission: "view_activity" },
        { permission: "export_activity" },
      ],
    },
    plugins: {
      key: "plugins",
      title: "Plugins",
      items: [{ permission: "view_plugins" }],
    },
    settings: {
      key: "settings",
      title: "Ajustes",
      items: [
        // Personal settings are always visible; these permissions only affect admin/system blocks.
        { permission: "view_settings", label: "Acceso a Ajustes" },
        { permission: "manage_settings" },
        { permission: "manage_integrations" },
        { permission: "manage_backups" },
        { permission: "manage_users" },
        { permission: "manage_roles" },
      ],
    },
  };

  return sections[sectionKey] || null;
}

export function useRoleLabel() {
  const { user } = useAuth();
  return useMemo(() => {
    if (!user) return "";
    if (user.isAdmin) return "Administrador";
    const roles = user.roles || [];
    return roles.length ? roles.join(", ") : "Usuario";
  }, [user]);
}

/** "What can I do in this section" dialog. Opened from the user menu in the sidebar. */
export function AccessDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { user } = useAuth();
  const pathname = usePathname();
  const { t } = useTranslation();
  const roleLabel = useRoleLabel();
  const section = useMemo(() => getSectionAccess(sectionFromPath(pathname)), [pathname]);

  const items = useMemo(() => {
    if (!user || !section) return [];
    const perms = new Set(user.permissions || []);
    return section.items
      .map((it) => {
        const translated = t(`permissions.labels.${it.permission}`) as string;
        const label = it.label || (translated && translated !== `permissions.labels.${it.permission}` ? translated : it.permission.replace(/_/g, " "));
        return { ...it, granted: !!user.isAdmin || perms.has(it.permission), label };
      })
      .sort((a, b) => Number(b.granted) - Number(a.granted));
  }, [user, section, t]);

  if (!user) return null;
  const granted = items.filter((i) => i.granted).length;
  const pct = items.length ? Math.round((granted / items.length) * 100) : 100;

  return (
    <Modal isOpen={open} onClose={onClose} title={`Tu acceso en ${section?.title || "esta sección"}`} width="max-w-lg">
      <div className="space-y-5">
        <div className="flex items-center gap-4 rounded-xl border border-border/60 bg-muted/20 p-4">
          <div className="relative w-14 h-14 shrink-0">
            <svg viewBox="0 0 36 36" className="w-14 h-14 -rotate-90">
              <circle cx="18" cy="18" r="15.5" fill="none" className="stroke-muted" strokeWidth="3.5" />
              <circle cx="18" cy="18" r="15.5" fill="none" className="stroke-primary" strokeWidth="3.5" strokeLinecap="round"
                strokeDasharray={`${(pct / 100) * 97.4} 97.4`} />
            </svg>
            <span className="absolute inset-0 flex items-center justify-center text-xs font-semibold tabular-nums">{pct}%</span>
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-sm font-semibold text-foreground">{user.displayName || user.username}</span>
              <RoleBadge />
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              {user.isAdmin
                ? "Tienes acceso completo a todo el espacio de trabajo."
                : items.length
                  ? `Tienes ${granted} de ${items.length} permisos en esta sección. Si necesitas más, pídeselo a un administrador.`
                  : "Esta sección no requiere permisos especiales."}
            </p>
          </div>
        </div>

        {items.length > 0 && (
          <ul className="rounded-xl border border-border/60 divide-y divide-border/50 overflow-hidden">
            {items.map((it) => (
              <li key={it.permission} className="flex items-center gap-3 px-4 py-2.5">
                <span className={cn("w-6 h-6 rounded-full flex items-center justify-center shrink-0",
                  it.granted ? "bg-emerald-500/10 text-emerald-600" : "bg-muted text-muted-foreground")}>
                  {it.granted ? <Check className="w-3.5 h-3.5" /> : <X className="w-3.5 h-3.5" />}
                </span>
                <div className="min-w-0 flex-1">
                  <p className={cn("text-sm truncate first-letter:uppercase", it.granted ? "text-foreground" : "text-muted-foreground")}>{it.label}</p>
                  {it.description && <p className="text-[11px] text-muted-foreground">{it.description}</p>}
                </div>
              </li>
            ))}
          </ul>
        )}
        <p className="text-[11px] text-muted-foreground flex items-center gap-1.5"><Info className="w-3.5 h-3.5" /> Rol actual: {roleLabel}. Los permisos se gestionan en Ajustes → Equipo.</p>
      </div>
    </Modal>
  );
}

export function RoleBadge({ className }: { className?: string }) {
  const { user } = useAuth();
  const label = useRoleLabel();
  if (!user) return null;
  return (
    <span className={cn("inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-semibold leading-none",
      user.isAdmin ? "bg-amber-500/15 text-amber-700 dark:text-amber-400" : "bg-primary/10 text-primary", className)}>
      {user.isAdmin ? <Shield className="w-2.5 h-2.5" /> : null}
      <span className="truncate max-w-[110px]">{label}</span>
    </span>
  );
}

/** @deprecated The floating button was replaced by the sidebar user menu. Kept for API compatibility. */
export function SectionAccessPanel(_props: { embedded?: boolean }) {
  return null;
}
