// Document templates: plain TipTap JSON, created through POST /api/documents with `content`.
type N = any;
const t = (text: string, marks?: string[]): N => ({ type: "text", text, ...(marks ? { marks: marks.map(m => ({ type: m })) } : {}) });
const p = (...c: (string | N)[]): N => ({ type: "paragraph", content: c.length ? c.map(x => (typeof x === "string" ? t(x) : x)) : undefined });
const h = (level: number, text: string): N => ({ type: "heading", attrs: { level }, content: [t(text)] });
const ul = (...items: string[]): N => ({ type: "bulletList", content: items.map(i => ({ type: "listItem", content: [p(i)] })) });
const ol = (...items: string[]): N => ({ type: "orderedList", content: items.map(i => ({ type: "listItem", content: [p(i)] })) });
const tasks = (...items: string[]): N => ({ type: "taskList", content: items.map(i => ({ type: "taskItem", attrs: { checked: false }, content: [p(i)] })) });
const callout = (tone: "info" | "warning", text: string): N => ({ type: "callout", attrs: { tone }, content: [p(text)] });
const hr: N = { type: "horizontalRule" };
const table = (head: string[], rows: string[][]): N => ({
    type: "table",
    content: [
        { type: "tableRow", content: head.map(c => ({ type: "tableHeader", content: [p(c)] })) },
        ...rows.map(r => ({ type: "tableRow", content: r.map(c => ({ type: "tableCell", content: [c ? p(c) : p()] })) })),
    ],
});
const doc = (...content: N[]): N => ({ type: "doc", content });

export interface DocTemplate { id: string; name: string; description: string; icon: string; title: string; content: N }

const today = () => new Date().toLocaleDateString("es-ES", { day: "numeric", month: "long", year: "numeric" });

export const DOC_TEMPLATES: (() => DocTemplate)[] = [
    () => ({ id: "blank", name: "En blanco", description: "Empieza desde cero", icon: "file-text", title: "Sin título", content: doc(p()) }),
    () => ({
        id: "meeting", name: "Acta de reunión", description: "Asistentes, agenda, decisiones y tareas", icon: "calendar:sky", title: `Reunión · ${today()}`,
        content: doc(
            p(t("Fecha: ", ["bold"]), today()), p(t("Asistentes: ", ["bold"])),
            h(2, "Agenda"), ol("", ""),
            h(2, "Notas"), p(),
            h(2, "Decisiones"), ul(""),
            h(2, "Tareas"), tasks("Responsable — tarea — fecha"),
        ),
    }),
    () => ({
        id: "project", name: "Plan de proyecto", description: "Objetivo, alcance, hitos y riesgos", icon: "rocket:violet", title: "Plan de proyecto",
        content: doc(
            callout("info", "Resume en una frase qué se construye y para quién."),
            h(2, "Objetivo"), p(),
            h(2, "Alcance"), h(3, "Incluido"), ul(""), h(3, "Fuera de alcance"), ul(""),
            h(2, "Hitos"), table(["Hito", "Fecha", "Estado"], [["", "", ""], ["", "", ""]]),
            h(2, "Riesgos"), table(["Riesgo", "Impacto", "Mitigación"], [["", "", ""]]),
            h(2, "Siguientes pasos"), tasks(""),
        ),
    }),
    () => ({
        id: "spec", name: "Especificación técnica", description: "Contexto, diseño, API y plan de despliegue", icon: "puzzle:emerald", title: "Especificación técnica",
        content: doc(
            h(2, "Contexto"), p(), h(2, "Requisitos"), ul(""),
            h(2, "Diseño propuesto"), p(),
            h(2, "API / interfaz"), { type: "codeBlock", attrs: { language: null }, content: [t("GET /api/…")] },
            h(2, "Alternativas consideradas"), p(),
            h(2, "Seguridad"), callout("warning", "Datos sensibles, permisos y superficie expuesta."),
            h(2, "Despliegue y vuelta atrás"), ol("", ""),
        ),
    }),
    () => ({
        id: "runbook", name: "Runbook", description: "Procedimiento operativo paso a paso", icon: "wrench:amber", title: "Runbook",
        content: doc(
            callout("info", "Cuándo usar este procedimiento y quién puede ejecutarlo."),
            h(2, "Requisitos previos"), tasks(""),
            h(2, "Procedimiento"), ol("", "", ""),
            h(2, "Verificación"), ul(""),
            h(2, "Vuelta atrás"), ol(""),
            hr, p(t("Última revisión: ", ["bold"]), today()),
        ),
    }),
    () => ({
        id: "journal", name: "Diario", description: "Entrada diaria con foco y notas", icon: "notebook:rose", title: today(),
        content: doc(h(2, "Foco de hoy"), tasks("", ""), h(2, "Notas"), p(), h(2, "Para mañana"), ul("")),
    }),
];

// Covers: built-in landscapes ("cover:<name>", vector illustrations in /public/covers), gradients
// ("gradient:<n>") or an image URL uploaded to Drive. The vertical position is stored in settings.coverY.
export const DOC_LANDSCAPES: { id: string; label: string }[] = [
    { id: "mountains", label: "Montañas al amanecer" }, { id: "alpine", label: "Picos nevados" }, { id: "dusk", label: "Crepúsculo" },
    { id: "night", label: "Noche estrellada" }, { id: "aurora", label: "Aurora boreal" }, { id: "ocean", label: "Mar abierto" },
    { id: "lake", label: "Lago en calma" }, { id: "desert", label: "Dunas" }, { id: "canyon", label: "Cañón" },
    { id: "forest", label: "Bosque" }, { id: "hills", label: "Colinas" }, { id: "clouds", label: "Sobre las nubes" }, { id: "city", label: "Ciudad de noche" },
];
export const DOC_COVERS = [
    "linear-gradient(135deg,#6366f1,#a855f7)", "linear-gradient(135deg,#0ea5e9,#22d3ee)", "linear-gradient(135deg,#10b981,#84cc16)",
    "linear-gradient(135deg,#f59e0b,#ef4444)", "linear-gradient(135deg,#ec4899,#f43f5e)", "linear-gradient(135deg,#0f172a,#334155)",
    "linear-gradient(135deg,#e2e8f0,#cbd5e1)", "linear-gradient(135deg,#1e3a8a,#0ea5e9)",
];
export const coverImage = (c: string) => (/^cover:([a-z]+)$/.test(c) ? `/covers/${c.slice(6)}.svg` : c);
export function coverStyle(c: string | null | undefined, y = 50): { [k: string]: string } | null {
    if (!c) return null;
    const g = /^gradient:(\d+)$/.exec(c);
    if (g) return { background: DOC_COVERS[+g[1] % DOC_COVERS.length] };
    const l = /^cover:([a-z]+)$/.exec(c);
    if (l && DOC_LANDSCAPES.some(x => x.id === l[1])) return { backgroundImage: `url("/covers/${l[1]}.svg")`, backgroundSize: "cover", backgroundPosition: `center ${y}%` };
    if (/^https?:\/\//.test(c)) return { backgroundImage: `url("${c.replace(/["\\()]/g, "")}")`, backgroundSize: "cover", backgroundPosition: `center ${y}%` };
    return null;
}
