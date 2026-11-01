/**
 * QR codes and printable cards, generated without native image libraries:
 *  - SVG (vector) and PNG (1-bit, zlib via CompressionStream) for the code itself
 *  - 54 × 86 mm card as SVG and PDF, and an A4 sheet of 9 cards with crop marks (PDF)
 * Error correction level Q, 4-module quiet zone.
 */
import qrcode from 'qrcode-generator';
import { escapeHtml } from './html';

export const QUIET = 4;

export interface Matrix {
  size: number;
  dark: (r: number, c: number) => boolean;
}

export function qrMatrix(text: string): Matrix {
  const q = qrcode(0, 'Q');
  q.addData(text);
  q.make();
  const size = q.getModuleCount();
  return { size, dark: (r, c) => q.isDark(r, c) };
}

/** Horizontal runs of dark modules: [row, col, length]. */
function runs(m: Matrix): [number, number, number][] {
  const out: [number, number, number][] = [];
  for (let r = 0; r < m.size; r++) {
    let c = 0;
    while (c < m.size) {
      if (!m.dark(r, c)) {
        c++;
        continue;
      }
      const start = c;
      while (c < m.size && m.dark(r, c)) c++;
      out.push([r, start, c - start]);
    }
  }
  return out;
}

function qrPath(m: Matrix, offset = QUIET): string {
  return runs(m).map(([r, c, n]) => `M${c + offset} ${r + offset}h${n}v1h-${n}z`).join('');
}

