"use client";

import { useEffect, useMemo, useState } from "react";
import axios from "axios";
import { Globe, GitBranch, KeyRound, Trash2, Plus, ShieldCheck, AlertTriangle, Power, FileUp, Cpu, Hammer, Play, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { API, RUNTIME_LABEL, Runtime, VERSIONS, defaultVersion, isServer, parseDotenv } from "@/lib/deploy";
import { cn } from "@/lib/utils";
import { CopyBtn, ENV_LABEL, cardCls, inputCls } from "./ui";

const SECTIONS = [
    { id: "general", label: "General", icon: Settings2 },
    { id: "build", label: "Build", icon: Hammer },
    { id: "runtime", label: "Ejecución", icon: Play },
    { id: "resources", label: "Recursos", icon: Cpu },
    { id: "env", label: "Variables", icon: KeyRound },
    { id: "domains", label: "Dominios", icon: Globe },
    { id: "git", label: "Git", icon: GitBranch },
    { id: "danger", label: "Zona peligrosa", icon: AlertTriangle },
] as const;

function Field({ label, hint, children, className }: { label: string; hint?: string; children: React.ReactNode; className?: string }) {
    return (
        <label className={cn("block space-y-1.5", className)}>
            <span className="text-[13px] font-medium">{label}</span>
            {children}
            {hint && <span className="block text-[11px] text-muted-foreground leading-snug">{hint}</span>}
        </label>
    );
}

export function ProjectSettings({ project: p, reload, onDeleted }: { project: any; reload: () => void; onDeleted: () => void }) {
    const initial = useMemo(() => ({
        name: p.name, description: p.description || "", repoUrl: p.repoUrl || "", branch: p.branch, gitToken: p.gitToken || "", autoDeploy: p.autoDeploy,
        runtime: p.runtime as Runtime, runtimeVersion: p.runtimeVersion || "", rootDir: p.rootDir, installCommand: p.installCommand, buildCommand: p.buildCommand,
        outputDir: p.outputDir, startCommand: p.startCommand, releaseCommand: p.releaseCommand || "", appPort: p.appPort, healthCheckPath: p.healthCheckPath || "/",
        cpu: p.cpu, memoryMb: p.memoryMb, persistentStorage: !!p.persistentStorage,
    }), [p]);
    const [form, setForm] = useState(initial);
    const [saved, setSaved] = useState<{ ok: boolean; text: string } | null>(null);
    const [saving, setSaving] = useState(false);
    useEffect(() => setForm(initial), [initial]);
    const dirty = JSON.stringify(form) !== JSON.stringify(initial);
    const set = (k: keyof typeof form, v: any) => setForm(f => ({ ...f, [k]: v }));
    const server = isServer(form.runtime);

    const save = async () => {
        setSaving(true); setSaved(null);
        try {
            await axios.patch(`${API}/api/deploy/projects/${p.id}`, {
                ...form, repoUrl: form.repoUrl || null, appPort: Number(form.appPort), cpu: Number(form.cpu), memoryMb: Number(form.memoryMb),
                runtimeVersion: server ? form.runtimeVersion : "",
            }, { withCredentials: true });
            setSaved({ ok: true, text: "Guardado. Se aplica en el próximo despliegue." }); reload();
        } catch (e: any) { setSaved({ ok: false, text: e.response?.data?.message || "No se pudo guardar" }); }
        finally { setSaving(false); }
    };

    // ---- env vars
    const [envTab, setEnvTab] = useState<"production" | "preview">("production");
    const [envRows, setEnvRows] = useState<{ key: string; value: string; existing: boolean }[]>([]);
    const [envMsg, setEnvMsg] = useState("");
    const [importOpen, setImportOpen] = useState(false);
    const [importText, setImportText] = useState("");
    useEffect(() => { setEnvRows(p.envVars.filter((v: any) => v.environment === envTab).map((v: any) => ({ key: v.key, value: "***", existing: true }))); }, [p, envTab]);
    const saveEnv = async (rows = envRows) => {
        const vars: Record<string, string | null> = {};
        for (const k of p.envVars.filter((v: any) => v.environment === envTab).map((v: any) => v.key)) if (!rows.some(r => r.key === k)) vars[k] = null;
        for (const r of rows) if (r.key) vars[r.key] = r.value;
        try { await axios.put(`${API}/api/deploy/projects/${p.id}/env`, { environment: envTab, vars }, { withCredentials: true }); setEnvMsg("Variables guardadas. Vuelve a desplegar para aplicarlas."); reload(); }
        catch (e: any) { setEnvMsg(e.response?.data?.message || "Error al guardar variables"); }
    };
    const applyImport = () => {
        const parsed = parseDotenv(importText);
        const rows = [...envRows];
        for (const [k, v] of Object.entries(parsed)) {
            const i = rows.findIndex(r => r.key === k);
            if (i >= 0) rows[i] = { key: k, value: v, existing: rows[i].existing }; else rows.push({ key: k, value: v, existing: false });
        }
        setEnvRows(rows); setImportOpen(false); setImportText("");
        setEnvMsg(`${Object.keys(parsed).length} variables importadas. Pulsa Guardar variables.`);
    };

    // ---- domains
    const [newDomain, setNewDomain] = useState("");
    const [domainEnv, setDomainEnv] = useState<"production" | "preview">("production");
    const [domainMsg, setDomainMsg] = useState("");
    const addDomain = async () => {
        setDomainMsg("");
        try { const { data } = await axios.post(`${API}/api/deploy/projects/${p.id}/domains`, { hostname: newDomain, environment: domainEnv }, { withCredentials: true }); setNewDomain(""); if (!data.verified) setDomainMsg(data.instructions || "Configura el DNS y pulsa Verificar."); reload(); }
        catch (e: any) { setDomainMsg(e.response?.data?.message || "Dominio no válido"); }
    };

    // ---- git / danger
    const [secret, setSecret] = useState(p.webhookSecret);
    const [deleteOpen, setDeleteOpen] = useState(false);
    const [confirm, setConfirm] = useState("");
    const [deleting, setDeleting] = useState(false);

    const section = cn(cardCls, "p-5 space-y-4 scroll-mt-20");
    const mono = cn(inputCls, "font-mono text-xs");

    return (
        <div className="grid lg:grid-cols-[180px_1fr] gap-6 items-start">
            <nav className="hidden lg:flex flex-col gap-0.5 sticky top-4">
                {SECTIONS.map(s => (
                    <a key={s.id} href={`#s-${s.id}`} className={cn("flex items-center gap-2 px-2.5 py-1.5 rounded-md text-sm text-muted-foreground hover:text-foreground hover:bg-muted", s.id === "danger" && "text-red-600/80")}>
                        <s.icon className="w-3.5 h-3.5" />{s.label}
                    </a>
                ))}
            </nav>

            <div className="space-y-5 min-w-0">
                <section id="s-general" className={section}>
                    <h2 className="font-medium">General</h2>
                    <div className="grid sm:grid-cols-2 gap-4">
                        <Field label="Nombre"><input className={inputCls} value={form.name} onChange={e => set("name", e.target.value)} /></Field>
                        <Field label="Subdominio" hint="Fijo: los dominios dependen de él."><input className={mono} value={`${p.slug}.shakes.es`} disabled /></Field>
                        <Field label="Descripción" className="sm:col-span-2"><input className={inputCls} value={form.description} maxLength={500} onChange={e => set("description", e.target.value)} placeholder="Para qué es este proyecto" /></Field>
                    </div>
                </section>

                <section id="s-build" className={section}>
                    <h2 className="font-medium">Build</h2>
                    <div className="grid sm:grid-cols-2 gap-4">
                        <Field label="Runtime">
                            <select className={inputCls} value={form.runtime} onChange={e => { const r = e.target.value as Runtime; setForm(f => ({ ...f, runtime: r, runtimeVersion: isServer(r) ? (f.runtime === r ? f.runtimeVersion : "") : "" })); }}>
                                {(Object.keys(RUNTIME_LABEL) as Runtime[]).map(r => <option key={r} value={r}>{RUNTIME_LABEL[r]}</option>)}
                            </select>
                        </Field>
                        <Field label="Versión" hint={server ? undefined : "Los sitios estáticos se compilan con Node 20 y se sirven con Caddy."}>
                            <select className={inputCls} value={form.runtimeVersion} disabled={!server} onChange={e => set("runtimeVersion", e.target.value)}>
                                <option value="">{server ? `Por defecto (${defaultVersion(form.runtime)})` : "—"}</option>
                                {server && VERSIONS[form.runtime === "python" ? "python" : "node"].map(v => <option key={v.value} value={v.value}>{v.label}</option>)}
                            </select>
                        </Field>
                        <Field label="Directorio raíz" hint="Para monorepos: carpeta del proyecto dentro del repo."><input className={mono} value={form.rootDir} onChange={e => set("rootDir", e.target.value)} placeholder="./" /></Field>
                        {!server && <Field label="Carpeta de salida" hint="Lo que se publica tras el build."><input className={mono} value={form.outputDir} onChange={e => set("outputDir", e.target.value)} /></Field>}
                        <Field label="Instalación" className="sm:col-span-2"><input className={mono} value={form.installCommand} onChange={e => set("installCommand", e.target.value)} placeholder={form.runtime === "python" ? "python -m venv .venv && pip install -r requirements.txt" : "npm ci"} /></Field>
                        <Field label="Build" className="sm:col-span-2"><input className={mono} value={form.buildCommand} onChange={e => set("buildCommand", e.target.value)} placeholder="npm run build" /></Field>
                    </div>
                    <p className="text-[11px] text-muted-foreground">El build se ejecuta en un contenedor aislado (sin acceso al servidor ni a otros proyectos) con tus variables de entorno disponibles.</p>
                </section>

                <section id="s-runtime" className={cn(section, !server && "opacity-70")}>
                    <h2 className="font-medium">Ejecución</h2>
                    {!server ? <p className="text-sm text-muted-foreground">Los sitios estáticos se sirven directamente; no hay proceso que arrancar.</p> : (
                        <div className="grid sm:grid-cols-2 gap-4">
                            <Field label="Comando de arranque" className="sm:col-span-2"><input className={mono} value={form.startCommand} onChange={e => set("startCommand", e.target.value)} placeholder={form.runtime === "python" ? "uvicorn main:app --host 0.0.0.0 --port $PORT" : "npm start"} /></Field>
                            <Field label="Comando de release" className="sm:col-span-2" hint="Se ejecuta antes de activar cada versión, con acceso a la base de datos (migraciones). Si falla, la versión anterior sigue activa.">
                                <input className={mono} value={form.releaseCommand} onChange={e => set("releaseCommand", e.target.value)} placeholder={form.runtime === "python" ? "python manage.py migrate --noinput" : "npx prisma migrate deploy"} />
                            </Field>
                            <Field label="Puerto" hint="La app debe escuchar en $PORT (0.0.0.0)."><input type="number" className={mono} value={form.appPort} onChange={e => set("appPort", parseInt(e.target.value, 10) || 3000)} /></Field>
                            <Field label="Ruta del health check" hint="Debe responder con un código < 500 antes de recibir tráfico."><input className={mono} value={form.healthCheckPath} onChange={e => set("healthCheckPath", e.target.value)} placeholder="/health" /></Field>
                            <label className="sm:col-span-2 flex items-start gap-3 rounded-lg border border-border p-3 cursor-pointer">
                                <input type="checkbox" className="mt-1 accent-[var(--primary)]" checked={form.persistentStorage} onChange={e => set("persistentStorage", e.target.checked)} />
                                <span><span className="text-sm font-medium">Almacenamiento persistente en <span className="font-mono">/data</span></span>
                                    <span className="block text-[11px] text-muted-foreground">Volumen propio por entorno que se conserva entre despliegues (subidas, SQLite, caché). Ruta en <span className="font-mono">DATA_DIR</span>.</span></span>
                            </label>
                        </div>
                    )}
                </section>

                <section id="s-resources" className={section}>
                    <h2 className="font-medium">Recursos</h2>
                    <div className="grid sm:grid-cols-2 gap-6">
                        <Field label={`CPU · ${Number(form.cpu).toFixed(1)} núcleos`} hint="Límite duro; la app no puede usar más.">
                            <input type="range" min="0.1" max="2" step="0.1" value={form.cpu} onChange={e => set("cpu", parseFloat(e.target.value))} className="w-full accent-[var(--primary)]" />
                        </Field>
                        <Field label={`Memoria · ${form.memoryMb} MB`} hint="Si la supera, el contenedor se reinicia.">
                            <input type="range" min="64" max="2048" step="64" value={form.memoryMb} onChange={e => set("memoryMb", parseInt(e.target.value, 10))} className="w-full accent-[var(--primary)]" />
                        </Field>
                    </div>
                    {!server && <p className="text-[11px] text-muted-foreground">Los sitios estáticos usan como máximo 0,5 núcleos y 256 MB.</p>}
                </section>


                <section id="s-env" className={section}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <h2 className="font-medium flex items-center gap-2"><KeyRound className="w-4 h-4" /> Variables de entorno</h2>
                        <div className="flex rounded-md border border-border p-0.5 text-xs">
                            {(["production", "preview"] as const).map(e => <button key={e} onClick={() => setEnvTab(e)} className={cn("px-2.5 py-1 rounded", envTab === e ? "bg-muted font-medium" : "text-muted-foreground")}>{ENV_LABEL[e]}</button>)}
                        </div>
                    </div>
                    <p className="text-xs text-muted-foreground">Cifradas en reposo y nunca se vuelven a mostrar. Disponibles en el build, el release y la ejecución. Las de los servicios (DATABASE_URL…) se añaden solas.</p>
                    <div className="space-y-2">
                        {envRows.length === 0 && <p className="text-sm text-muted-foreground">Sin variables en {ENV_LABEL[envTab].toLowerCase()}.</p>}
                        {envRows.map((r, i) => (
                            <div key={i} className="flex gap-2">
                                <input className={mono} placeholder="NOMBRE" value={r.key} disabled={r.existing} onChange={e => setEnvRows(rows => rows.map((x, j) => j === i ? { ...x, key: e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, "_") } : x))} />
                                <input className={mono} placeholder="valor" type={r.existing && r.value === "***" ? "password" : "text"} value={r.value} onFocus={() => r.existing && r.value === "***" && setEnvRows(rows => rows.map((x, j) => j === i ? { ...x, value: "" } : x))} onChange={e => setEnvRows(rows => rows.map((x, j) => j === i ? { ...x, value: e.target.value } : x))} />
                                <button onClick={() => setEnvRows(rows => rows.filter((_, j) => j !== i))} className="p-2 rounded-md text-muted-foreground hover:text-red-600 hover:bg-red-500/10" aria-label="Quitar"><Trash2 className="w-4 h-4" /></button>
                            </div>
                        ))}
                    </div>
                    <div className="flex flex-wrap gap-2">
                        <Button variant="outline" size="sm" className="rounded-md" onClick={() => setEnvRows(r => [...r, { key: "", value: "", existing: false }])}><Plus className="w-3.5 h-3.5 mr-1" /> Añadir</Button>
                        <Button variant="outline" size="sm" className="rounded-md" onClick={() => setImportOpen(true)}><FileUp className="w-3.5 h-3.5 mr-1" /> Importar .env</Button>
                        <Button size="sm" className="rounded-md" onClick={() => saveEnv()}>Guardar variables</Button>
                    </div>
                    {envMsg && <p className="text-xs text-muted-foreground">{envMsg}</p>}
                </section>

                <section id="s-domains" className={section}>
                    <h2 className="font-medium flex items-center gap-2"><Globe className="w-4 h-4" /> Dominios</h2>
                    <ul className="divide-y divide-border/70 rounded-lg border border-border">
                        {p.domains.map((d: any) => (
                            <li key={d.id} className="flex items-center gap-3 px-3 py-2.5 text-sm">
                                <span className="flex-1 min-w-0 truncate">{d.hostname} <span className="text-xs text-muted-foreground">· {ENV_LABEL[d.environment]}{d.isDefault ? " · automático" : ""}</span></span>
                                {d.verified ? <span className="text-xs text-emerald-600 inline-flex items-center gap-1"><ShieldCheck className="w-3.5 h-3.5" />HTTPS</span>
                                    : <span className="text-xs text-amber-600 truncate max-w-[40%]" title={d.lastCheck}>{d.lastCheck || "Pendiente"}</span>}
                                <button onClick={() => axios.post(`${API}/api/deploy/domains/${d.id}/verify`, {}, { withCredentials: true }).then(reload)} className="text-xs text-muted-foreground hover:text-foreground">Verificar</button>
                                {!d.isDefault && <button onClick={() => axios.delete(`${API}/api/deploy/domains/${d.id}`, { withCredentials: true }).then(reload)} className="p-1 rounded text-muted-foreground hover:text-red-600" aria-label="Quitar dominio"><Trash2 className="w-3.5 h-3.5" /></button>}
                            </li>
                        ))}
                    </ul>
                    <div className="flex flex-col sm:flex-row gap-2">
                        <input className={inputCls} placeholder="www.midominio.com" value={newDomain} onChange={e => setNewDomain(e.target.value.trim().toLowerCase())} />
                        <select value={domainEnv} onChange={e => setDomainEnv(e.target.value as any)} className="h-9 rounded-lg border border-border bg-background px-2 text-sm"><option value="production">Producción</option><option value="preview">Preview</option></select>
                        <Button variant="outline" className="rounded-lg" onClick={addDomain} disabled={!newDomain}>Añadir</Button>
                    </div>
                    {domainMsg && <p className="text-xs text-muted-foreground">{domainMsg}</p>}
                    <p className="text-xs text-muted-foreground">Para un dominio propio crea un registro <span className="font-mono">A</span> hacia la IP del servidor (sin proxy) y pulsa Verificar. El certificado HTTPS se emite automáticamente.</p>
                </section>

                <section id="s-git" className={section}>
                    <h2 className="font-medium flex items-center gap-2"><GitBranch className="w-4 h-4" /> Git</h2>
                    <div className="grid sm:grid-cols-2 gap-4">
                        <Field label="Repositorio (https)" className="sm:col-span-2"><input className={inputCls} value={form.repoUrl} onChange={e => set("repoUrl", e.target.value.trim())} placeholder="https://github.com/usuario/repo" /></Field>
                        <Field label="Rama de producción"><input className={mono} value={form.branch} onChange={e => set("branch", e.target.value.trim())} /></Field>
                        <Field label="Token (repos privados)" hint="Se guarda cifrado."><input className={inputCls} type="password" autoComplete="off" value={form.gitToken} onChange={e => set("gitToken", e.target.value)} /></Field>
                    </div>
                    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.autoDeploy} onChange={e => set("autoDeploy", e.target.checked)} className="accent-[var(--primary)]" /> Desplegar automáticamente en cada push a la rama de producción</label>
                    {p.repoUrl && (
                        <div className="space-y-2 pt-2 border-t border-border">
                            <p className="text-xs text-muted-foreground">Webhook (GitHub: Settings → Webhooks → Add webhook · <span className="font-mono">application/json</span> · evento <span className="font-mono">push</span>)</p>
                            <div className="flex items-center gap-2 rounded-lg bg-muted/50 px-3 py-2 text-sm"><span className="text-xs text-muted-foreground w-14">URL</span><span className="font-mono text-xs truncate flex-1">{p.webhookUrl}</span><CopyBtn value={p.webhookUrl} /></div>
                            <div className="flex items-center gap-2 rounded-lg bg-muted/50 px-3 py-2 text-sm"><span className="text-xs text-muted-foreground w-14">Secret</span><span className="font-mono text-xs truncate flex-1">{secret}</span><CopyBtn value={secret} /></div>
                            <Button variant="ghost" size="sm" className="rounded-md" onClick={() => axios.post(`${API}/api/deploy/projects/${p.id}/webhook-secret`, {}, { withCredentials: true }).then(r => setSecret(r.data.webhookSecret))}>Regenerar secret</Button>
                        </div>
                    )}
                </section>

                <section id="s-danger" className="rounded-xl border border-red-500/30 p-5 space-y-3 scroll-mt-20">
                    <h2 className="font-medium text-red-600 dark:text-red-400 flex items-center gap-2"><AlertTriangle className="w-4 h-4" /> Zona peligrosa</h2>
                    <div className="flex flex-wrap gap-2">
                        {(["production", "preview"] as const).map(env => (
                            <Button key={env} variant="outline" className="rounded-lg" onClick={() => axios.post(`${API}/api/deploy/projects/${p.id}/stop`, { environment: env }, { withCredentials: true }).then(reload)}><Power className="w-4 h-4 mr-1.5" /> Detener {ENV_LABEL[env].toLowerCase()}</Button>
                        ))}
                        <Button variant="destructive" className="rounded-lg" onClick={() => { setDeleteOpen(true); setConfirm(""); }}><Trash2 className="w-4 h-4 mr-1.5" /> Eliminar proyecto</Button>
                    </div>
                    <p className="text-xs text-muted-foreground">Detener deja los servicios y datos intactos; puedes volver a desplegar cuando quieras.</p>
                </section>

                <div className={cn("sticky bottom-3 z-10 flex items-center gap-3 rounded-xl border px-4 py-3 shadow-lg bg-background transition", dirty || saved ? "opacity-100" : "opacity-0 pointer-events-none")}>
                    <span className="text-sm flex-1">{saved ? <span className={saved.ok ? "text-emerald-600" : "text-red-600"}>{saved.text}</span> : "Tienes cambios sin guardar"}</span>
                    {dirty && <Button variant="ghost" size="sm" className="rounded-lg" onClick={() => { setForm(initial); setSaved(null); }}>Descartar</Button>}
                    <Button size="sm" className="rounded-lg" onClick={save} disabled={!dirty} isLoading={saving}>Guardar</Button>
                </div>
            </div>

            <Modal isOpen={importOpen} onClose={() => setImportOpen(false)} title={`Importar .env · ${ENV_LABEL[envTab]}`} width="max-w-lg">
                <div className="space-y-3">
                    <textarea value={importText} onChange={e => setImportText(e.target.value)} rows={10} placeholder={"API_KEY=...\nNEXT_PUBLIC_URL=https://..."} className="w-full rounded-lg border border-border bg-background p-3 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-ring" />
                    <p className="text-xs text-muted-foreground">Formato KEY=VALUE, admite comillas y comentarios. Las existentes con el mismo nombre se sustituyen.</p>
                    <div className="flex justify-end gap-2"><Button variant="ghost" className="rounded-lg" onClick={() => setImportOpen(false)}>Cancelar</Button><Button className="rounded-lg" onClick={applyImport} disabled={!importText.trim()}>Importar</Button></div>
                </div>
            </Modal>
            <Modal isOpen={deleteOpen} onClose={() => !deleting && setDeleteOpen(false)} title={`¿Eliminar ${p.name}?`} width="max-w-md">
                <div className="space-y-4 text-sm">
                    <p>Se detendrán sus contenedores, se borrarán sus builds, <b>sus bases de datos y volúmenes</b>, y dejará de responder en sus dominios. No se puede deshacer.</p>
                    <label className="block space-y-1.5"><span className="text-xs text-muted-foreground">Escribe <span className="font-mono text-foreground">{p.slug}</span> para confirmar</span>
                        <input className={inputCls} value={confirm} onChange={e => setConfirm(e.target.value)} autoFocus /></label>
                    <div className="flex justify-end gap-2">
                        <Button variant="ghost" className="rounded-lg" onClick={() => setDeleteOpen(false)} disabled={deleting}>Cancelar</Button>
                        <Button variant="destructive" className="rounded-lg" disabled={confirm !== p.slug} isLoading={deleting}
                            onClick={() => { setDeleting(true); axios.delete(`${API}/api/deploy/projects/${p.id}`, { withCredentials: true }).then(onDeleted).catch(() => setDeleting(false)); }}>Eliminar definitivamente</Button>
                    </div>
                </div>
            </Modal>
        </div>
    );
}
