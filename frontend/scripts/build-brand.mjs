// Generates the SHAKES brand assets (SVG + PNG + ICO) from a single geometric definition.
// Run: node scripts/build-brand.mjs
import { mkdirSync, writeFileSync } from "node:fs";
import sharp from "sharp";

const OUT = "public/brand";
mkdirSync(OUT, { recursive: true });

// Monoline "S": two semicircles joined by three straight runs, centred on a 32×32 grid.
export const S_PATH = "M21.5 8.5H13.75a3.75 3.75 0 0 0 0 7.5h4.5a3.75 3.75 0 0 1 0 7.5H10.5";
const STROKE = 3;

const tile = (bg, fg, r = 8) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="32" height="32">
  <rect width="32" height="32" rx="${r}" fill="${bg}"/>
  <path d="${S_PATH}" fill="none" stroke="${fg}" stroke-width="${STROKE}" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

const glyph = (fg) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="6 4 20 24" width="20" height="24">
  <path d="${S_PATH}" fill="none" stroke="${fg}" stroke-width="${STROKE}" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

const wordmark = (fg, bg) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 148 32" width="148" height="32">
  <rect width="32" height="32" rx="8" fill="${fg}"/>
  <path d="${S_PATH}" fill="none" stroke="${bg}" stroke-width="${STROKE}" stroke-linecap="round" stroke-linejoin="round"/>
  <text x="44" y="22.5" fill="${fg}" font-family="Inter, 'SF Pro Display', system-ui, sans-serif" font-size="18" font-weight="650" letter-spacing="2.6">SHAKES</text>
</svg>`;

// Favicon follows the browser theme
const favicon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <style>.t{fill:#0b0b0c}.s{stroke:#fff}@media (prefers-color-scheme: dark){.t{fill:#f4f4f5}.s{stroke:#0b0b0c}}</style>
  <rect class="t" width="32" height="32" rx="8"/>
  <path class="s" d="${S_PATH}" fill="none" stroke-width="${STROKE}" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

const files = {
    "symbol.svg": tile("#0b0b0c", "#ffffff"),
    "symbol-white.svg": tile("#ffffff", "#0b0b0c"),
    "glyph-black.svg": glyph("#0b0b0c"),
    "glyph-white.svg": glyph("#ffffff"),
    "wordmark-black.svg": wordmark("#0b0b0c", "#ffffff"),
    "wordmark-white.svg": wordmark("#ffffff", "#0b0b0c"),
    "favicon.svg": favicon,
};
for (const [name, svg] of Object.entries(files)) writeFileSync(`${OUT}/${name}`, svg);

// PNG app icons. Maskable icons keep the mark inside the 80% safe zone.
const png = (svg, size) => sharp(Buffer.from(svg), { density: 1024 }).resize(size, size).png().toBuffer();
const maskable = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="#0b0b0c"/>
  <g transform="translate(4 4)"><path d="${S_PATH}" fill="none" stroke="#fff" stroke-width="${STROKE}" stroke-linecap="round" stroke-linejoin="round"/></g></svg>`;

const outputs = [
    ["public/logo-192.png", tile("#0b0b0c", "#ffffff", 7), 192],
    ["public/logo-512.png", tile("#0b0b0c", "#ffffff", 7), 512],
    ["public/logo.png", tile("#0b0b0c", "#ffffff", 7), 512],
    ["public/Cloud-shakeslogo.png", tile("#0b0b0c", "#ffffff", 7), 512],
    [`${OUT}/apple-touch-icon.png`, tile("#0b0b0c", "#ffffff", 0), 180],
    [`${OUT}/icon-maskable-512.png`, maskable, 512],
    [`${OUT}/icon-32.png`, tile("#0b0b0c", "#ffffff"), 32],
];
for (const [path, svg, size] of outputs) writeFileSync(path, await png(svg, size));

// favicon.ico with embedded 32 px and 48 px PNGs (ICO supports PNG payloads)
const pngs = [await png(tile("#0b0b0c", "#ffffff"), 32), await png(tile("#0b0b0c", "#ffffff"), 48)];
const header = Buffer.alloc(6); header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(pngs.length, 4);
let offset = 6 + 16 * pngs.length;
const dirs = pngs.map((buf, i) => {
    const size = [32, 48][i];
    const d = Buffer.alloc(16);
    d.writeUInt8(size, 0); d.writeUInt8(size, 1); d.writeUInt8(0, 2); d.writeUInt8(0, 3);
    d.writeUInt16LE(1, 4); d.writeUInt16LE(32, 6); d.writeUInt32LE(buf.length, 8); d.writeUInt32LE(offset, 12);
    offset += buf.length;
    return d;
});
const ico = Buffer.concat([header, ...dirs, ...pngs]);
writeFileSync("public/favicon.ico", ico);
writeFileSync("src/app/favicon.ico", ico);

console.log("brand assets written");
