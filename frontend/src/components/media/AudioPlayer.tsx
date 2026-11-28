"use client";

import { useMemo, useRef, useState } from "react";
import { Play, Pause, RotateCcw, RotateCw, Volume2, VolumeX, Music } from "lucide-react";
import { cn } from "@/lib/utils";

const fmt = (s: number) => {
    if (!Number.isFinite(s) || s < 0) return "0:00";
    const m = Math.floor(s / 60), sec = Math.floor(s % 60);
    return `${m}:${String(sec).padStart(2, "0")}`;
};

/** Deterministic pseudo-waveform from the title (decorative; no decoding of the file needed). */
function bars(seed: string, n: number) {
    let h = 2166136261;
    for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    return Array.from({ length: n }, (_, i) => {
        h = Math.imul(h ^ (h >>> 13), 1274126177);
        const r = ((h >>> 0) % 1000) / 1000;
        const envelope = 0.55 + 0.45 * Math.sin((i / n) * Math.PI);
        return 0.18 + r * 0.82 * envelope;
    });
}

export function AudioPlayer({ src, title, subtitle }: { src: string; title?: string; subtitle?: string }) {
    const ref = useRef<HTMLAudioElement>(null);
    const [playing, setPlaying] = useState(false);
    const [time, setTime] = useState(0);
    const [duration, setDuration] = useState(0);
    const [muted, setMuted] = useState(false);
    const wave = useMemo(() => bars(title || src, 64), [title, src]);
    const pct = duration ? time / duration : 0;

    const toggle = () => { const a = ref.current!; a.paused ? a.play().catch(() => {}) : a.pause(); };
    const seek = (e: React.MouseEvent<HTMLDivElement>) => {
        const r = e.currentTarget.getBoundingClientRect();
        if (ref.current && duration) ref.current.currentTime = ((e.clientX - r.left) / r.width) * duration;
    };

    return (
        <div className="w-full max-w-xl mx-auto rounded-3xl p-6 sm:p-8 bg-white/[0.06] ring-1 ring-white/10 backdrop-blur-xl text-white shadow-2xl">
            <audio
                ref={ref} src={src} preload="metadata"
                onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
                onTimeUpdate={e => setTime(e.currentTarget.currentTime)}
                onLoadedMetadata={e => setDuration(e.currentTarget.duration)}
                onVolumeChange={e => setMuted(e.currentTarget.muted)}
            />
            <div className="flex items-center gap-4">
                <div className={cn("w-16 h-16 rounded-2xl bg-gradient-to-br from-pink-500 to-violet-600 flex items-center justify-center shrink-0 shadow-lg", playing && "animate-pulse")}>
                    <Music className="w-7 h-7 text-white" />
                </div>
                <div className="min-w-0">
                    <p className="font-semibold truncate">{title}</p>
                    {subtitle && <p className="text-sm text-white/60 truncate">{subtitle}</p>}
                </div>
            </div>

            <div className="mt-7 h-16 flex items-center gap-[3px] cursor-pointer" onClick={seek} role="slider" aria-label="Progreso" aria-valuenow={Math.round(time)} aria-valuemax={Math.round(duration)}>
                {wave.map((h, i) => (
                    <div key={i} className={cn("flex-1 rounded-full transition-colors", i / wave.length <= pct ? "bg-white" : "bg-white/20")} style={{ height: `${h * 100}%` }} />
                ))}
            </div>
            <div className="flex justify-between text-xs text-white/60 tabular-nums mt-2"><span>{fmt(time)}</span><span>{fmt(duration)}</span></div>

            <div className="mt-5 flex items-center justify-center gap-4">
                <button onClick={() => ref.current && (ref.current.currentTime -= 10)} className="p-2.5 rounded-full hover:bg-white/10" aria-label="Retroceder 10 segundos"><RotateCcw className="w-5 h-5" /></button>
                <button onClick={toggle} className="w-14 h-14 rounded-full bg-white text-neutral-900 flex items-center justify-center hover:scale-105 transition-transform shadow-xl" aria-label={playing ? "Pausa" : "Reproducir"}>
                    {playing ? <Pause className="w-6 h-6 fill-current" /> : <Play className="w-6 h-6 fill-current translate-x-0.5" />}
                </button>
                <button onClick={() => ref.current && (ref.current.currentTime += 10)} className="p-2.5 rounded-full hover:bg-white/10" aria-label="Avanzar 10 segundos"><RotateCw className="w-5 h-5" /></button>
                <button onClick={() => ref.current && (ref.current.muted = !ref.current.muted)} className="p-2.5 rounded-full hover:bg-white/10 absolute-none" aria-label="Silenciar">
                    {muted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
                </button>
            </div>
        </div>
    );
}