export function qrSvg(url: string, px = 1024): string {
  const m = qrMatrix(url);
  const total = m.size + QUIET * 2;
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges">
<title>QR code: ${escapeHtml(url)}</title><rect width="${total}" height="${total}" fill="#fff"/><path fill="#000" d="${qrPath(m)}"/></svg>`;
}

// ---------------------------------------------------------------- PNG

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

async function zlib(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

export async function qrPng(url: string, scale = 16): Promise<Uint8Array> {
  const m = qrMatrix(url);
  const modules = m.size + QUIET * 2;
  const px = modules * scale;
  const rowBytes = Math.ceil(px / 8);
  const raw = new Uint8Array((rowBytes + 1) * px).fill(0xff);
  for (let y = 0; y < px; y++) {
    const base = y * (rowBytes + 1);
    raw[base] = 0; // filter: none
    const r = Math.floor(y / scale) - QUIET;
    if (r < 0 || r >= m.size) continue;
    for (let x = 0; x < px; x++) {
      const c = Math.floor(x / scale) - QUIET;
      if (c >= 0 && c < m.size && m.dark(r, c)) raw[base + 1 + (x >> 3)] &= ~(0x80 >> (x & 7));
    }
  }
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, px);
  v.setUint32(4, px);
  ihdr.set([1, 0, 0, 0, 0], 8); // bit depth 1, grayscale
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', await zlib(raw)), chunk('IEND', new Uint8Array())];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

// ---------------------------------------------------------------- card layout (mm)

/* Helvetica / Helvetica-Bold advance widths (1/1000 em) for ASCII 32–126 (Adobe AFM). */
const HELV = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
const HELV_B = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];

export function textWidthMm(text: string, sizePt: number, bold = false): number {
  const table = bold ? HELV_B : HELV;
  let units = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 63;
    units += code >= 32 && code <= 126 ? table[code - 32] : 556;
  }
  return (units / 1000) * sizePt * (25.4 / 72);
}

/** Shrink text to fit `maxMm`, then truncate with an ellipsis if needed. */
function fit(text: string, maxMm: number, startPt: number, minPt: number, bold: boolean): { text: string; size: number } {
  let size = startPt;
  while (size > minPt && textWidthMm(text, size, bold) > maxMm) size -= 0.25;
  let t = text;
  while (t.length > 1 && textWidthMm(t, size, bold) > maxMm) t = `${t.slice(0, -2).trimEnd()}…`;
  return { text: t, size };
}

function luminance(hex: string): number {
  const ch = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

export const textOn = (hex: string) => ((1.05 / (luminance(hex) + 0.05)) >= ((luminance(hex) + 0.05) / 0.05) ? '#FFFFFF' : '#17152D');

export interface CardInput {
  name: string;
  accent: string;
  url: string;
}

export const CARD_W = 54;
export const CARD_H = 86;

interface CardLayout {
  monogram: { cx: number; cy: number; r: number; letter: string; fill: string; color: string };
  name: { text: string; size: number; y: number };
  pill: { x: number; y: number; w: number; h: number; text: string; size: number; textY: number };
  qr: { x: number; y: number; size: number; matrix: Matrix; module: number };
  lines: { text: string; size: number; y: number; bold: boolean; color: string }[];
  outline: { x: number; y: number; w: number; h: number; r: number };
}

export function cardLayout(card: CardInput): CardLayout {
  const accent = /^#[0-9a-fA-F]{6}$/.test(card.accent) ? card.accent.toUpperCase() : '#5036F5';
  const letter = ([...card.name.trim()][0] || 'R').toUpperCase();
  const name = fit(card.name.trim(), 44, 9.5, 6, true);
  const matrix = qrMatrix(card.url);
  const qrSize = 37;
  return {
    outline: { x: 2.2, y: 2.2, w: CARD_W - 4.4, h: CARD_H - 4.4, r: 4 },
    monogram: { cx: CARD_W / 2, cy: 10.8, r: 4.3, letter, fill: accent, color: textOn(accent) },
    name: { ...name, y: 20.2 },
    pill: { x: CARD_W / 2 - 9.5, y: 23.2, w: 19, h: 5.4, text: 'SCAN ME', size: 7.2, textY: 26.85 },
    qr: { x: (CARD_W - qrSize) / 2, y: 30.2, size: qrSize, matrix, module: qrSize / (matrix.size + QUIET * 2) },
    lines: [
      { text: 'Review us on Google', size: 8.2, y: 71.6, bold: true, color: '#17152D' },
      { text: 'Open your phone camera and point it at the code', size: 5.2, y: 75.2, bold: false, color: '#5B5D72' },
      { text: 'Powered by ReviewScan', size: 4.8, y: 81.0, bold: false, color: '#8A8CA0' },
    ],
  };
}

export function cardSvg(card: CardInput): string {
  const L = cardLayout(card);
  const e = escapeHtml;
  const q = L.qr;
  const font = "font-family=\"Helvetica, Arial, sans-serif\"";
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_W}mm" height="${CARD_H}mm" viewBox="0 0 ${CARD_W} ${CARD_H}">
<title>${e(card.name)} review card</title>
<rect width="${CARD_W}" height="${CARD_H}" fill="#fff"/>
<rect x="${L.outline.x}" y="${L.outline.y}" width="${L.outline.w}" height="${L.outline.h}" rx="${L.outline.r}" fill="none" stroke="#17152D" stroke-width="0.3"/>
<circle cx="${L.monogram.cx}" cy="${L.monogram.cy}" r="${L.monogram.r}" fill="${L.monogram.fill}"/>
<text x="${L.monogram.cx}" y="${L.monogram.cy + 1.6}" text-anchor="middle" ${font} font-weight="700" font-size="${(12.5 * 25.4) / 72}" fill="${L.monogram.color}">${e(L.monogram.letter)}</text>
<text x="${CARD_W / 2}" y="${L.name.y}" text-anchor="middle" ${font} font-weight="700" font-size="${(L.name.size * 25.4) / 72}" fill="#17152D">${e(L.name.text)}</text>
<rect x="${L.pill.x}" y="${L.pill.y}" width="${L.pill.w}" height="${L.pill.h}" rx="${L.pill.h / 2}" fill="#17152D"/>
<text x="${CARD_W / 2}" y="${L.pill.textY}" text-anchor="middle" ${font} font-weight="700" font-size="${(L.pill.size * 25.4) / 72}" letter-spacing="0.45" fill="#fff">${L.pill.text}</text>
<g transform="translate(${q.x} ${q.y}) scale(${q.module})" shape-rendering="crispEdges"><rect width="${q.matrix.size + QUIET * 2}" height="${q.matrix.size + QUIET * 2}" fill="#fff"/><path fill="#000" d="${qrPath(q.matrix)}"/></g>
${L.lines.map((l) => `<text x="${CARD_W / 2}" y="${l.y}" text-anchor="middle" ${font} ${l.bold ? 'font-weight="700"' : ''} font-size="${(l.size * 25.4) / 72}" fill="${l.color}">${e(l.text)}</text>`).join('\n')}
</svg>`;
}

// ---------------------------------------------------------------- PDF

const PT = 72 / 25.4;
const WIN_ANSI: Record<string, number> = { '€': 128, '‚': 130, 'ƒ': 131, '„': 132, '…': 133, '†': 134, '‡': 135, 'ˆ': 136, '‰': 137, 'Š': 138, '‹': 139, 'Œ': 140, 'Ž': 142, '‘': 145, '’': 146, '“': 147, '”': 148, '•': 149, '–': 150, '—': 151, '˜': 152, '™': 153, 'š': 154, '›': 155, 'œ': 156, 'ž': 158, 'Ÿ': 159 };

/** Encode text for a PDF literal string in WinAnsiEncoding (unsupported characters become '?'). */
function pdfText(text: string): string {
  let out = '';
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 63;
    const byte = code >= 32 && code <= 126 ? code : code >= 160 && code <= 255 ? code : WIN_ANSI[ch] ?? 63;
    const c = String.fromCharCode(byte);
    out += c === '(' || c === ')' || c === '\\' ? `\\${c}` : byte > 126 ? `\\${byte.toString(8).padStart(3, '0')}` : c;
  }
  return out;
}

