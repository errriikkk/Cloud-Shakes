import { ImageResponse } from "next/og";
import { fetchBrandName, fetchLinkInfo } from "@/lib/linkMeta";
import { formatSize, previewKind } from "@/lib/share";

// 1200×630 preview card for shared links (used by Discord, WhatsApp, X, Slack…).
export const revalidate = 60;

const THEME: Record<string, { label: string; from: string; to: string }> = {
    image: { label: "IMAGEN", from: "#0ea5e9", to: "#6366f1" },
    video: { label: "VÍDEO", from: "#8b5cf6", to: "#ec4899" },
    audio: { label: "AUDIO", from: "#ec4899", to: "#f97316" },
    pdf: { label: "PDF", from: "#ef4444", to: "#f97316" },
    text: { label: "TEXTO", from: "#64748b", to: "#0ea5e9" },
    none: { label: "ARCHIVO", from: "#6366f1", to: "#0ea5e9" },
    folder: { label: "CARPETA", from: "#f59e0b", to: "#ef4444" },
    document: { label: "DOCUMENTO", from: "#10b981", to: "#0ea5e9" },
};

export async function GET(_req: Request, { params }: { params: Promise<{ linkId: string }> }) {
    const { linkId } = await params;
    const [info, brand] = await Promise.all([fetchLinkInfo(linkId), fetchBrandName()]);

    const key = !info ? "none" : info.type === "file" ? previewKind(info.mimeType, info.fileName) : info.type;
    const theme = THEME[key] || THEME.none;
    const name = info ? (info.fileName || info.folderName || info.documentTitle || "Archivo compartido") : "Enlace no disponible";
    const ext = info?.fileName?.includes(".") ? info.fileName.split(".").pop()!.toUpperCase().slice(0, 5) : theme.label.slice(0, 4);
    const meta = [info?.size ? formatSize(info.size) : null, info?.sharedBy ? `Compartido por ${info.sharedBy}` : null].filter(Boolean).join("   ·   ");
    const locked = !!info?.isPasswordProtected;

    return new ImageResponse(
        (
            <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: 64, background: "#0b0b12", color: "white", fontFamily: "sans-serif", position: "relative" }}>
                {/* glow */}
                <div style={{ position: "absolute", top: -220, right: -160, width: 720, height: 720, borderRadius: 720, background: `radial-gradient(circle, ${theme.from}55, transparent 65%)`, display: "flex" }} />
                <div style={{ position: "absolute", bottom: -260, left: -200, width: 680, height: 680, borderRadius: 680, background: `radial-gradient(circle, ${theme.to}40, transparent 65%)`, display: "flex" }} />

                <div style={{ display: "flex", alignItems: "center", gap: 16, fontSize: 30, fontWeight: 700, opacity: 0.9 }}>
                    <div style={{ width: 44, height: 44, borderRadius: 12, background: `linear-gradient(135deg, ${theme.from}, ${theme.to})`, display: "flex" }} />
                    {brand}
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 48 }}>
                    <div style={{ width: 220, height: 260, borderRadius: 28, background: `linear-gradient(145deg, ${theme.from}, ${theme.to})`, display: "flex", alignItems: "flex-end", justifyContent: "center", paddingBottom: 34, boxShadow: "0 40px 80px rgba(0,0,0,0.5)", flexShrink: 0 }}>
                        <div style={{ fontSize: 52, fontWeight: 800, letterSpacing: 2, display: "flex" }}>{locked ? "PRIV" : ext}</div>
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 22, minWidth: 0, flex: 1 }}>
                        <div style={{ display: "flex", alignSelf: "flex-start", padding: "8px 18px", borderRadius: 999, background: "rgba(255,255,255,0.1)", border: "1px solid rgba(255,255,255,0.18)", fontSize: 22, fontWeight: 700, letterSpacing: 3 }}>
                            {locked ? "PROTEGIDO" : theme.label}
                        </div>
                        <div style={{ fontSize: name.length > 48 ? 46 : 60, fontWeight: 800, lineHeight: 1.1, display: "flex", overflow: "hidden", maxHeight: 200 }}>
                            {name.length > 90 ? `${name.slice(0, 87)}…` : name}
                        </div>
                        {meta && <div style={{ fontSize: 28, color: "rgba(255,255,255,0.65)", display: "flex" }}>{meta}</div>}
                    </div>
                </div>

                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 22, color: "rgba(255,255,255,0.5)" }}>
                    <div style={{ display: "flex" }}>{locked ? "Requiere contraseña para abrir" : "Abrir para ver y descargar"}</div>
                    <div style={{ display: "flex" }}>Transferencia cifrada</div>
                </div>
            </div>
        ),
        { width: 1200, height: 630, headers: { "Cache-Control": "public, max-age=300" } }
    );
}
