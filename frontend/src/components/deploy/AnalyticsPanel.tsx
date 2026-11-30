"use client";

import { useEffect, useMemo, useState } from "react";
import axios from "axios";
import { BarChart3, Activity, CheckCircle2, XCircle, Loader2, Users, Eye, Radio, FileText, Globe2, Monitor, Smartphone, Tablet } from "lucide-react";
import { API } from "@/lib/deploy";
import { cn } from "@/lib/utils";
import { cardCls } from "./ui";

const PERIODS = [{ d: 1, label: "24 h" }, { d: 7, label: "7 días" }, { d: 30, label: "30 días" }, { d: 90, label: "90 días" }];
const nf = new Intl.NumberFormat("es-ES");

/** Views over time: single series, one hue, hover tooltip per bar. */
function ViewsChart({ series, bucket, days }: { series: { t: string; views: number; visitors: number }[]; bucket: string; days: number }) {
    const [hover, setHover] = useState<number | null>(null);
    // Fill empty buckets so gaps read as zero, not as missing time
    const points = useMemo(() => {
        const step = bucket === "hour" ? 3600000 : 86400000;
        const end = new Date(); if (bucket === "hour") end.setMinutes(0, 0, 0); else end.setHours(0, 0, 0, 0);
        const n = bucket === "hour" ? 24 : days;
        const map = new Map(series.map(s => [new Date(s.t).getTime(), s]));
        return Array.from({ length: n }, (_, i) => {
            const t = end.getTime() - (n - 1 - i) * step;
            const hit = [...map.entries()].find(([k]) => Math.abs(k - t) < step / 2)?.[1];
            return { t, views: hit?.views || 0, visitors: hit?.visitors || 0 };
        });
    }, [series, bucket, days]);
    const max = Math.max(1, ...points.map(p => p.views));
    const fmt = (t: number) => new Date(t).toLocaleString("es-ES", bucket === "hour" ? { hour: "2-digit", minute: "2-digit" } : { day: "numeric", month: "short" });
    const h = hover !== null ? points[hover] : null;
    return (
        <div className="relative">
            <div className="flex items-end gap-[2px] h-44" onMouseLeave={() => setHover(null)}>
                {points.map((p, i) => (
                    <div key={p.t} className="flex-1 h-full flex items-end cursor-default" onMouseEnter={() => setHover(i)}>
                        <div className={cn("w-full rounded-t-[4px] transition-colors", hover === i ? "bg-sky-600" : "bg-sky-500/80")} style={{ height: `${Math.max(p.views ? 3 : 0, (p.views / max) * 100)}%` }} />
                    </div>
                ))}
            </div>
            <div className="mt-1.5 flex justify-between text-[11px] text-muted-foreground tabular-nums"><span>{fmt(points[0]?.t)}</span><span>{fmt(points[points.length - 1]?.t)}</span></div>
            {h && (
                <div className="pointer-events-none absolute -top-2 rounded-lg border border-border bg-popover px-3 py-2 text-xs shadow-lg" style={{ left: `clamp(0px, calc(${((hover! + 0.5) / points.length) * 100}% - 70px), calc(100% - 140px))` }}>
                    <p className="font-medium">{fmt(h.t)}</p>
                    <p className="text-muted-foreground tabular-nums">{nf.format(h.views)} visitas · {nf.format(h.visitors)} visitantes</p>
                </div>
            )}
        </div>
    );
}

function Ranked({ title, icon: Icon, rows, empty, label = (k: string) => k }: { title: string; icon: any; rows: { key: string; views: number }[]; empty: string; label?: (k: string) => string }) {
    const max = Math.max(1, ...rows.map(r => r.views));
    return (
        <section className={cn(cardCls, "p-4")}>
            <h3 className="text-[13px] font-medium text-muted-foreground flex items-center gap-1.5 mb-3"><Icon className="w-3.5 h-3.5" />{title}</h3>
            {rows.length === 0 ? <p className="text-sm text-muted-foreground">{empty}</p> : (
                <ul className="space-y-1.5">
                    {rows.map(r => (
                        <li key={r.key} className="relative flex items-center justify-between gap-3 h-7 px-2 text-sm" title={`${label(r.key)}: ${nf.format(r.views)}`}>
                            <span className="absolute inset-y-0 left-0 rounded-md bg-sky-500/12 dark:bg-sky-400/15" style={{ width: `${(r.views / max) * 100}%` }} />
                            <span className="relative truncate">{label(r.key)}</span>
                            <span className="relative tabular-nums text-muted-foreground">{nf.format(r.views)}</span>
                        </li>
                    ))}
                </ul>
            )}
        </section>
    );
}

