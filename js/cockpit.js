// On-screen panels drawn with the game's own graphics: GFX/COCKPIT/*.BMC (colour) + *.BMA (8-bit grey alpha,
// same size), GFX/EFFECTS/REPLAY_BIG and COMMENTATOR1, and the bitmap fonts from FONT/POL (font.js).
// Which panel the game shows where is not known from the files; the layout below is ours.
import { decodeBMP } from './bmp.js';
import { loadFont, layoutText } from './font.js';

export const PANELS = {
  name: 'GFX/COCKPIT/SPIELER_BG1', // 256x32 bar, a small cell (48 px) then a long one
  line: 'GFX/COCKPIT/TABELLE2_BG1', // 256x32 plain bar
  small: 'GFX/COCKPIT/SPIELER_BG3', // 128x32 bar
  kmh: 'GFX/COCKPIT/KMH_BG', // 128x32
  wait: 'GFX/COCKPIT/START1', // 128x64, yellow light
  go: 'GFX/COCKPIT/START2', // 128x64, green light
  note: 'GFX/COCKPIT/WERTUNG_BG1', // 64x32
  dial: 'GFX/COCKPIT/COCK2', // 64x64 disc
  dot: 'GFX/COCKPIT/BAR1', // 16x16
  windArrow: 'GFX/MENU/WIND_RICHTUNG', // 64x64 grey disc with an arrow pointing up
  replay: 'GFX/EFFECTS/REPLAY_BIG', // 32x32 "[R]"
  commentator: 'GFX/EFFECTS/COMMENTATOR1', // 128x128 portrait
  // Results table: TABELLE4 tiles are 256x32 halves of a 512 px wide row (the left half is BG odd, the right BG
  // even): 1|2 top row (round corners), 7|8 a row with column rules at 32, 208 | 64, 112, 160, 208, 9|10 the
  // same with a round bottom edge. 3..6 (plain rows) are not used.
  tab1: 'GFX/COCKPIT/TABELLE4_BG1', tab2: 'GFX/COCKPIT/TABELLE4_BG2',
  tab7: 'GFX/COCKPIT/TABELLE4_BG7', tab8: 'GFX/COCKPIT/TABELLE4_BG8',
  tab9: 'GFX/COCKPIT/TABELLE4_BG9', tab10: 'GFX/COCKPIT/TABELLE4_BG10',
};

// Columns of the results table, from the rules painted into TABELLE4_BG7/BG8 (x, width in the 512 px row).
export const TABLE_COLUMNS = [[0, 32], [32, 176], [208, 48], [256, 64], [320, 48], [368, 48], [416, 48], [464, 48]];
export const TABLE_ROW = 32;

// Colour BMC + grey BMA (red channel = alpha) -> RGBA; a missing BMA leaves the image opaque.
export function mergeAlpha(color, alpha) {
  const out = color.rgba;
  if (alpha && alpha.width === color.width && alpha.height === color.height) for (let i = 0; i < out.length; i += 4) out[i + 3] = alpha.rgba[i];
  return { width: color.width, height: color.height, rgba: out };
}

export async function loadImage(pak, base) {
  const c = decodeBMP(await pak.get(base + '.BMC'));
  const a = pak.has(base + '.BMA') ? decodeBMP(await pak.get(base + '.BMA')) : null;
  return mergeAlpha(c, a);
}

function toCanvas(img) {
  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(img.rgba.buffer, img.rgba.byteOffset, img.rgba.length), img.width, img.height), 0, 0);
  return c;
}

export class Cockpit {
  static async load(pak) {
    const k = new Cockpit();
    const names = Object.entries(PANELS).filter(([, b]) => pak.has(b + '.BMC'));
    const fonts = ['ARIALFF', 'BANK', 'ARIALF'].filter((f) => pak.has(`FONT/POL/${f}.MET`));
    if (names.length < 6 || fonts.length < 3) return null;
    await Promise.all([
      ...names.map(async ([key, b]) => { k.img[key] = toCanvas(await loadImage(pak, b)); }),
      ...fonts.map(async (f) => { const font = await loadFont(pak, f); font.canvas = toCanvas(font); font.tints = new Map(); k.fonts[f] = font; }),
    ]);
    return k;
  }

  constructor() { this.img = {}; this.fonts = {}; this.drawn = []; }

