// Document icons: line icons with an accent colour, stored as "name" or "name:color" (no emoji).
import {
    FileText, NotebookPen, BookOpen, ClipboardList, CalendarDays, Rocket, Puzzle, Wrench, Settings, Lightbulb, Target,
    BarChart3, TrendingUp, Lock, FlaskConical, Flag, Package, Globe, Heart, Star, Flame, Code2, Database, Users,
    Briefcase, GraduationCap, Music, Camera, Map, Megaphone, Scale, Receipt, ShieldCheck, Server, PenTool, Layers,
    type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

export const DOC_ICONS: Record<string, LucideIcon> = {
    "file-text": FileText, notebook: NotebookPen, book: BookOpen, checklist: ClipboardList, calendar: CalendarDays,
    rocket: Rocket, puzzle: Puzzle, wrench: Wrench, settings: Settings, idea: Lightbulb, target: Target, chart: BarChart3,
    trend: TrendingUp, lock: Lock, lab: FlaskConical, flag: Flag, package: Package, globe: Globe, heart: Heart, star: Star,
    flame: Flame, code: Code2, database: Database, team: Users, work: Briefcase, study: GraduationCap, music: Music,
    camera: Camera, map: Map, announce: Megaphone, legal: Scale, invoice: Receipt, security: ShieldCheck, server: Server,
    design: PenTool, layers: Layers,
};

export const DOC_COLORS: Record<string, { fg: string; bg: string; swatch: string }> = {
    slate: { fg: "text-slate-600 dark:text-slate-300", bg: "bg-slate-500/10", swatch: "bg-slate-500" },
    sky: { fg: "text-sky-600 dark:text-sky-400", bg: "bg-sky-500/10", swatch: "bg-sky-500" },
    violet: { fg: "text-violet-600 dark:text-violet-400", bg: "bg-violet-500/10", swatch: "bg-violet-500" },
    emerald: { fg: "text-emerald-600 dark:text-emerald-400", bg: "bg-emerald-500/10", swatch: "bg-emerald-500" },
    amber: { fg: "text-amber-600 dark:text-amber-400", bg: "bg-amber-500/10", swatch: "bg-amber-500" },
    rose: { fg: "text-rose-600 dark:text-rose-400", bg: "bg-rose-500/10", swatch: "bg-rose-500" },
};

export function parseDocIcon(value?: string | null): { name: string; color: string } | null {
    if (!value) return null;
    const [name, color = "slate"] = value.split(":");
    if (!DOC_ICONS[name]) return null; // legacy values (emoji) fall back to the default icon
    return { name, color: DOC_COLORS[color] ? color : "slate" };
}

/** Renders a document icon; unknown/legacy values render the default file icon. */
export function DocIcon({ value, size = "md", className }: { value?: string | null; size?: "sm" | "md" | "lg" | "xl"; className?: string }) {
    const parsed = parseDocIcon(value) || { name: "file-text", color: "slate" };
    const Icon = DOC_ICONS[parsed.name];
    const c = DOC_COLORS[parsed.color];
    const box = { sm: "w-6 h-6 rounded-md", md: "w-8 h-8 rounded-lg", lg: "w-10 h-10 rounded-xl", xl: "w-16 h-16 rounded-2xl" }[size];
    const icon = { sm: "w-3.5 h-3.5", md: "w-4 h-4", lg: "w-5 h-5", xl: "w-8 h-8" }[size];
    return <span className={cn("inline-flex items-center justify-center shrink-0", box, c.bg, c.fg, className)}><Icon className={icon} strokeWidth={1.75} /></span>;
}
