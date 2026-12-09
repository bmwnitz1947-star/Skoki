// Bitmap fonts of the game (FONT/POL/<NAME>.BMC + .BMA + .MET), as drawn by vfont.cpp in ski2002.exe.
//   .BMC: 256x256 colour atlas (white glyphs), .BMA: 8-bit grey alpha of the same size,
//   .MET: 256 records of four int32: x, y, width, height of glyph number i in the atlas.
// Glyph numbers follow the character order string in the exe (file offset 0x96338). In the Polish fonts
// the umlaut slots hold accent marks instead, and the exe builds Polish letters from a base letter plus
// a mark (table just before that string): ś = s + ´, ż = z + ˙, ą = a + ˛ ...; ł and Ł have glyphs of their own
// in the '#' and '@' slots. The exe is not in packfile.pak, so these two short tables are copied here.
import { decodeBMP } from './bmp.js';

export const GLYPHS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyzßüöäÜÖÄ01234567890!"$%&/()=?`´+*#,.-_:;<>@';
export const FONTS = ['ARIAL', 'ARIALF', 'ARIALFF', 'BANK', 'HELMET'];

// Polish letter -> [base, mark slot] (the mark slot is null for ł/Ł, which are whole glyphs).
const POLISH = {};
'śćżźąęńóŚĆŻŹĄĘŃÓłŁ'.split('').forEach((c, i) => {
  POLISH[c] = ['sczzaenoSCZZAENO#@'[i], 'üüöüääüüÜÜÖÜÄÄÜÜ'[i] || null];
});

// ARIALFF has no ß: its glyphs sit one slot earlier and the last record ('@') is -1, so the order
// is taken without ß when the last slot is empty.
export function parseMetrics(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const at = (i) => ({ x: dv.getInt32(i * 16, true), y: dv.getInt32(i * 16 + 4, true), w: dv.getInt32(i * 16 + 8, true), h: dv.getInt32(i * 16 + 12, true) });
  const order = at(GLYPHS.length - 1).w < 0 ? GLYPHS.replace('\u00df', '') : GLYPHS;
  const glyphs = new Map();
  // '0' is in the order twice ("01234567890"); the second is the digit (in BANK the first slot is a box).
  for (let i = 0; i < order.length; i++) glyphs.set(order[i], at(i));
  return glyphs;
}

// Colour atlas + grey alpha -> one RGBA atlas, plus metrics.
export function buildFont(bmc, bma, met) {
  const c = decodeBMP(bmc), a = decodeBMP(bma);
  const rgba = c.rgba;
  for (let i = 0; i < rgba.length; i += 4) rgba[i + 3] = a.rgba[i];
  const metrics = parseMetrics(met);
  // ł and Ł were painted into the cells of '#' and '@', which are wider than the letters: trim them
  // to the painted columns (+1 px) so "Małysz" has no hole after the ł.
  for (const k of ['#', '@']) {
    const g = metrics.get(k);
    if (!g || g.w <= 0) continue;
    let lo = g.w, hi = -1;
    for (let y = g.y; y < g.y + g.h; y++) for (let x = 0; x < g.w; x++) if (rgba[((y * c.width) + g.x + x) * 4 + 3] > 40) { lo = Math.min(lo, x); hi = Math.max(hi, x); }
    if (hi >= lo) metrics.set(k, { ...g, x: g.x + lo, w: hi - lo + 2 });
  }
  const height = Math.max(...[...metrics.values()].map((m) => m.h));
  return { width: c.width, height: c.height, rgba, metrics, lineHeight: height, space: Math.round(metrics.get('n').w * 0.45) };
}

export async function loadFont(pak, name) {
  const base = `FONT/POL/${name}`;
  const [bmc, bma, met] = await Promise.all(['.BMC', '.BMA', '.MET'].map((e) => pak.get(base + e)));
  return buildFont(bmc, bma, met);
}

function glyph(font, ch) {
  const g = font.metrics.get(ch);
  return g && g.w > 0 ? g : null;
}

// Text -> quads in atlas space and the advance width. Letters the font lacks fall back to their
// base letter (é -> e, Ž -> Z), anything else to a space.
export function layoutText(font, text) {
  const quads = [];
  let x = 0;
  for (let ch of String(text)) {
    let mark = null;
    if (POLISH[ch]) [ch, mark] = POLISH[ch];
    else if (!font.metrics.has(ch) || 'üöäÜÖÄ'.includes(ch)) ch = ch === 'ß' ? 's' : ch.normalize('NFD')[0];
    if (ch === "'") ch = '´';
    const g = glyph(font, ch);
    if (!g || ch === ' ') { x += font.space; continue; }
    quads.push({ sx: g.x, sy: g.y, sw: g.w, sh: g.h, dx: x });
    const m = mark && glyph(font, mark);
    if (m) quads.push({ sx: m.x, sy: m.y, sw: m.w, sh: m.h, dx: x + Math.round((g.w - m.w) / 2) });
    x += g.w;
  }
  return { quads, width: x, height: font.lineHeight };
}
