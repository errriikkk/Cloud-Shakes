// Markdown <-> document conversion for export/import (no dependencies).
// Covers the blocks the editor produces: headings, paragraphs, marks, links, lists, task
// lists, quotes, callouts, code blocks, rules, images and tables.

type Node = { type: string; attrs?: any; content?: Node[]; text?: string; marks?: { type: string; attrs?: any }[] };

const escMd = (s: string) => s.replace(/([\\`*_[\]#<>|])/g, "\\$1");

function inline(nodes: Node[] = []): string {
    return nodes.map(n => {
        if (n.type === "hardBreak") return "  \n";
        if (n.type === "image") return `![${n.attrs?.alt || ""}](${n.attrs?.src || ""})`;
        let t = n.text ? escMd(n.text) : "";
        for (const m of n.marks || []) {
            if (m.type === "bold") t = `**${t}**`;
            else if (m.type === "italic") t = `*${t}*`;
            else if (m.type === "strike") t = `~~${t}~~`;
            else if (m.type === "code") t = `\`${n.text}\``;
            else if (m.type === "highlight") t = `==${t}==`;
            else if (m.type === "link") t = `[${t}](${m.attrs?.href || ""})`;
        }
        return t;
    }).join("");
}

function block(n: Node, indent = ""): string {
    const kids = n.content || [];
    switch (n.type) {
        case "heading": return `${"#".repeat(n.attrs?.level || 1)} ${inline(kids)}`;
        case "paragraph": return inline(kids);
        case "blockquote": return kids.map(k => block(k)).join("\n\n").split("\n").map(l => `> ${l}`).join("\n");
        case "callout": return `> **${({ info: "Nota", success: "Hecho", warning: "Atención", danger: "Importante", neutral: "Nota" } as Record<string, string>)[n.attrs?.tone] || "Nota"}:** ` + kids.map(k => block(k)).join("\n\n").split("\n").join("\n> ");
        case "codeBlock": return "```" + (n.attrs?.language || "") + "\n" + kids.map(k => k.text || "").join("") + "\n```";
        case "horizontalRule": return "---";
        case "image": return `![${n.attrs?.alt || ""}](${n.attrs?.src || ""})`;
        case "bulletList": return kids.map(li => listItem(li, `${indent}- `, indent)).join("\n");
        case "orderedList": return kids.map((li, i) => listItem(li, `${indent}${(n.attrs?.start || 1) + i}. `, indent)).join("\n");
        case "taskList": return kids.map(li => listItem(li, `${indent}- [${li.attrs?.checked ? "x" : " "}] `, indent)).join("\n");
        case "table": {
            const rows = kids.map(r => (r.content || []).map(c => (c.content || []).map(p => inline(p.content)).join(" ").replace(/\|/g, "\\|")));
            if (!rows.length) return "";
            const head = rows[0], cols = head.length;
            return [`| ${head.join(" | ")} |`, `|${" --- |".repeat(cols)}`, ...rows.slice(1).map(r => `| ${r.join(" | ")} |`)].join("\n");
        }
        default: return kids.map(k => block(k, indent)).join("\n\n");
    }
}

function listItem(li: Node, prefix: string, indent: string): string {
    const [first, ...rest] = li.content || [];
    const head = prefix + (first ? block(first) : "");
    const tail = rest.map(r => block(r, indent + "  ")).filter(Boolean);
    return [head, ...tail].join("\n");
}

export function docToMarkdown(doc: Node, title?: string): string {
    const body = (doc?.content || []).map(n => block(n)).filter(s => s !== undefined).join("\n\n");
    return `${title ? `# ${title}\n\n` : ""}${body}\n`;
}

