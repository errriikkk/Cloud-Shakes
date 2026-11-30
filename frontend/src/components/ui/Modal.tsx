"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence } from "framer-motion";
import { X } from "lucide-react";

interface ModalProps {
    isOpen: boolean;
    onClose: () => void;
    title?: string;
    description?: string;
    children: React.ReactNode;
    width?: string;
    /** Prevent closing via backdrop/Escape (e.g. while saving). */
    dismissible?: boolean;
}

// Stack of open modals: only the top one reacts to Escape, and scroll is unlocked
// only when the last one closes.
const stack: string[] = [];
let lockedScrollY = 0;

function lockScroll() {
    if (stack.length === 1) {
        lockedScrollY = window.scrollY;
        const sbw = window.innerWidth - document.documentElement.clientWidth;
        document.body.style.overflow = "hidden";
        if (sbw > 0) document.body.style.paddingRight = `${sbw}px`; // avoid layout shift
    }
}
function unlockScroll() {
    if (stack.length === 0) {
        document.body.style.overflow = "";
        document.body.style.paddingRight = "";
        window.scrollTo({ top: lockedScrollY });
    }
}

const FOCUSABLE = 'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function Modal({ isOpen, onClose, title, description, children, width = "max-w-md", dismissible = true }: ModalProps) {
    const [mounted, setMounted] = useState(false);
    const id = useId();
    const panelRef = useRef<HTMLDivElement>(null);
    const onCloseRef = useRef(onClose);
    onCloseRef.current = onClose;

    useEffect(() => setMounted(true), []);

    useEffect(() => {
        if (!isOpen) return;
        const previouslyFocused = document.activeElement as HTMLElement | null;
        stack.push(id);
        lockScroll();

        // Focus the first field (or the panel) once it has rendered.
        const t = setTimeout(() => {
            const panel = panelRef.current;
            if (!panel || panel.contains(document.activeElement)) return;
            const target = panel.querySelector<HTMLElement>('[autofocus], input, textarea, select') || panel;
            target.focus({ preventScroll: true });
        }, 30);

        const onKey = (e: KeyboardEvent) => {
            if (stack[stack.length - 1] !== id) return;
            if (e.key === "Escape" && dismissible) {
                e.stopPropagation();
                onCloseRef.current();
            } else if (e.key === "Tab" && panelRef.current) {
                // Keep keyboard focus inside the dialog
                const items = Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(el => el.offsetParent !== null);
                if (!items.length) return;
                const first = items[0], last = items[items.length - 1];
                if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
                else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
            }
        };
        window.addEventListener("keydown", onKey);

        return () => {
            clearTimeout(t);
            window.removeEventListener("keydown", onKey);
            const i = stack.lastIndexOf(id);
            if (i >= 0) stack.splice(i, 1);
            unlockScroll();
            previouslyFocused?.focus?.({ preventScroll: true });
        };
    }, [isOpen, id, dismissible]);

    if (!mounted) return null;

    return createPortal(
        <AnimatePresence>
            {isOpen && (
                <div className="fixed inset-0 z-[9998] flex items-end sm:items-center justify-center sm:p-4" key="modal">
                    <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: 0.15 }}
                        onClick={() => dismissible && onClose()}
                        className="absolute inset-0 bg-black/50 backdrop-blur-[3px]"
                        aria-hidden="true"
                    />
                    <motion.div
                        ref={panelRef}
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby={title ? `${id}-title` : undefined}
                        aria-describedby={description ? `${id}-desc` : undefined}
                        tabIndex={-1}
                        initial={{ opacity: 0, scale: 0.98, y: 16 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.98, y: 16 }}
                        transition={{ duration: 0.2, ease: [0.32, 0.72, 0, 1] }}
                        className={`relative w-full ${width} bg-background ring-1 ring-black/5 dark:ring-white/10 shadow-2xl shadow-black/25 rounded-t-[22px] sm:rounded-2xl overflow-hidden flex flex-col max-h-[94dvh] sm:max-h-[88dvh] outline-none`}
                    >
                        <div className="sm:hidden pt-2.5 pb-0.5 flex justify-center" aria-hidden="true"><span className="w-10 h-1 rounded-full bg-muted-foreground/25" /></div>
                        {title && (
                            <div className="flex items-start justify-between gap-4 px-5 sm:px-6 pt-3 sm:pt-5 pb-3 sm:pb-4 border-b border-border/50">
                                <div className="min-w-0">
                                    <h3 id={`${id}-title`} className="text-[17px] font-semibold text-foreground tracking-tight leading-snug">{title}</h3>
                                    {description && <p id={`${id}-desc`} className="text-sm text-muted-foreground mt-1 leading-relaxed">{description}</p>}
                                </div>
                                {dismissible && (
                                    <button
                                        type="button"
                                        onClick={onClose}
                                        aria-label="Cerrar"
                                        className="-mr-1.5 p-1.5 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
                                    >
                                        <X className="w-5 h-5" />
                                    </button>
                                )}
                            </div>
                        )}
                        <div className="px-5 sm:px-6 pt-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:pb-6 overflow-y-auto overscroll-contain custom-scrollbar">
                            {children}
                        </div>
                    </motion.div>
                </div>
            )}
        </AnimatePresence>,
        document.body
    );
}

export function ModalFooter({ children, center, className = "" }: { children: React.ReactNode, center?: boolean, className?: string }) {
    return (
        <div className={`flex flex-col-reverse sm:flex-row items-stretch sm:items-center ${center ? 'sm:justify-center' : 'sm:justify-end'} gap-2 sm:gap-3 mt-6 pt-5 border-t border-border/50 ${className}`}>
            {children}
        </div>
    );
}
