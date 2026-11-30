// Shared helpers for the Deploy module (client side).
export const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000";

export type Runtime = "static" | "spa" | "node" | "python";
export type ServiceKind = "postgres" | "redis";

export interface Preset {
    id: string;
    label: string;
    hint: string;
    group: "web" | "backend";
    runtime: Runtime;
    installCommand: string;
    buildCommand: string;
    outputDir: string;
    startCommand: string;
    releaseCommand?: string;
    healthCheckPath?: string;
    appPort: number;
    /** Services suggested when the preset is picked (the user can untick them). */
    services?: ServiceKind[];
    beta?: boolean;
}

const PY_INSTALL = "python -m venv .venv && pip install --no-cache-dir -r requirements.txt";

// Verified end to end on core-01: html, vite, node and python (FastAPI + Postgres). Others reuse the same
// runtimes but are labelled beta until exercised.
export const PRESETS: Preset[] = [
    { id: "html", group: "web", label: "HTML / CSS / JS", hint: "Sitio estático sin build", runtime: "static", installCommand: "", buildCommand: "", outputDir: ".", startCommand: "", appPort: 8080 },
    { id: "vite", group: "web", label: "Vite", hint: "React, Vue, Svelte… → dist/", runtime: "spa", installCommand: "npm ci || npm install", buildCommand: "npm run build", outputDir: "dist", startCommand: "", appPort: 8080 },
    { id: "astro", group: "web", label: "Astro", hint: "Estático → dist/", runtime: "static", installCommand: "npm ci || npm install", buildCommand: "npm run build", outputDir: "dist", startCommand: "", appPort: 8080, beta: true },
    { id: "cra", group: "web", label: "Create React App", hint: "SPA → build/", runtime: "spa", installCommand: "npm ci || npm install", buildCommand: "npm run build", outputDir: "build", startCommand: "", appPort: 8080, beta: true },
    { id: "next", group: "web", label: "Next.js", hint: "SSR con next start", runtime: "node", installCommand: "npm ci || npm install", buildCommand: "npm run build", outputDir: ".", startCommand: "npm start", appPort: 3000, beta: true },
    { id: "node", group: "backend", label: "Node.js API", hint: "Express, Fastify, Hono…", runtime: "node", installCommand: "npm ci --omit=dev || npm install --omit=dev", buildCommand: "", outputDir: ".", startCommand: "npm start", appPort: 3000 },
    { id: "node-prisma", group: "backend", label: "Node + Prisma", hint: "API con PostgreSQL y migraciones", runtime: "node", installCommand: "npm ci || npm install", buildCommand: "npx prisma generate && (npm run build --if-present)", outputDir: ".", startCommand: "npm start", releaseCommand: "npx prisma migrate deploy", appPort: 3000, services: ["postgres"], beta: true },
    { id: "fastapi", group: "backend", label: "FastAPI", hint: "uvicorn main:app", runtime: "python", installCommand: PY_INSTALL, buildCommand: "", outputDir: ".", startCommand: "uvicorn main:app --host 0.0.0.0 --port $PORT", appPort: 8000, healthCheckPath: "/" },
    { id: "flask", group: "backend", label: "Flask", hint: "gunicorn app:app", runtime: "python", installCommand: PY_INSTALL, buildCommand: "", outputDir: ".", startCommand: "gunicorn -b 0.0.0.0:$PORT -w 2 app:app", appPort: 8000, beta: true },
    { id: "django", group: "backend", label: "Django", hint: "gunicorn + migraciones", runtime: "python", installCommand: PY_INSTALL, buildCommand: "python manage.py collectstatic --noinput || true", outputDir: ".", startCommand: "gunicorn \"$(dirname $(ls */wsgi.py | head -1)).wsgi\" -b 0.0.0.0:$PORT -w 2", releaseCommand: "python manage.py migrate --noinput", appPort: 8000, services: ["postgres"], beta: true },
    { id: "python", group: "backend", label: "Python", hint: "Cualquier servidor HTTP", runtime: "python", installCommand: PY_INSTALL, buildCommand: "", outputDir: ".", startCommand: "python app.py", appPort: 8000 },
];

export const VERSIONS: Record<"node" | "python", { value: string; label: string }[]> = {
    node: [{ value: "22", label: "Node 22" }, { value: "20", label: "Node 20 (LTS)" }, { value: "18", label: "Node 18" }],
    python: [{ value: "3.13", label: "Python 3.13" }, { value: "3.12", label: "Python 3.12" }, { value: "3.11", label: "Python 3.11" }],
};
export const defaultVersion = (r: Runtime) => (r === "python" ? "3.12" : "20");

export const RUNTIME_LABEL: Record<Runtime, string> = { static: "Sitio estático", spa: "SPA estática", node: "Node.js", python: "Python" };
export const isServer = (r?: string) => r === "node" || r === "python";

export const SERVICE_INFO: Record<ServiceKind, { label: string; hint: string; color: string }> = {
    postgres: { label: "PostgreSQL 16", hint: "Base de datos relacional · DATABASE_URL", color: "bg-sky-500" },
    redis: { label: "Redis 7", hint: "Caché y colas · REDIS_URL", color: "bg-red-500" },
};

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

/** Log line markers written by the deployer ("==> step", "[ok] …", "[error] …"; older logs used symbols). */
export const isStepLine = (l: string) => l.startsWith("==> ") || l.startsWith("▶ ");
export const isOkLine = (l: string) => l.startsWith("[ok]") || l.startsWith("✓");
export const isErrorLine = (l: string) => l.startsWith("[error]") || l.startsWith("✗");

/** Build log -> steps: a step line opens a step, an error line marks it failed. */
export function buildSteps(log: string, status: string) {
    const steps: { title: string; state: "done" | "running" | "failed"; lines: number }[] = [];
    for (const line of (log || "").split("\n")) {
        if (isStepLine(line)) {
            if (steps.length && steps[steps.length - 1].state === "running") steps[steps.length - 1].state = "done";
            steps.push({ title: line.replace(/^(==> |▶ )/, "").replace(/\s*\(.*$/, "").slice(0, 90), state: "running", lines: 0 });
        } else if (isErrorLine(line) && steps.length) steps[steps.length - 1].state = "failed";
        else if (steps.length) steps[steps.length - 1].lines++;
    }
    if (steps.length && steps[steps.length - 1].state === "running" && !isBusy(status)) steps[steps.length - 1].state = status === "failed" ? "failed" : "done";
    return steps;
}

/** Parses KEY=VALUE lines (.env format, with optional quotes and comments). */
export function parseDotenv(text: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const raw of text.split(/\r?\n/)) {
        const line = raw.trim();
        if (!line || line.startsWith("#")) continue;
        const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
        if (!m) continue;
        let v = m[2];
        if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1).replace(/\\n/g, "\n");
        else v = v.replace(/\s+#.*$/, "");
        out[m[1]] = v;
    }
    return out;
}
