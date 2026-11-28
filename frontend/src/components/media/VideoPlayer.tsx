"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Play, Pause, Volume2, Volume1, VolumeX, Maximize, Minimize, PictureInPicture2, RotateCcw, RotateCw, Loader2, AlertTriangle } from "lucide-react";
import { cn } from "@/lib/utils";

const fmt = (s: number) => {
    if (!Number.isFinite(s) || s < 0) return "0:00";
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = Math.floor(s % 60);
    return h ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`;
};

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];

interface Props {
    src: string;
    title?: string;
    /** Fill the parent (embed) instead of keeping a 16:9 box. */
    fill?: boolean;
    autoPlay?: boolean;
    className?: string;
}

export function VideoPlayer({ src, title, fill, autoPlay, className }: Props) {
    const wrapRef = useRef<HTMLDivElement>(null);
    const videoRef = useRef<HTMLVideoElement>(null);
    const barRef = useRef<HTMLDivElement>(null);
    const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

    const [playing, setPlaying] = useState(false);
    const [started, setStarted] = useState(false);
    const [time, setTime] = useState(0);
    const [duration, setDuration] = useState(0);
    const [buffered, setBuffered] = useState(0);
    const [volume, setVolume] = useState(1);
    const [muted, setMuted] = useState(false);
    const [speed, setSpeed] = useState(1);
    const [speedOpen, setSpeedOpen] = useState(false);
    const [fullscreen, setFullscreen] = useState(false);
    const [waiting, setWaiting] = useState(false);
    const [error, setError] = useState(false);
    const [controls, setControls] = useState(true);
    const [hover, setHover] = useState<{ x: number; t: number } | null>(null);
    const [scrubbing, setScrubbing] = useState(false);
    const [flash, setFlash] = useState<"play" | "pause" | "back" | "fwd" | null>(null);
    const [pipSupported, setPipSupported] = useState(false);
    useEffect(() => setPipSupported(!!(document as any).pictureInPictureEnabled), []);

    const v = () => videoRef.current!;

    const poke = useCallback(() => {
        setControls(true);
        if (hideTimer.current) clearTimeout(hideTimer.current);
        hideTimer.current = setTimeout(() => {
            if (videoRef.current && !videoRef.current.paused) { setControls(false); setSpeedOpen(false); }
        }, 2600);
    }, []);

    const showFlash = (f: typeof flash) => { setFlash(f); setTimeout(() => setFlash(null), 450); };

    const toggle = useCallback(() => {
        const el = videoRef.current;
        if (!el) return;
        if (el.paused) { el.play().catch(() => {}); showFlash("play"); }
        else { el.pause(); showFlash("pause"); }
        poke();
    }, [poke]);

    const seekBy = useCallback((d: number) => {
        const el = videoRef.current;
        if (!el) return;
        el.currentTime = Math.max(0, Math.min(el.duration || 0, el.currentTime + d));
        showFlash(d < 0 ? "back" : "fwd");
        poke();
    }, [poke]);

    const toggleFs = useCallback(async () => {
        const w = wrapRef.current;
        if (!w) return;
        try {
            if (document.fullscreenElement) await document.exitFullscreen();
            else if (w.requestFullscreen) await w.requestFullscreen();
            else (videoRef.current as any)?.webkitEnterFullscreen?.(); // iOS
        } catch { /* ignore */ }
    }, []);

    useEffect(() => {
        const onFs = () => setFullscreen(!!document.fullscreenElement);
        document.addEventListener("fullscreenchange", onFs);
        return () => document.removeEventListener("fullscreenchange", onFs);
    }, []);

    // Keyboard shortcuts (when the player or page body has focus)
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            const tag = (e.target as HTMLElement)?.tagName;
            if (tag === "INPUT" || tag === "TEXTAREA" || e.metaKey || e.ctrlKey || e.altKey) return;
            const el = videoRef.current;
            if (!el) return;
            switch (e.key) {
                case " ": case "k": e.preventDefault(); toggle(); break;
                case "ArrowLeft": case "j": e.preventDefault(); seekBy(e.key === "j" ? -10 : -5); break;
                case "ArrowRight": case "l": e.preventDefault(); seekBy(e.key === "l" ? 10 : 5); break;
                case "ArrowUp": e.preventDefault(); el.volume = Math.min(1, el.volume + 0.1); el.muted = false; poke(); break;
                case "ArrowDown": e.preventDefault(); el.volume = Math.max(0, el.volume - 0.1); poke(); break;
                case "m": el.muted = !el.muted; poke(); break;
                case "f": toggleFs(); break;
                default:
                    if (/^[0-9]$/.test(e.key) && el.duration) { el.currentTime = (el.duration * Number(e.key)) / 10; poke(); }
            }
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [toggle, seekBy, toggleFs, poke]);

    const posToTime = (clientX: number) => {
        const r = barRef.current!.getBoundingClientRect();
        const ratio = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
        return { ratio, t: ratio * (duration || 0), x: ratio * r.width };
    };

    const onBarDown = (e: React.PointerEvent) => {
        if (!duration) return;
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
        setScrubbing(true);
        const { t } = posToTime(e.clientX);
        v().currentTime = t;
        setTime(t);
    };
    const onBarMove = (e: React.PointerEvent) => {
        if (!duration) return;
        const p = posToTime(e.clientX);
        setHover({ x: p.x, t: p.t });
        if (scrubbing) { v().currentTime = p.t; setTime(p.t); }
    };
    const onBarUp = () => setScrubbing(false);

    const VolIcon = muted || volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2;
    const pct = duration ? (time / duration) * 100 : 0;
    const showUi = controls || !playing;

    return (
        <div
            ref={wrapRef}
            className={cn(
                "group/player relative bg-black overflow-hidden select-none",
                fill ? "w-full h-full" : "w-full aspect-video max-h-[80vh]",
                fullscreen ? "rounded-none" : "",
                !showUi && "cursor-none",
                className,
            )}
            onMouseMove={poke}
            onMouseLeave={() => playing && setControls(false)}
            onTouchStart={poke}
        >
            <video
                ref={videoRef}
                src={src}
                playsInline
                preload="metadata"
                autoPlay={autoPlay}
                className="absolute inset-0 w-full h-full object-contain"
                onClick={toggle}
                onDoubleClick={toggleFs}
                onPlay={() => { setPlaying(true); setStarted(true); poke(); }}
                onPause={() => { setPlaying(false); setControls(true); }}
                onTimeUpdate={(e) => !scrubbing && setTime(e.currentTarget.currentTime)}
                onDurationChange={(e) => setDuration(e.currentTarget.duration)}
                onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
                onProgress={(e) => {
                    const el = e.currentTarget;
                    if (el.buffered.length && el.duration) setBuffered((el.buffered.end(el.buffered.length - 1) / el.duration) * 100);
                }}
                onVolumeChange={(e) => { setVolume(e.currentTarget.volume); setMuted(e.currentTarget.muted); }}
                onRateChange={(e) => setSpeed(e.currentTarget.playbackRate)}
                onWaiting={() => setWaiting(true)}
                onPlaying={() => setWaiting(false)}
                onCanPlay={() => setWaiting(false)}
                onError={() => setError(true)}
                onEnded={() => setControls(true)}
            />

            {/* Center: big play / buffering / error */}
            {error ? (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-white/80 text-sm">
                    <AlertTriangle className="w-8 h-8" />
                    No se puede reproducir este vídeo en el navegador.
                </div>
            ) : waiting && started ? (
                <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                    <Loader2 className="w-12 h-12 text-white/90 animate-spin drop-shadow-lg" />
                </div>
            ) : !playing && (
                <button
                    onClick={toggle}
                    aria-label="Reproducir"
                    className="absolute inset-0 m-auto w-20 h-20 rounded-full bg-white/15 hover:bg-white/25 backdrop-blur-md ring-1 ring-white/30 flex items-center justify-center transition-all hover:scale-105 shadow-2xl"
                >
                    <Play className="w-9 h-9 text-white fill-white translate-x-0.5" />
                </button>
            )}

            {/* Action flash */}
            {flash && (
                <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                    <div className="w-16 h-16 rounded-full bg-black/45 backdrop-blur flex items-center justify-center animate-[ping_0.45s_ease-out_1] opacity-90">
                        {flash === "play" && <Play className="w-7 h-7 text-white fill-white" />}
                        {flash === "pause" && <Pause className="w-7 h-7 text-white fill-white" />}
                        {flash === "back" && <RotateCcw className="w-7 h-7 text-white" />}
                        {flash === "fwd" && <RotateCw className="w-7 h-7 text-white" />}
                    </div>
                </div>
            )}

            {/* Top gradient + title */}
            {title && (
                <div className={cn("absolute inset-x-0 top-0 p-4 pb-10 bg-gradient-to-b from-black/70 to-transparent transition-opacity duration-300 pointer-events-none", showUi ? "opacity-100" : "opacity-0")}>
                    <p className="text-white text-sm font-medium truncate drop-shadow">{title}</p>
                </div>
            )}

            {/* Bottom controls */}
            <div className={cn("absolute inset-x-0 bottom-0 pt-16 px-3 sm:px-4 pb-2 sm:pb-3 bg-gradient-to-t from-black/85 via-black/40 to-transparent transition-opacity duration-300", showUi ? "opacity-100" : "opacity-0 pointer-events-none")}>
                {/* Progress */}
                <div
                    ref={barRef}
                    className="relative h-5 flex items-center cursor-pointer group/bar touch-none"
                    onPointerDown={onBarDown}
                    onPointerMove={onBarMove}
                    onPointerUp={onBarUp}
                    onPointerLeave={() => setHover(null)}
                    role="slider"
                    aria-label="Progreso"
                    aria-valuemin={0}
                    aria-valuemax={Math.round(duration)}
                    aria-valuenow={Math.round(time)}
                >
                    <div className="relative w-full h-1 group-hover/bar:h-1.5 transition-all rounded-full bg-white/20 overflow-hidden">
                        <div className="absolute inset-y-0 left-0 bg-white/35 rounded-full" style={{ width: `${buffered}%` }} />
                        <div className="absolute inset-y-0 left-0 bg-primary rounded-full" style={{ width: `${pct}%` }} />
                    </div>
                    <div className="absolute w-3.5 h-3.5 -ml-[7px] rounded-full bg-white shadow-md scale-0 group-hover/bar:scale-100 transition-transform" style={{ left: `${pct}%` }} />
                    {hover && duration > 0 && (
                        <div className="absolute -top-8 -translate-x-1/2 px-2 py-0.5 rounded-md bg-black/80 text-white text-[11px] font-medium tabular-nums pointer-events-none" style={{ left: hover.x }}>
                            {fmt(hover.t)}
                        </div>
                    )}
                </div>

                <div className="flex items-center gap-1 sm:gap-2 text-white mt-1">
                    <button onClick={toggle} className="p-2 rounded-lg hover:bg-white/10" aria-label={playing ? "Pausa" : "Reproducir"}>
                        {playing ? <Pause className="w-5 h-5 fill-white" /> : <Play className="w-5 h-5 fill-white" />}
                    </button>
                    <button onClick={() => seekBy(-10)} className="p-2 rounded-lg hover:bg-white/10 hidden sm:block" aria-label="Retroceder 10 segundos"><RotateCcw className="w-[18px] h-[18px]" /></button>
                    <button onClick={() => seekBy(10)} className="p-2 rounded-lg hover:bg-white/10 hidden sm:block" aria-label="Avanzar 10 segundos"><RotateCw className="w-[18px] h-[18px]" /></button>

                    <div className="flex items-center group/vol">
                        <button onClick={() => { v().muted = !v().muted; }} className="p-2 rounded-lg hover:bg-white/10" aria-label="Silenciar"><VolIcon className="w-5 h-5" /></button>
                        <input
                            type="range" min={0} max={1} step={0.02}
                            value={muted ? 0 : volume}
                            onChange={(e) => { v().volume = Number(e.target.value); v().muted = Number(e.target.value) === 0; }}
                            className="w-0 group-hover/vol:w-20 focus:w-20 transition-all duration-200 accent-white h-1 cursor-pointer hidden sm:block"
                            aria-label="Volumen"
                        />
                    </div>

                    <span className="text-xs tabular-nums text-white/90 ml-1 whitespace-nowrap">{fmt(time)} <span className="text-white/50">/ {fmt(duration)}</span></span>

                    <div className="flex-1" />

                    <div className="relative">
                        <button onClick={() => setSpeedOpen(o => !o)} className="px-2 py-1.5 rounded-lg hover:bg-white/10 text-xs font-semibold tabular-nums" aria-label="Velocidad">
                            {speed === 1 ? "1x" : `${speed}x`}
                        </button>
                        {speedOpen && (
                            <div className="absolute bottom-full right-0 mb-2 py-1 rounded-xl bg-neutral-900/95 backdrop-blur ring-1 ring-white/10 shadow-2xl min-w-[96px]">
                                {SPEEDS.map(s => (
                                    <button key={s} onClick={() => { v().playbackRate = s; setSpeedOpen(false); }}
                                        className={cn("w-full text-left px-3 py-1.5 text-xs hover:bg-white/10", s === speed && "text-primary font-semibold")}>
                                        {s === 1 ? "Normal" : `${s}x`}
                                    </button>
                                ))}
                            </div>
                        )}
                    </div>
                    {pipSupported && (
                        <button
                            onClick={() => (document as any).pictureInPictureElement ? (document as any).exitPictureInPicture() : v().requestPictureInPicture?.().catch(() => {})}
                            className="p-2 rounded-lg hover:bg-white/10 hidden sm:block" aria-label="Imagen en imagen"
                        >
                            <PictureInPicture2 className="w-[18px] h-[18px]" />
                        </button>
                    )}
                    <button onClick={toggleFs} className="p-2 rounded-lg hover:bg-white/10" aria-label="Pantalla completa">
                        {fullscreen ? <Minimize className="w-[18px] h-[18px]" /> : <Maximize className="w-[18px] h-[18px]" />}
                    </button>
                </div>
            </div>
        </div>
    );
}
