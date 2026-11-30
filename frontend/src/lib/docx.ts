// Word (.docx) export and import for SHAKES documents. Both libraries are loaded on demand.
import type { DocSettings } from "@/lib/sdoc";

type N = { type: string; attrs?: any; content?: N[]; text?: string; marks?: { type: string; attrs?: any }[] };

const PX_TO_TWIP = 15; // 1 px (96 dpi) = 15 twips
const PAGE = { a4: [11906, 16838], letter: [12240, 15840] } as const;
const MARGIN = { normal: [96, 96], narrow: [48, 48], moderate: [96, 72], wide: [96, 192] } as const;
const hex = (c?: string) => (c && /^#?[0-9a-f]{6}$/i.test(c) ? c.replace("#", "").toUpperCase() : undefined);
const firstFont = (f?: string) => (f ? f.split(",")[0].replace(/['"]/g, "").trim() : undefined);
const ptToHalf = (s?: string) => { const m = /^([\d.]+)pt$/.exec(s || ""); return m ? Math.round(parseFloat(m[1]) * 2) : undefined; };

async function imageData(src: string): Promise<{ data: ArrayBuffer; w: number; h: number; type: "png" | "jpg" | "gif" | "bmp" } | null> {
    try {
        const res = await fetch(src, { credentials: "include" });
        if (!res.ok) return null;
        const blob = await res.blob();
        const type = blob.type.includes("png") ? "png" : blob.type.includes("gif") ? "gif" : blob.type.includes("bmp") ? "bmp" : blob.type.includes("jpeg") || blob.type.includes("jpg") ? "jpg" : null;
        if (!type) return null;
        const url = URL.createObjectURL(blob);
        const dims = await new Promise<{ w: number; h: number }>(resolve => { const i = new Image(); i.onload = () => resolve({ w: i.naturalWidth, h: i.naturalHeight }); i.onerror = () => resolve({ w: 600, h: 400 }); i.src = url; });
        URL.revokeObjectURL(url);
        return { data: await blob.arrayBuffer(), ...dims, type };
    } catch { return null; }
}

export async function docToDocx(doc: N, title: string, settings: DocSettings = {}): Promise<Blob> {
    const d = await import("docx");
    const { Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType, Table, TableRow, TableCell, WidthType, ExternalHyperlink, PageBreak, LevelFormat, ShadingType, BorderStyle, ImageRun, PageOrientation } = d;

    const [pw, ph] = PAGE[settings.pageSize || "a4"];
    const landscape = settings.orientation === "landscape";
    const [my, mx] = MARGIN[settings.margins || "normal"];
    const contentWidthPx = ((landscape ? ph : pw) - 2 * mx * PX_TO_TWIP) / PX_TO_TWIP;
    const baseFont = settings.font === "serif" ? "Georgia" : settings.font === "mono" ? "Courier New" : "Calibri";
    const align = (a?: string) => (a === "center" ? AlignmentType.CENTER : a === "right" ? AlignmentType.RIGHT : a === "justify" ? AlignmentType.JUSTIFIED : undefined);

    const runs = async (nodes: N[] = [], extra: any = {}): Promise<any[]> => {
        const out: any[] = [];
        for (const n of nodes) {
            if (n.type === "hardBreak") { out.push(new TextRun({ break: 1 })); continue; }
            if (n.type === "image" && n.attrs?.src) {
                const img = await imageData(n.attrs.src);
                if (img) {
                    const w = Math.min(img.w, contentWidthPx);
                    out.push(new ImageRun({ type: img.type, data: img.data, transformation: { width: w, height: Math.round(img.h * (w / img.w)) } } as any));
                }
                continue;
            }
            if (n.type !== "text" || !n.text) continue;
            const m = (t: string) => n.marks?.find(x => x.type === t);
            const style = m("textStyle")?.attrs || {};
            const opts: any = {
                text: n.text, bold: !!m("bold") || extra.bold, italics: !!m("italic") || extra.italics,
                underline: m("underline") || m("link") ? {} : undefined, strike: !!m("strike"),
                superScript: !!m("superscript"), subScript: !!m("subscript"),
                color: hex(style.color) || (m("link") ? "0563C1" : extra.color),
                font: m("code") ? "Courier New" : firstFont(style.fontFamily) || extra.font,
                size: ptToHalf(style.fontSize) || extra.size,
                shading: m("highlight") ? { type: ShadingType.CLEAR, fill: hex(m("highlight")!.attrs?.color) || "FFF59D", color: "auto" } : undefined,
            };
            const run = new TextRun(opts);
            const href = m("link")?.attrs?.href;
            out.push(href && /^(https?:|mailto:)/.test(href) ? new ExternalHyperlink({ link: href, children: [run] }) : run);
        }
        return out;
    };

    const para = async (n: N, o: any = {}) => new Paragraph({
        children: await runs(n.content, o.run),
        alignment: align(n.attrs?.textAlign),
        indent: n.attrs?.indent || o.indent ? { left: ((n.attrs?.indent || 0) * 2 * 11 * 20) + (o.indent || 0) } : undefined,
        spacing: n.attrs?.lineHeight ? { line: Math.round(parseFloat(n.attrs.lineHeight) * 240) } : undefined,
        ...o.para,
    });

    const blocks = async (nodes: N[] = [], level = 0, listRef?: { ref: string }): Promise<any[]> => {
        const out: any[] = [];
        for (const n of nodes) {
            switch (n.type) {
                case "paragraph": out.push(await para(n)); break;
                case "heading": out.push(await para(n, { para: { heading: [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3][(n.attrs?.level || 1) - 1] } })); break;
                case "bulletList": case "orderedList": case "taskList":
                    for (const item of n.content || []) {
                        const [first, ...rest] = item.content || [];
                        if (n.type === "taskList") {
                            const box = item.attrs?.checked ? "☑ " : "☐ ";
                            out.push(new Paragraph({ children: [new TextRun(box), ...(await runs(first?.content))], indent: { left: 360 * (level + 1) } }));
                        } else {
                            out.push(await para(first || { type: "paragraph" }, {
                                para: n.type === "orderedList" ? { numbering: { reference: "shakes-numbers", level } } : { bullet: { level } },
                            }));
                        }
                        for (const r of rest) out.push(...(r.type.endsWith("List") ? await blocks([r], level + 1) : await blocks([r], level)));
                    }
                    break;
                case "blockquote":
                    for (const c of n.content || []) out.push(await para(c, { indent: 720, run: { italics: true, color: "555555" }, para: { border: { left: { style: BorderStyle.SINGLE, size: 12, color: "BBBBBB", space: 8 } } } }));
                    break;
                case "callout":
                    for (const c of n.content || []) out.push(await para(c, { para: { shading: { type: ShadingType.CLEAR, fill: "EEF4FB", color: "auto" }, border: { left: { style: BorderStyle.SINGLE, size: 18, color: "4A90D9", space: 8 } } } }));
                    break;
                case "codeBlock":
                    for (const line of (n.content?.map(c => c.text || "").join("") || "").split("\n"))
                        out.push(new Paragraph({ children: [new TextRun({ text: line || " ", font: "Courier New", size: 19 })], shading: { type: ShadingType.CLEAR, fill: "F3F4F6", color: "auto" } }));
                    break;
                case "horizontalRule": out.push(new Paragraph({ children: [], border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: "999999", space: 1 } } })); break;
                case "pageBreak": out.push(new Paragraph({ children: [new PageBreak()] })); break;
                case "image": out.push(new Paragraph({ children: await runs([n]) })); break;
                case "table": {
                    const rows = [];
                    for (const r of n.content || []) {
                        const cells = [];
                        for (const c of r.content || []) {
                            cells.push(new TableCell({
                                children: (await blocks(c.content)).length ? await blocks(c.content) : [new Paragraph("")],
                                columnSpan: c.attrs?.colspan > 1 ? c.attrs.colspan : undefined, rowSpan: c.attrs?.rowspan > 1 ? c.attrs.rowspan : undefined,
                                shading: c.type === "tableHeader" ? { type: ShadingType.CLEAR, fill: "F2F2F2", color: "auto" } : undefined,
                            }));
                        }
                        rows.push(new TableRow({ children: cells }));
                    }
                    out.push(new Table({ rows, width: { size: 100, type: WidthType.PERCENTAGE } }));
                    out.push(new Paragraph(""));
                    break;
                }
                default: if (n.content) out.push(...(await blocks(n.content, level)));
            }
        }
        return out;
    };

    const children = [new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun(title || "Sin título")] }), ...(await blocks(doc.content || []))];
    const file = new Document({
        creator: "SHAKES", title: title || "Documento",
        styles: { default: { document: { run: { font: baseFont, size: settings.size === "sm" ? 20 : settings.size === "lg" ? 26 : 22 } } } },
        numbering: { config: [{ reference: "shakes-numbers", levels: [0, 1, 2, 3, 4].map(l => ({ level: l, format: LevelFormat.DECIMAL, text: `%${l + 1}.`, alignment: AlignmentType.START, style: { paragraph: { indent: { left: 720 * (l + 1), hanging: 360 } } } })) }] },
        sections: [{
            properties: {
                page: {
                    size: { width: pw, height: ph, orientation: landscape ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT },
                    margin: { top: my * PX_TO_TWIP, bottom: my * PX_TO_TWIP, left: mx * PX_TO_TWIP, right: mx * PX_TO_TWIP },
                },
            },
            children,
        }],
    });
    return Packer.toBlob(file);
}

/** Converts a .docx to HTML the editor understands (headings, lists, tables, images, bold/italic/links). */
export async function docxToHtml(file: File): Promise<{ html: string; warnings: string[] }> {
    const mammoth: any = await import("mammoth/mammoth.browser");
    const result = await (mammoth.default || mammoth).convertToHtml(
        { arrayBuffer: await file.arrayBuffer() },
        { styleMap: ["p[style-name='Title'] => h1:fresh", "p[style-name='Subtitle'] => h2:fresh", "u => u", "strike => s"] },
    );
    return { html: result.value as string, warnings: (result.messages || []).map((m: any) => m.message) };
}
