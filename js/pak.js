// packfile.pak from Skoki Narciarskie 2002 (RTL Skispringen 2002, VCC Entertainment).
// Layout, read from ski2002.exe (loader at 0x455340, decompressor at 0x4551b0):
//   directory of 80-byte entries from offset 0: u32 packedSize, u32 sector (x2048), u32 allocSize, u32 rawSize, char name[64]
//   the list ends at the first entry with an empty name (names are Windows-1252: GFX\MENU\FLÄCHE.BMC).
//   An entry whose packedSize equals rawSize is stored; otherwise it holds u32 rawSize, u32 0 and a byte-oriented LZ stream.

export function parseDirectory(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const out = [];
  for (let p = 0; p + 80 <= buf.length; p += 80) {
    let name = '';
    for (let i = 16; i < 80; i++) {
      const c = buf[p + i];
      if (!c) break;
      name += String.fromCharCode(c); // Latin-1 covers the umlauts used
    }
    if (!name) break;
    out.push({ packed: dv.getUint32(p, true), sector: dv.getUint32(p + 4, true), alloc: dv.getUint32(p + 8, true), size: dv.getUint32(p + 12, true), name: name.replace(/\\/g, '/') });
  }
  return out;
}

// Port of the decompressor at 0x4551b0. Token byte t:
//   t >= 0x80: if t & 0x40 copy two literal bytes first; then copy 2 bytes from distance (t & 0x3f) * 2 + 2
//   t >= 0x40: length (t & 15) + 2 (2 means a u16 length follows), u16 distance, (t >> 4) & 3 literals, then a back copy
//   t >= 0x20: run of zeros, t - 0x20 long (0 means next byte + 0x20)
//   else     : literal run of t bytes (0 means next byte + 0x1f; 0,0 means a u16 count; 0,0,0,0 ends the stream)
export function decompress(src, rawSize) {
  const o = new Uint8Array(rawSize);
  let p = 8, n = 0;
  const end = src.length;
  while (p < end) {
    const t = src[p++];
    if (t >= 0x80) {
      if (t & 0x40) { o[n++] = src[p++]; o[n++] = src[p++]; }
      const s = n - ((t & 0x3f) * 2 + 2);
      o[n] = o[s]; o[n + 1] = o[s + 1]; n += 2;
    } else if (t >= 0x40) {
      let len = (t & 15) + 2;
      if (len === 2) { len = src[p] | (src[p + 1] << 8); p += 2; }
      const dist = src[p] | (src[p + 1] << 8); p += 2;
      for (let k = (t >> 4) & 3; k > 0; k--) o[n++] = src[p++];
      let s = n - len - dist + 1;
      for (let i = 0; i < len; i++) o[n++] = o[s++];
    } else if (t >= 0x20) {
      let k = t - 0x20;
      if (!k) k = src[p++] + 0x20;
      n += k; // the output buffer starts zeroed
    } else {
      let k = t;
      if (!k) {
        k = src[p++];
        if (!k) { k = src[p] | (src[p + 1] << 8); p += 2; if (!k) break; } else k += 0x1f;
      }
      o.set(src.subarray(p, p + k), n); n += k; p += k;
    }
  }
  if (n !== rawSize) throw new Error(`decompress: got ${n} bytes, expected ${rawSize}`);
  return o;
}

// A pak opened over any random-access reader: read(offset, length) -> Promise<Uint8Array>.
export class Pak {
  constructor(read, entries) { this.read = read; this.entries = entries; this.byName = new Map(entries.map((e) => [e.name.toUpperCase(), e])); }

  static async open(read) {
    // The directory is at most a few thousand entries; read in 64 KB steps until the empty name.
    let size = 65536, buf;
    for (;;) {
      buf = await read(0, size);
      const list = parseDirectory(buf);
      if (list.length * 80 + 80 <= buf.length || buf.length < size) return new Pak(read, list);
      size *= 2;
    }
  }

  static fromFile(file) { return Pak.open(async (off, len) => new Uint8Array(await file.slice(off, off + len).arrayBuffer())); }

  // Whatever the player picked on a phone: packfile.pak itself, or a .zip of the game that holds it somewhere
  // (stored: read in place; deflated: unpacked once into a Blob with the browser's DecompressionStream).
  // onStatus(text) reports the slow step. Rejects with a readable message for anything else.
  static async fromAnyFile(file, onStatus = () => {}) {
    const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    const sig = String.fromCharCode(...head);
    if (sig === 'PK\x03\x04') {
      const z = await zipFind(file, /(^|\/)packfile\.pak$/i);
      if (!z) throw new Error('W tym archiwum ZIP nie ma pliku packfile.pak.');
      const part = file.slice(z.start, z.start + z.packed);
      let blob;
      if (z.method === 0) blob = part;
      else if (z.method === 8 && typeof DecompressionStream === 'function') {
        onStatus(`Rozpakowywanie ${z.name} z archiwum (${Math.round(z.size / 1e6)} MB)…`);
        blob = await inflateToBlob(part, z.size, (pct) => onStatus(`Rozpakowywanie ${z.name}: ${pct}%`));
      } else throw new Error('Tego archiwum nie umiem rozpakować w przeglądarce. Rozpakuj je i wskaż sam plik packfile.pak.');
      return keep(checkPak(await Pak.fromFile(blob)), blob);
    }
    if (sig === 'Rar!' || (head[0] === 0x37 && head[1] === 0x7a)) throw new Error('Archiwa RAR i 7z nie są obsługiwane. Rozpakuj je i wskaż sam plik packfile.pak.');
    return keep(checkPak(await Pak.fromFile(file)), file);
  }

