"use client";

import { use, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import axios from "axios";
import {
    ArrowLeft, Rocket, Upload, Globe, GitBranch, Loader2, RotateCcw, ExternalLink, Terminal, ShieldCheck, Cpu, MemoryStick,
    RefreshCw, Database, ArrowDownUp, Pause, Play, Download, Search, Clock, Box, ChevronDown,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { API, RUNTIME_LABEL, SERVICE_INFO, defaultVersion, isBusy, isServer, rel, secs } from "@/lib/deploy";
import { uploadChunked } from "@/lib/chunkedUpload";
import { formatSize } from "@/lib/share";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { cn } from "@/lib/utils";
import { Badge, BuildLogModal, ENV_LABEL, Meter, Sparkline, cardCls } from "@/components/deploy/ui";
import { ServicesPanel } from "@/components/deploy/ServicesPanel";
import { ProjectSettings } from "@/components/deploy/ProjectSettings";
import { PluginsPanel } from "@/components/deploy/PluginsPanel";
import { AnalyticsPanel } from "@/components/deploy/AnalyticsPanel";

type Tab = "overview" | "deployments" | "analytics" | "services" | "plugins" | "logs" | "settings";
const TABS: { id: Tab; label: string }[] = [
    { id: "overview", label: "Resumen" }, { id: "deployments", label: "Despliegues" }, { id: "analytics", label: "Estadísticas" },
    { id: "services", label: "Servicios" }, { id: "plugins", label: "Plugins" }, { id: "logs", label: "Logs" }, { id: "settings", label: "Ajustes" },
];
type Sample = { t: number; cpu: number; mem: number; rx: number; tx: number };

export default function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
    const { id } = use(params);
    const router = useRouter();
    const [p, setP] = useState<any>(null);
    const [tab, setTab] = useState<Tab>("overview");
    const [runtime, setRuntime] = useState<any[]>([]);
    const [history, setHistory] = useState<Record<string, Sample[]>>({});
    const [logFor, setLogFor] = useState<string | null>(null);
    const [deploying, setDeploying] = useState(false);
    const [uploadPct, setUploadPct] = useState<number | null>(null);
    const [error, setError] = useState("");
    const [zipEnv, setZipEnv] = useState<"production" | "preview">("production");
    const [menu, setMenu] = useState(false);
    const zipRef = useRef<HTMLInputElement>(null);
    useDocumentTitle(p ? `${p.name} · Deployments` : "Deployments");

    useEffect(() => { const h = window.location.hash.slice(1) as Tab; if (TABS.some(t => t.id === h)) setTab(h); }, []);
    const go = (t: Tab) => { setTab(t); history_replace(t); };

    const load = useCallback(async () => {
        try { const { data } = await axios.get(`${API}/api/deploy/projects/${id}`, { withCredentials: true }); setP(data); }
        catch (e: any) { setError(e.response?.data?.message || "No se pudo cargar el proyecto"); }
    }, [id]);
    const loadRuntime = useCallback(async () => {
        try {
            const { data } = await axios.get(`${API}/api/deploy/projects/${id}/runtime`, { withCredentials: true });
            const list = data.containers || [];
            setRuntime(list);
            setHistory(h => {
                const next = { ...h };
                for (const c of list) {
                    if (!c.usage) continue;
                    const s = [...(next[c.deploymentId] || []), { t: Date.now(), cpu: c.usage.cpuPercent, mem: c.usage.memory, rx: c.usage.rx, tx: c.usage.tx }];
                    next[c.deploymentId] = s.slice(-60);
                }
                return next;
            });
        } catch { /* deployer down: keep last */ }
    }, [id]);

    useEffect(() => { load(); loadRuntime(); }, [load, loadRuntime]);
    useEffect(() => {
        const busy = p?.deployments?.some((d: any) => isBusy(d.status));
        const t = setInterval(load, busy ? 2500 : 15000);
        return () => clearInterval(t);
    }, [p, load]);
    useEffect(() => { if (tab !== "overview") return; const t = setInterval(loadRuntime, 5000); return () => clearInterval(t); }, [tab, loadRuntime]);

    const deploy = async (environment: "production" | "preview" = "production") => {
        setDeploying(true); setError(""); setMenu(false);
        try {
            const { data } = await axios.post(`${API}/api/deploy/projects/${id}/deployments`, { environment }, { withCredentials: true });
            await load(); setLogFor(data.id);
        } catch (e: any) { setError(e.response?.data?.message || "No se pudo iniciar el despliegue"); }
        finally { setDeploying(false); }
    };
    const uploadZip = async (file: File) => {
        setDeploying(true); setError(""); setUploadPct(0);
        try {
            const src = await uploadChunked(file, { purpose: "deploy", onProgress: (l, t) => setUploadPct(t ? Math.round((l / t) * 100) : 100) });
            const { data } = await axios.post(`${API}/api/deploy/projects/${id}/deployments/source`, { sourceId: src.deploySourceId, environment: zipEnv }, { withCredentials: true });
            await load(); setLogFor(data.id);
        } catch (e: any) { setError(e.response?.data?.message || "No se pudo subir el archivo"); }
        finally { setDeploying(false); setUploadPct(null); if (zipRef.current) zipRef.current.value = ""; }
    };
    const rollback = (d: any) => axios.post(`${API}/api/deploy/deployments/${d.id}/rollback`, {}, { withCredentials: true })
        .then(r => { load(); setLogFor(r.data.id); }).catch(e => setError(e.response?.data?.message || "Rollback fallido"));

    if (!p) return <div className="py-24 flex justify-center">{error ? <p className="text-sm text-red-600">{error}</p> : <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />}</div>;

    const prodDomain = p.domains.find((d: any) => d.environment === "production" && d.verified);
    const live = p.deployments.some((d: any) => d.active && d.environment === "production");
    const building = p.deployments.find((d: any) => isBusy(d.status));
    const version = isServer(p.runtime) ? ` ${p.runtimeVersion || defaultVersion(p.runtime)}` : "";

    return (
        <div className="space-y-6">
            <div>
                <Link href="/dashboard/deployments" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="w-4 h-4" /> Deployments</Link>
                <div className="mt-3 flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div className="min-w-0">
                        <div className="flex items-center gap-3">
                            <h1 className="text-2xl font-semibold tracking-tight truncate">{p.name}</h1>
                            <span className={cn("inline-flex items-center gap-1.5 text-xs px-2 py-0.5 rounded-full border", live ? "border-emerald-500/30 text-emerald-700 dark:text-emerald-400 bg-emerald-500/5" : "border-border text-muted-foreground")}>
                                <span className={cn("w-1.5 h-1.5 rounded-full", live ? "bg-emerald-500" : "bg-zinc-400")} />{live ? "En línea" : "Sin publicar"}
                            </span>
                        </div>
                        {p.description && <p className="text-sm text-muted-foreground mt-1">{p.description}</p>}
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
                            {prodDomain && <a href={`https://${prodDomain.hostname}`} target="_blank" rel="noopener" className="inline-flex items-center gap-1 hover:text-foreground"><Globe className="w-3.5 h-3.5" />{prodDomain.hostname}<ExternalLink className="w-3 h-3" /></a>}
                            {p.repoUrl && <span className="inline-flex items-center gap-1"><GitBranch className="w-3.5 h-3.5" />{p.branch}</span>}
                            <span className="inline-flex items-center gap-1"><Box className="w-3.5 h-3.5" />{RUNTIME_LABEL[p.runtime as keyof typeof RUNTIME_LABEL]}{version}</span>
                            {(p.services || []).length > 0 && <span className="inline-flex items-center gap-1"><Database className="w-3.5 h-3.5" />{[...new Set(p.services.map((s: any) => s.kind))].map((k: any) => SERVICE_INFO[k as keyof typeof SERVICE_INFO].label.split(" ")[0]).join(" · ")}</span>}
                        </div>
                    </div>
                    <div className="flex gap-2">
                        <input ref={zipRef} type="file" accept=".zip" className="hidden" onChange={e => e.target.files?.[0] && uploadZip(e.target.files[0])} />
                        <div className="flex">
                            <Button variant="outline" className="rounded-l-lg rounded-r-none" onClick={() => zipRef.current?.click()} disabled={deploying}><Upload className="w-4 h-4 mr-1.5" /> Subir ZIP</Button>
                            <select value={zipEnv} onChange={e => setZipEnv(e.target.value as any)} className="h-9 rounded-r-lg border border-l-0 border-border bg-background px-2 text-xs text-muted-foreground" aria-label="Entorno del ZIP">
                                <option value="production">Prod</option><option value="preview">Preview</option>
                            </select>
                        </div>
                        {p.repoUrl && (
                            <div className="relative flex">
                                <Button className="rounded-l-lg rounded-r-none" onClick={() => deploy("production")} isLoading={deploying}><Rocket className="w-4 h-4 mr-1.5" /> Desplegar</Button>
                                <button onClick={() => setMenu(m => !m)} className="h-9 px-2 rounded-r-lg bg-primary text-primary-foreground border-l border-primary-foreground/20" aria-label="Más opciones"><ChevronDown className="w-4 h-4" /></button>
                                {menu && (
                                    <>
                                        <div className="fixed inset-0 z-30" onClick={() => setMenu(false)} />
                                        <div className="absolute right-0 top-10 z-40 w-56 rounded-xl border border-border bg-popover shadow-xl p-1 text-sm">
                                            <button onClick={() => deploy("production")} className="w-full text-left px-3 py-2 rounded-lg hover:bg-muted">Desplegar en producción<span className="block text-xs text-muted-foreground">Rama {p.branch}</span></button>
                                            <button onClick={() => deploy("preview")} className="w-full text-left px-3 py-2 rounded-lg hover:bg-muted">Desplegar en preview<span className="block text-xs text-muted-foreground">{p.slug}-preview.shakes.es</span></button>
                                        </div>
                                    </>
                                )}
                            </div>
                        )}
                    </div>
                </div>
            </div>

            {error && <div className="rounded-lg border border-red-500/30 bg-red-500/5 px-4 py-3 text-sm text-red-700 dark:text-red-400">{error}</div>}
            {uploadPct !== null && (
                <div className="rounded-lg border border-border px-4 py-3">
                    <div className="flex justify-between text-sm"><span>Subiendo archivo…</span><span className="tabular-nums text-muted-foreground">{uploadPct}%</span></div>
                    <div className="mt-2 h-1.5 rounded-full bg-muted overflow-hidden"><div className="h-full bg-foreground transition-[width] duration-300" style={{ width: `${uploadPct}%` }} /></div>
                    <p className="mt-2 text-xs text-muted-foreground">Consejo: no incluyas node_modules, .venv ni la carpeta de build en el ZIP; el servidor instala y compila por ti.</p>
                </div>
            )}
            {building && (
                <button onClick={() => setLogFor(building.id)} className="w-full flex items-center gap-3 rounded-lg border border-sky-500/30 bg-sky-500/5 px-4 py-3 text-sm text-left hover:bg-sky-500/10">
                    <Loader2 className="w-4 h-4 animate-spin text-sky-600" />
                    <span className="flex-1"><b>{ENV_LABEL[building.environment]}</b> · <Badge status={building.status} /> <span className="text-muted-foreground">· iniciado {rel(building.createdAt)}</span></span>
                    <span className="text-xs text-sky-700 dark:text-sky-400">Ver progreso →</span>
                </button>
            )}

            <nav className="flex gap-1 border-b border-border overflow-x-auto">
                {TABS.map(t => (
                    <button key={t.id} onClick={() => go(t.id)} className={cn("relative h-10 px-3 text-[13.5px] whitespace-nowrap", tab === t.id ? "text-foreground font-medium" : "text-muted-foreground hover:text-foreground")}>
                        {t.label}
                        {tab === t.id && <span className="absolute left-2 right-2 -bottom-px h-[2px] rounded-full bg-foreground" />}
                    </button>
                ))}
            </nav>

            {tab === "overview" && <Overview p={p} runtime={runtime} history={history} onLogs={() => go("logs")} onBuild={setLogFor} onServices={() => go("services")} reload={load} />}
            {tab === "deployments" && <DeploymentList p={p} onBuild={setLogFor} onRollback={rollback} />}
            {tab === "analytics" && <AnalyticsPanel project={p} onOpenPlugins={() => go("plugins")} />}
            {tab === "services" && <ServicesPanel project={p} onChanged={load} />}
            {tab === "plugins" && <PluginsPanel project={p} onChanged={load} />}
            {tab === "logs" && <RuntimeLogs p={p} />}
            {tab === "settings" && <ProjectSettings project={p} reload={load} onDeleted={() => router.push("/dashboard/deployments")} />}

            <BuildLogModal id={logFor} onClose={() => setLogFor(null)} />
        </div>
    );
}

function history_replace(t: string) { if (typeof window !== "undefined") window.history.replaceState(null, "", `#${t}`); }

function Overview({ p, runtime, history, onLogs, onBuild, onServices, reload }: { p: any; runtime: any[]; history: Record<string, Sample[]>; onLogs: () => void; onBuild: (id: string) => void; onServices: () => void; reload: () => void }) {
    const recent = p.deployments.slice(0, 5);
    const ok = p.deployments.filter((d: any) => d.status === "ready" || d.status === "superseded");
    const avg = ok.length ? ok.slice(0, 10).reduce((a: number, d: any) => a + (d.durationMs || 0), 0) / Math.min(10, ok.length) : 0;
    const last30 = p.deployments.filter((d: any) => Date.now() - new Date(d.createdAt).getTime() < 30 * 86400000);
    const successRate = last30.length ? Math.round((last30.filter((d: any) => d.status !== "failed").length / last30.length) * 100) : null;

    return (
        <div className="space-y-4">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <Stat label="Despliegues (30 d)" value={String(last30.length)} />
                <Stat label="Éxito (30 d)" value={successRate === null ? "—" : `${successRate}%`} tone={successRate !== null && successRate < 80 ? "warn" : undefined} />
                <Stat label="Duración media" value={avg ? secs(avg) : "—"} />
                <Stat label="Recursos" value={`${p.cpu} CPU · ${p.memoryMb} MB`} />
            </div>

            <div className="grid lg:grid-cols-2 gap-4">
                {(["production", "preview"] as const).map(env => {
                    const active = p.deployments.find((d: any) => d.active && d.environment === env);
                    const rt = runtime.find(r => r.deploymentId === active?.id);
                    const h: Sample[] = (active && history[active.id]) || [];
                    const domains = p.domains.filter((d: any) => d.environment === env);
                    const last = h[h.length - 1];
                    const prev = h[h.length - 2];
                    const rate = last && prev ? ((last.rx - prev.rx + last.tx - prev.tx) / ((last.t - prev.t) / 1000)) : 0;
                    return (
                        <section key={env} className={cn(cardCls, "p-5")}>
                            <div className="flex items-center justify-between">
                                <h2 className="text-[13px] font-medium text-muted-foreground">{ENV_LABEL[env]}</h2>
                                {active ? <Badge status="ready" /> : <span className="text-xs text-muted-foreground">Sin publicar</span>}
                            </div>
                            {active ? (
                                <div className="mt-4 space-y-4 text-sm">
                                    <div>
                                        <p className="truncate font-medium">{active.commitMessage || (active.source === "zip" ? "Subida ZIP" : active.source)} {active.commitSha && <span className="font-mono text-xs text-muted-foreground font-normal">{active.commitSha.slice(0, 7)}</span>}</p>
                                        <p className="text-xs text-muted-foreground mt-0.5 flex items-center gap-1"><Clock className="w-3 h-3" />Publicada {rel(active.finishedAt)}{rt?.restarts ? ` · ${rt.restarts} reinicios` : ""}{rt?.startedAt ? ` · en marcha desde ${rel(rt.startedAt)}` : ""}</p>
                                    </div>
                                    {rt?.usage ? (
                                        <div className="grid grid-cols-3 gap-3">
                                            <Metric icon={Cpu} label="CPU" value={`${rt.usage.cpuPercent.toFixed(1)}%`} data={h.map(s => s.cpu)} max={Math.max(100 * p.cpu, 1)} color="#0ea5e9" />
                                            <Metric icon={MemoryStick} label="Memoria" value={formatSize(rt.usage.memory)} data={h.map(s => s.mem)} max={rt.usage.memoryLimit} color="#8b5cf6" footer={<Meter value={rt.usage.memory} max={rt.usage.memoryLimit} />} />
                                            <Metric icon={ArrowDownUp} label="Red" value={`${formatSize(Math.max(0, rate))}/s`} data={h.slice(1).map((s, i) => Math.max(0, (s.rx - h[i].rx + s.tx - h[i].tx)))} color="#10b981" />
                                        </div>
                                    ) : rt ? <p className="text-xs text-muted-foreground">Estado del contenedor: {rt.state}</p> : <p className="text-xs text-muted-foreground">Cargando métricas…</p>}
                                </div>
                            ) : (
                                <p className="mt-4 text-sm text-muted-foreground">{env === "production" ? (p.repoUrl ? "Pulsa Desplegar o sube un ZIP para publicar." : "Sube un ZIP para publicar.") : "Usa Desplegar → preview (o el selector del ZIP) para publicar una versión de prueba."}</p>
                            )}
                            <ul className="mt-4 pt-3 border-t border-border space-y-1.5">
                                {domains.map((d: any) => (
                                    <li key={d.id} className="flex items-center justify-between text-sm">
                                        <a href={`https://${d.hostname}`} target="_blank" rel="noopener" className={cn("truncate hover:underline", !d.verified && "text-muted-foreground")}>{d.hostname}</a>
                                        {d.verified ? <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" /> : <span className="text-xs text-amber-600">DNS pendiente</span>}
                                    </li>
                                ))}
                            </ul>
                            {active && (
                                <div className="mt-4 flex gap-2">
                                    <Button variant="outline" size="sm" className="rounded-md" onClick={onLogs}><Terminal className="w-3.5 h-3.5 mr-1" /> Logs</Button>
                                    {isServer(p.runtime) && <Button variant="outline" size="sm" className="rounded-md" onClick={() => axios.post(`${API}/api/deploy/projects/${p.id}/restart`, { environment: env }, { withCredentials: true }).then(reload)}><RefreshCw className="w-3.5 h-3.5 mr-1" /> Reiniciar</Button>}
                                </div>
                            )}
                        </section>
                    );
                })}
            </div>

            <div className="grid lg:grid-cols-[1fr_320px] gap-4">
                <section className={cn(cardCls, "overflow-hidden")}>
                    <h2 className="px-5 pt-4 pb-2 text-[13px] font-medium text-muted-foreground">Actividad reciente</h2>
                    {recent.length === 0 && <p className="px-5 pb-5 text-sm text-muted-foreground">Sin despliegues todavía.</p>}
                    <ul className="divide-y divide-border/70">
                        {recent.map((d: any) => (
                            <li key={d.id}><button onClick={() => onBuild(d.id)} className="w-full flex items-center gap-3 px-5 py-2.5 text-left hover:bg-muted/40">
                                <span className="w-24 shrink-0"><Badge status={d.status} /></span>
                                <span className="flex-1 min-w-0 text-sm truncate">{d.commitMessage || (d.source === "zip" ? "Subida ZIP" : d.source === "rollback" ? "Restauración" : "Despliegue")}</span>
                                <span className="text-xs text-muted-foreground shrink-0">{ENV_LABEL[d.environment]} · {rel(d.createdAt)}</span>
                            </button></li>
                        ))}
                    </ul>
                </section>
                <section className={cn(cardCls, "p-5 space-y-3")}>
                    <div className="flex items-center justify-between"><h2 className="text-[13px] font-medium text-muted-foreground">Servicios</h2><button onClick={onServices} className="text-xs text-muted-foreground hover:text-foreground">Gestionar →</button></div>
                    {!isServer(p.runtime) ? <p className="text-sm text-muted-foreground">Sitio estático: sin servicios.</p>
                        : (p.services || []).length === 0 ? <p className="text-sm text-muted-foreground">Sin bases de datos. Añade PostgreSQL o Redis en un clic.</p>
                            : (p.services || []).map((s: any) => (
                                <div key={s.id} className="flex items-center gap-2.5 text-sm">
                                    <span className={cn("w-2 h-2 rounded-full", SERVICE_INFO[s.kind as keyof typeof SERVICE_INFO].color)} />
                                    <span className="flex-1">{SERVICE_INFO[s.kind as keyof typeof SERVICE_INFO].label}</span>
                                    <span className="text-xs text-muted-foreground">{ENV_LABEL[s.environment]}</span>
                                </div>
                            ))}
                    {isServer(p.runtime) && <p className="text-xs text-muted-foreground pt-2 border-t border-border">Almacenamiento /data: {p.persistentStorage ? "activado" : "desactivado"}{p.releaseCommand ? " · release: " : ""}{p.releaseCommand && <span className="font-mono">{p.releaseCommand.slice(0, 40)}</span>}</p>}
                </section>
            </div>
        </div>
    );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: "warn" }) {
    return (
        <div className={cn(cardCls, "px-4 py-3")}>
            <p className="text-[11px] text-muted-foreground">{label}</p>
            <p className={cn("text-lg font-semibold tabular-nums mt-0.5", tone === "warn" && "text-amber-600")}>{value}</p>
        </div>
    );
}

function Metric({ icon: Icon, label, value, data, max, color, footer }: { icon: any; label: string; value: string; data: number[]; max?: number; color: string; footer?: React.ReactNode }) {
    return (
        <div className="rounded-lg bg-muted/40 px-3 py-2 space-y-1">
            <p className="text-[11px] text-muted-foreground flex items-center gap-1"><Icon className="w-3 h-3" />{label}</p>
            <p className="font-medium tabular-nums text-sm">{value}</p>
            <Sparkline data={data} max={max} className="w-full h-7" stroke={color} />
            {footer}
        </div>
    );
}

function DeploymentList({ p, onBuild, onRollback }: { p: any; onBuild: (id: string) => void; onRollback: (d: any) => void }) {
    const [env, setEnv] = useState<"all" | "production" | "preview">("all");
    const list = p.deployments.filter((d: any) => env === "all" || d.environment === env);
    return (
        <div className="space-y-3">
            <div className="flex rounded-lg border border-border p-0.5 text-sm w-fit">
                {(["all", "production", "preview"] as const).map(e => <button key={e} onClick={() => setEnv(e)} className={cn("px-3 py-1 rounded-md", env === e ? "bg-muted font-medium" : "text-muted-foreground")}>{e === "all" ? "Todos" : ENV_LABEL[e]}</button>)}
            </div>
            <div className={cn(cardCls, "divide-y divide-border/70 overflow-hidden")}>
                {list.length === 0 && <p className="px-5 py-12 text-center text-sm text-muted-foreground">Sin despliegues.</p>}
                {list.map((d: any) => (
                    <div key={d.id} className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4 px-5 py-3.5">
                        <div className="w-28 shrink-0"><Badge status={d.status} /></div>
                        <div className="min-w-0 flex-1">
                            <p className="text-sm truncate">
                                {d.commitMessage || (d.source === "zip" ? "Subida ZIP" : d.source === "rollback" ? "Restauración" : "Despliegue")}
                                {d.active && <span className="ml-2 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-foreground text-background align-middle">ACTUAL</span>}
                            </p>
                            <p className="text-xs text-muted-foreground truncate">
                                {ENV_LABEL[d.environment]} · {d.trigger === "webhook" ? "push" : d.trigger === "rollback" ? "rollback" : "manual"}
                                {d.commitSha && <> · <span className="font-mono">{d.commitSha.slice(0, 7)}</span></>} · {rel(d.createdAt)}{d.durationMs ? ` · ${secs(d.durationMs)}` : ""}
                                {d.error && <span className="text-red-600 dark:text-red-400"> · {d.error}</span>}
                            </p>
                        </div>
                        <div className="flex gap-1.5 shrink-0">
                            <Button variant="outline" size="sm" className="rounded-md" onClick={() => onBuild(d.id)}><Terminal className="w-3.5 h-3.5 mr-1" /> Detalle</Button>
                            {!d.active && ["ready", "superseded"].includes(d.status) && (
                                <Button variant="outline" size="sm" className="rounded-md" onClick={() => onRollback(d)}><RotateCcw className="w-3.5 h-3.5 mr-1" /> Restaurar</Button>
                            )}
                        </div>
                    </div>
                ))}
            </div>
            <p className="text-xs text-muted-foreground">Se conservan los 5 últimos builds correctos para restaurarlos al instante, sin recompilar.</p>
        </div>
    );
}

function RuntimeLogs({ p }: { p: any }) {
    const [env, setEnv] = useState<"production" | "preview">("production");
    const [text, setText] = useState("");
    const [paused, setPaused] = useState(false);
    const [q, setQ] = useState("");
    const [wrap, setWrap] = useState(true);
    const boxRef = useRef<HTMLPreElement>(null);
    const active = p.deployments.find((d: any) => d.active && d.environment === env);

    useEffect(() => {
        if (!active || paused) return;
        let alive = true;
        const tick = async () => {
            try {
                const { data } = await axios.get(`${API}/api/deploy/deployments/${active.id}/runtime-logs?tail=1000`, { withCredentials: true });
                if (alive) setText(data.logs || data.note || "");
            } catch { /* keep */ }
        };
        tick();
        const t = setInterval(tick, 3000);
        return () => { alive = false; clearInterval(t); };
    }, [active, paused]);

    const lines = useMemo(() => {
        const all = text.split("\n").filter(Boolean);
        if (!q) return all;
        const needle = q.toLowerCase();
        return all.filter(l => l.toLowerCase().includes(needle));
    }, [text, q]);
    useEffect(() => { const b = boxRef.current; if (b && !paused && b.scrollHeight - b.scrollTop - b.clientHeight < 120) b.scrollTop = b.scrollHeight; }, [lines, paused]);

    const download = () => {
        const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
        const a = document.createElement("a"); a.href = url; a.download = `${p.slug}-${env}-logs.txt`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    };

    return (
        <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
                <div className="flex rounded-lg border border-border p-0.5 text-sm">
                    {(["production", "preview"] as const).map(e => <button key={e} onClick={() => setEnv(e)} className={cn("px-3 py-1 rounded-md", env === e ? "bg-muted font-medium" : "text-muted-foreground")}>{ENV_LABEL[e]}</button>)}
                </div>
                <div className="relative flex-1 min-w-[180px]">
                    <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                    <input value={q} onChange={e => setQ(e.target.value)} placeholder="Filtrar (error, GET /api…)" className="w-full h-9 pl-8 pr-3 rounded-lg border border-border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring" />
                </div>
                <Button variant="outline" size="sm" className="rounded-lg" onClick={() => setPaused(v => !v)}>{paused ? <><Play className="w-3.5 h-3.5 mr-1" />Reanudar</> : <><Pause className="w-3.5 h-3.5 mr-1" />Pausar</>}</Button>
                <Button variant="outline" size="sm" className="rounded-lg" onClick={() => setWrap(w => !w)}>{wrap ? "Sin ajuste" : "Ajustar líneas"}</Button>
                <Button variant="outline" size="sm" className="rounded-lg" onClick={download} disabled={!text}><Download className="w-3.5 h-3.5 mr-1" />Descargar</Button>
            </div>
            {!active ? (
                <div className={cn(cardCls, "p-10 text-center text-sm text-muted-foreground")}>No hay ninguna versión activa en {ENV_LABEL[env].toLowerCase()}.</div>
            ) : (
                <>
                    <pre ref={boxRef} className={cn("h-[65vh] overflow-auto rounded-xl bg-[#0b0b0c] text-[#d4d4d8] text-[12px] leading-relaxed p-4 font-mono", wrap ? "whitespace-pre-wrap break-words" : "whitespace-pre")}>
                        {lines.length === 0 ? <span className="text-zinc-500">{q ? "Ninguna línea coincide." : "Sin salida todavía."}</span> : lines.map((l, i) => {
                            const m = /^(\d{4}-\d\d-\d\dT[\d:.]+Z)\s(.*)$/.exec(l);
                            const body = m ? m[2] : l;
                            const err = /\b(error|exception|traceback|fatal|unhandled)\b/i.test(body);
                            const warn = !err && /\bwarn(ing)?\b/i.test(body);
                            return (
                                <span key={i} className={cn("block", err && "text-red-400", warn && "text-amber-300")}>
                                    {m && <span className="text-zinc-500 select-none">{new Date(m[1]).toLocaleTimeString("es-ES")} </span>}{body}
                                </span>
                            );
                        })}
                    </pre>
                    <p className="text-xs text-muted-foreground">{paused ? "En pausa." : "Actualizando cada 3 s."} Últimas 1000 líneas de la versión {active.commitSha ? active.commitSha.slice(0, 7) : active.id.slice(0, 8)}.</p>
                </>
            )}
        </div>
    );
}
