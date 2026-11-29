"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";

export type ThemePreference = "light" | "dark" | "system";
const STORAGE_KEY = "shakes-theme";

/**
 * Inline script for <head>: applies the saved theme before first paint (no flash).
 * Kept tiny and dependency-free on purpose.
 */
export const themeBootScript = `(function(){try{var p=localStorage.getItem('${STORAGE_KEY}')||'system';var d=p==='dark'||(p==='system'&&matchMedia('(prefers-color-scheme: dark)').matches);var r=document.documentElement;r.classList.toggle('dark',d);r.style.colorScheme=d?'dark':'light';}catch(e){}})();`;

interface ThemeCtx {
    preference: ThemePreference;
    resolved: "light" | "dark";
    setPreference: (p: ThemePreference) => void;
}

const Ctx = createContext<ThemeCtx>({ preference: "system", resolved: "light", setPreference: () => {} });

function apply(resolved: "light" | "dark", animate: boolean) {
    const root = document.documentElement;
    if (animate) {
        root.classList.add("theme-transition");
        window.setTimeout(() => root.classList.remove("theme-transition"), 250);
    }
    root.classList.toggle("dark", resolved === "dark");
    root.style.colorScheme = resolved;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", resolved === "dark" ? "#09090a" : "#ffffff");
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
    const [preference, setPref] = useState<ThemePreference>("system");
    const [resolved, setResolved] = useState<"light" | "dark">("light");

    useEffect(() => {
        const saved = (localStorage.getItem(STORAGE_KEY) as ThemePreference) || "system";
        setPref(saved);
        const mq = window.matchMedia("(prefers-color-scheme: dark)");
        const compute = (p: ThemePreference) => (p === "dark" || (p === "system" && mq.matches) ? "dark" : "light");
        setResolved(compute(saved));
        const onChange = () => {
            const current = (localStorage.getItem(STORAGE_KEY) as ThemePreference) || "system";
            if (current === "system") { const r = compute("system"); setResolved(r); apply(r, true); }
        };
        mq.addEventListener("change", onChange);
        // Keep several tabs in sync
        const onStorage = (e: StorageEvent) => {
            if (e.key !== STORAGE_KEY) return;
            const p = (e.newValue as ThemePreference) || "system";
            setPref(p);
            const r = compute(p);
            setResolved(r);
            apply(r, true);
        };
        window.addEventListener("storage", onStorage);
        return () => { mq.removeEventListener("change", onChange); window.removeEventListener("storage", onStorage); };
    }, []);

    const setPreference = useCallback((p: ThemePreference) => {
        localStorage.setItem(STORAGE_KEY, p);
        setPref(p);
        const r = p === "dark" || (p === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches) ? "dark" : "light";
        setResolved(r);
        apply(r, true);
    }, []);

    return <Ctx.Provider value={{ preference, resolved, setPreference }}>{children}</Ctx.Provider>;
}

export const useTheme = () => useContext(Ctx);
