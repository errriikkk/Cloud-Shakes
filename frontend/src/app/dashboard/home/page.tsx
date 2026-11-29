"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import axios from "axios";
import { motion } from "framer-motion";
import {
    Upload, FolderPlus, FileText, DatabaseBackup, Search, Server, Cpu, MemoryStick, HardDrive,
    CheckCircle2, XCircle, Clock, Calendar as CalendarIcon, Activity as ActivityIcon, ArrowRight, ShieldCheck, AlertTriangle,
} from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { API_ENDPOINTS } from "@/lib/api";
import { FileGlyph } from "@/components/SharePreview";
import { Skeleton } from "@/components/ui/Skeleton";
import { formatSize } from "@/lib/share";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { cn } from "@/lib/utils";

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000";

const CATEGORY: Record<string, { label: string; color: string }> = {
    images: { label: "Imágenes", color: "bg-sky-500" },
    videos: { label: "Vídeos", color: "bg-violet-500" },
    audio: { label: "Audio", color: "bg-pink-500" },
    documents: { label: "Documentos", color: "bg-emerald-500" },
    archives: { label: "Comprimidos", color: "bg-amber-500" },
    other: { label: "Otros", color: "bg-zinc-400" },
};

const rel = (iso: string) => {
    const d = (Date.now() - new Date(iso).getTime()) / 1000;
    const rtf = new Intl.RelativeTimeFormat("es", { numeric: "auto" });
    if (d < 60) return "ahora";
    if (d < 3600) return rtf.format(-Math.round(d / 60), "minute");
    if (d < 86400) return rtf.format(-Math.round(d / 3600), "hour");
    return rtf.format(-Math.round(d / 86400), "day");
};
const duration = (s: number) => {
    const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
    return d ? `${d} d ${h} h` : h ? `${h} h ${m} min` : `${m} min`;
};

