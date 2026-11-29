"use client";

import { useEffect, useState } from "react";
import axios from "axios";
import { GitBranch, Upload, Database, HardDrive } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { API, PRESETS, SERVICE_INFO, VERSIONS, ServiceKind, defaultVersion, isServer } from "@/lib/deploy";
import { cn } from "@/lib/utils";

export function NewProjectModal({ open, onClose, onCreated, baseDomain }: { open: boolean; onClose: () => void; onCreated: (id: string) => void; baseDomain: string }) {
    const [name, setName] = useState("");
    const [source, setSource] = useState<"git" | "zip">("git");
    const [repoUrl, setRepoUrl] = useState("");
    const [branch, setBranch] = useState("main");
    const [gitToken, setGitToken] = useState("");
    const [group, setGroup] = useState<"web" | "backend">("web");
    const [preset, setPreset] = useState(PRESETS[1]);
    const [advanced, setAdvanced] = useState(false);
    const [cmds, setCmds] = useState({ installCommand: "", buildCommand: "", outputDir: "", startCommand: "", releaseCommand: "", healthCheckPath: "/", appPort: 3000, rootDir: "", runtimeVersion: "" });
    const [services, setServices] = useState<ServiceKind[]>([]);
    const [persistentStorage, setPersistentStorage] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const server = isServer(preset.runtime);

    useEffect(() => {
        setCmds(c => ({ ...c, installCommand: preset.installCommand, buildCommand: preset.buildCommand, outputDir: preset.outputDir, startCommand: preset.startCommand, releaseCommand: preset.releaseCommand || "", healthCheckPath: preset.healthCheckPath || "/", appPort: preset.appPort, runtimeVersion: "" }));
        setServices(preset.services || []);
    }, [preset]);
    useEffect(() => { if (open) { setError(""); setBusy(false); } }, [open]);
    useEffect(() => {
        if (!name && repoUrl) { const m = /\/([^/]+?)(\.git)?$/.exec(repoUrl); if (m) setName(m[1]); }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [repoUrl]);

    const slug = name.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

    const create = async () => {
        setBusy(true); setError("");
        try {
            const { data } = await axios.post(`${API}/api/deploy/projects`, {
                name, repoUrl: source === "git" ? repoUrl : null, branch, gitToken: source === "git" && gitToken ? gitToken : null,
                runtime: preset.runtime, ...cmds, runtimeVersion: server ? cmds.runtimeVersion : "",
                services: server ? services : [], persistentStorage: server && persistentStorage,
            }, { withCredentials: true });
            if (source === "git") await axios.post(`${API}/api/deploy/projects/${data.id}/deployments`, { environment: "production" }, { withCredentials: true }).catch(() => {});
            onCreated(data.id);
        } catch (e: any) {
            setError(e.response?.data?.message || "No se pudo crear el proyecto");
        } finally { setBusy(false); }
    };

    const input = "w-full h-9 rounded-lg border border-border bg-background px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring";
    const toggleSvc = (k: ServiceKind) => setServices(s => (s.includes(k) ? s.filter(x => x !== k) : [...s, k]));
    const fields: [string, string][] = [
        ["installCommand", "Instalación"], ["buildCommand", "Build"],
        ...(server ? [["startCommand", "Arranque"], ["releaseCommand", "Release (migraciones)"], ["healthCheckPath", "Health check"]] as [string, string][] : [["outputDir", "Carpeta de salida"]] as [string, string][]),
        ["rootDir", "Subcarpeta (monorepo)"],
    ];

    return (
        <Modal isOpen={open} onClose={onClose} title="Nuevo proyecto" width="max-w-2xl">
            <div className="space-y-5">
                <div className="grid grid-cols-2 gap-2">
                    {(["git", "zip"] as const).map(s => (
                        <button key={s} onClick={() => setSource(s)} className={cn("rounded-lg border px-3 py-2.5 text-left text-sm", source === s ? "border-foreground ring-1 ring-foreground/20" : "border-border hover:bg-muted/40")}>
                            <p className="font-medium flex items-center gap-1.5">{s === "git" ? <><GitBranch className="w-4 h-4" /> Repositorio Git</> : <><Upload className="w-4 h-4" /> Subir ZIP</>}</p>
                            <p className="text-xs text-muted-foreground mt-0.5">{s === "git" ? "Despliega en cada push" : "Despliegue manual"}</p>
                        </button>
                    ))}
                </div>

                {source === "git" && (
                    <div className="space-y-3">
                        <label className="block space-y-1.5"><span className="text-[13px] font-medium">URL del repositorio (https)</span>
                            <input className={input} value={repoUrl} onChange={e => setRepoUrl(e.target.value.trim())} placeholder="https://github.com/usuario/mi-app" /></label>
                        <div className="grid grid-cols-2 gap-3">
                            <label className="block space-y-1.5"><span className="text-[13px] font-medium">Rama de producción</span>
                                <input className={input} value={branch} onChange={e => setBranch(e.target.value.trim())} /></label>
                            <label className="block space-y-1.5"><span className="text-[13px] font-medium">Token (repos privados)</span>
                                <input className={input} type="password" value={gitToken} onChange={e => setGitToken(e.target.value)} placeholder="opcional" autoComplete="off" /></label>
                        </div>
                    </div>
                )}

                <label className="block space-y-1.5"><span className="text-[13px] font-medium">Nombre</span>
                    <input className={input} value={name} onChange={e => setName(e.target.value)} placeholder="mi-app" />
                    {slug && <span className="block text-xs text-muted-foreground">Se publicará en <span className="font-mono text-foreground">https://{slug}.{baseDomain}</span></span>}
                </label>

                <div className="space-y-2">
                    <div className="flex items-center justify-between">
                        <span className="text-[13px] font-medium">Tipo de proyecto</span>
                        <div className="flex rounded-md border border-border p-0.5 text-xs">
                            {(["web", "backend"] as const).map(g => (
                                <button key={g} onClick={() => { setGroup(g); setPreset(PRESETS.find(x => x.group === g)!); }} className={cn("px-2.5 py-1 rounded", group === g ? "bg-muted font-medium" : "text-muted-foreground")}>
                                    {g === "web" ? "Web / frontend" : "Backend / API"}
                                </button>
                            ))}
                        </div>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                        {PRESETS.filter(x => x.group === group).map(x => (
                            <button key={x.id} onClick={() => setPreset(x)} className={cn("rounded-lg border px-3 py-2 text-left", preset.id === x.id ? "border-foreground ring-1 ring-foreground/20" : "border-border hover:bg-muted/40")}>
                                <p className="text-[13px] font-medium flex items-center gap-1.5">{x.label}{x.beta && <span className="text-[9px] uppercase tracking-wide px-1 rounded bg-muted text-muted-foreground">beta</span>}</p>
                                <p className="text-[11px] text-muted-foreground">{x.hint}</p>
                            </button>
                        ))}
                    </div>
                </div>

                {server && (
                    <div className="grid sm:grid-cols-[180px_1fr] gap-3 items-start">
                        <label className="block space-y-1.5"><span className="text-[13px] font-medium">Versión</span>
                            <select className={input} value={cmds.runtimeVersion} onChange={e => setCmds(c => ({ ...c, runtimeVersion: e.target.value }))}>
                                <option value="">Por defecto ({defaultVersion(preset.runtime)})</option>
                                {VERSIONS[preset.runtime === "python" ? "python" : "node"].map(v => <option key={v.value} value={v.value}>{v.label}</option>)}
                            </select></label>
                        <div className="space-y-1.5">
                            <span className="text-[13px] font-medium">Servicios</span>
                            <div className="flex flex-wrap gap-2">
                                {(Object.keys(SERVICE_INFO) as ServiceKind[]).map(k => (
                                    <label key={k} className={cn("flex items-center gap-2 rounded-lg border px-3 py-2 text-sm cursor-pointer", services.includes(k) ? "border-foreground/40 bg-muted/40" : "border-border")}>
                                        <input type="checkbox" checked={services.includes(k)} onChange={() => toggleSvc(k)} className="accent-[var(--primary)]" />
                                        <Database className="w-3.5 h-3.5" />{SERVICE_INFO[k].label}
                                    </label>
                                ))}
                                <label className={cn("flex items-center gap-2 rounded-lg border px-3 py-2 text-sm cursor-pointer", persistentStorage ? "border-foreground/40 bg-muted/40" : "border-border")}>
                                    <input type="checkbox" checked={persistentStorage} onChange={e => setPersistentStorage(e.target.checked)} className="accent-[var(--primary)]" />
                                    <HardDrive className="w-3.5 h-3.5" />Disco /data
                                </label>
                            </div>
                            <p className="text-[11px] text-muted-foreground">Privados para este proyecto; tu app recibe DATABASE_URL, REDIS_URL y DATA_DIR.</p>
                        </div>
                    </div>
                )}

                <button onClick={() => setAdvanced(a => !a)} className="text-[13px] text-muted-foreground hover:text-foreground">{advanced ? "▾" : "▸"} Comandos y ajustes de build</button>
                {advanced && (
                    <div className="grid grid-cols-2 gap-3">
                        {fields.map(([k, l]) => (
                            <label key={k} className="block space-y-1.5"><span className="text-xs text-muted-foreground">{l}</span>
                                <input className={cn(input, "font-mono text-xs")} value={(cmds as any)[k]} onChange={e => setCmds(c => ({ ...c, [k]: e.target.value }))} /></label>
                        ))}
                        {server && (
                            <label className="block space-y-1.5"><span className="text-xs text-muted-foreground">Puerto de la app</span>
                                <input type="number" className={cn(input, "font-mono text-xs")} value={cmds.appPort} onChange={e => setCmds(c => ({ ...c, appPort: parseInt(e.target.value, 10) || 3000 }))} /></label>
                        )}
                    </div>
                )}

                {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
                <div className="flex justify-end gap-2 pt-2 border-t border-border">
                    <Button variant="ghost" className="rounded-lg" onClick={onClose}>Cancelar</Button>
                    <Button className="rounded-lg" onClick={create} disabled={!name || (source === "git" && !/^https:\/\//.test(repoUrl)) || busy} isLoading={busy}>
                        {source === "git" ? "Crear y desplegar" : "Crear proyecto"}
                    </Button>
                </div>
            </div>
        </Modal>
    );
}
