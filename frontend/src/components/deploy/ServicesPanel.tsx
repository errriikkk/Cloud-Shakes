"use client";

import { useCallback, useEffect, useState } from "react";
import axios from "axios";
import { Database, Plus, Loader2, RefreshCw, Download, Trash2, KeyRound, Terminal, HardDrive, ShieldCheck, Info } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { API, SERVICE_INFO, ServiceKind, isServer } from "@/lib/deploy";
import { formatSize } from "@/lib/share";
import { cn } from "@/lib/utils";
import { CopyBtn, ENV_LABEL, Meter, cardCls, inputCls } from "./ui";

type Svc = { id: string; environment: string; kind: ServiceKind; createdAt: string; variables: string[]; host: string; port: number; runtime: any };

export function ServicesPanel({ project: p, onChanged }: { project: any; onChanged: () => void }) {
    const [data, setData] = useState<{ services: Svc[]; dataVolumes: Record<string, number>; error?: string } | null>(null);
    const [env, setEnv] = useState<"production" | "preview">("production");
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState("");
    const [creds, setCreds] = useState<any>(null);
    const [logs, setLogs] = useState<{ title: string; text: string } | null>(null);
    const [toDelete, setToDelete] = useState<Svc | null>(null);
    const [confirm, setConfirm] = useState("");

    const load = useCallback(() => axios.get(`${API}/api/deploy/projects/${p.id}/services`, { withCredentials: true }).then(r => setData(r.data)).catch(() => setData({ services: [], dataVolumes: {} })), [p.id]);
    useEffect(() => { load(); const t = setInterval(load, 10000); return () => clearInterval(t); }, [load]);

    const add = async (kind: ServiceKind) => {
        setBusy(kind); setError("");
        try { await axios.post(`${API}/api/deploy/projects/${p.id}/services`, { kind, environment: env }, { withCredentials: true }); await load(); onChanged(); }
        catch (e: any) { setError(e.response?.data?.message || "No se pudo crear el servicio"); }
        finally { setBusy(null); }
    };
    const act = async (s: Svc, what: "restart") => {
        setBusy(s.id);
        try { await axios.post(`${API}/api/deploy/projects/${p.id}/services/${s.id}/${what}`, {}, { withCredentials: true }); await load(); }
        catch (e: any) { setError(e.response?.data?.message || "Operación fallida"); }
        finally { setBusy(null); }
    };
    const showCreds = async (s: Svc) => {
        try { const { data } = await axios.get(`${API}/api/deploy/projects/${p.id}/services/${s.id}/credentials`, { withCredentials: true }); setCreds({ ...data, kind: s.kind }); }
        catch (e: any) { setError(e.response?.data?.message || "No disponible"); }
    };
    const showLogs = async (s: Svc) => {
        const { data } = await axios.get(`${API}/api/deploy/projects/${p.id}/services/${s.id}/logs`, { withCredentials: true }).catch(() => ({ data: { logs: "" } }));
        setLogs({ title: `${SERVICE_INFO[s.kind].label} · ${ENV_LABEL[s.environment]}`, text: data.logs || data.note || "Sin salida." });
    };
    const remove = async () => {
        if (!toDelete) return;
        setBusy(toDelete.id);
        try {
            await axios.delete(`${API}/api/deploy/projects/${p.id}/services/${toDelete.id}`, { data: { confirm }, withCredentials: true });
            setToDelete(null); setConfirm(""); await load(); onChanged();
        } catch (e: any) { setError(e.response?.data?.message || "No se pudo eliminar"); }
        finally { setBusy(null); }
    };

    if (!isServer(p.runtime)) {
        return (
            <div className={cn(cardCls, "p-8 text-center")}>
                <Database className="w-6 h-6 mx-auto text-muted-foreground" />
                <p className="mt-3 font-medium">Los sitios estáticos no usan servicios</p>
                <p className="text-sm text-muted-foreground mt-1">Cambia el runtime a Node.js o Python en Ajustes para añadir PostgreSQL o Redis.</p>
            </div>
        );
    }
    if (!data) return <div className="py-16 flex justify-center"><Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /></div>;

    const list = data.services.filter(s => s.environment === env);
    const has = (k: ServiceKind) => list.some(s => s.kind === k);
    const dataBytes = data.dataVolumes?.[env];

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex rounded-lg border border-border p-0.5 text-sm">
                    {(["production", "preview"] as const).map(e => <button key={e} onClick={() => setEnv(e)} className={cn("px-3 py-1 rounded-md", env === e ? "bg-muted font-medium" : "text-muted-foreground")}>{ENV_LABEL[e]}</button>)}
                </div>
                <div className="flex gap-2">
                    {(Object.keys(SERVICE_INFO) as ServiceKind[]).filter(k => !has(k)).map(k => (
                        <Button key={k} variant="outline" size="sm" className="rounded-lg" onClick={() => add(k)} disabled={!!busy}>
                            {busy === k ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : <Plus className="w-3.5 h-3.5 mr-1.5" />}{SERVICE_INFO[k].label.split(" ")[0]}
                        </Button>
                    ))}
                </div>
            </div>
            {error && <div className="rounded-lg border border-red-500/30 bg-red-500/5 px-4 py-2.5 text-sm text-red-700 dark:text-red-400">{error}</div>}
            {busy && ["postgres", "redis"].includes(busy) && <p className="text-xs text-muted-foreground">Creando el servicio y esperando a que esté listo (la primera vez descarga la imagen)…</p>}

            {list.length === 0 ? (
                <div className={cn(cardCls, "p-8 text-center")}>
                    <Database className="w-6 h-6 mx-auto text-muted-foreground" />
                    <p className="mt-3 font-medium">Sin servicios en {ENV_LABEL[env].toLowerCase()}</p>
                    <p className="text-sm text-muted-foreground mt-1 max-w-md mx-auto">Añade PostgreSQL o Redis: se crean en una red privada del proyecto, con datos persistentes, y tu app recibe la conexión como variables de entorno.</p>
                </div>
            ) : (
                <div className="grid lg:grid-cols-2 gap-4">
                    {list.map(s => {
                        const info = SERVICE_INFO[s.kind];
                        const rt = s.runtime;
                        const running = rt?.state === "running";
                        return (
                            <section key={s.id} className={cn(cardCls, "p-5 space-y-4")}>
                                <div className="flex items-start justify-between gap-3">
                                    <div className="flex items-center gap-3">
                                        <span className={cn("w-9 h-9 rounded-lg text-white flex items-center justify-center", info.color)}><Database className="w-4 h-4" /></span>
                                        <div>
                                            <p className="font-medium">{info.label}</p>
                                            <p className="text-xs text-muted-foreground font-mono">{s.host}:{s.port}</p>
                                        </div>
                                    </div>
                                    <span className={cn("inline-flex items-center gap-1.5 text-xs", running ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600")}>
                                        <span className={cn("w-1.5 h-1.5 rounded-full", running ? "bg-emerald-500" : "bg-amber-500")} />{running ? "En marcha" : rt ? rt.state : "Se crea al desplegar"}
                                    </span>
                                </div>
                                {rt && (
                                    <div className="grid grid-cols-2 gap-3 text-xs">
                                        <div className="space-y-1.5">
                                            <p className="text-muted-foreground">Memoria</p>
                                            {rt.usage ? <><p className="font-medium tabular-nums">{formatSize(rt.usage.memory)} / {formatSize(rt.usage.memoryLimit)}</p><Meter value={rt.usage.memory} max={rt.usage.memoryLimit} /></> : <p>—</p>}
                                        </div>
                                        <div className="space-y-1.5">
                                            <p className="text-muted-foreground flex items-center gap-1"><HardDrive className="w-3 h-3" />Datos</p>
                                            <p className="font-medium tabular-nums">{rt.diskBytes != null ? formatSize(rt.diskBytes) : "calculando…"}</p>
                                        </div>
                                    </div>
                                )}
                                <div>
                                    <p className="text-[11px] text-muted-foreground mb-1.5">Variables que recibe la app</p>
                                    <div className="flex flex-wrap gap-1">{s.variables.map(v => <span key={v} className="px-1.5 py-0.5 rounded bg-muted font-mono text-[11px]">{v}</span>)}</div>
                                </div>
                                <div className="flex flex-wrap gap-1.5 pt-1 border-t border-border">
                                    <Button variant="ghost" size="sm" className="rounded-md" onClick={() => showCreds(s)}><KeyRound className="w-3.5 h-3.5 mr-1" />Conexión</Button>
                                    <Button variant="ghost" size="sm" className="rounded-md" onClick={() => showLogs(s)} disabled={!rt}><Terminal className="w-3.5 h-3.5 mr-1" />Logs</Button>
                                    <Button variant="ghost" size="sm" className="rounded-md" onClick={() => act(s, "restart")} disabled={!rt || busy === s.id}><RefreshCw className={cn("w-3.5 h-3.5 mr-1", busy === s.id && "animate-spin")} />Reiniciar</Button>
                                    {s.kind === "postgres" && running && (
                                        <a href={`${API}/api/deploy/projects/${p.id}/services/${s.id}/dump`} className="inline-flex items-center h-8 px-3 rounded-md text-sm hover:bg-muted"><Download className="w-3.5 h-3.5 mr-1" />Copia (pg_dump)</a>
                                    )}
                                    <Button variant="ghost" size="sm" className="rounded-md ml-auto text-red-600 hover:text-red-600" onClick={() => { setToDelete(s); setConfirm(""); }}><Trash2 className="w-3.5 h-3.5 mr-1" />Eliminar</Button>
                                </div>
                            </section>
                        );
                    })}
                </div>
            )}

            <div className={cn(cardCls, "p-4 flex items-start gap-3 text-sm")}>
                <HardDrive className="w-4 h-4 mt-0.5 text-muted-foreground" />
                <div className="flex-1">
                    <p className="font-medium">Almacenamiento persistente <span className="font-mono text-xs text-muted-foreground">/data</span></p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                        {p.persistentStorage ? <>Activado · {dataBytes != null ? `${formatSize(dataBytes)} usados` : "se crea en el próximo despliegue"}. Disponible en <span className="font-mono">DATA_DIR</span>; se conserva entre versiones.</> : "Desactivado. Actívalo en Ajustes → Ejecución para guardar archivos (subidas, SQLite…) que sobrevivan a cada despliegue."}
                    </p>
                </div>
            </div>
            <p className="text-xs text-muted-foreground flex items-start gap-1.5"><ShieldCheck className="w-3.5 h-3.5 mt-px shrink-0" /> Los servicios no tienen puertos públicos ni salida a internet: solo los contenedores de este proyecto y entorno pueden conectarse. Tras añadir o quitar un servicio, vuelve a desplegar para que la app reciba los cambios.</p>

            <Modal isOpen={!!creds} onClose={() => setCreds(null)} title="Conexión" width="max-w-lg">
                {creds && (
                    <div className="space-y-3 text-sm">
                        <p className="text-xs text-muted-foreground flex items-start gap-1.5"><Info className="w-3.5 h-3.5 mt-px shrink-0" /> Solo funciona desde las apps de este proyecto (red privada). Tu app ya la recibe en {creds.kind === "postgres" ? "DATABASE_URL" : "REDIS_URL"}.</p>
                        <div className="flex items-center gap-2 rounded-lg bg-muted/60 px-3 py-2"><span className="font-mono text-xs break-all flex-1">{creds.url}</span><CopyBtn value={creds.url} /></div>
                        <div className="grid grid-cols-2 gap-2 text-xs">
                            {Object.entries(creds).filter(([k]) => !["url", "kind"].includes(k)).map(([k, v]) => (
                                <div key={k} className="rounded-lg border border-border px-3 py-2"><p className="text-muted-foreground">{k}</p><p className="font-mono break-all">{String(v)}</p></div>
                            ))}
                        </div>
                    </div>
                )}
            </Modal>
            <Modal isOpen={!!logs} onClose={() => setLogs(null)} title={logs?.title} width="max-w-4xl">
                <pre className="h-[60vh] overflow-auto rounded-lg bg-[#0b0b0c] text-[#d4d4d8] text-[12px] leading-relaxed p-4 font-mono whitespace-pre-wrap break-words">{logs?.text}</pre>
            </Modal>
            <Modal isOpen={!!toDelete} onClose={() => setToDelete(null)} title={`¿Eliminar ${toDelete ? SERVICE_INFO[toDelete.kind].label : ""}?`} width="max-w-md">
                <div className="space-y-4 text-sm">
                    <p>Se borrará el servicio de <b>{toDelete && ENV_LABEL[toDelete.environment]}</b> <b>y todos sus datos</b>. No se puede deshacer.{toDelete?.kind === "postgres" && " Descarga antes una copia si la necesitas."}</p>
                    <label className="block space-y-1.5"><span className="text-xs text-muted-foreground">Escribe <span className="font-mono text-foreground">{p.slug}</span> para confirmar</span>
                        <input className={inputCls} value={confirm} onChange={e => setConfirm(e.target.value)} autoFocus /></label>
                    <div className="flex justify-end gap-2">
                        <Button variant="ghost" className="rounded-lg" onClick={() => setToDelete(null)}>Cancelar</Button>
                        <Button variant="destructive" className="rounded-lg" disabled={confirm !== p.slug || !!busy} isLoading={!!busy && busy === toDelete?.id} onClick={remove}>Eliminar con datos</Button>
                    </div>
                </div>
            </Modal>
        </div>
    );
}