  static fromUrl(url) {
    return Pak.open(async (off, len) => {
      const r = await fetch(url, { headers: { Range: `bytes=${off}-${off + len - 1}` } });
      if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + url);
      const b = new Uint8Array(await r.arrayBuffer());
      return r.status === 206 ? b : b.subarray(off, off + len);
    });
  }

  has(name) { return this.byName.has(name.replace(/\\/g, '/').toUpperCase()); }
  list(filter = () => true) { return this.entries.filter(filter); }

  async get(name) {
    const e = this.byName.get(name.replace(/\\/g, '/').toUpperCase());
    if (!e) throw new Error('Not in packfile.pak: ' + name);
    const blob = await this.read(e.sector * 2048, e.packed);
    return e.packed === e.size ? blob.slice() : decompress(blob, e.size);
  }
}

// Inflate a deflated stream into a Blob, gathered in 32 MB parts (new Response(stream).blob() stalled on the
// 414 MB pak in Chromium; parts also keep the peak memory lower on phones). progress(percent) now and then.
async function inflateToBlob(blob, size, progress) {
  const r = blob.stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const parts = [];
  let chunk = [], inChunk = 0, done = 0, shown = -1;
  for (;;) {
    const { done: end, value } = await r.read();
    if (end) break;
    chunk.push(value); inChunk += value.length; done += value.length;
    if (inChunk >= 32 << 20) { parts.push(new Blob(chunk)); chunk = []; inChunk = 0; }
    const pct = size ? Math.floor((done / size) * 100) : 0;
    if (pct >= shown + 5) { shown = pct; progress(pct); }
  }
  if (chunk.length) parts.push(new Blob(chunk));
  return new Blob(parts);
}

// The bytes behind a pak (the picked file or the unpacked blob), so the page can remember them.
function keep(pak, blob) { pak.blob = blob; return pak; }

// A pak of the game has the jumper model; anything else picked by mistake gets a plain message.
function checkPak(pak) {
  if (!pak.has('GFX/SPRINGER/SPRINGER.ES')) throw new Error('To nie jest packfile.pak ze „Skoków Narciarskich 2002” (brak modelu skoczka).');
  return pak;
}

// Central directory of a .zip (zip64 offsets included): the first entry whose name matches.
export async function zipFind(file, re) {
  const tailLen = Math.min(file.size, 65536 + 22);
  const tail = new Uint8Array(await file.slice(file.size - tailLen).arrayBuffer());
  const tv = new DataView(tail.buffer);
  let e = -1;
  for (let i = tail.length - 22; i >= 0; i--) if (tv.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('Uszkodzone archiwum ZIP (brak katalogu).');
  let count = tv.getUint16(e + 10, true), cdSize = tv.getUint32(e + 12, true), cdOff = tv.getUint32(e + 16, true);
  if (cdOff === 0xffffffff || count === 0xffff) {
    const l = e - 20;
    if (l >= 0 && tv.getUint32(l, true) === 0x07064b50) {
      const e64 = Number(tv.getBigUint64(l + 8, true));
      const r = new DataView(await file.slice(e64, e64 + 56).arrayBuffer());
      count = Number(r.getBigUint64(32, true)); cdSize = Number(r.getBigUint64(40, true)); cdOff = Number(r.getBigUint64(48, true));
    }
  }
  const cd = new Uint8Array(await file.slice(cdOff, cdOff + cdSize).arrayBuffer());
  const v = new DataView(cd.buffer);
  for (let p = 0, k = 0; k < count && p + 46 <= cd.length; k++) {
    if (v.getUint32(p, true) !== 0x02014b50) break;
    const method = v.getUint16(p + 10, true), flags = v.getUint16(p + 8, true);
    let packed = v.getUint32(p + 20, true), size = v.getUint32(p + 24, true);
    const nl = v.getUint16(p + 28, true), xl = v.getUint16(p + 30, true), cl = v.getUint16(p + 32, true);
    let local = v.getUint32(p + 42, true);
    const nameBytes = cd.subarray(p + 46, p + 46 + nl);
    const name = new TextDecoder(flags & 0x800 ? 'utf-8' : 'latin1').decode(nameBytes);
    // zip64 extra field: the sizes and offset that are 0xffffffff above, in this order.
    for (let x = p + 46 + nl; x + 4 <= p + 46 + nl + xl;) {
      const id = v.getUint16(x, true), len = v.getUint16(x + 2, true);
      if (id === 1) {
        let q = x + 4;
        if (size === 0xffffffff) { size = Number(v.getBigUint64(q, true)); q += 8; }
        if (packed === 0xffffffff) { packed = Number(v.getBigUint64(q, true)); q += 8; }
        if (local === 0xffffffff) { local = Number(v.getBigUint64(q, true)); }
      }
      x += 4 + len;
    }
    if (re.test(name.replace(/\\/g, '/'))) {
      const lh = new DataView(await file.slice(local, local + 30).arrayBuffer());
      if (lh.getUint32(0, true) !== 0x04034b50) throw new Error('Uszkodzone archiwum ZIP.');
      const start = local + 30 + lh.getUint16(26, true) + lh.getUint16(28, true);
      return { name, method, packed, size, start };
    }
    p += 46 + nl + xl + cl;
  }
  return null;
}