function rgb(hex: string): string {
  return [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(3)).join(' ');
}

const n = (v: number) => (Math.round(v * 1000) / 1000).toString();

/** Drawing ops for one card whose top-left corner is at (ox, oy) mm on a page of height pageH mm. */
function cardOps(card: CardInput, ox: number, oy: number, pageH: number): string {
  const L = cardLayout(card);
  const X = (mm: number) => n((ox + mm) * PT);
  const Y = (mm: number) => n((pageH - (oy + mm)) * PT);
  const ops: string[] = [];
  const centered = (text: string, size: number, yMm: number, bold: boolean, color: string, spacing = 0) => {
    const w = textWidthMm(text, size, bold) + spacing * Math.max(0, [...text].length - 1) * (25.4 / 72);
    ops.push(`BT /${bold ? 'F2' : 'F1'} ${n(size)} Tf ${rgb(color)} rg ${spacing ? `${n(spacing)} Tc ` : ''}${X(CARD_W / 2 - w / 2)} ${Y(yMm)} Td (${pdfText(text)}) Tj ${spacing ? '0 Tc ' : ''}ET`);
  };
  // white card + rounded outline
  ops.push(`1 1 1 rg ${X(0)} ${Y(CARD_H)} ${n(CARD_W * PT)} ${n(CARD_H * PT)} re f`);
  const o = L.outline;
  const k = 0.5523 * o.r;
  const [x0, y0, x1, y1] = [o.x, o.y, o.x + o.w, o.y + o.h];
  ops.push(`${rgb('#17152D')} RG ${n(0.3 * PT)} w`,
    `${X(x0 + o.r)} ${Y(y0)} m ${X(x1 - o.r)} ${Y(y0)} l ${X(x1 - o.r + k)} ${Y(y0)} ${X(x1)} ${Y(y0 + o.r - k)} ${X(x1)} ${Y(y0 + o.r)} c`,
    `${X(x1)} ${Y(y1 - o.r)} l ${X(x1)} ${Y(y1 - o.r + k)} ${X(x1 - o.r + k)} ${Y(y1)} ${X(x1 - o.r)} ${Y(y1)} c`,
    `${X(x0 + o.r)} ${Y(y1)} l ${X(x0 + o.r - k)} ${Y(y1)} ${X(x0)} ${Y(y1 - o.r + k)} ${X(x0)} ${Y(y1 - o.r)} c`,
    `${X(x0)} ${Y(y0 + o.r)} l ${X(x0)} ${Y(y0 + o.r - k)} ${X(x0 + o.r - k)} ${Y(y0)} ${X(x0 + o.r)} ${Y(y0)} c S`);
  // monogram circle
  const mg = L.monogram;
  const kc = 0.5523 * mg.r;
  ops.push(`${rgb(mg.fill)} rg ${X(mg.cx + mg.r)} ${Y(mg.cy)} m`,
    `${X(mg.cx + mg.r)} ${Y(mg.cy + kc)} ${X(mg.cx + kc)} ${Y(mg.cy + mg.r)} ${X(mg.cx)} ${Y(mg.cy + mg.r)} c`,
    `${X(mg.cx - kc)} ${Y(mg.cy + mg.r)} ${X(mg.cx - mg.r)} ${Y(mg.cy + kc)} ${X(mg.cx - mg.r)} ${Y(mg.cy)} c`,
    `${X(mg.cx - mg.r)} ${Y(mg.cy - kc)} ${X(mg.cx - kc)} ${Y(mg.cy - mg.r)} ${X(mg.cx)} ${Y(mg.cy - mg.r)} c`,
    `${X(mg.cx + kc)} ${Y(mg.cy - mg.r)} ${X(mg.cx + mg.r)} ${Y(mg.cy - kc)} ${X(mg.cx + mg.r)} ${Y(mg.cy)} c f`);
  centered(mg.letter, 12.5, mg.cy + 1.6, true, mg.color);
  centered(L.name.text, L.name.size, L.name.y, true, '#17152D');
  // SCAN ME pill
  const p = L.pill;
  const pr = p.h / 2;
  const kp = 0.5523 * pr;
  ops.push(`${rgb('#17152D')} rg ${X(p.x + pr)} ${Y(p.y)} m ${X(p.x + p.w - pr)} ${Y(p.y)} l`,
    `${X(p.x + p.w - pr + kp)} ${Y(p.y)} ${X(p.x + p.w)} ${Y(p.y + pr - kp)} ${X(p.x + p.w)} ${Y(p.y + pr)} c`,
    `${X(p.x + p.w)} ${Y(p.y + pr + kp)} ${X(p.x + p.w - pr + kp)} ${Y(p.y + p.h)} ${X(p.x + p.w - pr)} ${Y(p.y + p.h)} c`,
    `${X(p.x + pr)} ${Y(p.y + p.h)} l ${X(p.x + pr - kp)} ${Y(p.y + p.h)} ${X(p.x)} ${Y(p.y + pr + kp)} ${X(p.x)} ${Y(p.y + pr)} c`,
    `${X(p.x)} ${Y(p.y + pr - kp)} ${X(p.x + pr - kp)} ${Y(p.y)} ${X(p.x + pr)} ${Y(p.y)} c f`);
  centered(p.text, p.size, p.textY, true, '#FFFFFF', 1.2);
  // QR modules (pure black on white, quiet zone already white)
  const q = L.qr;
  ops.push('0 0 0 rg');
  for (const [r, c, len] of runs(q.matrix)) {
    const x = q.x + (c + QUIET) * q.module;
    const y = q.y + (r + QUIET) * q.module;
    ops.push(`${X(x)} ${Y(y + q.module)} ${n(len * q.module * PT + 0.01)} ${n(q.module * PT + 0.01)} re`);
  }
  ops.push('f');
  for (const l of L.lines) centered(l.text, l.size, l.y, l.bold, l.color);
  return ops.join('\n');
}

