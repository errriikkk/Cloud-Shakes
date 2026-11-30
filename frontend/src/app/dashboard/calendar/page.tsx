"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import axios from "axios";
import {
    addDays, addMinutes, addMonths, addWeeks, differenceInMinutes, endOfDay, endOfMonth, endOfWeek, format, isSameDay,
    isSameMonth, isToday, parseISO, startOfDay, startOfMonth, startOfWeek, subMonths,
} from "date-fns";
import { es } from "date-fns/locale";
import {
    ChevronLeft, ChevronRight, Plus, Search, X, Clock, AlignLeft, User as UserIcon, Bell, Pencil, Trash2, Copy,
    CalendarDays, CalendarPlus, CalendarRange, Pin, BellRing,
} from "lucide-react";
import { API_ENDPOINTS } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { usePermission } from "@/hooks/usePermission";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useNotifications } from "@/hooks/useNotifications";
import { PermissionGuard } from "@/components/PermissionGuard";
import { EventModal } from "@/components/EventModal";
import { ConfirmModal } from "@/components/ConfirmModal";
import { useContextMenu } from "@/components/ui/ContextMenu";
import { cn } from "@/lib/utils";

type View = "day" | "week" | "month" | "agenda";
interface Ev {
    id: string; title: string; description?: string | null; startDate: string; endDate: string | null; allDay: boolean; pinned: boolean;
    color: string; reminderMinutes?: number | null; owner?: { id: string; username: string; displayName: string };
}

const COLORS: Record<string, string> = {
    primary: "#6366f1", purple: "#8b5cf6", violet: "#8b5cf6", blue: "#3b82f6", green: "#10b981", emerald: "#10b981",
    yellow: "#f59e0b", amber: "#f59e0b", orange: "#f97316", red: "#ef4444", rose: "#f43f5e", pink: "#ec4899", teal: "#14b8a6",
};
const colorOf = (c: string) => COLORS[c] || COLORS.primary;
const HOUR = 48; // px per hour in the time grid
const WEEKDAYS = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const startOf = (e: Ev) => parseISO(e.startDate);
const endOf = (e: Ev) => (e.endDate ? parseISO(e.endDate) : e.allDay ? endOfDay(parseISO(e.startDate)) : addMinutes(parseISO(e.startDate), 60));
const timeLabel = (e: Ev) => (e.allDay ? "Todo el día" : `${format(startOf(e), "HH:mm")} – ${format(endOf(e), "HH:mm")}`);
const onDay = (e: Ev, d: Date) => startOf(e) <= endOfDay(d) && endOf(e) >= startOfDay(d);

/** Side-by-side columns for overlapping timed events. */
function layoutDay(list: Ev[], day: Date) {
    const items = list.filter(e => !e.allDay).map(e => {
        const s = Math.max(0, differenceInMinutes(startOf(e), startOfDay(day)));
        const en = Math.min(24 * 60, differenceInMinutes(endOf(e), startOfDay(day)));
        return { e, s, en: Math.max(en, s + 20), col: 0, cols: 1 };
    }).sort((a, b) => a.s - b.s || b.en - a.en);
    let group: typeof items = [];
    let groupEnd = -1;
    const flush = () => { const n = Math.max(...group.map(g => g.col)) + 1; group.forEach(g => (g.cols = n)); group = []; };
    for (const it of items) {
        if (it.s >= groupEnd && group.length) flush();
        const used = new Set(group.filter(g => g.en > it.s).map(g => g.col));
        let c = 0; while (used.has(c)) c++;
        it.col = c; group.push(it); groupEnd = Math.max(groupEnd, it.en);
    }
    if (group.length) flush();
    return items;
}

