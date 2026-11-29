"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import axios from "axios";
import { Rocket, Plus, GitBranch, Globe, Loader2, AlertTriangle, Upload } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { API, PRESETS, STATUS, rel } from "@/lib/deploy";
import { cn } from "@/lib/utils";

export default function DeploymentsPage() {
    useDocumentTitle("Deployments");
    const router = useRouter();
    const [projects, setProjects] = useState<any[] | null>(null);
    const [status, setStatus] = useState<any>(null);
    const [open, setOpen] = useState(false);
    const [error, setError] = useState("");

    const load = () => axios.get(`${API}/api/deploy/projects`, { withCredentials: true })
        .then(r => setProjects(r.data))
        .catch(e => { setProjects([]); setError(e.response?.status === 403 ? "Necesitas el permiso de despliegue (o ser administrador)." : "No se pudieron cargar los proyectos."); });

    useEffect(() => {
        load();
        axios.get(`${API}/api/deploy/status`, { withCredentials: true }).then(r => setStatus(r.data)).catch(() => {});
        const t = setInterval(load, 10_000);
        return () => clearInterval(t);
    }, []);

    return (
        <div className="space-y-6">
            <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                <div>
                    <h1 className="text-2xl font-semibold tracking-tight">Deployments</h1>
                    <p className="text-sm text-muted-foreground">Publica tus webs y APIs en tu propio servidor, con HTTPS y subdominio automático.</p>
                </div>
                <Button className="rounded-lg" onClick={() => setOpen(true)}><Plus className="w-4 h-4 mr-1.5" /> Nuevo proyecto</Button>
            </header>

            {status?.deployer === "unavailable" && (
                <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-sm text-amber-700 dark:text-amber-400">
                    <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" /> El servicio de despliegues no responde: {status.error}
                </div>
            )}
            {error && <div className="rounded-lg border border-red-500/30 bg-red-500/5 px-4 py-3 text-sm text-red-700 dark:text-red-400">{error}</div>}

            {projects === null ? (
                <div className="py-24 flex justify-center"><Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /></div>
            ) : projects.length === 0 && !error ? (
                <div className="rounded-xl border border-dashed border-border py-20 text-center">
                    <div className="w-12 h-12 rounded-xl bg-muted mx-auto flex items-center justify-center"><Rocket className="w-5 h-5" /></div>
                    <p className="mt-4 font-medium">Tu primer despliegue</p>
                    <p className="text-sm text-muted-foreground mt-1 max-w-sm mx-auto">Conecta un repositorio Git o sube un ZIP. Cada proyecto recibe su propio subdominio con HTTPS.</p>
                    <Button className="mt-6 rounded-lg" onClick={() => setOpen(true)}><Plus className="w-4 h-4 mr-1.5" /> Crear proyecto</Button>
                </div>
            ) : (
                <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-4">
                    {projects.map(p => {
                        const last = p.deployments?.[0];
                        const st = STATUS[last?.status] || null;
                        const prod = p.domains.find((d: any) => d.environment === "production" && d.verified);
                        const live = p.active?.some((a: any) => a.environment === "production");
                        return (
                            <Link key={p.id} href={`/dashboard/deployments/${p.id}`}
                                className="group rounded-xl border border-border bg-background p-5 hover:border-foreground/20 hover:shadow-sm transition-[border-color,box-shadow]">
                                <div className="flex items-start justify-between gap-3">
                                    <div className="min-w-0">
                                        <p className="font-medium truncate">{p.name}</p>
                                        <p className="text-xs text-muted-foreground truncate flex items-center gap-1 mt-1">
                                            <Globe className="w-3 h-3" /> {prod?.hostname || "sin dominio verificado"}
                                        </p>
                                    </div>
                                    <span className={cn("inline-flex items-center gap-1.5 text-xs shrink-0", live ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground")}>
                                        <span className={cn("w-1.5 h-1.5 rounded-full", live ? "bg-emerald-500" : "bg-zinc-400")} />{live ? "En línea" : "Sin publicar"}
                                    </span>
                                </div>
                                <div className="mt-5 pt-4 border-t border-border text-xs text-muted-foreground space-y-1.5">
                                    <p className="flex items-center gap-1.5 truncate">
                                        {p.repoUrl ? <><GitBranch className="w-3.5 h-3.5" /> {p.repoUrl.replace(/^https:\/\/(www\.)?/, "")} · {p.branch}</> : <><Upload className="w-3.5 h-3.5" /> Subida manual (ZIP)</>}
                                    </p>
                                    {last ? (
                                        <p className="flex items-center gap-1.5">
                                            <span className={cn("w-1.5 h-1.5 rounded-full", st?.dot)} />
                                            <span className={st?.text}>{st?.label}</span> · {last.commitMessage ? <span className="truncate">{last.commitMessage}</span> : last.source} · {rel(last.createdAt)}
                                        </p>
                                    ) : <p>Aún sin despliegues</p>}
                                </div>
                            </Link>
                        );
                    })}
                </div>
            )}

            <NewProjectModal open={open} onClose={() => setOpen(false)} onCreated={(id) => router.push(`/dashboard/deployments/${id}`)} baseDomain={status?.baseDomain || "shakes.es"} />
        </div>
    );
}

function NewProjectModal({ open, onClose, onCreated, baseDomain }: { open: boolean; onClose: () => void; onCreated: (id: string) => void; baseDomain: string }) {
    const [name, setName] = useState("");
    const [source, setSource] = useState<"git" | "zip">("git");
    const [repoUrl, setRepoUrl] = useState("");
    const [branch, setBranch] = useState("main");
    const [gitToken, setGitToken] = useState("");
    const [preset, setPreset] = useState(PRESETS[1]);
    const [advanced, setAdvanced] = useState(false);
    const [cmds, setCmds] = useState({ installCommand: preset.installCommand, buildCommand: preset.buildCommand, outputDir: preset.outputDir, startCommand: preset.startCommand, appPort: preset.appPort, rootDir: "" });
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");

    useEffect(() => { setCmds(c => ({ ...c, installCommand: preset.installCommand, buildCommand: preset.buildCommand, outputDir: preset.outputDir, startCommand: preset.startCommand, appPort: preset.appPort })); }, [preset]);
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
                runtime: preset.runtime, ...cmds,
            }, { withCredentials: true });
            if (source === "git") await axios.post(`${API}/api/deploy/projects/${data.id}/deployments`, { environment: "production" }, { withCredentials: true }).catch(() => {});
            onCreated(data.id);
        } catch (e: any) {
            setError(e.response?.data?.message || "No se pudo crear el proyecto");
        } finally { setBusy(false); }
    };

    const input = "w-full h-9 rounded-lg border border-border bg-background px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring";
    return (
        <Modal isOpen={open} onClose={onClose} title="Nuevo proyecto" width="max-w-xl">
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
                            <input className={input} value={repoUrl} onChange={e => setRepoUrl(e.target.value.trim())} placeholder="https://github.com/usuario/mi-web" /></label>
                        <div className="grid grid-cols-2 gap-3">
                            <label className="block space-y-1.5"><span className="text-[13px] font-medium">Rama de producción</span>
                                <input className={input} value={branch} onChange={e => setBranch(e.target.value.trim())} /></label>
                            <label className="block space-y-1.5"><span className="text-[13px] font-medium">Token (repos privados)</span>
                                <input className={input} type="password" value={gitToken} onChange={e => setGitToken(e.target.value)} placeholder="opcional" autoComplete="off" /></label>
                        </div>
                    </div>
                )}

                <label className="block space-y-1.5"><span className="text-[13px] font-medium">Nombre</span>
                    <input className={input} value={name} onChange={e => setName(e.target.value)} placeholder="mi-web" />
                    {slug && <span className="block text-xs text-muted-foreground">Se publicará en <span className="font-mono text-foreground">https://{slug}.{baseDomain}</span></span>}
                </label>

                <div className="space-y-1.5">
                    <span className="text-[13px] font-medium">Tipo de proyecto</span>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                        {PRESETS.map(p => (
                            <button key={p.id} onClick={() => setPreset(p)} className={cn("rounded-lg border px-3 py-2 text-left", preset.id === p.id ? "border-foreground ring-1 ring-foreground/20" : "border-border hover:bg-muted/40")}>
                                <p className="text-[13px] font-medium">{p.label}</p>
                                <p className="text-[11px] text-muted-foreground">{p.hint}</p>
                            </button>
                        ))}
                    </div>
                </div>

                <button onClick={() => setAdvanced(a => !a)} className="text-[13px] text-muted-foreground hover:text-foreground">{advanced ? "▾" : "▸"} Ajustes de build</button>
                {advanced && (
                    <div className="grid grid-cols-2 gap-3">
                        {([["installCommand", "Instalación"], ["buildCommand", "Build"], ["outputDir", "Carpeta de salida"], ["startCommand", "Arranque (Node)"], ["rootDir", "Subcarpeta (monorepo)"]] as const).map(([k, l]) => (
                            <label key={k} className="block space-y-1.5"><span className="text-xs text-muted-foreground">{l}</span>
                                <input className={cn(input, "font-mono text-xs")} value={(cmds as any)[k]} onChange={e => setCmds(c => ({ ...c, [k]: e.target.value }))} /></label>
                        ))}
                        {preset.runtime === "node" && (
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