function Card({ title, icon: Icon, action, children, className }: { title: string; icon?: any; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
    return (
        <section className={cn("rounded-xl border border-border bg-background p-5", className)}>
            <header className="flex items-center justify-between mb-4">
                <h2 className="text-[13px] font-medium text-muted-foreground flex items-center gap-2">{Icon && <Icon className="w-4 h-4" />}{title}</h2>
                {action}
            </header>
            {children}
        </section>
    );
}

function Meter({ value, tone }: { value: number; tone?: "warn" | "crit" }) {
    return (
        <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
            <motion.div initial={{ width: 0 }} animate={{ width: `${Math.min(100, Math.max(0, value))}%` }} transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
                className={cn("h-full rounded-full", tone === "crit" ? "bg-red-500" : tone === "warn" ? "bg-amber-500" : "bg-foreground")} />
        </div>
    );
}

function Sparkline({ points }: { points: number[] }) {
    if (points.length < 2) return <div className="h-12 flex items-center text-xs text-muted-foreground">Sin subidas en los últimos 30 días</div>;
    const max = Math.max(...points, 1);
    const w = 240, h = 48;
    const xy = points.map((v, i) => [(i / (points.length - 1)) * w, h - (v / max) * (h - 4) - 2]);
    const line = xy.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
    return (
        <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-12" preserveAspectRatio="none" aria-hidden>
            <path d={`${line} L${w},${h} L0,${h} Z`} className="fill-foreground/[0.06]" />
            <path d={line} className="stroke-foreground" fill="none" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
        </svg>
    );
}

export default function HomePage() {
    useDocumentTitle("Inicio");
    const { user } = useAuth();
    const [data, setData] = useState<any>(null);
    const [events, setEvents] = useState<any[]>([]);
    const [error, setError] = useState(false);
    const can = (p: string) => !!user?.isAdmin || !!user?.permissions?.includes(p);

    useEffect(() => {
        let alive = true;
        const load = () => axios.get(`${API}/api/system/overview`, { withCredentials: true })
            .then(r => alive && (setData(r.data), setError(false)))
            .catch(() => alive && setError(true));
        load();
        const t = setInterval(load, 30_000);
        if (can("view_calendar")) {
            const now = new Date();
            axios.get(API_ENDPOINTS.CALENDAR.BASE, { params: { month: now.getMonth() + 1, year: now.getFullYear() }, withCredentials: true })
                .then(r => {
                    const list = (Array.isArray(r.data) ? r.data : r.data?.events || []).filter((e: any) => new Date(e.endDate || e.startDate) >= now);
                    alive && setEvents(list.sort((a: any, b: any) => +new Date(a.startDate) - +new Date(b.startDate)).slice(0, 5));
                }).catch(() => {});
        }
        return () => { alive = false; clearInterval(t); };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [user?.id]);

    const greeting = useMemo(() => {
        const h = new Date().getHours();
        return h < 6 ? "Buenas noches" : h < 13 ? "Buenos días" : h < 20 ? "Buenas tardes" : "Buenas noches";
    }, []);

    const growth = useMemo(() => {
        if (!data?.storage?.growth) return [];
        // cumulative bytes over the last 30 days, one point per day
        const byDay = new Map<string, number>(data.storage.growth.map((g: any) => [new Date(g.day).toDateString(), Number(g.bytes)]));
        let acc = 0;
        return Array.from({ length: 30 }, (_, i) => {
            const d = new Date(); d.setDate(d.getDate() - 29 + i);
            acc += byDay.get(d.toDateString()) || 0;
            return acc;
        });
    }, [data]);

    const used = Number(data?.storage?.used || 0);
    const limit = data?.storage?.limit ? Number(data.storage.limit) : null;
    const pct = limit ? (used / limit) * 100 : 0;
    const infra = data?.infrastructure;

    const actions = [
        can("upload_files") && { href: "/dashboard/files?action=upload", label: "Subir archivos", icon: Upload },
        (can("create_folders") || can("upload_files")) && { href: "/dashboard/files?action=new-folder", label: "Nueva carpeta", icon: FolderPlus },
        can("create_documents") && { href: "/dashboard/documents", label: "Nuevo documento", icon: FileText },
        can("manage_backups") && { href: "/dashboard/settings/backups", label: "Copias de seguridad", icon: DatabaseBackup },
    ].filter(Boolean) as { href: string; label: string; icon: any }[];

    return (
        <div className="space-y-6">
            <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                <div>
                    <p className="text-sm text-muted-foreground">{new Date().toLocaleDateString("es", { weekday: "long", day: "numeric", month: "long" })}</p>
                    <h1 className="text-2xl font-semibold tracking-tight text-foreground mt-0.5">{greeting}, {user?.displayName || user?.username}</h1>
                </div>
                <button onClick={() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true }))}
                    className="inline-flex items-center gap-2 h-9 px-3 rounded-lg border border-border text-sm text-muted-foreground hover:text-foreground hover:border-foreground/20 w-full sm:w-72">
                    <Search className="w-4 h-4" /> <span className="flex-1 text-left">Buscar en tu nube</span> <kbd className="kbd">Ctrl K</kbd>
                </button>
            </header>

            {actions.length > 0 && (
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                    {actions.map(a => (
                        <Link key={a.href} href={a.href} className="group flex items-center gap-3 rounded-xl border border-border bg-background px-4 h-14 hover:border-foreground/20 hover:shadow-sm transition-[border-color,box-shadow]">
                            <span className="w-8 h-8 rounded-lg bg-muted flex items-center justify-center"><a.icon className="w-4 h-4" /></span>
                            <span className="text-sm font-medium">{a.label}</span>
                            <ArrowRight className="w-4 h-4 ml-auto text-muted-foreground opacity-0 -translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 transition" />
                        </Link>
                    ))}
                </div>
            )}

            {error && !data && (
                <div className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-sm text-amber-700 dark:text-amber-400">
                    <AlertTriangle className="w-4 h-4" /> No se pudo cargar el resumen. Se reintentará automáticamente.
                </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                {/* Storage */}
                <Card title="Almacenamiento" icon={HardDrive} className="lg:col-span-2"
                    action={<Link href="/dashboard/files" className="text-xs text-muted-foreground hover:text-foreground">Abrir Drive</Link>}>
                    {!data ? <Skeleton className="h-32 w-full" /> : (
                        <div className="grid sm:grid-cols-2 gap-6">
                            <div>
                                <p className="text-3xl font-semibold tracking-tight tabular-nums">{formatSize(used)}</p>
                                <p className="text-sm text-muted-foreground mt-0.5">{limit ? `de ${formatSize(limit)} · ${formatSize(Math.max(0, limit - used))} libres` : "sin límite"}</p>
                                {limit && <div className="mt-4"><Meter value={pct} tone={pct > 90 ? "crit" : pct > 75 ? "warn" : undefined} /></div>}
                                <div className="mt-5">
                                    <p className="text-[11px] text-muted-foreground mb-1">Subido en los últimos 30 días</p>
                                    <Sparkline points={growth} />
                                </div>
                            </div>
                            <div className="space-y-2.5">
                                {data.storage.byCategory.length === 0 && <p className="text-sm text-muted-foreground">Aún no hay archivos.</p>}
                                {data.storage.byCategory.map((c: any) => {
                                    const meta = CATEGORY[c.category] || CATEGORY.other;
                                    const share = used ? (Number(c.bytes) / used) * 100 : 0;
                                    return (
                                        <div key={c.category}>
                                            <div className="flex items-center justify-between text-[13px]">
                                                <span className="flex items-center gap-2"><span className={cn("w-2 h-2 rounded-full", meta.color)} />{meta.label}</span>
                                                <span className="text-muted-foreground tabular-nums">{formatSize(c.bytes)} · {c.files}</span>
                                            </div>
                                            <div className="mt-1 h-1 rounded-full bg-muted overflow-hidden"><div className={cn("h-full rounded-full", meta.color)} style={{ width: `${share}%` }} /></div>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    )}
                </Card>

                {/* Infrastructure (admins) or upcoming events */}
                {infra ? (
                    <Card title="Servidor" icon={Server} action={<span className="text-xs text-muted-foreground">{infra.host.hostname}</span>}>
                        <div className="space-y-4">
                            <div>
                                <div className="flex justify-between text-[13px] mb-1.5"><span className="flex items-center gap-1.5"><Cpu className="w-3.5 h-3.5 text-muted-foreground" />Carga (1 min)</span>
                                    <span className="tabular-nums text-muted-foreground">{infra.host.load[0].toFixed(2)} / {infra.host.cpus} CPU</span></div>
                                <Meter value={(infra.host.load[0] / infra.host.cpus) * 100} tone={infra.host.load[0] / infra.host.cpus > 0.9 ? "crit" : infra.host.load[0] / infra.host.cpus > 0.7 ? "warn" : undefined} />
                            </div>
                            <div>
                                <div className="flex justify-between text-[13px] mb-1.5"><span className="flex items-center gap-1.5"><MemoryStick className="w-3.5 h-3.5 text-muted-foreground" />Memoria</span>
                                    <span className="tabular-nums text-muted-foreground">{formatSize(infra.host.memory.used)} / {formatSize(infra.host.memory.total)}</span></div>
                                <Meter value={(infra.host.memory.used / infra.host.memory.total) * 100} />
                            </div>
                            {infra.disks.map((d: any) => (
                                <div key={d.path}>
                                    <div className="flex justify-between text-[13px] mb-1.5"><span className="flex items-center gap-1.5"><HardDrive className="w-3.5 h-3.5 text-muted-foreground" />{d.path === "/backups" ? "Disco de backups" : "Volumen de datos"}</span>
                                        <span className="tabular-nums text-muted-foreground">{formatSize(d.free)} libres</span></div>
                                    <Meter value={(d.used / d.total) * 100} tone={d.used / d.total > 0.9 ? "crit" : d.used / d.total > 0.8 ? "warn" : undefined} />
                                </div>
                            ))}
                            <p className="text-xs text-muted-foreground">Encendido desde hace {duration(infra.host.uptimeSeconds)}</p>
                            <ul className="pt-1 border-t border-border space-y-1.5">
                                {infra.services.map((s: any) => (
                                    <li key={s.name} className="flex items-center justify-between text-[13px] pt-1.5">
                                        <span className="flex items-center gap-2">
                                            <span className={cn("w-1.5 h-1.5 rounded-full", s.ok ? "bg-emerald-500" : "bg-red-500")} />{s.name}
                                        </span>
                                        <span className={cn("text-xs tabular-nums", s.ok ? "text-muted-foreground" : "text-red-600")}>{s.ok ? (s.ms ? `${s.ms} ms` : "OK") : s.detail || "caído"}</span>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    </Card>
                ) : (
                    <Card title="Próximos eventos" icon={CalendarIcon} action={<Link href="/dashboard/calendar" className="text-xs text-muted-foreground hover:text-foreground">Calendario</Link>}>
                        <EventsList events={events} />
                    </Card>
                )}

                {/* Recent files */}
                <Card title="Archivos recientes" icon={Clock} className="lg:col-span-2"
                    action={<Link href="/dashboard/files?view=recent" className="text-xs text-muted-foreground hover:text-foreground">Ver todos</Link>}>
                    {!data ? <Skeleton className="h-40 w-full" /> : data.recentFiles.length === 0 ? (
                        <p className="text-sm text-muted-foreground">Sube tu primer archivo para verlo aquí.</p>
                    ) : (
                        <ul className="divide-y divide-border/70 -my-2">
                            {data.recentFiles.map((f: any) => (
                                <li key={f.id}>
                                    <Link href={`/dashboard/files?${f.folderId ? `folder=${f.folderId}&` : ""}preview=${f.id}`} className="flex items-center gap-3 py-2.5 hover:opacity-80">
                                        <span className="w-8 h-8 rounded-lg bg-muted/70 flex items-center justify-center shrink-0"><FileGlyph mime={f.mimeType} name={f.originalName} className="w-4 h-4" /></span>
                                        <span className="text-sm truncate flex-1">{f.originalName}</span>
                                        <span className="text-xs text-muted-foreground tabular-nums hidden sm:inline">{formatSize(f.size)}</span>
                                        <span className="text-xs text-muted-foreground w-20 text-right">{rel(f.createdAt)}</span>
                                    </Link>
                                </li>
                            ))}
                        </ul>
                    )}
                </Card>

                {/* Backups (admins) or documents */}
                {infra ? (
                    <Card title="Copias de seguridad" icon={DatabaseBackup} action={<Link href="/dashboard/settings/backups" className="text-xs text-muted-foreground hover:text-foreground">Gestionar</Link>}>
                        {infra.backups.last ? (
                            <div className="space-y-3">
                                <p className="flex items-center gap-2 text-sm"><CheckCircle2 className="w-4 h-4 text-emerald-600" /> Última copia {rel(infra.backups.last.startedAt)}</p>
                                <p className="flex items-center gap-2 text-sm text-muted-foreground">
                                    <ShieldCheck className="w-4 h-4" />
                                    {infra.backups.last.restoreTestedAt
                                        ? (infra.backups.last.restoreTestOk ? `Restauración probada ${rel(infra.backups.last.restoreTestedAt)}` : "La última prueba de restauración falló")
                                        : "Restauración aún sin probar"}
                                </p>
                            </div>
                        ) : (
                            <p className="flex items-start gap-2 text-sm text-amber-700 dark:text-amber-400"><AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />No hay ninguna copia de seguridad. Configura una para no perder datos.</p>
                        )}
                        {infra.backups.lastFailure && (
                            <p className="mt-3 flex items-start gap-2 text-sm text-red-600"><XCircle className="w-4 h-4 mt-0.5 shrink-0" />Falló {rel(infra.backups.lastFailure.startedAt)}: {infra.backups.lastFailure.error}</p>
                        )}
                    </Card>
                ) : (
                    <Card title="Documentos recientes" icon={FileText}>
                        <DocsList docs={data?.recentDocuments || []} />
                    </Card>
                )}

                {infra && (
                    <Card title="Próximos eventos" icon={CalendarIcon} action={<Link href="/dashboard/calendar" className="text-xs text-muted-foreground hover:text-foreground">Calendario</Link>}>
                        <EventsList events={events} />
                    </Card>
                )}
                {infra && (
                    <Card title="Documentos recientes" icon={FileText}>
                        <DocsList docs={data?.recentDocuments || []} />
                    </Card>
                )}

                <Card title="Actividad" icon={ActivityIcon} className={infra ? "" : "lg:col-span-3"}
                    action={can("view_activity") ? <Link href="/dashboard/activity" className="text-xs text-muted-foreground hover:text-foreground">Ver registro</Link> : undefined}>
                    {!data ? <Skeleton className="h-32 w-full" /> : data.activity.length === 0 ? <p className="text-sm text-muted-foreground">Sin actividad todavía.</p> : (
                        <ul className="space-y-2.5">
                            {data.activity.slice(0, 6).map((a: any) => (
                                <li key={a.id} className="flex items-center gap-2 text-[13px]">
                                    <span className="w-1.5 h-1.5 rounded-full bg-muted-foreground/40 shrink-0" />
                                    <span className="truncate flex-1"><span className="text-muted-foreground">{a.action}</span> {a.resourceName}</span>
                                    <span className="text-xs text-muted-foreground shrink-0">{rel(a.createdAt)}</span>
                                </li>
                            ))}
                        </ul>
                    )}
                </Card>
            </div>
        </div>
    );
}

function EventsList({ events }: { events: any[] }) {
    if (!events.length) return <p className="text-sm text-muted-foreground">Nada programado próximamente.</p>;
    return (
        <ul className="space-y-3">
            {events.map(e => (
                <li key={e.id} className="flex items-start gap-3">
                    <div className="w-10 text-center shrink-0">
                        <p className="text-[10px] uppercase text-muted-foreground">{new Date(e.startDate).toLocaleDateString("es", { month: "short" })}</p>
                        <p className="text-base font-semibold leading-tight">{new Date(e.startDate).getDate()}</p>
                    </div>
                    <div className="min-w-0">
                        <p className="text-sm truncate">{e.title}</p>
                        <p className="text-xs text-muted-foreground">{e.allDay ? "Todo el día" : new Date(e.startDate).toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" })}</p>
                    </div>
                </li>
            ))}
        </ul>
    );
}

function DocsList({ docs }: { docs: any[] }) {
    if (!docs.length) return <p className="text-sm text-muted-foreground">Sin documentos recientes.</p>;
    return (
        <ul className="space-y-2">
            {docs.map(d => (
                <li key={d.id}>
                    <Link href={`/dashboard/documents/${d.id}`} className="flex items-center gap-2.5 text-sm hover:opacity-80">
                        <FileText className="w-4 h-4 text-muted-foreground shrink-0" />
                        <span className="truncate flex-1">{d.title || "Sin título"}</span>
                        <span className="text-xs text-muted-foreground">{rel(d.updatedAt)}</span>
                    </Link>
                </li>
            ))}
        </ul>
    );
}
