// SHAKES document file format (.sdoc): versioned JSON with the editor body and its appearance.
// Comments, sharing and history are not included (they belong to the copy in the cloud).
export const SDOC_EXT = ".sdoc";
export const SDOC_MIME = "application/vnd.shakes.doc+json";

export interface DocSettings {
    font?: "sans" | "serif" | "mono"; size?: "sm" | "md" | "lg"; width?: "normal" | "wide" | "full"; locked?: boolean; coverY?: number;
    view?: "page" | "web"; pageSize?: "a4" | "letter"; orientation?: "portrait" | "landscape"; margins?: "normal" | "narrow" | "moderate" | "wide"; zoom?: number;
}

export interface Sdoc {
    format: "shakes-doc";
    version: 1;
    title: string;
    icon?: string | null;
    coverUrl?: string | null;
    tags?: string[];
    settings?: DocSettings;
    content: { type: "doc"; content?: any[] };
    exportedAt: string;
}

export function buildSdoc(d: { title: string; icon?: string | null; coverUrl?: string | null; tags?: string[]; settings?: DocSettings; content: any }): Sdoc {
    return {
        format: "shakes-doc", version: 1, title: d.title || "Sin título", icon: d.icon ?? null,
        // Uploaded covers point at the owner's Drive; only built-in covers travel with the file
        coverUrl: d.coverUrl && /^(gradient:|cover:)/.test(d.coverUrl) ? d.coverUrl : null,
        tags: d.tags || [], settings: d.settings || {},
        content: { type: "doc", content: Array.isArray(d.content?.content) ? d.content.content : [] },
        exportedAt: new Date().toISOString(),
    };
}

export function parseSdoc(text: string): Sdoc {
    let data: any;
    try { data = JSON.parse(text); } catch { throw new Error("El archivo no es un documento SHAKES válido"); }
    if (data?.format !== "shakes-doc" || data?.version !== 1 || data?.content?.type !== "doc") throw new Error("El archivo no es un documento SHAKES (.sdoc) compatible");
    return data as Sdoc;
}

export const isSdocFile = (f: File) => f.name.toLowerCase().endsWith(SDOC_EXT);
