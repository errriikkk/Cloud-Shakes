"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronsUpDown, LogOut, Settings, ShieldCheck, Users, Sun, Moon, Monitor } from "lucide-react";
import { useTheme, type ThemePreference } from "@/lib/theme";
import { AccessDialog, RoleBadge } from "@/components/SectionAccessPanel";
import { cn } from "@/lib/utils";

interface Props {
    user: any;
    logout: () => void;
    onNavigate?: () => void;
}

function Avatar({ user, size = "md" }: { user: any; size?: "md" | "lg" }) {
    const cls = size === "lg" ? "w-10 h-10 text-sm" : "w-8 h-8 text-xs";
    const name = user.displayName || user.username || "?";
    if (user.avatarUrl || user.avatar) {
        return <img src={user.avatarUrl || user.avatar} alt="" className={cn(cls, "rounded-full object-cover ring-1 ring-border shrink-0")} />;
    }
    // Stable colour from the username
    const hue = [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
    return (
        <div className={cn(cls, "rounded-full flex items-center justify-center font-semibold text-white shrink-0")}
            style={{ background: `linear-gradient(135deg, hsl(${hue} 70% 55%), hsl(${(hue + 40) % 360} 70% 45%))` }}>
            {name.charAt(0).toUpperCase()}
        </div>
    );
}

export function UserMenu({ user, logout, onNavigate }: Props) {
    const [open, setOpen] = useState(false);
    const [accessOpen, setAccessOpen] = useState(false);
    const { preference, setPreference } = useTheme();
    const ref = useRef<HTMLDivElement>(null);
    const canManageTeam = user.isAdmin || user.permissions?.includes("manage_users") || user.permissions?.includes("manage_roles");

    useEffect(() => {
        if (!open) return;
        const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
        const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
        document.addEventListener("mousedown", onDown);
        document.addEventListener("keydown", onKey);
        return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
    }, [open]);

    const item = "w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm text-foreground/90 hover:bg-muted transition-colors";
    const go = () => { setOpen(false); onNavigate?.(); };

    return (
        <div ref={ref} className="relative">
            <AnimatePresence>
                {open && (
                    <motion.div
                        initial={{ opacity: 0, y: 6, scale: 0.98 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: 6, scale: 0.98 }}
                        transition={{ duration: 0.14 }}
                        className="absolute bottom-full left-0 right-0 mb-2 z-50 rounded-xl border border-border bg-background shadow-xl shadow-black/10 p-1.5"
                        role="menu"
                    >
                        <div className="flex items-center gap-3 px-2.5 py-2.5">
                            <Avatar user={user} size="lg" />
                            <div className="min-w-0">
                                <p className="text-sm font-semibold text-foreground truncate">{user.displayName || user.username}</p>
                                <p className="text-xs text-muted-foreground truncate">@{user.username}</p>
                                <RoleBadge className="mt-1" />
                            </div>
                        </div>
                        <div className="h-px bg-border/70 my-1" />
                        <div className="px-2.5 py-1.5 flex items-center justify-between gap-2">
                            <span className="text-sm text-foreground/90">Tema</span>
                            <div className="flex items-center rounded-md border border-border p-0.5" role="radiogroup" aria-label="Tema">
                                {([["light", Sun, "Claro"], ["dark", Moon, "Oscuro"], ["system", Monitor, "Sistema"]] as [ThemePreference, any, string][]).map(([value, Icon, label]) => (
                                    <button key={value} role="radio" aria-checked={preference === value} title={label} onClick={() => setPreference(value)}
                                        className={cn("p-1.5 rounded transition-colors", preference === value ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground")}>
                                        <Icon className="w-3.5 h-3.5" />
                                    </button>
                                ))}
                            </div>
                        </div>
                        <div className="h-px bg-border/70 my-1" />
                        <Link href="/dashboard/settings" onClick={go} className={item} role="menuitem">
                            <Settings className="w-4 h-4 text-muted-foreground" /> Perfil y ajustes
                        </Link>
                        {canManageTeam && (
                            <Link href="/dashboard/settings/team" onClick={go} className={item} role="menuitem">
                                <Users className="w-4 h-4 text-muted-foreground" /> Equipo y roles
                            </Link>
                        )}
                        <button onClick={() => { setOpen(false); setAccessOpen(true); }} className={item} role="menuitem">
                            <ShieldCheck className="w-4 h-4 text-muted-foreground" /> Mi acceso en esta sección
                        </button>
                        <div className="h-px bg-border/70 my-1" />
                        <button onClick={logout} className={cn(item, "text-red-600 hover:bg-red-500/10")} role="menuitem">
                            <LogOut className="w-4 h-4" /> Cerrar sesión
                        </button>
                    </motion.div>
                )}
            </AnimatePresence>

            <button
                onClick={() => setOpen(o => !o)}
                className={cn("w-full flex items-center gap-2.5 p-1.5 rounded-xl text-left transition-colors", open ? "bg-muted" : "hover:bg-muted/60")}
                aria-haspopup="menu"
                aria-expanded={open}
            >
                <Avatar user={user} />
                <div className="min-w-0 flex-1">
                    <p className="text-[13px] font-semibold text-foreground truncate leading-tight">{user.displayName || user.username}</p>
                    <RoleBadge className="mt-1" />
                </div>
                <ChevronsUpDown className="w-4 h-4 text-muted-foreground shrink-0" />
            </button>

            <AccessDialog open={accessOpen} onClose={() => setAccessOpen(false)} />
        </div>
    );
}
