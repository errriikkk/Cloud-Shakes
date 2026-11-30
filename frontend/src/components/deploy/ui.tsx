"use client";

import { useEffect, useRef, useState } from "react";
import axios from "axios";
import { Check, Copy, CheckCircle2, XCircle, Loader2, Circle } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { API, STATUS, buildSteps, isBusy, isErrorLine, isOkLine, isStepLine, secs } from "@/lib/deploy";
import { cn } from "@/lib/utils";

export const ENV_LABEL: Record<string, string> = { production: "Producción", preview: "Preview" };
export const inputCls = "w-full h-9 rounded-lg border border-border bg-background px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-60";
export const cardCls = "rounded-xl border border-border bg-background";

export function Badge({ status }: { status: string }) {
    const s = STATUS[status] || STATUS.queued;
    return <span className={cn("inline-flex items-center gap-1.5 text-xs font-medium", s.text)}><span className={cn("w-1.5 h-1.5 rounded-full", s.dot)} />{s.label}</span>;
}

export function CopyBtn({ value, label }: { value: string; label?: string }) {
    const [ok, setOk] = useState(false);
    return (
        <button onClick={async () => { await navigator.clipboard.writeText(value); setOk(true); setTimeout(() => setOk(false), 1200); }}
            className="inline-flex items-center gap-1 p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted text-xs" aria-label="Copiar">
            {ok ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}{label}
        </button>
    );
}

/** Minimal line chart for live metrics (no axes; the latest value is shown next to it). */
export function Sparkline({ data, max, className, stroke = "currentColor" }: { data: number[]; max?: number; className?: string; stroke?: string }) {
    const w = 120, h = 32;
    if (data.length < 2) return <svg viewBox={`0 0 ${w} ${h}`} className={className}><line x1="0" y1={h - 1} x2={w} y2={h - 1} stroke="currentColor" strokeOpacity=".15" /></svg>;
    const top = Math.max(max ?? 0, ...data, 1e-9);
    const pts = data.map((v, i) => `${(i / (data.length - 1)) * w},${h - 2 - (v / top) * (h - 4)}`).join(" ");
    return (
        <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className={className}>
            <polyline points={`0,${h} ${pts} ${w},${h}`} fill={stroke} fillOpacity=".08" stroke="none" />
            <polyline points={pts} fill="none" stroke={stroke} strokeWidth="1.5" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
        </svg>
    );
}

export function Meter({ value, max }: { value: number; max: number }) {
    const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
    return <div className="h-1.5 rounded-full bg-muted overflow-hidden"><div className={cn("h-full rounded-full transition-[width]", pct > 85 ? "bg-red-500" : pct > 65 ? "bg-amber-500" : "bg-emerald-500")} style={{ width: `${pct}%` }} /></div>;
}

/** Build log with a step timeline. */
export function BuildLogModal({ id, onClose }: { id: string | null; onClose: () => void }) {
    const [dep, setDep] = useState<any>(null);
    const [follow, setFollow] = useState(true);
    const boxRef = useRef<HTMLPreElement>(null);

    useEffect(() => {
        if (!id) return;
        setDep(null);
        let alive = true;
        const tick = async () => {
            try {
                const { data } = await axios.get(`${API}/api/deploy/deployments/${id}`, { withCredentials: true });
                if (!alive) return;
                setDep(data);
                if (!isBusy(data.status)) return;
            } catch { /* keep last */ }
            if (alive) setTimeout(tick, 1500);
        };
        tick();
        return () => { alive = false; };
    }, [id]);

    useEffect(() => { const b = boxRef.current; if (b && follow) b.scrollTop = b.scrollHeight; }, [dep?.buildLog, follow]);

    const steps = dep ? buildSteps(dep.buildLog, dep.status) : [];
    return (
        <Modal isOpen={!!id} onClose={onClose} title="Despliegue" width="max-w-5xl">
            {!dep ? <div className="py-16 flex justify-center"><Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /></div> : (
                <div className="grid md:grid-cols-[220px_1fr] gap-4">
                    <div className="space-y-3">
                        <div className="space-y-1">
                            <Badge status={dep.status} />
                            <p className="text-xs text-muted-foreground">{ENV_LABEL[dep.environment]} · {dep.source === "zip" ? "ZIP" : dep.source === "rollback" ? "Restauración" : "Git"}{dep.durationMs ? ` · ${secs(dep.durationMs)}` : ""}</p>
                            {dep.commitSha && <p className="text-xs font-mono text-muted-foreground">{dep.commitSha.slice(0, 7)}</p>}
                        </div>
                        <ol className="space-y-1.5">
                            {steps.map((s, i) => (
                                <li key={i} className="flex items-start gap-2 text-xs">
                                    {s.state === "done" ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 mt-px shrink-0" />
                                        : s.state === "failed" ? <XCircle className="w-3.5 h-3.5 text-red-600 mt-px shrink-0" />
                                            : <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-600 mt-px shrink-0" />}
                                    <span className={cn("leading-snug", s.state === "failed" && "text-red-600 dark:text-red-400")}>{s.title}</span>
                                </li>
                            ))}
                            {isBusy(dep.status) && steps.length === 0 && <li className="flex items-center gap-2 text-xs text-muted-foreground"><Circle className="w-3.5 h-3.5" /> En cola…</li>}
                        </ol>
                        {dep.error && <p className="text-xs text-red-600 dark:text-red-400 rounded-lg bg-red-500/5 border border-red-500/20 p-2 break-words">{dep.error}</p>}
                        <label className="flex items-center gap-2 text-xs text-muted-foreground"><input type="checkbox" checked={follow} onChange={e => setFollow(e.target.checked)} /> Seguir el final</label>
                    </div>
                    <pre ref={boxRef} className="h-[62vh] overflow-auto rounded-lg bg-[#0b0b0c] text-[#d4d4d8] text-[12px] leading-relaxed p-4 font-mono whitespace-pre-wrap break-words">
                        {(dep.buildLog || "Esperando al worker…").split("\n").map((l: string, i: number) => (
                            <span key={i} className={cn("block", isStepLine(l) && "text-sky-300 font-semibold mt-2", isOkLine(l) && "text-emerald-400", isErrorLine(l) && "text-red-400 font-semibold")}>{l || " "}</span>
                        ))}
                    </pre>
                </div>
            )}
        </Modal>
    );
}