  atlas(font, color) {
    if (color === '#fff') return font.canvas;
    if (!font.tints.has(color)) {
      const c = document.createElement('canvas');
      c.width = font.width; c.height = font.height;
      const x = c.getContext('2d');
      x.drawImage(font.canvas, 0, 0);
      x.globalCompositeOperation = 'source-in';
      x.fillStyle = color;
      x.fillRect(0, 0, c.width, c.height);
      font.tints.set(color, c);
    }
    return font.tints.get(color);
  }

  // Text in a game font; align 'left' | 'center' | 'right' around x, vertically centred on cy. Fits into maxW.
  text(ctx, fontName, str, x, cy, { align = 'left', color = '#fff', size = 1, maxW = Infinity } = {}) {
    const font = this.fonts[fontName];
    const t = layoutText(font, str);
    const s = Math.min(size, maxW / Math.max(1, t.width));
    const w = t.width * s;
    const x0 = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
    const y0 = cy - (t.height * s) / 2;
    const a = this.atlas(font, color);
    for (const q of t.quads) ctx.drawImage(a, q.sx, q.sy, q.sw, q.sh, x0 + q.dx * s, y0, q.sw * s, q.sh * s);
    this.drawn.push(String(str));
    return w;
  }

  panel(ctx, key, x, y, w, h) {
    const i = this.img[key];
    if (!i) return;
    ctx.drawImage(i, x, y, w ?? i.width, h ?? i.height);
  }

  // Results table: { head: [8 labels], rows: [{ cells: [8 strings], me }] } on a 512 px wide canvas, scale u.
  // Returns the strings drawn. The canvas is resized to fit all rows.
  table(canvas, tb, u = 1) {
    this.drawn = [];
    const n = tb.rows.length + 1;
    canvas.width = Math.round(512 * u); canvas.height = Math.round(n * TABLE_ROW * u);
    const ctx = canvas.getContext('2d');
    ctx.save();
    ctx.scale(u, u);
    const cell = (cells, y, color, font) => cells.forEach((v, i) => {
      if (v === '' || v == null) return;
      const [x, w] = TABLE_COLUMNS[i];
      const left = i === 1;
      this.text(ctx, font, String(v), left ? x + 6 : x + w / 2, y + 16, { align: left ? 'left' : 'center', maxW: w - 8, color });
    });
    this.panel(ctx, 'tab1', 0, 0); this.panel(ctx, 'tab2', 256, 0);
    cell(tb.head, 0, '#dde6f0', 'ARIALF');
    tb.rows.forEach((r, i) => {
      const y = (i + 1) * TABLE_ROW, last = i === tb.rows.length - 1;
      this.panel(ctx, last ? 'tab9' : 'tab7', 0, y); this.panel(ctx, last ? 'tab10' : 'tab8', 256, y);
      if (r.me) { ctx.fillStyle = 'rgba(255,210,60,.28)'; ctx.fillRect(3, y + 2, 506, TABLE_ROW - 4); }
      cell(r.cells, y, r.me ? '#ffe27a' : '#fff', 'ARIALF');
    });
    ctx.restore();
    return this.drawn;
  }

  // Wind arrow (WIND_RICHTUNG): the jumper flies up the screen, so a head wind (positive, "pod narty") points
  // down at him, a tail wind up; green for head wind, red for tail wind, the speed under it. Our convention.
  windArrow(ctx, wind, x, y) {
    const img = this.img.windArrow;
    if (!img) return;
    ctx.save();
    ctx.translate(x + 24, y + 24);
    if (wind > 0) ctx.rotate(Math.PI);
    ctx.globalAlpha = Math.abs(wind) < 0.05 ? 0.4 : 0.95;
    ctx.drawImage(img, -24, -24, 48, 48);
    ctx.restore();
    const txt = Math.abs(wind) < 0.05 ? '0,0' : `${wind > 0 ? '+' : '-'}${Math.abs(wind).toFixed(1).replace('.', ',')}`;
    this.panel(ctx, 'note', x - 10, y + 48, 68, 26);
    this.text(ctx, 'ARIALF', txt + ' m/s', x + 24, y + 61, { align: 'center', maxW: 60, color: Math.abs(wind) < 0.05 ? '#e8eef5' : wind > 0 ? '#7dff9a' : '#ff8a7a' });
  }

