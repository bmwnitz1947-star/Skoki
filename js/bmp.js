// Minimal BMP decoder (uncompressed 24/32-bit and 8-bit palette) to RGBA, top row first.
// keyBlack: near-black (below the threshold on every channel) becomes transparent, as the crowd frames
// in GFX/PUBLIKUM have a black background; pure magenta is always transparent (the game's colour key).
export function decodeBMP(buf, { keyBlack = 0 } = {}) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (dv.getUint16(0, true) !== 0x4d42) throw new Error('not a BMP');
  const off = dv.getUint32(10, true);
  const hdr = dv.getUint32(14, true);
  const w = dv.getInt32(18, true);
  const hRaw = dv.getInt32(22, true);
  const h = Math.abs(hRaw);
  const bpp = dv.getUint16(28, true);
  const comp = dv.getUint32(30, true);
  if (comp !== 0 && !(comp === 3 && bpp === 32)) throw new Error('compressed BMP not supported');
  const row = Math.ceil((w * bpp) / 32) * 4;
  const out = new Uint8Array(w * h * 4);
  let pal = null;
  if (bpp === 8) {
    const n = dv.getUint32(46, true) || 256;
    pal = buf.subarray(14 + hdr, 14 + hdr + n * 4);
  } else if (bpp !== 24 && bpp !== 32) throw new Error(`BMP ${bpp} bit not supported`);
  for (let y = 0; y < h; y++) {
    const sy = hRaw > 0 ? h - 1 - y : y;
    const base = off + sy * row;
    for (let x = 0; x < w; x++) {
      let b, g, r;
      if (bpp === 8) { const i = buf[base + x] * 4; b = pal[i]; g = pal[i + 1]; r = pal[i + 2]; }
      else { const s = base + x * (bpp >> 3); b = buf[s]; g = buf[s + 1]; r = buf[s + 2]; }
      const d = (y * w + x) * 4;
      out[d] = r; out[d + 1] = g; out[d + 2] = b;
      out[d + 3] = (keyBlack && r < keyBlack && g < keyBlack && b < keyBlack) || (r === 255 && g === 0 && b === 255) ? 0 : 255;
    }
  }
  return { width: w, height: h, rgba: out };
}