export function AnalyticsPanel({ project: p, onOpenPlugins }: { project: any; onOpenPlugins: () => void }) {
    const [days, setDays] = useState(7);
    const [a, setA] = useState<any>(null);
    const [u, setU] = useState<any>(null);
    const [plugins, setPlugins] = useState<Record<string, boolean>>({});

    useEffect(() => {
        axios.get(`${API}/api/deploy/projects/${p.id}/plugins`, { withCredentials: true })
            .then(r => setPlugins(Object.fromEntries(r.data.plugins.map((x: any) => [x.kind, x.enabled])))).catch(() => {});
    }, [p.id]);
    useEffect(() => {
        let alive = true;
        const load = () => {
            axios.get(`${API}/api/deploy/projects/${p.id}/analytics?days=${days}`, { withCredentials: true }).then(r => alive && setA(r.data)).catch(() => alive && setA({ error: true }));
            axios.get(`${API}/api/deploy/projects/${p.id}/uptime?hours=${Math.min(720, days * 24)}`, { withCredentials: true }).then(r => alive && setU(r.data)).catch(() => {});
        };
        setA(null); load();
        const t = setInterval(load, 30000);
        return () => { alive = false; clearInterval(t); };
    }, [p.id, days]);

    const deviceIcon: Record<string, any> = { desktop: Monitor, mobile: Smartphone, tablet: Tablet };
    const devLabel: Record<string, string> = { desktop: "Ordenador", mobile: "Móvil", tablet: "Tablet" };

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex rounded-lg border border-border p-0.5 text-sm">
                    {PERIODS.map(x => <button key={x.d} onClick={() => setDays(x.d)} className={cn("px-3 py-1 rounded-md", days === x.d ? "bg-muted font-medium" : "text-muted-foreground")}>{x.label}</button>)}
                </div>
                {a?.liveVisitors > 0 && <span className="inline-flex items-center gap-1.5 text-sm"><Radio className="w-4 h-4 text-emerald-600" /><b className="tabular-nums">{a.liveVisitors}</b> ahora mismo</span>}
            </div>

            {!plugins.analytics && (
                <div className={cn(cardCls, "p-5 flex flex-wrap items-center gap-4")}>
                    <BarChart3 className="w-6 h-6 text-muted-foreground" />
                    <div className="flex-1 min-w-[200px]"><p className="font-medium">Activa las analíticas para ver el tráfico</p><p className="text-sm text-muted-foreground">Se inyectan en tu sitio sin tocar el código y sin cookies.</p></div>
                    <button onClick={onOpenPlugins} className="h-9 px-4 rounded-lg bg-primary text-primary-foreground text-sm font-medium">Ir a Plugins</button>
                </div>
            )}

            {a === null ? <div className="py-16 flex justify-center"><Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /></div> : !a.error && (
                <>
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                        {[
                            { icon: Eye, label: "Visitas", value: nf.format(a.totals?.views || 0) },
                            { icon: Users, label: "Visitantes únicos", value: nf.format(a.totals?.visitors || 0) },
                            { icon: FileText, label: "Páginas por visitante", value: a.totals?.visitors ? (a.totals.views / a.totals.visitors).toFixed(1) : "—" },
                            { icon: Globe2, label: "Con referencia externa", value: a.referrers?.length ? `${Math.round((a.referrers.filter((r: any) => r.key).reduce((s: number, r: any) => s + r.views, 0) / Math.max(1, a.totals?.views || 0)) * 100)}%` : "—" },
                        ].map(k => (
                            <div key={k.label} className={cn(cardCls, "px-4 py-3")}>
                                <p className="text-[11px] text-muted-foreground flex items-center gap-1"><k.icon className="w-3 h-3" />{k.label}</p>
                                <p className="text-2xl font-semibold tabular-nums mt-0.5">{k.value}</p>
                            </div>
                        ))}
                    </div>
                    <section className={cn(cardCls, "p-4")}>
                        <h3 className="text-[13px] font-medium text-muted-foreground mb-4">Visitas {days === 1 ? "por hora" : "por día"}</h3>
                        <ViewsChart series={a.series || []} bucket={a.bucket} days={days} />
                    </section>
                    <div className="grid lg:grid-cols-2 gap-4">
                        <Ranked title="Páginas más vistas" icon={FileText} rows={a.pages || []} empty="Sin visitas en este periodo." />
                        <Ranked title="Referencias" icon={Globe2} rows={a.referrers || []} empty="Sin datos." label={k => k || "Directo / sin referencia"} />
                        <Ranked title="Dispositivos" icon={Monitor} rows={a.devices || []} empty="Sin datos." label={k => devLabel[k] || k} />
                        <Ranked title="Navegadores" icon={Globe2} rows={a.browsers || []} empty="Sin datos." />
                    </div>
                </>
            )}

            <section className={cn(cardCls, "p-4 space-y-4")}>
                <div className="flex items-center justify-between gap-3">
                    <h3 className="text-[13px] font-medium text-muted-foreground flex items-center gap-1.5"><Activity className="w-3.5 h-3.5" />Disponibilidad</h3>
                    {u?.last && (u.last.ok
                        ? <span className="inline-flex items-center gap-1.5 text-sm text-emerald-700 dark:text-emerald-400"><CheckCircle2 className="w-4 h-4" />En línea</span>
                        : <span className="inline-flex items-center gap-1.5 text-sm text-red-600"><XCircle className="w-4 h-4" />Caído</span>)}
                </div>
                {!plugins.uptime ? (
                    <div className="flex flex-wrap items-center gap-3 text-sm"><span className="flex-1 text-muted-foreground">El monitor está desactivado.</span><button onClick={onOpenPlugins} className="text-sm font-medium hover:underline">Activarlo en Plugins</button></div>
                ) : !u || u.count === 0 ? <p className="text-sm text-muted-foreground">Esperando la primera comprobación (requiere una versión publicada en producción con dominio verificado).</p> : (
                    <>
                        <div className="grid grid-cols-3 gap-3">
                            <div><p className="text-[11px] text-muted-foreground">Uptime</p><p className="text-xl font-semibold tabular-nums">{u.uptime?.toFixed(2)}%</p></div>
                            <div><p className="text-[11px] text-muted-foreground">Latencia media</p><p className="text-xl font-semibold tabular-nums">{u.avgLatency ?? "—"} ms</p></div>
                            <div><p className="text-[11px] text-muted-foreground">p95</p><p className="text-xl font-semibold tabular-nums">{u.p95Latency ?? "—"} ms</p></div>
                        </div>
                        <div>
                            <div className="flex items-end gap-px h-8" role="img" aria-label="Historial de comprobaciones">
                                {u.checks.map((c: any, i: number) => (
                                    <span key={i} title={`${new Date(c.ts).toLocaleString("es-ES")} · ${c.ok ? `OK ${c.latencyMs} ms` : c.error || `HTTP ${c.status}`}`}
                                        className={cn("flex-1 min-w-[2px] rounded-sm", c.ok ? "bg-emerald-500/80" : "bg-red-500")} style={{ height: c.ok ? `${30 + Math.min(70, ((c.latencyMs || 0) / Math.max(1, u.p95Latency || 1)) * 70)}%` : "100%" }} />
                                ))}
                            </div>
                            <p className="mt-1 text-[11px] text-muted-foreground">{u.count} comprobaciones · altura = latencia, rojo = fallo</p>
                        </div>
                        {u.incidents.length > 0 && (
                            <div>
                                <p className="text-[11px] text-muted-foreground mb-1.5">Incidencias</p>
                                <ul className="space-y-1 text-sm">
                                    {u.incidents.slice(0, 6).map((i: any, k: number) => (
                                        <li key={k} className="flex items-center gap-2"><XCircle className="w-3.5 h-3.5 text-red-600 shrink-0" /><span className="tabular-nums">{new Date(i.from).toLocaleString("es-ES", { dateStyle: "short", timeStyle: "short" })}</span><span className="text-muted-foreground truncate">· {i.reason}</span></li>
                                    ))}
                                </ul>
                            </div>
                        )}
                    </>
                )}
            </section>
        </div>
    );
}
