// Shared helpers for the Deploy module (client side).
export const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000";

export type Runtime = "static" | "spa" | "node";

export interface Preset {
    id: string;
    label: string;
    hint: string;
    runtime: Runtime;
    installCommand: string;
    buildCommand: string;
    outputDir: string;
    startCommand: string;
    appPort: number;
}

// Verified end to end on core-01: html (static), vite (spa) and node (Git). The others reuse
// the same runtimes but have not been exercised yet, so they are labelled as beta.
export const PRESETS: Preset[] = [
    { id: "html", label: "HTML / CSS / JS", hint: "Sitio estático sin build", runtime: "static", installCommand: "", buildCommand: "", outputDir: ".", startCommand: "", appPort: 8080 },
    { id: "vite", label: "Vite (React, Vue, Svelte…)", hint: "SPA compilada a dist/", runtime: "spa", installCommand: "npm ci || npm install", buildCommand: "npm run build", outputDir: "dist", startCommand: "", appPort: 8080 },
    { id: "astro", label: "Astro (estático)", hint: "Genera dist/ · beta", runtime: "static", installCommand: "npm ci || npm install", buildCommand: "npm run build", outputDir: "dist", startCommand: "", appPort: 8080 },
    { id: "cra", label: "Create React App", hint: "SPA compilada a build/ · beta", runtime: "spa", installCommand: "npm ci || npm install", buildCommand: "npm run build", outputDir: "build", startCommand: "", appPort: 8080 },
    { id: "next", label: "Next.js", hint: "next start · beta", runtime: "node", installCommand: "npm ci || npm install", buildCommand: "npm run build", outputDir: ".", startCommand: "npm start", appPort: 3000 },
    { id: "node", label: "Node.js / API", hint: "Express, Fastify, Hono…", runtime: "node", installCommand: "npm ci --omit=dev || npm install --omit=dev", buildCommand: "", outputDir: ".", startCommand: "npm start", appPort: 3000 },
];

export const STATUS: Record<string, { label: string; dot: string; text: string }> = {
    queued: { label: "En cola", dot: "bg-zinc-400", text: "text-muted-foreground" },
    building: { label: "Compilando", dot: "bg-amber-500 animate-pulse", text: "text-amber-600 dark:text-amber-400" },
    deploying: { label: "Desplegando", dot: "bg-sky-500 animate-pulse", text: "text-sky-600 dark:text-sky-400" },
    ready: { label: "Activo", dot: "bg-emerald-500", text: "text-emerald-600 dark:text-emerald-400" },
    superseded: { label: "Anterior", dot: "bg-zinc-300 dark:bg-zinc-600", text: "text-muted-foreground" },
    failed: { label: "Error", dot: "bg-red-500", text: "text-red-600 dark:text-red-400" },
};

export const isBusy = (s?: string) => s === "queued" || s === "building" || s === "deploying";

export const rel = (iso?: string | null) => {
    if (!iso) return "";
    const d = (Date.now() - new Date(iso).getTime()) / 1000;
    const rtf = new Intl.RelativeTimeFormat("es", { numeric: "auto" });
    if (d < 60) return "ahora";
    if (d < 3600) return rtf.format(-Math.round(d / 60), "minute");
    if (d < 86400) return rtf.format(-Math.round(d / 3600), "hour");
    return rtf.format(-Math.round(d / 86400), "day");
};

export const secs = (ms?: number | null) => (ms ? (ms < 60000 ? `${Math.round(ms / 1000)} s` : `${Math.floor(ms / 60000)} min ${Math.round((ms % 60000) / 1000)} s`) : "");