async function buildPdf(pageWmm: number, pageHmm: number, content: string, title: string): Promise<Uint8Array> {
  const stream = await zlib(new TextEncoder().encode(content));
  const objs: (string | Uint8Array)[][] = [];
  objs.push(['<< /Type /Catalog /Pages 2 0 R >>']);
  objs.push(['<< /Type /Pages /Kids [3 0 R] /Count 1 >>']);
  objs.push([`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(pageWmm * PT)} ${n(pageHmm * PT)}] /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> /Contents 4 0 R >>`]);
  objs.push([`<< /Length ${stream.length} /Filter /FlateDecode >>\nstream\n`, stream, '\nendstream']);
  objs.push(['<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>']);
  objs.push(['<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>']);
  objs.push([`<< /Title (${pdfText(title)}) /Producer (ReviewScan) >>`]);
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [enc.encode('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n')];
  let offset = chunks[0].length;
  const xref: number[] = [];
  objs.forEach((parts, i) => {
    xref.push(offset);
    const pieces = [enc.encode(`${i + 1} 0 obj\n`), ...parts.map((p) => (typeof p === 'string' ? enc.encode(p) : p)), enc.encode('\nendobj\n')];
    for (const piece of pieces) {
      chunks.push(piece);
      offset += piece.length;
    }
  });
  const xrefStart = offset;
  chunks.push(enc.encode(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${xref.map((x) => `${String(x).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info ${objs.length} 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`));
  const out = new Uint8Array(chunks.reduce((s, c) => s + c.length, 0));
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

export function cardPdf(card: CardInput): Promise<Uint8Array> {
  return buildPdf(CARD_W, CARD_H, cardOps(card, 0, 0, CARD_H), `${card.name} review card`);
}

export function sheetPdf(card: CardInput): Promise<Uint8Array> {
  const W = 210;
  const H = 297;
  const gap = 6;
  const ox = (W - (3 * CARD_W + 2 * gap)) / 2;
  const oy = (H - (3 * CARD_H + 2 * gap)) / 2;
  const ops: string[] = [];
  const marks: string[] = [`${rgb('#8A8CA0')} RG ${n(0.2 * PT)} w`];
  const X = (mm: number) => n(mm * PT);
  const Y = (mm: number) => n((H - mm) * PT);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      const x = ox + c * (CARD_W + gap);
      const y = oy + r * (CARD_H + gap);
      ops.push(cardOps(card, x, y, H));
      for (const [cx, dx] of [[x, -1], [x + CARD_W, 1]] as const) {
        for (const [cy, dy] of [[y, -1], [y + CARD_H, 1]] as const) {
          marks.push(`${X(cx + dx * 1)} ${Y(cy)} m ${X(cx + dx * 4)} ${Y(cy)} l S`, `${X(cx)} ${Y(cy + dy * 1)} m ${X(cx)} ${Y(cy + dy * 4)} l S`);
        }
      }
    }
  }
  const note = 'Print at 100% (actual size). Cut along the crop marks. Each card is 54 x 86 mm.';
  ops.push(...marks, `BT /F1 7 Tf ${rgb('#6B6D84')} rg ${X(W / 2 - textWidthMm(note, 7) / 2)} ${Y(H - 5)} Td (${pdfText(note)}) Tj ET`);
  return buildPdf(W, H, ops.join('\n'), `${card.name} review cards (A4)`);
}