  // st: what to show (built by main.js); u: scale. Returns the strings drawn (for tests / accessibility).
  draw(ctx, st, u = 1) {
    this.drawn = [];
    if (!st) return this.drawn;
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.scale(u, u);
    const L = 12, T = 10;
    let y = T;
    if (st.name) {
      this.panel(ctx, 'name', L, y);
      if (st.country) this.text(ctx, 'ARIALF', st.country, L + 24, y + 16, { align: 'center', maxW: 40, color: '#dde6f0' });
      this.text(ctx, 'ARIALFF', st.name, L + 58, y + 16, { maxW: 190 });
      y += 36;
    }
    if (st.phase === 'gate' || st.phase === 'inrun') {
      this.panel(ctx, st.phase === 'gate' ? 'wait' : 'go', L, y);
      this.text(ctx, 'ARIALFF', st.phase === 'gate' ? 'START' : st.hint || 'SKOK!', L + 92, y + 24, { align: 'center', maxW: 66 });
      this.text(ctx, 'ARIALF', st.phase === 'gate' ? st.tap || 'Spacja' : '', L + 92, y + 44, { align: 'center', maxW: 66, color: '#e8eef5' });
      this.panel(ctx, 'kmh', L + 132, y);
      this.text(ctx, 'BANK', st.big, L + 132 + 64, y + 16, { align: 'center', maxW: 116, size: 0.8 });
      this.panel(ctx, 'kmh', L + 132, y + 32);
      this.text(ctx, 'ARIALF', st.small, L + 132 + 64, y + 48, { align: 'center', maxW: 116 });
      // Gate only: the day's weather and the wax on the skis.
      let ly = y + 68;
      for (const s of st.phase === 'gate' ? [st.weather, st.wax] : []) {
        if (!s) continue;
        this.panel(ctx, 'line', L, ly);
        this.text(ctx, 'ARIALF', s, L + 10, ly + 16, { maxW: 236 });
        ly += 34;
      }
    } else if (st.phase === 'flight') {
      this.panel(ctx, 'kmh', L, y);
      this.text(ctx, 'BANK', st.big, L + 64, y + 16, { align: 'center', maxW: 116, size: 0.8 });
      // Flight-position dial: the dot rises when the jumper is too upright, sinks when too flat.
      if (this.img.dial && st.lean != null) {
        const dx = L + 140, dy = y - 4;
        ctx.globalAlpha = 0.55;
        this.panel(ctx, 'dial', dx, dy);
        ctx.globalAlpha = 1;
        const off = Math.max(-1, Math.min(1, st.lean || 0)) * 22;
        const good = Math.abs(st.lean || 0) < 0.3;
        ctx.fillStyle = good ? 'rgba(40,200,90,.9)' : 'rgba(230,180,20,.95)';
        ctx.fillRect(dx + 8, dy + 31, 48, 2);
        this.panel(ctx, 'dot', dx + 24, dy + 24 + off);
      }
      this.panel(ctx, 'kmh', L, y + 32);
      this.text(ctx, 'ARIALF', st.small, L + 64, y + 48, { align: 'center', maxW: 116 });
    } else if (st.phase === 'result') {
      this.panel(ctx, 'small', L, y);
      this.text(ctx, 'BANK', st.big, L + 64, y + 16, { align: 'center', maxW: 116, size: 0.8 });
      this.panel(ctx, 'small', L + 132, y);
      this.text(ctx, 'ARIALFF', st.points, L + 132 + 64, y + 16, { align: 'center', maxW: 116 });
      y += 36;
      if (st.notes?.length) {
        st.notes.forEach((n, i) => {
          this.panel(ctx, 'note', L + i * 52, y, 50, 30);
          this.text(ctx, 'ARIALFF', n.toFixed(1), L + i * 52 + 25, y + 15, { align: 'center', maxW: 42 });
        });
        y += 34;
      }
      for (const s of [st.small, st.wax]) {
        if (!s) continue;
        this.panel(ctx, 'line', L, y); this.text(ctx, 'ARIALF', s, L + 10, y + 16, { maxW: 236 });
        y += 34;
      }
    }
    if (st.wind != null && (st.phase === 'gate' || st.phase === 'inrun' || st.phase === 'flight')) this.windArrow(ctx, st.wind, st.phase === 'flight' ? L + 210 : L + 264, T + (st.name ? 36 : 0));
    ctx.restore();
    const W = ctx.canvas.width / u;
    ctx.save();
    ctx.scale(u, u);
    // Desktop: the results table is top right, so the replay mark goes to the middle; phone: top right.
    if (st.replay) this.panel(ctx, 'replay', W < 600 ? W - 44 : W / 2 - 16, 12);
    if (st.commentator && this.img.commentator) {
      const H = ctx.canvas.height / u;
      this.panel(ctx, 'commentator', 12, H - 128 - 96, 96, 96);
    }
    ctx.restore();
    return this.drawn;
  }
}
