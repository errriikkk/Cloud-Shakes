"use client";

import { use, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import axios from "axios";
import {
    ArrowLeft, Rocket, Upload, Globe, GitBranch, Loader2, RotateCcw, ExternalLink, Terminal, Copy, Check,
    Trash2, Plus, ShieldCheck, AlertTriangle, Cpu, MemoryStick, Power, RefreshCw, KeyRound,
} from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { ConfirmModal } from "@/components/ConfirmModal";
import { API, STATUS, isBusy, rel, secs } from "@/lib/deploy";
import { uploadChunked } from "@/lib/chunkedUpload";
import { formatSize } from "@/lib/share";
import { cn } from "@/lib/utils";

type Tab = "overview" | "deployments" | "settings";
const ENV_LABEL: Record<string, string> = { production: "Producción", preview: "Preview" };

function Badge({ status }: { status: string }) {
    const s = STATUS[status] || STATUS.queued;
    return <span className={cn("inline-flex items-center gap-1.5 text-xs font-medium", s.text)}><span className={cn("w-1.5 h-1.5 rounded-full", s.dot)} />{s.label}</span>;
}

function CopyBtn({ value }: { value: string }) {
    const [ok, setOk] = useState(false);
    return (
        <button onClick={async () => { await navigator.clipboard.writeText(value); setOk(true); setTimeout(() => setOk(false), 1200); }}
            className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted" aria-label="Copiar">
            {ok ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
        </button>
    );
}

export default function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
    const { id } = use(params);
    const router = useRouter();
    const [p, setP] = useState<any>(null);
    const [tab, setTab] = useState<Tab>("overview");
    const [runtime, setRuntime] = useState<any[]>([]);
    const [logFor, setLogFor] = useState<string | null>(null);
    const [deploying, setDeploying] = useState(false);
    const [uploadPct, setUploadPct] = useState<number | null>(null);
    const [error, setError] = useState("");
    const zipRef = useRef<HTMLInputElement>(null);

    const load = useCallback(async () => {
        try {
            const { data } = await axios.get(`${API}/api/deploy/projects/${id}`, { withCredentials: true });
            setP(data);
        } catch (e: any) { setError(e.response?.data?.message || "No se pudo cargar el proyecto"); }
        axios.get(`${API}/api/deploy/projects/${id}/runtime`, { withCredentials: true }).then(r => setRuntime(r.data.containers || [])).catch(() => {});
    }, [id]);

    useEffect(() => { load(); }, [load]);
    // Poll faster while something is building
    useEffect(() => {
        const busy = p?.deployments?.some((d: any) => isBusy(d.status));
        const t = setInterval(load, busy ? 2500 : 15000);
        return () => clearInterval(t);
    }, [p, load]);

    const deploy = async (environment = "production") => {
        setDeploying(true); setError("");
        try {
            const { data } = await axios.post(`${API}/api/deploy/projects/${id}/deployments`, { environment }, { withCredentials: true });
            await load(); setTab("deployments"); setLogFor(data.id);
        } catch (e: any) { setError(e.response?.data?.message || "No se pudo iniciar el despliegue"); }
        finally { setDeploying(false); }
    };

    const uploadZip = async (file: File) => {
        setDeploying(true); setError(""); setUploadPct(0);
        try {
            // Chunked upload: large archives never hit the proxy's per-request time limit
            const src = await uploadChunked(file, { purpose: "deploy", onProgress: (l, t) => setUploadPct(t ? Math.round((l / t) * 100) : 100) });
            const { data } = await axios.post(`${API}/api/deploy/projects/${id}/deployments/source`, { sourceId: src.deploySourceId, environment: "production" }, { withCredentials: true });
            await load(); setTab("deployments"); setLogFor(data.id);
        } catch (e: any) { setError(e.response?.data?.message || "No se pudo subir el archivo"); }
        finally { setDeploying(false); setUploadPct(null); if (zipRef.current) zipRef.current.value = ""; }
    };

    if (!p) return <div className="py-24 flex justify-center">{error ? <p className="text-sm text-red-600">{error}</p> : <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />}</div>;

    const prodDomain = p.domains.find((d: any) => d.environment === "production" && d.verified);
    const activeProd = p.deployments.find((d: any) => d.active && d.environment === "production");

    return (
        <div className="space-y-6">
            <div>
                <Link href="/dashboard/deployments" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="w-4 h-4" /> Deployments</Link>
                <div className="mt-3 flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div className="min-w-0">
                        <h1 className="text-2xl font-semibold tracking-tight truncate">{p.name}</h1>
                        <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
                            {prodDomain && <a href={`https://${prodDomain.hostname}`} target="_blank" rel="noopener" className="inline-flex items-center gap-1 hover:text-foreground"><Globe className="w-3.5 h-3.5" />{prodDomain.hostname}<ExternalLink className="w-3 h-3" /></a>}
                            {p.repoUrl && <span className="inline-flex items-center gap-1"><GitBranch className="w-3.5 h-3.5" />{p.branch}</span>}
                            <span>{p.runtime === "node" ? "Node.js" : p.runtime === "spa" ? "SPA estática" : "Sitio estático"}</span>
                        </div>
                    </div>
                    <div className="flex gap-2">
                        <input ref={zipRef} type="file" accept=".zip" className="hidden" onChange={e => e.target.files?.[0] && uploadZip(e.target.files[0])} />
                        <Button variant="outline" className="rounded-lg" onClick={() => zipRef.current?.click()} disabled={deploying}><Upload className="w-4 h-4 mr-1.5" /> Subir ZIP</Button>
                        {p.repoUrl && <Button className="rounded-lg" onClick={() => deploy("production")} isLoading={deploying}><Rocket className="w-4 h-4 mr-1.5" /> Desplegar</Button>}
                    </div>
                </div>
            </div>

            {error && <div className="rounded-lg border border-red-500/30 bg-red-500/5 px-4 py-3 text-sm text-red-700 dark:text-red-400">{error}</div>}
            {uploadPct !== null && (
                <div className="rounded-lg border border-border px-4 py-3">
                    <div className="flex justify-between text-sm"><span>Subiendo archivo…</span><span className="tabular-nums text-muted-foreground">{uploadPct}%</span></div>
                    <div className="mt-2 h-1.5 rounded-full bg-muted overflow-hidden"><div className="h-full bg-foreground transition-[width] duration-300" style={{ width: `${uploadPct}%` }} /></div>
                    <p className="mt-2 text-xs text-muted-foreground">Consejo: no incluyas node_modules ni la carpeta de build en el ZIP; el servidor instala y compila por ti.</p>
                </div>
            )}

            <nav className="flex gap-1 border-b border-border">
                {(["overview", "deployments", "settings"] as Tab[]).map(t => (
                    <button key={t} onClick={() => setTab(t)} className={cn("relative h-10 px-3 text-[13.5px]", tab === t ? "text-foreground font-medium" : "text-muted-foreground hover:text-foreground")}>
                        {t === "overview" ? "Resumen" : t === "deployments" ? "Despliegues" : "Ajustes"}
                        {tab === t && <span className="absolute left-2 right-2 -bottom-px h-[2px] rounded-full bg-foreground" />}
                    </button>
                ))}
            </nav>

            {tab === "overview" && (
                <div className="grid lg:grid-cols-2 gap-4">
                    {(["production", "preview"] as const).map(env => {
                        const active = p.deployments.find((d: any) => d.active && d.environment === env);
                        const rt = runtime.find(r => r.deploymentId === active?.id);
                        const domains = p.domains.filter((d: any) => d.environment === env);
                        return (
                            <section key={env} className="rounded-xl border border-border bg-background p-5">
                                <div className="flex items-center justify-between">
                                    <h2 className="text-[13px] font-medium text-muted-foreground">{ENV_LABEL[env]}</h2>
                                    {active ? <Badge status="ready" /> : <span className="text-xs text-muted-foreground">Sin publicar</span>}
                                </div>
                                {active ? (
                                    <div className="mt-4 space-y-3 text-sm">
                                        <p className="truncate"><span className="text-muted-foreground">Versión:</span> {active.commitMessage || active.source} {active.commitSha && <span className="font-mono text-xs text-muted-foreground">{active.commitSha.slice(0, 7)}</span>}</p>
                                        <p className="text-muted-foreground">Publicada {rel(active.finishedAt)}{rt?.restarts ? ` · ${rt.restarts} reinicios` : ""}</p>
                                        {rt?.usage && (
                                            <div className="grid grid-cols-2 gap-3 pt-1">
                                                <div className="rounded-lg bg-muted/50 px-3 py-2"><p className="text-[11px] text-muted-foreground flex items-center gap-1"><Cpu className="w-3 h-3" />CPU</p><p className="font-medium tabular-nums">{rt.usage.cpuPercent.toFixed(1)}%</p></div>
                                                <div className="rounded-lg bg-muted/50 px-3 py-2"><p className="text-[11px] text-muted-foreground flex items-center gap-1"><MemoryStick className="w-3 h-3" />Memoria</p><p className="font-medium tabular-nums">{formatSize(rt.usage.memory)} / {formatSize(rt.usage.memoryLimit)}</p></div>
                                            </div>
                                        )}
                                    </div>
                                ) : (
                                    <p className="mt-4 text-sm text-muted-foreground">
                                        {env === "production" ? (p.repoUrl ? "Pulsa Desplegar o sube un ZIP para publicar." : "Sube un ZIP para publicar.") : "Las previews se publican desde Despliegues."}
                                    </p>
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
                                        <Button variant="outline" size="sm" className="rounded-md" onClick={() => setLogFor(`runtime:${active.id}`)}><Terminal className="w-3.5 h-3.5 mr-1" /> Logs</Button>
                                        <Button variant="outline" size="sm" className="rounded-md" onClick={() => axios.post(`${API}/api/deploy/projects/${id}/restart`, { environment: env }, { withCredentials: true }).then(load)}><RefreshCw className="w-3.5 h-3.5 mr-1" /> Reiniciar</Button>
                                    </div>
                                )}
                                {env === "preview" && p.repoUrl && (
                                    <Button variant="ghost" size="sm" className="mt-3 rounded-md" onClick={() => deploy("preview")}><Rocket className="w-3.5 h-3.5 mr-1" /> Desplegar en preview</Button>
                                )}
                            </section>
                        );
                    })}
                </div>
            )}

            {tab === "deployments" && (
                <div className="rounded-xl border border-border bg-background divide-y divide-border/70 overflow-hidden">
                    {p.deployments.length === 0 && <p className="px-5 py-12 text-center text-sm text-muted-foreground">Sin despliegues todavía.</p>}
                    {p.deployments.map((d: any) => (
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
                                <Button variant="outline" size="sm" className="rounded-md" onClick={() => setLogFor(d.id)}><Terminal className="w-3.5 h-3.5 mr-1" /> Build</Button>
                                {!d.active && ["ready", "superseded"].includes(d.status) && (
                                    <Button variant="outline" size="sm" className="rounded-md" onClick={() => axios.post(`${API}/api/deploy/deployments/${d.id}/rollback`, {}, { withCredentials: true }).then(r => { load(); setLogFor(r.data.id); }).catch(e => setError(e.response?.data?.message || "Rollback fallido"))}>
                                        <RotateCcw className="w-3.5 h-3.5 mr-1" /> Restaurar
                                    </Button>
                                )}
                            </div>
                        </div>
                    ))}
                </div>
            )}

            {tab === "settings" && <Settings project={p} reload={load} onDeleted={() => router.push("/dashboard/deployments")} />}

            <LogModal id={logFor} onClose={() => setLogFor(null)} />
        </div>
    );
}

function LogModal({ id, onClose }: { id: string | null; onClose: () => void }) {
    const [text, setText] = useState("");
    const [status, setStatus] = useState<string>("");
    const boxRef = useRef<HTMLPreElement>(null);
    const runtime = id?.startsWith("runtime:");
    const depId = runtime ? id!.slice(8) : id;

    useEffect(() => {
        if (!depId) return;
        setText(""); setStatus("");
        let alive = true;
        const tick = async () => {
            try {
                if (runtime) {
                    const { data } = await axios.get(`${API}/api/deploy/deployments/${depId}/runtime-logs?tail=500`, { withCredentials: true });
                    if (alive) setText(data.logs || data.note || "Sin salida todavía.");
                } else {
                    const { data } = await axios.get(`${API}/api/deploy/deployments/${depId}`, { withCredentials: true });
                    if (!alive) return;
                    setText(data.buildLog || "Esperando al worker…"); setStatus(data.status);
                    if (!isBusy(data.status)) return;
                }
            } catch { /* keep last */ }
            if (alive) setTimeout(tick, runtime ? 4000 : 1500);
        };
        tick();
        return () => { alive = false; };
    }, [depId, runtime]);

    useEffect(() => { const b = boxRef.current; if (b && b.scrollHeight - b.scrollTop - b.clientHeight < 80) b.scrollTop = b.scrollHeight; }, [text]);

    return (
        <Modal isOpen={!!id} onClose={onClose} title={runtime ? "Logs de la aplicación" : "Log del build"} width="max-w-4xl">
            {!runtime && status && <div className="mb-3"><Badge status={status} /></div>}
            <pre ref={boxRef} className="h-[60vh] overflow-auto rounded-lg bg-[#0b0b0c] text-[#d4d4d8] text-[12px] leading-relaxed p-4 font-mono whitespace-pre-wrap break-words">{text}</pre>
        </Modal>
    );
}

function Settings({ project: p, reload, onDeleted }: { project: any; reload: () => void; onDeleted: () => void }) {
    const [form, setForm] = useState({ repoUrl: p.repoUrl || "", branch: p.branch, installCommand: p.installCommand, buildCommand: p.buildCommand, outputDir: p.outputDir, startCommand: p.startCommand, rootDir: p.rootDir, appPort: p.appPort, cpu: p.cpu, memoryMb: p.memoryMb, autoDeploy: p.autoDeploy, gitToken: p.gitToken || "" });
    const [saved, setSaved] = useState("");
    const [envTab, setEnvTab] = useState<"production" | "preview">("production");
    const [envRows, setEnvRows] = useState<{ key: string; value: string; existing: boolean }[]>([]);
    const [newDomain, setNewDomain] = useState("");
    const [domainEnv, setDomainEnv] = useState<"production" | "preview">("production");
    const [msg, setMsg] = useState("");
    const [confirmDelete, setConfirmDelete] = useState(false);
    const [secret, setSecret] = useState(p.webhookSecret);

    useEffect(() => {
        setEnvRows(p.envVars.filter((v: any) => v.environment === envTab).map((v: any) => ({ key: v.key, value: "***", existing: true })));
    }, [p, envTab]);

    const save = async () => {
        setSaved("");
        try {
            await axios.patch(`${API}/api/deploy/projects/${p.id}`, { ...form, repoUrl: form.repoUrl || null, appPort: Number(form.appPort), cpu: Number(form.cpu), memoryMb: Number(form.memoryMb) }, { withCredentials: true });
            setSaved("Guardado. Se aplicará en el próximo despliegue."); reload();
        } catch (e: any) { setSaved(e.response?.data?.message || "No se pudo guardar"); }
    };

    const saveEnv = async () => {
        const vars: Record<string, string | null> = {};
        for (const k of p.envVars.filter((v: any) => v.environment === envTab).map((v: any) => v.key)) if (!envRows.some(r => r.key === k)) vars[k] = null;
        for (const r of envRows) if (r.key) vars[r.key] = r.value;
        try { await axios.put(`${API}/api/deploy/projects/${p.id}/env`, { environment: envTab, vars }, { withCredentials: true }); setMsg("Variables guardadas. Vuelve a desplegar para aplicarlas."); reload(); }
        catch (e: any) { setMsg(e.response?.data?.message || "Error al guardar variables"); }
    };

    const addDomain = async () => {
        setMsg("");
        try { const { data } = await axios.post(`${API}/api/deploy/projects/${p.id}/domains`, { hostname: newDomain, environment: domainEnv }, { withCredentials: true }); setNewDomain(""); if (!data.verified) setMsg(data.instructions || "Configura el DNS y pulsa Verificar."); reload(); }
        catch (e: any) { setMsg(e.response?.data?.message || "Dominio no válido"); }
    };

    const input = "w-full h-9 rounded-lg border border-border bg-background px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring";
    const section = "rounded-xl border border-border bg-background p-5 space-y-4";
    return (
        <div className="space-y-5">
            <section className={section}>
                <h2 className="font-medium">Build y ejecución</h2>
                <div className="grid sm:grid-cols-2 gap-3">
                    {([["repoUrl", "Repositorio (https)"], ["branch", "Rama de producción"], ["installCommand", "Instalación"], ["buildCommand", "Build"], ["outputDir", "Carpeta de salida"], ["startCommand", "Arranque (Node)"], ["rootDir", "Subcarpeta"], ["gitToken", "Token Git"]] as const).map(([k, l]) => (
                        <label key={k} className="space-y-1.5"><span className="text-xs text-muted-foreground">{l}</span>
                            <input className={cn(input, k !== "repoUrl" && k !== "gitToken" && "font-mono text-xs")} type={k === "gitToken" ? "password" : "text"} value={(form as any)[k]} onChange={e => setForm(f => ({ ...f, [k]: e.target.value }))} /></label>
                    ))}
                    <label className="space-y-1.5"><span className="text-xs text-muted-foreground">Puerto de la app (Node)</span><input type="number" className={input} value={form.appPort} onChange={e => setForm(f => ({ ...f, appPort: parseInt(e.target.value, 10) || 3000 }))} /></label>
                    <div className="grid grid-cols-2 gap-3">
                        <label className="space-y-1.5"><span className="text-xs text-muted-foreground">CPU (núcleos)</span><input type="number" step="0.1" min="0.1" max="2" className={input} value={form.cpu} onChange={e => setForm(f => ({ ...f, cpu: parseFloat(e.target.value) }))} /></label>
                        <label className="space-y-1.5"><span className="text-xs text-muted-foreground">Memoria (MB)</span><input type="number" min="64" max="2048" className={input} value={form.memoryMb} onChange={e => setForm(f => ({ ...f, memoryMb: parseInt(e.target.value, 10) }))} /></label>
                    </div>
                </div>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.autoDeploy} onChange={e => setForm(f => ({ ...f, autoDeploy: e.target.checked }))} className="accent-[var(--primary)]" /> Desplegar automáticamente en cada push a la rama de producción</label>
                <div className="flex items-center gap-3"><Button className="rounded-lg" onClick={save}>Guardar</Button>{saved && <span className="text-sm text-muted-foreground">{saved}</span>}</div>
            </section>

            <section className={section}>
                <div className="flex items-center justify-between">
                    <h2 className="font-medium flex items-center gap-2"><KeyRound className="w-4 h-4" /> Variables de entorno</h2>
                    <div className="flex rounded-md border border-border p-0.5 text-xs">
                        {(["production", "preview"] as const).map(e => <button key={e} onClick={() => setEnvTab(e)} className={cn("px-2.5 py-1 rounded", envTab === e ? "bg-muted font-medium" : "text-muted-foreground")}>{ENV_LABEL[e]}</button>)}
                    </div>
                </div>
                <p className="text-xs text-muted-foreground">Se guardan cifradas y nunca se muestran de nuevo. Disponibles en el build y en la ejecución.</p>
                <div className="space-y-2">
                    {envRows.map((r, i) => (
                        <div key={i} className="flex gap-2">
                            <input className={cn(input, "font-mono text-xs")} placeholder="NOMBRE" value={r.key} disabled={r.existing} onChange={e => setEnvRows(rows => rows.map((x, j) => j === i ? { ...x, key: e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, "_") } : x))} />
                            <input className={cn(input, "font-mono text-xs")} placeholder="valor" type={r.existing ? "password" : "text"} value={r.value} onFocus={() => r.existing && r.value === "***" && setEnvRows(rows => rows.map((x, j) => j === i ? { ...x, value: "" } : x))} onChange={e => setEnvRows(rows => rows.map((x, j) => j === i ? { ...x, value: e.target.value } : x))} />
                            <button onClick={() => setEnvRows(rows => rows.filter((_, j) => j !== i))} className="p-2 rounded-md text-muted-foreground hover:text-red-600 hover:bg-red-500/10" aria-label="Quitar"><Trash2 className="w-4 h-4" /></button>
                        </div>
                    ))}
                </div>
                <div className="flex gap-2">
                    <Button variant="outline" size="sm" className="rounded-md" onClick={() => setEnvRows(r => [...r, { key: "", value: "", existing: false }])}><Plus className="w-3.5 h-3.5 mr-1" /> Añadir</Button>
                    <Button size="sm" className="rounded-md" onClick={saveEnv}>Guardar variables</Button>
                </div>
            </section>

            <section className={section}>
                <h2 className="font-medium flex items-center gap-2"><Globe className="w-4 h-4" /> Dominios</h2>
                <ul className="divide-y divide-border/70 rounded-lg border border-border">
                    {p.domains.map((d: any) => (
                        <li key={d.id} className="flex items-center gap-3 px-3 py-2.5 text-sm">
                            <span className="flex-1 min-w-0 truncate">{d.hostname} <span className="text-xs text-muted-foreground">· {ENV_LABEL[d.environment]}</span></span>
                            {d.verified ? <span className="text-xs text-emerald-600 inline-flex items-center gap-1"><ShieldCheck className="w-3.5 h-3.5" />HTTPS</span>
                                : <span className="text-xs text-amber-600 truncate max-w-[40%]" title={d.lastCheck}>{d.lastCheck || "Pendiente"}</span>}
                            <button onClick={() => axios.post(`${API}/api/deploy/domains/${d.id}/verify`, {}, { withCredentials: true }).then(reload)} className="text-xs text-muted-foreground hover:text-foreground">Verificar</button>
                            {!d.isDefault && <button onClick={() => axios.delete(`${API}/api/deploy/domains/${d.id}`, { withCredentials: true }).then(reload)} className="p-1 rounded text-muted-foreground hover:text-red-600" aria-label="Quitar dominio"><Trash2 className="w-3.5 h-3.5" /></button>}
                        </li>
                    ))}
                </ul>
                <div className="flex flex-col sm:flex-row gap-2">
                    <input className={input} placeholder="www.midominio.com" value={newDomain} onChange={e => setNewDomain(e.target.value.trim().toLowerCase())} />
                    <select value={domainEnv} onChange={e => setDomainEnv(e.target.value as any)} className="h-9 rounded-lg border border-border bg-background px-2 text-sm"><option value="production">Producción</option><option value="preview">Preview</option></select>
                    <Button variant="outline" className="rounded-lg" onClick={addDomain} disabled={!newDomain}>Añadir</Button>
                </div>
                {msg && <p className="text-xs text-muted-foreground">{msg}</p>}
                <p className="text-xs text-muted-foreground">Para un dominio propio crea un registro <span className="font-mono">A</span> hacia la IP del servidor (sin proxy) y pulsa Verificar. El certificado HTTPS se emite automáticamente.</p>
            </section>

            {p.repoUrl && (
                <section className={section}>
                    <h2 className="font-medium flex items-center gap-2"><GitBranch className="w-4 h-4" /> Webhook de Git</h2>
                    <p className="text-xs text-muted-foreground">En GitHub: Settings → Webhooks → Add webhook. Content type <span className="font-mono">application/json</span>, evento <span className="font-mono">push</span>.</p>
                    <div className="space-y-2 text-sm">
                        <div className="flex items-center gap-2 rounded-lg bg-muted/50 px-3 py-2"><span className="text-xs text-muted-foreground w-16">URL</span><span className="font-mono text-xs truncate flex-1">{p.webhookUrl}</span><CopyBtn value={p.webhookUrl} /></div>
                        <div className="flex items-center gap-2 rounded-lg bg-muted/50 px-3 py-2"><span className="text-xs text-muted-foreground w-16">Secret</span><span className="font-mono text-xs truncate flex-1">{secret}</span><CopyBtn value={secret} /></div>
                    </div>
                    <Button variant="ghost" size="sm" className="rounded-md" onClick={() => axios.post(`${API}/api/deploy/projects/${p.id}/webhook-secret`, {}, { withCredentials: true }).then(r => setSecret(r.data.webhookSecret))}>Regenerar secret</Button>
                </section>
            )}

            <section className="rounded-xl border border-red-500/30 p-5 space-y-3">
                <h2 className="font-medium text-red-600 dark:text-red-400 flex items-center gap-2"><AlertTriangle className="w-4 h-4" /> Zona peligrosa</h2>
                <div className="flex flex-wrap gap-2">
                    <Button variant="outline" className="rounded-lg" onClick={() => axios.post(`${API}/api/deploy/projects/${p.id}/stop`, { environment: "production" }, { withCredentials: true }).then(reload)}><Power className="w-4 h-4 mr-1.5" /> Detener producción</Button>
                    <Button variant="destructive" className="rounded-lg" onClick={() => setConfirmDelete(true)}><Trash2 className="w-4 h-4 mr-1.5" /> Eliminar proyecto</Button>
                </div>
            </section>
            <ConfirmModal isOpen={confirmDelete} onClose={() => setConfirmDelete(false)} type="danger" confirmText="Eliminar"
                title={`¿Eliminar ${p.name}?`} message="Se detendrán sus contenedores, se borrarán sus builds y dejará de responder en sus dominios."
                onConfirm={() => axios.delete(`${API}/api/deploy/projects/${p.id}`, { withCredentials: true }).then(onDeleted)} />
        </div>
    );
}
