"use client";

import { useCallback, useEffect, useState } from "react";
import axios from "axios";
import { BarChart3, Megaphone, Code2, Activity, Loader2, Check, AlertTriangle, Info, RefreshCw, ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { API } from "@/lib/deploy";
import { cn } from "@/lib/utils";
import { cardCls, inputCls } from "./ui";

type Kind = "analytics" | "announcement" | "custom_code" | "uptime";
type Plugin = { kind: Kind; enabled: boolean; configured: boolean; config: any; updatedAt: string | null };

const META: Record<Kind, { title: string; desc: string; icon: any; injected: boolean }> = {
    analytics: { title: "Analíticas", desc: "Visitas, visitantes únicos, páginas, referencias y dispositivos. Sin cookies y respetando Do Not Track.", icon: BarChart3, injected: true },
    announcement: { title: "Barra de aviso", desc: "Un mensaje arriba o abajo de todas las páginas (ofertas, mantenimiento, novedades).", icon: Megaphone, injected: true },
    custom_code: { title: "Código personalizado", desc: "Añade etiquetas en <head> o al final de <body> (verificación de dominios, píxeles, widgets).", icon: Code2, injected: true },
    uptime: { title: "Monitor de disponibilidad", desc: "Comprueba tu dominio de producción cada pocos minutos y registra latencia e incidencias.", icon: Activity, injected: false },
};
const TONES = [{ id: "info", label: "Información", bg: "#eff6ff", fg: "#1e3a8a" }, { id: "success", label: "Éxito", bg: "#ecfdf5", fg: "#065f46" }, { id: "warning", label: "Aviso", bg: "#fffbeb", fg: "#92400e" }, { id: "dark", label: "Oscuro", bg: "#0f172a", fg: "#f8fafc" }, { id: "brand", label: "Marca", bg: "#4f46e5", fg: "#ffffff" }];

function Toggle({ on, onChange, disabled }: { on: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
    return (
        <button type="button" role="switch" aria-checked={on} disabled={disabled} onClick={() => onChange(!on)}
            className={cn("relative w-10 h-6 rounded-full transition-colors shrink-0 disabled:opacity-50", on ? "bg-emerald-500" : "bg-muted-foreground/30")}>
            <span className={cn("absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform", on && "translate-x-4")} />
        </button>
    );
}

export function PluginsPanel({ project: p, onChanged }: { project: any; onChanged: () => void }) {
    const [data, setData] = useState<{ plugins: Plugin[]; needsRedeploy: boolean; injection: Record<string, boolean> } | null>(null);
    const [drafts, setDrafts] = useState<Record<string, any>>({});
    const [open, setOpen] = useState<Kind | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

    const load = useCallback(() => axios.get(`${API}/api/deploy/projects/${p.id}/plugins`, { withCredentials: true }).then(r => {
        setData(r.data);
        setDrafts(Object.fromEntries(r.data.plugins.map((x: Plugin) => [x.kind, x.config])));
    }).catch(() => setData({ plugins: [], needsRedeploy: false, injection: {} })), [p.id]);
    useEffect(() => { load(); }, [load]);

    const save = async (kind: Kind, enabled: boolean) => {
        setBusy(kind); setMsg(null);
        try {
            await axios.put(`${API}/api/deploy/projects/${p.id}/plugins/${kind}`, { enabled, config: drafts[kind] }, { withCredentials: true });
            await load();
            setMsg({ ok: true, text: enabled ? `${META[kind].title}: guardado y activo` : `${META[kind].title}: desactivado` });
        } catch (e: any) { setMsg({ ok: false, text: e.response?.data?.message || "No se pudo guardar" }); }
        finally { setBusy(null); }
    };
    const applyNow = async () => {
        const active = p.deployments.find((d: any) => d.active && d.environment === "production");
        if (!active) return;
        setBusy("apply");
        try { await axios.post(`${API}/api/deploy/deployments/${active.id}/rollback`, {}, { withCredentials: true }); onChanged(); await load(); setMsg({ ok: true, text: "Reactivando la versión actual con los plugins…" }); }
        catch (e: any) { setMsg({ ok: false, text: e.response?.data?.message || "No se pudo aplicar" }); }
        finally { setBusy(null); }
    };
    const set = (kind: Kind, patch: any) => setDrafts(d => ({ ...d, [kind]: { ...d[kind], ...patch } }));

    if (!data) return <div className="py-16 flex justify-center"><Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /></div>;
    const live = p.deployments.some((d: any) => d.active && d.environment === "production");

    return (
        <div className="space-y-4">
            <div className={cn(cardCls, "p-4 flex items-start gap-3 text-sm")}>
                <Info className="w-4 h-4 mt-0.5 text-muted-foreground shrink-0" />
                <p className="text-muted-foreground">Los plugins se inyectan automáticamente en todas las páginas HTML del sitio, en cualquier runtime, sin tocar tu código. Los cambios de contenido se aplican al momento; activar o quitar el primer plugin requiere reactivar la versión.</p>
            </div>
            {data.needsRedeploy && live && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 flex flex-wrap items-center gap-3 text-sm">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span className="flex-1 min-w-[200px]">La versión publicada aún no tiene la inyección {Object.values(data.injection).some(Boolean) ? "desactivada" : "activada"}. Reactívala para aplicarlo (sin recompilar).</span>
                    <Button size="sm" className="rounded-lg" onClick={applyNow} isLoading={busy === "apply"}><RefreshCw className="w-3.5 h-3.5 mr-1.5" />Aplicar ahora</Button>
                </div>
            )}
            {msg && <p className={cn("text-sm", msg.ok ? "text-emerald-600" : "text-red-600")}>{msg.text}</p>}

            <div className="grid gap-3">
                {data.plugins.map(pl => {
                    const m = META[pl.kind];
                    const d = drafts[pl.kind] || {};
                    const expanded = open === pl.kind;
                    return (
                        <section key={pl.kind} className={cn(cardCls, "overflow-hidden")}>
                            <div className="flex items-start gap-4 p-4">
                                <span className={cn("w-10 h-10 rounded-xl flex items-center justify-center shrink-0", pl.enabled ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400" : "bg-muted text-muted-foreground")}><m.icon className="w-5 h-5" /></span>
                                <div className="flex-1 min-w-0">
                                    <div className="flex items-center gap-2">
                                        <p className="font-medium">{m.title}</p>
                                        {pl.enabled && <span className="inline-flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400"><Check className="w-3 h-3" />Activo</span>}
                                    </div>
                                    <p className="text-sm text-muted-foreground mt-0.5">{m.desc}</p>
                                    <button onClick={() => setOpen(expanded ? null : pl.kind)} className="mt-2 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
                                        Configurar <ChevronDown className={cn("w-3.5 h-3.5 transition-transform", expanded && "rotate-180")} />
                                    </button>
                                </div>
                                <Toggle on={pl.enabled} disabled={busy === pl.kind || (!pl.enabled && pl.kind === "announcement" && !d.text)} onChange={v => { if (v && pl.kind === "announcement" && !d.text) { setOpen("announcement"); return; } save(pl.kind, v); }} />
                            </div>
                            {expanded && (
                                <div className="border-t border-border bg-muted/20 p-4 space-y-3 text-sm">
                                    {pl.kind === "analytics" && (
                                        <>
                                            <label className="flex items-center gap-2"><input type="checkbox" checked={d.respectDnt !== false} onChange={e => set("analytics", { respectDnt: e.target.checked })} className="accent-[var(--primary)]" />Respetar «Do Not Track» del navegador</label>
                                            <label className="block space-y-1.5"><span className="text-xs text-muted-foreground">Rutas excluidas (una por línea, p. ej. /admin)</span>
                                                <textarea rows={3} className={cn(inputCls, "h-auto py-2 font-mono text-xs")} value={(d.excludePaths || []).join("\n")} onChange={e => set("analytics", { excludePaths: e.target.value.split("\n").map(x => x.trim()).filter(Boolean).slice(0, 20) })} /></label>
                                            <p className="text-xs text-muted-foreground">Sin cookies ni datos personales: cada visitante se cuenta con un identificador cifrado que cambia cada día. Los datos se conservan 180 días.</p>
                                        </>
                                    )}
                                    {pl.kind === "announcement" && (
                                        <>
                                            <label className="block space-y-1.5"><span className="text-xs text-muted-foreground">Mensaje</span><input maxLength={200} className={inputCls} value={d.text || ""} onChange={e => set("announcement", { text: e.target.value })} placeholder="Envío gratis este fin de semana" /></label>
                                            <div className="grid sm:grid-cols-2 gap-3">
                                                <label className="block space-y-1.5"><span className="text-xs text-muted-foreground">Enlace (opcional)</span><input className={inputCls} value={d.linkUrl || ""} onChange={e => set("announcement", { linkUrl: e.target.value.trim() })} placeholder="https://…" /></label>
                                                <label className="block space-y-1.5"><span className="text-xs text-muted-foreground">Texto del enlace</span><input maxLength={40} className={inputCls} value={d.linkText || ""} onChange={e => set("announcement", { linkText: e.target.value })} placeholder="Más información" /></label>
                                            </div>
                                            <div className="flex flex-wrap items-center gap-2">
                                                {TONES.map(t => <button key={t.id} onClick={() => set("announcement", { tone: t.id })} className={cn("h-8 px-3 rounded-lg text-xs font-medium border", d.tone === t.id ? "ring-2 ring-foreground/30" : "")} style={{ background: t.bg, color: t.fg, borderColor: "transparent" }}>{t.label}</button>)}
                                                <select value={d.position || "top"} onChange={e => set("announcement", { position: e.target.value })} className="h-8 rounded-lg border border-border bg-background px-2 text-xs"><option value="top">Arriba</option><option value="bottom">Abajo (fija)</option></select>
                                                <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={d.dismissible !== false} onChange={e => set("announcement", { dismissible: e.target.checked })} className="accent-[var(--primary)]" />Se puede cerrar</label>
                                            </div>
                                            <div className="rounded-lg border border-border overflow-hidden">
                                                <p className="px-3 py-1.5 text-[11px] text-muted-foreground bg-background">Vista previa</p>
                                                {(() => { const t = TONES.find(x => x.id === d.tone) || TONES[0]; return (
                                                    <div className="relative flex items-center justify-center gap-3 px-10 py-2.5 text-sm font-medium text-center" style={{ background: t.bg, color: t.fg }}>
                                                        <span>{d.text || "Tu mensaje aparecerá aquí"}</span>{d.linkUrl && <span className="underline font-semibold">{d.linkText || "Más información"}</span>}
                                                        {d.dismissible !== false && <span className="absolute right-3 opacity-70">×</span>}
                                                    </div>); })()}
                                            </div>
                                        </>
                                    )}
                                    {pl.kind === "custom_code" && (
                                        <>
                                            <label className="block space-y-1.5"><span className="text-xs text-muted-foreground">En &lt;head&gt;</span>
                                                <textarea rows={4} spellCheck={false} className={cn(inputCls, "h-auto py-2 font-mono text-xs")} value={d.head || ""} onChange={e => set("custom_code", { head: e.target.value })} placeholder={'<meta name="google-site-verification" content="…">'} /></label>
                                            <label className="block space-y-1.5"><span className="text-xs text-muted-foreground">Al final de &lt;body&gt;</span>
                                                <textarea rows={4} spellCheck={false} className={cn(inputCls, "h-auto py-2 font-mono text-xs")} value={d.body || ""} onChange={e => set("custom_code", { body: e.target.value })} placeholder="<script>…</script>" /></label>
                                            <p className="text-xs text-muted-foreground">Se ejecuta en tu sitio como si estuviera en el HTML. Si tu sitio tiene una Content-Security-Policy estricta, permite <span className="font-mono">api.shakes.es</span> en script-src.</p>
                                        </>
                                    )}
                                    {pl.kind === "uptime" && (
                                        <div className="grid sm:grid-cols-2 gap-3">
                                            <label className="block space-y-1.5"><span className="text-xs text-muted-foreground">Ruta a comprobar</span><input className={cn(inputCls, "font-mono text-xs")} value={d.path || "/"} onChange={e => set("uptime", { path: e.target.value })} /></label>
                                            <label className="block space-y-1.5"><span className="text-xs text-muted-foreground">Frecuencia</span>
                                                <select className={inputCls} value={d.intervalMin || 5} onChange={e => set("uptime", { intervalMin: Number(e.target.value) })}><option value={1}>Cada minuto</option><option value={5}>Cada 5 minutos</option><option value={15}>Cada 15 minutos</option></select></label>
                                            <p className="sm:col-span-2 text-xs text-muted-foreground">Se considera caído si no responde en 10 s o devuelve un error 5xx. El historial se guarda 30 días.</p>
                                        </div>
                                    )}
                                    <div className="flex justify-end"><Button size="sm" className="rounded-lg" onClick={() => save(pl.kind, true)} isLoading={busy === pl.kind} disabled={pl.kind === "announcement" && !d.text}>{pl.enabled ? "Guardar cambios" : "Guardar y activar"}</Button></div>
                                </div>
                            )}
                        </section>
                    );
                })}
            </div>
        </div>
    );
}
