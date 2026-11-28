"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ZoomIn, ZoomOut, Maximize2, Loader2, AlertTriangle } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Immersive image viewer: blurred ambient backdrop, fit-to-screen, wheel/pinch/double-click
 * zoom with drag-to-pan. Meant for a dark container that fills the available space.
 */
export function ImageViewer({ src, alt, className, compact }: { src: string; alt?: string; className?: string; compact?: boolean }) {
    const boxRef = useRef<HTMLDivElement>(null);
    const [loaded, setLoaded] = useState(false);
    const [error, setError] = useState(false);
    const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
    const [scale, setScale] = useState(1);
    const [offset, setOffset] = useState({ x: 0, y: 0 });
    const drag = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);

    const clamp = (s: number) => Math.min(8, Math.max(1, s));

    const zoomAt = useCallback((next: number, cx?: number, cy?: number) => {
        setScale(prev => {
            const s = clamp(next);
            if (s === 1) { setOffset({ x: 0, y: 0 }); return 1; }
            const box = boxRef.current?.getBoundingClientRect();
            if (box && cx !== undefined && cy !== undefined) {
                // keep the point under the cursor fixed
                const px = cx - box.left - box.width / 2;
                const py = cy - box.top - box.height / 2;
                setOffset(o => ({ x: px - ((px - o.x) * s) / prev, y: py - ((py - o.y) * s) / prev }));
            }
            return s;
        });
    }, []);

    useEffect(() => {
        const el = boxRef.current;
        if (!el) return;
        const onWheel = (e: WheelEvent) => {
            if (!loaded) return;
            e.preventDefault();
            zoomAt(scale * (e.deltaY < 0 ? 1.15 : 1 / 1.15), e.clientX, e.clientY);
        };
        el.addEventListener("wheel", onWheel, { passive: false });
        return () => el.removeEventListener("wheel", onWheel);
    }, [scale, loaded, zoomAt]);

    const onDown = (e: React.PointerEvent) => {
        if (scale === 1) return;
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y };
    };
    const onMove = (e: React.PointerEvent) => {
        if (!drag.current) return;
        setOffset({ x: drag.current.ox + e.clientX - drag.current.x, y: drag.current.oy + e.clientY - drag.current.y });
    };
    const onUp = () => { drag.current = null; };

    return (
        <div
            ref={boxRef}
            className={cn("relative w-full h-full overflow-hidden bg-neutral-950 touch-none", scale > 1 ? "cursor-grab active:cursor-grabbing" : "cursor-zoom-in", className)}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
            onDoubleClick={(e) => zoomAt(scale > 1 ? 1 : 2.5, e.clientX, e.clientY)}
        >
            {/* Ambient backdrop: the image itself, blurred */}
            {loaded && (
                <img src={src} alt="" aria-hidden className="absolute inset-0 w-full h-full object-cover scale-110 blur-3xl opacity-40 saturate-150 pointer-events-none" />
            )}
            <div className="absolute inset-0 bg-gradient-to-b from-black/20 via-transparent to-black/40 pointer-events-none" />

            {!loaded && !error && (
                <div className="absolute inset-0 flex items-center justify-center"><Loader2 className="w-8 h-8 animate-spin text-white/60" /></div>
            )}
            {error && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-white/70 text-sm"><AlertTriangle className="w-7 h-7" />No se pudo cargar la imagen</div>
            )}

            <div className="absolute inset-0 flex items-center justify-center p-4 sm:p-8">
                <img
                    src={src}
                    alt={alt}
                    draggable={false}
                    onLoad={(e) => { setLoaded(true); setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight }); }}
                    onError={() => setError(true)}
                    className={cn(
                        "max-w-full max-h-full object-contain rounded-md shadow-[0_30px_80px_-20px_rgba(0,0,0,0.8)] transition-opacity duration-500",
                        loaded ? "opacity-100" : "opacity-0",
                        !drag.current && "transition-transform duration-200 ease-out",
                    )}
                    style={{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})` }}
                />
            </div>

            {loaded && !compact && (
                <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex items-center gap-1 p-1 rounded-full bg-black/55 backdrop-blur-md ring-1 ring-white/10 text-white shadow-xl" onPointerDown={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}>
                    <button onClick={() => zoomAt(scale / 1.5)} disabled={scale <= 1} className="p-2 rounded-full hover:bg-white/10 disabled:opacity-40" aria-label="Alejar"><ZoomOut className="w-4 h-4" /></button>
                    <span className="text-xs tabular-nums w-12 text-center">{Math.round(scale * 100)}%</span>
                    <button onClick={() => zoomAt(scale * 1.5)} disabled={scale >= 8} className="p-2 rounded-full hover:bg-white/10 disabled:opacity-40" aria-label="Acercar"><ZoomIn className="w-4 h-4" /></button>
                    <div className="w-px h-5 bg-white/15 mx-1" />
                    <button onClick={() => zoomAt(1)} className="p-2 rounded-full hover:bg-white/10" aria-label="Ajustar a la pantalla"><Maximize2 className="w-4 h-4" /></button>
                    {natural && <span className="text-[11px] text-white/60 px-2 hidden sm:inline tabular-nums">{natural.w} × {natural.h}</span>}
                </div>
            )}
        </div>
    );
}
