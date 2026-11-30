"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import axios from "axios";
import { Rocket, Plus, GitBranch, Globe, Loader2, AlertTriangle, Upload, Database, Box, ExternalLink, Terminal, Settings as SettingsIcon, Copy } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { API, RUNTIME_LABEL, SERVICE_INFO, STATUS, ServiceKind, defaultVersion, isServer, rel } from "@/lib/deploy";
import { NewProjectModal } from "@/components/deploy/NewProjectModal";
import { useContextMenu } from "@/components/ui/ContextMenu";
import { cn } from "@/lib/utils";

export default function DeploymentsPage() {
    useDocumentTitle("Deployments");
    const router = useRouter();
    const [projects, setProjects] = useState<any[] | null>(null);
    const [status, setStatus] = useState<any>(null);
    const [open, setOpen] = useState(false);
    const [error, setError] = useState("");
    const menu = useContextMenu();
    const projectMenu = (e: React.MouseEvent, p: any) => {
        const prod = p.domains?.find((d: any) => d.environment === "production" && d.verified);
        const go = (tab: string) => router.push(`/dashboard/deployments/${p.id}#${tab}`);
        menu.open(e, [
            { label: "Abrir proyecto", icon: ExternalLink, onSelect: () => router.push(`/dashboard/deployments/${p.id}`) },
            { label: "Visitar sitio", icon: Globe, onSelect: () => prod && window.open(`https://${prod.hostname}`, "_blank"), disabled: !prod },
            { type: "separator" },
            ...(p.repoUrl ? [{ label: "Desplegar ahora", icon: Rocket, onSelect: () => axios.post(`${API}/api/deploy/projects/${p.id}/deployments`, { environment: "production" }, { withCredentials: true }).then(() => go("deployments")).catch(() => {}) }] : []),
            { label: "Logs", icon: Terminal, onSelect: () => go("logs") },
            { label: "Ajustes", icon: SettingsIcon, onSelect: () => go("settings") },
            { type: "separator" },
            { label: "Copiar URL", icon: Copy, onSelect: () => prod && navigator.clipboard.writeText(`https://${prod.hostname}`), disabled: !prod },
        ], p.name);
    };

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
                            <Link key={p.id} href={`/dashboard/deployments/${p.id}`} onContextMenu={e => projectMenu(e, p)}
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
                                    <p className="flex items-center gap-1.5 truncate">
                                        <Box className="w-3.5 h-3.5" /> {RUNTIME_LABEL[p.runtime as keyof typeof RUNTIME_LABEL]}{isServer(p.runtime) ? ` ${p.runtimeVersion || defaultVersion(p.runtime)}` : ""}
                                        {(p.services || []).length > 0 && <> · <Database className="w-3.5 h-3.5" /> {Array.from(new Set<string>((p.services || []).map((x: any) => x.kind))).map(k => SERVICE_INFO[k as ServiceKind].label.split(" ")[0]).join(", ")}</>}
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

            {menu.element}
            <NewProjectModal open={open} onClose={() => setOpen(false)} onCreated={(id) => router.push(`/dashboard/deployments/${id}`)} baseDomain={status?.baseDomain || "shakes.es"} />
        </div>
    );
}
