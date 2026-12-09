// Softimage PIC images (GFX/MENU/SHOPGRAPHIC/*.PIC, GFX/MENU/SIEG*.PIC): a 104-byte big-endian header
// (magic 0x5380F634, version, 80-byte comment, "PICT", width, height, ratio, fields, pad), then channel packets
// { chained, size, type, channels } until chained = 0, then the scanlines top to bottom: per line, each packet
// in turn codes `width` pixels of its channels (R 0x80, G 0x40, B 0x20, A 0x10, in that order).
// Packet types: 0 raw, 1 pure run-length (count, pixel), 2 mixed run-length (count < 128: count + 1 raw pixels;
// 128: a 16-bit count then one pixel; above: count - 127 copies of one pixel).
export const PIC_MAGIC = 0x5380f634;

export function decodePIC(buf) {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length < 104 || dv.getUint32(0) !== PIC_MAGIC) throw new Error('not a Softimage PIC');
  if (String.fromCharCode(...b.subarray(88, 92)) !== 'PICT') throw new Error('PIC: no PICT id');
  const width = dv.getUint16(92), height = dv.getUint16(94);
  let o = 104;
  const packets = [];
  for (let chained = 1; chained && packets.length < 8;) {
    chained = b[o]; const type = b[o + 2], mask = b[o + 3];
    o += 4;
    const ch = [0x80, 0x40, 0x20, 0x10].map((m, i) => (mask & m ? i : -1)).filter((i) => i >= 0);
    packets.push({ type, ch });
  }
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
  const need = (n) => { if (o + n > b.length) throw new Error('PIC: truncated'); };
  for (let y = 0; y < height; y++) {
    for (const { type, ch } of packets) {
      const row = y * width * 4;
      const put = (x, src) => { for (let k = 0; k < ch.length; k++) rgba[row + x * 4 + ch[k]] = b[src + k]; };
      const n = ch.length;
      let x = 0;
      if (type === 0) {
        need(width * n);
        for (; x < width; x++, o += n) put(x, o);
      } else if (type === 1) {
        while (x < width) {
          need(1 + n);
          const count = b[o++];
          for (let k = 0; k < count && x < width; k++) put(x++, o);
          o += n;
        }
      } else if (type === 2) {
        while (x < width) {
          need(1);
          let count = b[o++];
          if (count < 128) {
            count += 1; need(count * n);
            for (let k = 0; k < count; k++, o += n) if (x < width) put(x++, o);
          } else {
            if (count === 128) { need(2); count = (b[o] << 8) | b[o + 1]; o += 2; } else count -= 127;
            need(n);
            for (let k = 0; k < count && x < width; k++) put(x++, o);
            o += n;
          }
        }
      } else throw new Error(`PIC: packet type ${type}`);
    }
  }
  return { width, height, rgba };
}
