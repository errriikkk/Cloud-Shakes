// Server-only helpers to build link-preview metadata (Open Graph / Twitter cards)
// for shared links, so Discord, WhatsApp, Telegram, X, Slack… show rich previews.
import type { Metadata } from "next";
import { headers } from "next/headers";
import type { PublicLinkInfo } from "./share";
import { formatSize, previewKind } from "./share";

const INTERNAL_API = process.env.INTERNAL_API_URL || "http://backend:5000";
const PUBLIC_API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000";

export async function fetchLinkInfo(linkId: string): Promise<PublicLinkInfo | null> {
    try {
        const res = await fetch(`${INTERNAL_API}/api/links/${encodeURIComponent(linkId)}`, { next: { revalidate: 30 } });
        return res.ok ? await res.json() : null;
    } catch {
        return null;
    }
}

export async function fetchBrandName(): Promise<string> {
    try {
        const res = await fetch(`${INTERNAL_API}/api/branding`, { next: { revalidate: 300 } });
        const data = res.ok ? await res.json() : null;
        const name = data?.cloudName || data?.name || "SHAKES";
        return /^cloud shakes$/i.test(name) ? "SHAKES" : name;
    } catch {
        return "SHAKES";
    }
}

async function siteOrigin(): Promise<string> {
    const h = await headers();
    const host = h.get("x-forwarded-host") || h.get("host") || "localhost:3000";
    const proto = h.get("x-forwarded-proto") || (host.startsWith("localhost") ? "http" : "https");
    return `${proto}://${host}`;
}

const KIND_LABEL: Record<string, string> = { image: "Imagen", video: "Vídeo", audio: "Audio", pdf: "PDF", text: "Texto", none: "Archivo" };

export async function buildLinkMetadata(linkId: string, route: "s" | "e" | "d"): Promise<Metadata> {
    const [info, brand, origin] = await Promise.all([fetchLinkInfo(linkId), fetchBrandName(), siteOrigin()]);
    const pageUrl = `${origin}/${route === "d" ? "d" : "s"}/${linkId}`;
    const card = `${origin}/og/${encodeURIComponent(linkId)}`;

    if (!info) {
        return { title: `Enlace no disponible · ${brand}`, robots: { index: false, follow: false } };
    }

    const name = info.fileName || info.folderName || info.documentTitle || "Archivo compartido";
    const kind = info.type === "file" ? previewKind(info.mimeType, info.fileName) : "none";
    const what = info.type === "folder" ? "Carpeta" : info.type === "document" ? "Documento" : KIND_LABEL[kind];
    const parts = [what, info.size ? formatSize(info.size) : null, info.sharedBy ? `compartido por ${info.sharedBy}` : null];
    const description = info.isPasswordProtected
        ? `${what} protegido con contraseña · ${brand}`
        : `${parts.filter(Boolean).join(" · ")} · ${brand}`;

    const base: Metadata = {
        title: `${name} · ${brand}`,
        description,
        robots: { index: false, follow: false },
        alternates: { canonical: pageUrl },
        openGraph: {
            type: "website",
            url: pageUrl,
            siteName: brand,
            title: name,
            description,
            images: [{ url: card, width: 1200, height: 630, alt: name }],
        },
        twitter: { card: "summary_large_image", title: name, description, images: [card] },
        other: { "theme-color": "#6366f1" },
    };

    // Never expose protected content in previews.
    if (info.isPasswordProtected || info.type !== "file") return base;

    // `?raw=1` makes the API always return the bytes (no redirect to the viewer).
    const raw = `${PUBLIC_API}/api/links/${encodeURIComponent(linkId)}/raw?raw=1`;

    if (kind === "image") {
        return {
            ...base,
            openGraph: { ...base.openGraph, images: [{ url: raw, alt: name, type: info.mimeType }] },
            twitter: { card: "summary_large_image", title: name, description, images: [raw] },
        };
    }

    if (kind === "video") {
        return {
            ...base,
            openGraph: {
                ...base.openGraph,
                type: "video.other",
                videos: [{ url: raw, secureUrl: raw, type: info.mimeType || "video/mp4", width: 1280, height: 720 }],
            },
            twitter: {
                card: "player",
                title: name,
                description,
                images: [card],
                players: [{ playerUrl: `${origin}/e/${linkId}`, streamUrl: raw, width: 1280, height: 720 }],
            },
        };
    }

    if (kind === "audio") {
        return {
            ...base,
            openGraph: { ...base.openGraph, audio: [{ url: raw, secureUrl: raw, type: info.mimeType }] },
        };
    }

    return base;
}