// ------------------------------------------------------------------ Markdown -> HTML (import)
const escHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const safeUrl = (u: string) => (/^(https?:|mailto:|\/|#)/i.test(u.trim()) ? u.trim() : "#");

function inlineMd(s: string): string {
    const codes: string[] = [];
    s = s.replace(/`([^`]+)`/g, (_, c) => { codes.push(`<code>${escHtml(c)}</code>`); return `\u0000${codes.length - 1}\u0000`; });
    s = escHtml(s);
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, a, u) => `<img src="${safeUrl(u)}" alt="${a}">`)
        .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t, u) => `<a href="${safeUrl(u)}">${t}</a>`)
        .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/__([^_]+)__/g, "<strong>$1</strong>")
        .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>").replace(/(^|[^_\w])_([^_\s][^_]*)_/g, "$1<em>$2</em>")
        .replace(/~~([^~]+)~~/g, "<s>$1</s>").replace(/==([^=]+)==/g, "<mark>$1</mark>")
        .replace(/\\([\\`*_[\]#<>|])/g, "$1");
    return s.replace(/\u0000(\d+)\u0000/g, (_, i) => codes[+i]);
}

export function markdownToHtml(md: string): string {
    const lines = md.replace(/\r\n?/g, "\n").split("\n");
    const out: string[] = [];
    let i = 0;
    const isBlockStart = (l: string) => /^(#{1,6}\s|>|```|\s*([-*+]|\d+\.)\s|\s*(-{3,}|\*{3,})\s*$|\|)/.test(l);
    while (i < lines.length) {
        const l = lines[i];
        if (!l.trim()) { i++; continue; }
        let m: RegExpMatchArray | null;
        if ((m = l.match(/^(#{1,6})\s+(.*)$/))) { const lv = Math.min(3, m[1].length); out.push(`<h${lv}>${inlineMd(m[2])}</h${lv}>`); i++; continue; }
        if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(l)) { out.push("<hr>"); i++; continue; }
        if (l.startsWith("```")) {
            const lang = l.slice(3).trim(); const buf: string[] = []; i++;
            while (i < lines.length && !lines[i].startsWith("```")) buf.push(lines[i++]);
            i++; out.push(`<pre><code${lang ? ` class="language-${escHtml(lang)}"` : ""}>${escHtml(buf.join("\n"))}</code></pre>`); continue;
        }
        if (l.startsWith(">")) {
            const buf: string[] = [];
            while (i < lines.length && lines[i].startsWith(">")) buf.push(lines[i++].replace(/^>\s?/, ""));
            out.push(`<blockquote>${markdownToHtml(buf.join("\n"))}</blockquote>`); continue;
        }
        if (l.startsWith("|") && i + 1 < lines.length && /^\|?\s*:?-{2,}/.test(lines[i + 1])) {
            const cells = (r: string) => r.replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map(c => inlineMd(c.trim()));
            const head = cells(l); i += 2; const rows: string[][] = [];
            while (i < lines.length && lines[i].startsWith("|")) rows.push(cells(lines[i++]));
            out.push(`<table><tr>${head.map(c => `<th>${c}</th>`).join("")}</tr>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join("")}</tr>`).join("")}</table>`); continue;
        }
        if ((m = l.match(/^\s*([-*+]|\d+\.)\s+/))) {
            const ordered = /\d/.test(m[1]);
            const items: string[] = []; let task = false;
            while (i < lines.length && /^\s*([-*+]|\d+\.)\s+/.test(lines[i])) {
                let t = lines[i++].replace(/^\s*([-*+]|\d+\.)\s+/, "");
                const tm = t.match(/^\[([ xX])\]\s+(.*)$/);
                if (tm) { task = true; items.push(`<li data-type="taskItem" data-checked="${tm[1] !== " "}"><p>${inlineMd(tm[2])}</p></li>`); }
                else items.push(`<li><p>${inlineMd(t)}</p></li>`);
            }
            out.push(task ? `<ul data-type="taskList">${items.join("")}</ul>` : ordered ? `<ol>${items.join("")}</ol>` : `<ul>${items.join("")}</ul>`);
            continue;
        }
        const buf: string[] = [];
        while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) buf.push(lines[i++]);
        if (!buf.length) { buf.push(lines[i++]); }
        out.push(`<p>${buf.map(inlineMd).join("<br>")}</p>`);
    }
    return out.join("");
}

export function wordCount(doc: Node): { words: number; chars: number } {
    let text = "";
    const walk = (n: Node) => { if (n.text) text += n.text + " "; (n.content || []).forEach(walk); if (n.type === "paragraph" || n.type === "heading") text += "\n"; };
    walk(doc || { type: "doc" });
    const words = (text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []).length;
    return { words, chars: text.replace(/\s+/g, "").length };
}