export default function CalendarPage() {
    const { user } = useAuth();
    const { canCreateEvents, canEditEvents, canDeleteEvents } = usePermission();
    const { isSupported, permission, requestPermission } = useNotifications();
    const [view, setView] = useState<View>("month");
    const [cursor, setCursor] = useState(new Date());
    const [mini, setMini] = useState(new Date());
    const [events, setEvents] = useState<Ev[]>([]);
    const [loading, setLoading] = useState(true);
    const [q, setQ] = useState("");
    const [show, setShow] = useState({ mine: true, others: true });
    const [hidden, setHidden] = useState<Set<string>>(new Set());
    const [modal, setModal] = useState<{ open: boolean; event: Ev | null; date: Date | null }>({ open: false, event: null, date: null });
    const [peek, setPeek] = useState<{ ev: Ev; x: number; y: number } | null>(null);
    const [deleting, setDeleting] = useState<Ev | null>(null);
    const [more, setMore] = useState<{ day: Date; x: number; y: number } | null>(null);
    const [drag, setDrag] = useState<string | null>(null);
    const [now, setNow] = useState(new Date());
    const gridRef = useRef<HTMLDivElement>(null);
    const menu = useContextMenu();

    useEffect(() => { const v = localStorage.getItem("cal:view") as View | null; if (v && ["day", "week", "month", "agenda"].includes(v)) setView(v); }, []);
    useEffect(() => { localStorage.setItem("cal:view", view); }, [view]);
    useEffect(() => { const t = setInterval(() => setNow(new Date()), 60000); return () => clearInterval(t); }, []);

    // The API returns one month at a time: load the visible range (+ neighbours)
    const load = useCallback(async () => {
        const months = [subMonths(cursor, 1), cursor, addMonths(cursor, 1)];
        try {
            const res = await Promise.all(months.map(m => axios.get(API_ENDPOINTS.CALENDAR.BASE, { params: { month: m.getMonth() + 1, year: m.getFullYear() }, withCredentials: true })));
            const map = new Map<string, Ev>();
            res.forEach(r => (Array.isArray(r.data) ? r.data : []).forEach((e: Ev) => map.set(e.id, e)));
            setEvents([...map.values()]);
        } catch { /* keep */ } finally { setLoading(false); }
    }, [cursor]);
    useEffect(() => { load(); }, [load]);

    const visible = useMemo(() => {
        const s = q.trim().toLowerCase();
        return events.filter(e => {
            const mine = !e.owner || e.owner.id === user?.id;
            if (mine && !show.mine) return false;
            if (!mine && !show.others) return false;
            if (hidden.has(colorOf(e.color))) return false;
            return !s || `${e.title} ${e.description || ""}`.toLowerCase().includes(s);
        }).sort((a, b) => startOf(a).getTime() - startOf(b).getTime());
    }, [events, q, show, hidden, user]);
    const dayEvents = useCallback((d: Date) => visible.filter(e => onDay(e, d)), [visible]);

    const title = useMemo(() => {
        if (view === "month" || view === "agenda") return cap(format(cursor, "MMMM yyyy", { locale: es }));
        if (view === "week") { const a = startOfWeek(cursor, { weekStartsOn: 1 }), b = addDays(a, 6); return `${format(a, "d MMM", { locale: es })} – ${format(b, "d MMM yyyy", { locale: es })}`; }
        return cap(format(cursor, "EEEE, d 'de' MMMM yyyy", { locale: es }));
    }, [cursor, view]);
    useDocumentTitle(`${title} · Calendario`);

    const step = (dir: 1 | -1) => setCursor(c => (view === "month" || view === "agenda" ? addMonths(c, dir) : view === "week" ? addWeeks(c, dir) : addDays(c, dir)));
    const create = (date: Date) => { if (canCreateEvents()) setModal({ open: true, event: null, date }); };
    const edit = (ev: Ev) => { setPeek(null); if (canEditEvents()) setModal({ open: true, event: ev, date: null }); };
    const save = async (data: any) => {
        try {
            if (modal.event) { const r = await axios.put(API_ENDPOINTS.CALENDAR.DETAIL(modal.event.id), data, { withCredentials: true }); setEvents(p => p.map(e => (e.id === modal.event!.id ? r.data : e))); }
            else { const r = await axios.post(API_ENDPOINTS.CALENDAR.BASE, data, { withCredentials: true }); setEvents(p => [...p, r.data]); }
            setModal({ open: false, event: null, date: null });
        } catch { /* EventModal shows its own state */ }
    };
    const remove = async () => {
        if (!deleting) return;
        await axios.delete(API_ENDPOINTS.CALENDAR.DETAIL(deleting.id), { withCredentials: true }).catch(() => {});
        setEvents(p => p.filter(e => e.id !== deleting.id)); setDeleting(null); setPeek(null); setModal({ open: false, event: null, date: null });
    };
    const duplicate = async (ev: Ev) => {
        const { id, owner, ...rest } = ev as any;
        const r = await axios.post(API_ENDPOINTS.CALENDAR.BASE, { title: `${ev.title} (copia)`, description: ev.description || undefined, startDate: ev.startDate, endDate: ev.endDate, allDay: ev.allDay, color: ev.color, reminderMinutes: ev.reminderMinutes ?? null }, { withCredentials: true }).catch(() => null);
        if (r) setEvents(p => [...p, r.data]);
        void id; void owner; void rest;
    };
    /** Moves an event keeping its duration (day change keeps the time; timed drops set the time). */
    const reschedule = async (ev: Ev, newStart: Date) => {
        const dur = endOf(ev).getTime() - startOf(ev).getTime();
        const body = { startDate: newStart.toISOString(), endDate: ev.endDate ? new Date(newStart.getTime() + dur).toISOString() : null };
        setEvents(p => p.map(e => (e.id === ev.id ? { ...e, ...body } : e)));
        try { const r = await axios.put(API_ENDPOINTS.CALENDAR.DETAIL(ev.id), body, { withCredentials: true }); setEvents(p => p.map(e => (e.id === ev.id ? r.data : e))); }
        catch { load(); }
    };
    const evMenu = (e: React.MouseEvent, ev: Ev) => menu.open(e, [
        { label: "Ver detalles", icon: CalendarDays, onSelect: () => setPeek({ ev, x: e.clientX, y: e.clientY }) },
        { label: "Editar", icon: Pencil, onSelect: () => edit(ev), disabled: !canEditEvents() },
        { label: "Duplicar", icon: Copy, onSelect: () => duplicate(ev), disabled: !canCreateEvents() },
        { label: "Ir al día", icon: CalendarRange, onSelect: () => { setCursor(startOf(ev)); setView("day"); } },
        { type: "separator" },
        { label: "Eliminar", icon: Trash2, danger: true, onSelect: () => setDeleting(ev), disabled: !canDeleteEvents() },
    ], ev.title);
    const dayMenu = (e: React.MouseEvent, d: Date) => menu.open(e, [
        { label: "Nuevo evento", icon: CalendarPlus, onSelect: () => create(d), disabled: !canCreateEvents() },
        { label: "Ver día", icon: CalendarDays, onSelect: () => { setCursor(d); setView("day"); } },
        { label: "Ver semana", icon: CalendarRange, onSelect: () => { setCursor(d); setView("week"); } },
    ], cap(format(d, "EEEE d 'de' MMMM", { locale: es })));

    // Scroll the time grid to the working day
    useEffect(() => { if ((view === "week" || view === "day") && gridRef.current) gridRef.current.scrollTop = 7.5 * HOUR; }, [view]);

    // Keyboard: T today, D/W/M/A views, arrows navigate, N new
    useEffect(() => {
        const k = (e: KeyboardEvent) => {
            const t = (e.target as HTMLElement)?.tagName;
            if (t === "INPUT" || t === "TEXTAREA" || e.ctrlKey || e.metaKey || modal.open) return;
            const key = e.key.toLowerCase();
            if (key === "t") setCursor(new Date());
            else if (key === "d") setView("day"); else if (key === "w" || key === "s") setView("week"); else if (key === "m") setView("month"); else if (key === "a") setView("agenda");
            else if (key === "arrowleft") step(-1); else if (key === "arrowright") step(1);
            else if (key === "n") create(cursor);
            else if (key === "escape") { setPeek(null); setMore(null); }
        };
        window.addEventListener("keydown", k);
        return () => window.removeEventListener("keydown", k);
    });

    const chip = (ev: Ev, compact = false) => (
        <button key={ev.id} draggable={canEditEvents()} onDragStart={e => { e.dataTransfer.setData("text/event-id", ev.id); setDrag(ev.id); }} onDragEnd={() => setDrag(null)}
            onClick={e => { e.stopPropagation(); setPeek({ ev, x: e.clientX, y: e.clientY }); }} onContextMenu={e => evMenu(e, ev)}
            className={cn("w-full flex items-center gap-1.5 rounded-md px-1.5 text-left text-[12px] leading-5 truncate hover:brightness-95", drag === ev.id && "opacity-40", ev.allDay ? "text-white font-medium" : "text-foreground hover:bg-muted")}
            style={ev.allDay ? { background: colorOf(ev.color) } : undefined} title={`${ev.title} · ${timeLabel(ev)}`}>
            {!ev.allDay && <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: colorOf(ev.color) }} />}
            {!ev.allDay && !compact && <span className="text-muted-foreground tabular-nums shrink-0">{format(startOf(ev), "HH:mm")}</span>}
            <span className="truncate">{ev.title}</span>
        </button>
    );

    // ------------------------------------------------------------------ views
    const monthView = () => {
        const start = startOfWeek(startOfMonth(cursor), { weekStartsOn: 1 });
        const days = Array.from({ length: 42 }, (_, i) => addDays(start, i));
        const weeks = days[35] > endOfWeek(endOfMonth(cursor), { weekStartsOn: 1 }) ? 5 : 6;
        return (
            <div className="flex-1 flex flex-col min-h-0">
                <div className="grid grid-cols-7 border-b border-border">{WEEKDAYS.map(d => <div key={d} className="py-2 text-center text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{d}</div>)}</div>
                <div className="flex-1 grid grid-cols-7 min-h-0" style={{ gridTemplateRows: `repeat(${weeks}, minmax(0, 1fr))` }}>
                    {days.slice(0, weeks * 7).map(d => {
                        const list = dayEvents(d);
                        const inMonth = isSameMonth(d, cursor);
                        const max = 3;
                        return (
                            <div key={d.toISOString()} onDoubleClick={() => create(d)} onContextMenu={e => dayMenu(e, d)}
                                onClick={() => { if (window.matchMedia("(max-width: 639px)").matches) { setCursor(d); setView("day"); } }}
                                onDragOver={e => { if (e.dataTransfer.types.includes("text/event-id")) e.preventDefault(); }}
                                onDrop={e => { const id = e.dataTransfer.getData("text/event-id"); const ev = events.find(x => x.id === id); if (ev) { const s = startOf(ev); const n = new Date(d); n.setHours(s.getHours(), s.getMinutes(), 0, 0); reschedule(ev, n); } }}
                                className={cn("min-h-[5.5rem] border-b border-r border-border/70 p-1 flex flex-col gap-0.5 overflow-hidden", !inMonth && "bg-muted/30")}>
                                <button onClick={e => { e.stopPropagation(); setCursor(d); setView("day"); }}
                                    className={cn("self-start ml-0.5 mb-0.5 h-6 min-w-6 px-1 rounded-full text-[12px] font-medium tabular-nums",
                                        isToday(d) ? "bg-primary text-primary-foreground" : inMonth ? "text-foreground hover:bg-muted" : "text-muted-foreground/60 hover:bg-muted")}>
                                    {format(d, "d")}
                                </button>
                                <div className="hidden sm:flex flex-col gap-0.5">
                                    {list.slice(0, max).map(ev => chip(ev))}
                                    {list.length > max && <button onClick={e => { e.stopPropagation(); setMore({ day: d, x: e.clientX, y: e.clientY }); }} className="text-left px-1.5 text-[11px] font-medium text-muted-foreground hover:text-foreground">{list.length - max} más</button>}
                                </div>
                                <div className="flex sm:hidden flex-wrap gap-0.5 px-1">{list.slice(0, 4).map(ev => <span key={ev.id} className="w-1.5 h-1.5 rounded-full" style={{ background: colorOf(ev.color) }} />)}</div>
                            </div>
                        );
                    })}
                </div>
            </div>
        );
    };

    const timeGrid = (days: Date[]) => (
        <div className="flex-1 flex flex-col min-h-0">
            <div className="grid border-b border-border" style={{ gridTemplateColumns: `3.5rem repeat(${days.length}, minmax(0,1fr))` }}>
                <div />
                {days.map(d => (
                    <button key={d.toISOString()} onClick={() => { setCursor(d); setView("day"); }} className="py-2 flex flex-col items-center gap-0.5 hover:bg-muted/40">
                        <span className="text-[11px] uppercase tracking-wide text-muted-foreground">{format(d, "EEE", { locale: es })}</span>
                        <span className={cn("w-9 h-9 rounded-full flex items-center justify-center text-lg font-medium tabular-nums", isToday(d) ? "bg-primary text-primary-foreground" : "")}>{format(d, "d")}</span>
                    </button>
                ))}
            </div>
            {/* all-day row */}
            <div className="grid border-b border-border" style={{ gridTemplateColumns: `3.5rem repeat(${days.length}, minmax(0,1fr))` }}>
                <div className="text-[10px] text-muted-foreground text-right pr-2 pt-1.5">todo el día</div>
                {days.map(d => <div key={d.toISOString()} className="min-h-[1.75rem] border-l border-border/70 p-0.5 space-y-0.5" onDoubleClick={() => create(d)}>{dayEvents(d).filter(e => e.allDay).map(ev => chip(ev, true))}</div>)}
            </div>
            <div ref={gridRef} className="flex-1 overflow-y-auto relative">
                <div className="grid relative" style={{ gridTemplateColumns: `3.5rem repeat(${days.length}, minmax(0,1fr))`, height: 24 * HOUR }}>
                    <div className="relative">{Array.from({ length: 24 }, (_, h) => <div key={h} className="absolute right-2 -translate-y-1/2 text-[10px] text-muted-foreground tabular-nums" style={{ top: h * HOUR }}>{h === 0 ? "" : `${String(h).padStart(2, "0")}:00`}</div>)}</div>
                    {days.map(d => {
                        const laid = layoutDay(dayEvents(d), d);
                        return (
                            <div key={d.toISOString()} className="relative border-l border-border/70"
                                onDoubleClick={e => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); const mins = Math.floor(((e.clientY - r.top) / HOUR) * 4) * 15; create(addMinutes(startOfDay(d), mins)); }}
                                onContextMenu={e => dayMenu(e, d)}
                                onDragOver={e => { if (e.dataTransfer.types.includes("text/event-id")) e.preventDefault(); }}
                                onDrop={e => { const id = e.dataTransfer.getData("text/event-id"); const ev = events.find(x => x.id === id); if (!ev) return; const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); const mins = Math.max(0, Math.round(((e.clientY - r.top) / HOUR) * 4) * 15); reschedule(ev, addMinutes(startOfDay(d), mins)); }}>
                                {Array.from({ length: 24 }, (_, h) => <div key={h} className="absolute inset-x-0 border-t border-border/50" style={{ top: h * HOUR }} />)}
                                {Array.from({ length: 24 }, (_, h) => <div key={`h${h}`} className="absolute inset-x-0 border-t border-dashed border-border/25" style={{ top: h * HOUR + HOUR / 2 }} />)}
                                {laid.map(({ e: ev, s, en, col, cols }) => (
                                    <button key={ev.id} draggable={canEditEvents()} onDragStart={x => { x.dataTransfer.setData("text/event-id", ev.id); setDrag(ev.id); }} onDragEnd={() => setDrag(null)}
                                        onClick={x => { x.stopPropagation(); setPeek({ ev, x: x.clientX, y: x.clientY }); }} onContextMenu={x => evMenu(x, ev)}
                                        className={cn("absolute rounded-md px-1.5 py-1 text-left overflow-hidden text-[12px] leading-tight border-l-[3px] hover:z-10 hover:shadow-md transition-shadow", drag === ev.id && "opacity-40")}
                                        style={{ top: (s / 60) * HOUR + 1, height: Math.max(20, ((en - s) / 60) * HOUR - 2), left: `calc(${(col / cols) * 100}% + 2px)`, width: `calc(${100 / cols}% - 4px)`,
                                            background: `color-mix(in oklab, ${colorOf(ev.color)} 16%, var(--background))`, borderLeftColor: colorOf(ev.color) }}>
                                        <span className="block font-medium truncate">{ev.title}</span>
                                        {en - s >= 45 && <span className="block text-[11px] text-muted-foreground tabular-nums">{timeLabel(ev)}</span>}
                                    </button>
                                ))}
                                {isToday(d) && <div className="absolute inset-x-0 z-20 pointer-events-none" style={{ top: (differenceInMinutes(now, startOfDay(now)) / 60) * HOUR }}>
                                    <div className="relative h-0.5 bg-red-500"><span className="absolute -left-1 -top-[3px] w-2 h-2 rounded-full bg-red-500" /></div>
                                </div>}
                            </div>
                        );
                    })}
                </div>
            </div>
        </div>
    );

    const agendaView = () => {
        const start = startOfDay(view === "agenda" && isSameMonth(cursor, new Date()) ? new Date() : startOfMonth(cursor));
        const days = Array.from({ length: 60 }, (_, i) => addDays(start, i)).map(d => ({ d, list: dayEvents(d) })).filter(x => x.list.length);
        return (
            <div className="flex-1 overflow-y-auto px-2 sm:px-4 py-3">
                {days.length === 0 ? <div className="py-20 text-center text-sm text-muted-foreground">No hay eventos en los próximos 60 días{q ? " con esa búsqueda" : ""}.</div> : days.map(({ d, list }) => (
                    <div key={d.toISOString()} className="flex gap-4 py-3 border-b border-border/60 last:border-0">
                        <button onClick={() => { setCursor(d); setView("day"); }} className="w-16 shrink-0 text-left">
                            <span className={cn("block text-2xl font-semibold tabular-nums leading-none", isToday(d) && "text-primary")}>{format(d, "d")}</span>
                            <span className="block text-[11px] uppercase tracking-wide text-muted-foreground mt-1">{format(d, "EEE, MMM", { locale: es })}</span>
                        </button>
                        <div className="flex-1 min-w-0 space-y-1">
                            {list.map(ev => (
                                <button key={ev.id} onClick={e => setPeek({ ev, x: e.clientX, y: e.clientY })} onContextMenu={e => evMenu(e, ev)} className="w-full flex items-center gap-3 rounded-lg px-3 py-2 text-left hover:bg-muted/60">
                                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: colorOf(ev.color) }} />
                                    <span className="w-28 shrink-0 text-[13px] text-muted-foreground tabular-nums">{timeLabel(ev)}</span>
                                    <span className="flex-1 min-w-0 truncate text-sm font-medium">{ev.title}</span>
                                    {ev.owner && ev.owner.id !== user?.id && <span className="hidden sm:inline text-xs text-muted-foreground truncate max-w-[10rem]">{ev.owner.displayName}</span>}
                                </button>
                            ))}
                        </div>
                    </div>
                ))}
            </div>
        );
    };

    // ------------------------------------------------------------------ sidebar pieces
    const miniDays = useMemo(() => { const s = startOfWeek(startOfMonth(mini), { weekStartsOn: 1 }); return Array.from({ length: 42 }, (_, i) => addDays(s, i)); }, [mini]);
    const upcoming = useMemo(() => visible.filter(e => endOf(e) >= now).slice(0, 6), [visible, now]);
    const palette = useMemo(() => Array.from(new Set(events.map(e => colorOf(e.color)))), [events]);

    return (
        <PermissionGuard permission="view_calendar" redirectUrl="/dashboard/home">
            <div className="flex h-[calc(100dvh-7.5rem)] md:h-[calc(100dvh-5rem)] gap-4">
                {/* Sidebar */}
                <aside className="hidden lg:flex flex-col gap-5 w-64 shrink-0 overflow-y-auto pb-4">
                    <button onClick={() => create(new Date())} disabled={!canCreateEvents()} className="h-11 rounded-2xl bg-primary text-primary-foreground text-sm font-medium inline-flex items-center justify-center gap-2 shadow-sm hover:opacity-95 disabled:opacity-50">
                        <Plus className="w-4 h-4" />Nuevo evento
                    </button>
                    <div>
                        <div className="flex items-center justify-between mb-2 px-1">
                            <span className="text-sm font-medium">{cap(format(mini, "MMMM yyyy", { locale: es }))}</span>
                            <div className="flex">
                                <button onClick={() => setMini(m => subMonths(m, 1))} className="p-1 rounded-md hover:bg-muted" aria-label="Mes anterior"><ChevronLeft className="w-4 h-4" /></button>
                                <button onClick={() => setMini(m => addMonths(m, 1))} className="p-1 rounded-md hover:bg-muted" aria-label="Mes siguiente"><ChevronRight className="w-4 h-4" /></button>
                            </div>
                        </div>
                        <div className="grid grid-cols-7 text-center">
                            {["L", "M", "X", "J", "V", "S", "D"].map((d, i) => <span key={i} className="text-[10px] text-muted-foreground py-1">{d}</span>)}
                            {miniDays.map(d => {
                                const has = events.some(e => onDay(e, d));
                                const sel = isSameDay(d, cursor);
                                return (
                                    <button key={d.toISOString()} onClick={() => { setCursor(d); if (view === "month" && !isSameMonth(d, cursor)) setMini(d); }}
                                        className={cn("relative h-8 w-8 mx-auto rounded-full text-[12px] tabular-nums", sel ? "bg-primary text-primary-foreground" : isToday(d) ? "text-primary font-semibold hover:bg-muted" : isSameMonth(d, mini) ? "hover:bg-muted" : "text-muted-foreground/50 hover:bg-muted")}>
                                        {format(d, "d")}
                                        {has && !sel && <span className="absolute bottom-1 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-primary/70" />}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                    <div>
                        <p className="px-1 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Calendarios</p>
                        {([["mine", "Mis eventos", "#6366f1"], ["others", "Del equipo", "#14b8a6"]] as const).map(([k, label, c]) => (
                            <label key={k} className="flex items-center gap-2.5 h-8 px-1 rounded-md hover:bg-muted/60 cursor-pointer text-sm">
                                <input type="checkbox" checked={show[k]} onChange={e => setShow(s => ({ ...s, [k]: e.target.checked }))} className="w-4 h-4 rounded" style={{ accentColor: c }} />{label}
                            </label>
                        ))}
                        {palette.length > 1 && (
                            <div className="flex flex-wrap gap-1.5 mt-2 px-1">
                                {palette.map(c => <button key={c} onClick={() => setHidden(h => { const n = new Set(h); if (n.has(c)) n.delete(c); else n.add(c); return n; })} title={hidden.has(c) ? "Mostrar color" : "Ocultar color"}
                                    className={cn("w-5 h-5 rounded-full border-2 transition-opacity", hidden.has(c) ? "opacity-25 border-transparent" : "border-background ring-1 ring-border")} style={{ background: c }} />)}
                            </div>
                        )}
                    </div>
                    <div>
                        <p className="px-1 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Próximos</p>
                        {upcoming.length === 0 ? <p className="px-1 text-sm text-muted-foreground">Nada pendiente.</p> : upcoming.map(ev => (
                            <button key={ev.id} onClick={e => setPeek({ ev, x: e.clientX, y: e.clientY })} className="w-full flex gap-2.5 px-1 py-1.5 rounded-md text-left hover:bg-muted/60">
                                <span className="mt-1.5 w-2 h-2 rounded-full shrink-0" style={{ background: colorOf(ev.color) }} />
                                <span className="min-w-0"><span className="block text-sm truncate">{ev.title}</span><span className="block text-[11px] text-muted-foreground">{cap(format(startOf(ev), "EEE d MMM", { locale: es }))} · {ev.allDay ? "todo el día" : format(startOf(ev), "HH:mm")}</span></span>
                            </button>
                        ))}
                    </div>
                    {isSupported && permission === "default" && (
                        <button onClick={() => requestPermission()} className="mt-auto flex items-center gap-2 rounded-xl border border-border px-3 py-2.5 text-left text-sm hover:bg-muted/60">
                            <BellRing className="w-4 h-4 text-amber-500 shrink-0" /><span>Activar avisos de eventos</span>
                        </button>
                    )}
                </aside>

                {/* Main */}
                <section className="flex-1 min-w-0 flex flex-col rounded-2xl border border-border bg-background overflow-hidden">
                    <header className="flex flex-wrap items-center gap-2 px-3 sm:px-4 py-3 border-b border-border">
                        <button onClick={() => { setCursor(new Date()); setMini(new Date()); }} className="h-9 px-3.5 rounded-lg border border-border text-sm font-medium hover:bg-muted">Hoy</button>
                        <div className="flex">
                            <button onClick={() => step(-1)} className="p-2 rounded-lg hover:bg-muted" aria-label="Anterior"><ChevronLeft className="w-5 h-5" /></button>
                            <button onClick={() => step(1)} className="p-2 rounded-lg hover:bg-muted" aria-label="Siguiente"><ChevronRight className="w-5 h-5" /></button>
                        </div>
                        <h1 className="text-lg sm:text-xl font-semibold tracking-tight truncate">{title}</h1>
                        <div className="ml-auto flex items-center gap-2">
                            <div className="relative hidden md:block">
                                <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                                <input value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar eventos" className="h-9 w-52 rounded-lg border border-border bg-background pl-8 pr-7 text-sm focus:outline-none focus:ring-2 focus:ring-ring" />
                                {q && <button onClick={() => setQ("")} className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground" aria-label="Limpiar"><X className="w-3.5 h-3.5" /></button>}
                            </div>
                            <div className="flex rounded-lg border border-border p-0.5 text-[13px]">
                                {([["day", "Día"], ["week", "Semana"], ["month", "Mes"], ["agenda", "Agenda"]] as [View, string][]).map(([v, l]) => (
                                    <button key={v} onClick={() => setView(v)} className={cn("px-2.5 sm:px-3 py-1 rounded-md", view === v ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground")}>{l}</button>
                                ))}
                            </div>
                            <button onClick={() => create(cursor)} disabled={!canCreateEvents()} className="lg:hidden h-9 w-9 rounded-lg bg-primary text-primary-foreground inline-flex items-center justify-center disabled:opacity-50" aria-label="Nuevo evento"><Plus className="w-4 h-4" /></button>
                        </div>
                    </header>
                    {loading ? <div className="flex-1 grid grid-cols-7 gap-px p-2">{Array.from({ length: 35 }).map((_, i) => <div key={i} className="rounded-md bg-muted/40 animate-pulse" />)}</div>
                        : view === "month" ? monthView()
                            : view === "week" ? timeGrid(Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(cursor, { weekStartsOn: 1 }), i)))
                                : view === "day" ? timeGrid([startOfDay(cursor)])
                                    : agendaView()}
                </section>
            </div>

            {/* Event card */}
            {peek && createPortal(
                <>
                    <div className="fixed inset-0 z-[150]" onClick={() => setPeek(null)} />
                    <div className="fixed z-[151] w-[min(22rem,calc(100vw-1rem))] rounded-2xl border border-border bg-popover shadow-2xl shakes-pop overflow-hidden"
                        style={{ left: Math.max(8, Math.min(peek.x - 40, window.innerWidth - 360)), top: Math.max(8, Math.min(peek.y + 12, window.innerHeight - 320)) }}>
                        <div className="h-1.5" style={{ background: colorOf(peek.ev.color) }} />
                        <div className="p-4 space-y-3">
                            <div className="flex items-start gap-2">
                                <h3 className="flex-1 text-base font-semibold leading-snug">{peek.ev.title}{peek.ev.pinned && <Pin className="inline w-3.5 h-3.5 ml-1.5 text-muted-foreground" />}</h3>
                                {canEditEvents() && <button onClick={() => edit(peek.ev)} className="p-1.5 rounded-md hover:bg-muted text-muted-foreground" aria-label="Editar"><Pencil className="w-4 h-4" /></button>}
                                {canDeleteEvents() && <button onClick={() => setDeleting(peek.ev)} className="p-1.5 rounded-md hover:bg-muted text-muted-foreground hover:text-red-600" aria-label="Eliminar"><Trash2 className="w-4 h-4" /></button>}
                                <button onClick={() => setPeek(null)} className="p-1.5 rounded-md hover:bg-muted text-muted-foreground" aria-label="Cerrar"><X className="w-4 h-4" /></button>
                            </div>
                            <p className="flex items-start gap-2.5 text-sm"><Clock className="w-4 h-4 mt-0.5 text-muted-foreground shrink-0" /><span>{cap(format(startOf(peek.ev), "EEEE d 'de' MMMM", { locale: es }))}<br /><span className="text-muted-foreground">{timeLabel(peek.ev)}{peek.ev.endDate && !isSameDay(startOf(peek.ev), endOf(peek.ev)) ? ` · hasta ${format(endOf(peek.ev), "d MMM", { locale: es })}` : ""}</span></span></p>
                            {peek.ev.description && <p className="flex items-start gap-2.5 text-sm"><AlignLeft className="w-4 h-4 mt-0.5 text-muted-foreground shrink-0" /><span className="whitespace-pre-wrap break-words">{peek.ev.description}</span></p>}
                            {typeof peek.ev.reminderMinutes === "number" && <p className="flex items-center gap-2.5 text-sm text-muted-foreground"><Bell className="w-4 h-4 shrink-0" />Aviso {peek.ev.reminderMinutes} min antes</p>}
                            {peek.ev.owner && <p className="flex items-center gap-2.5 text-sm text-muted-foreground"><UserIcon className="w-4 h-4 shrink-0" />{peek.ev.owner.id === user?.id ? "Tú" : peek.ev.owner.displayName}</p>}
                        </div>
                    </div>
                </>, document.body)}

            {/* "N more" popover */}
            {more && createPortal(
                <>
                    <div className="fixed inset-0 z-[150]" onClick={() => setMore(null)} />
                    <div className="fixed z-[151] w-64 rounded-2xl border border-border bg-popover shadow-2xl p-3 shakes-pop" style={{ left: Math.max(8, Math.min(more.x - 120, window.innerWidth - 272)), top: Math.max(8, Math.min(more.y - 40, window.innerHeight - 320)) }}>
                        <p className="text-center text-[11px] uppercase tracking-wide text-muted-foreground">{format(more.day, "EEE", { locale: es })}</p>
                        <p className="text-center text-2xl font-semibold mb-2">{format(more.day, "d")}</p>
                        <div className="space-y-0.5 max-h-60 overflow-y-auto">{dayEvents(more.day).map(ev => chip(ev))}</div>
                    </div>
                </>, document.body)}

            {menu.element}
            <EventModal isOpen={modal.open} onClose={() => setModal({ open: false, event: null, date: null })} onSave={save}
                onDelete={canDeleteEvents() ? (id: string) => { const ev = events.find(e => e.id === id); if (ev) setDeleting(ev); } : undefined}
                initialData={modal.event} selectedDate={modal.date} />
            <ConfirmModal isOpen={!!deleting} onClose={() => setDeleting(null)} onConfirm={remove} type="danger" confirmText="Eliminar"
                title="¿Eliminar evento?" message={deleting ? `«${deleting.title}» se eliminará para todos los que lo vean.` : ""} />
        </PermissionGuard>
    );
}
