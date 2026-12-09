// .ES model files (exported with VCC's convwde tool). Layout read from ski2002.exe (loader at 0x452690):
//   'ES  ' u32 version(1..3) u32 textureCount u32 meshCount, 16 bytes
//   per texture: 'EST ' i32 id, i32 format, i32 w, i32 h, 16 bytes, 'BMAP' 8 x i32 header, w*h BGRA pixels, 'est '
//   per mesh:    'ESM ' 12 x i32: id, scale(65536), cx, cy, cz, radius, vertexCount, materialCount,
//                frameCount, frameSize, vertexBytes, indexBytes; version >= 2 adds 16 bytes (first: positionCount)
//                vertex stream, index stream, frameCount * frameSize bytes of animation (if frameCount > 1),
//                materialCount x (u32 flags, i32 texture, i32 texture2, u32), 'esm '
//   'es  '
// Vertex stream: one record per vertex, opened by a dword D with flags F = D >> 24 and colour = D & 0xffffff.
//   F & 0x80: the vertex shares the previous position; otherwise it starts a new position. In a static mesh
//   a new position carries x i16 in D, then y i16, z i16, a normal (3 x i8, pad) only if F & 0x14, and the
//   colour dword. (Jumper vertices have F = 7 or 4 with normals; hill terrain mostly F = 2, without.)
//   F & 0x12: two floats of texture coordinates follow. D == 0 ends the stream.
// Animation frames: positionCount records of 12 bytes: x i16, pad, y i16, z i16, normal 3 x i8, pad.
// Index stream: blocks of (u16 material, u16 triangleCount, triangleCount x 3 u16), ended by (0, 0).

const tag = (b, p) => String.fromCharCode(b[p], b[p + 1], b[p + 2], b[p + 3]);

export function parseES(buf) {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const i32 = (p) => dv.getInt32(p, true);
  if (tag(b, 0) !== 'ES  ') throw new Error('Not an ES file');
  const version = i32(4), ntex = i32(8), nmesh = i32(12);
  let p = 32;
  const textures = [];
  for (let t = 0; t < ntex; t++) {
    if (tag(b, p) !== 'EST ') throw new Error('EST expected at ' + p);
    const id = i32(p + 4), format = i32(p + 8), w = i32(p + 12), h = i32(p + 16);
    p += 36;
    if (tag(b, p) !== 'BMAP') throw new Error('BMAP expected at ' + p);
    const px = p + 36, n = w * h;
    // BGRA -> RGBA
    const rgba = new Uint8Array(n * 4);
    for (let i = 0; i < n; i++) {
      const s = px + i * 4, d = i * 4;
      rgba[d] = b[s + 2]; rgba[d + 1] = b[s + 1]; rgba[d + 2] = b[s]; rgba[d + 3] = b[s + 3];
      // Pure magenta is the transparent colour key (seen in the corners and spare areas of the skins).
      if (b[s + 2] === 255 && b[s + 1] === 0 && b[s] === 255) rgba[d + 3] = 0;
    }
    p = px + n * 4;
    if (tag(b, p) !== 'est ') throw new Error('est expected at ' + p);
    p += 4;
    textures.push({ id, format, width: w, height: h, rgba });
  }
  const meshes = [];
  for (let m = 0; m < nmesh; m++) {
    if (tag(b, p) !== 'ESM ') throw new Error('ESM expected at ' + p);
    p += 4;
    const h = []; for (let k = 0; k < 12; k++) h.push(i32(p + k * 4));
    p += 48;
    let positionCount = 0;
    if (version >= 2) { positionCount = i32(p); p += 16; }
    const [id, , cx, cy, cz, radius, vertexCount, matCount, frameCount, frameSize, vbytes, ibytes] = h;
    const animated = frameCount > 1;
    const vs = p; p += vbytes & ~3;
    const is = p; p += ibytes & ~3;
    let frames = null;
    if (animated) { frames = b.subarray(p, p + frameCount * frameSize); p += (frameCount * frameSize) & ~3; }
    const materials = [];
    for (let k = 0; k < matCount; k++) { materials.push({ flags: dv.getUint32(p, true) >>> 0, texture: i32(p + 4), texture2: i32(p + 8) }); p += 16; }
    if (tag(b, p) !== 'esm ') throw new Error('esm expected at ' + p);
    p += 4;

    // Vertices
    const posIndex = new Int32Array(vertexCount), color = new Uint8Array(vertexCount * 3), uv = new Float32Array(vertexCount * 2);
    const hasUV = new Uint8Array(vertexCount);
    const statPos = []; // static meshes: x,y,z,nx,ny,nz per position
    let q = vs, v = 0, pi = -1, hasNormals = true;
    const vend = vs + vbytes;
    while (q + 4 <= vend) {
      const D = dv.getUint32(q, true); q += 4;
      if (D === 0) break;
      const f = D >>> 24;
      let col = D & 0xffffff;
      if (!(f & 0x80)) {
        pi++;
        if (!animated) {
          const x = dv.getInt16(q - 4, true), y = dv.getInt16(q, true), z = dv.getInt16(q + 2, true);
          q += 4;
          if (f & 0x14) { statPos.push(x, y, z, dv.getInt8(q), dv.getInt8(q + 1), dv.getInt8(q + 2)); q += 4; }
          else { statPos.push(x, y, z, 0, 0, 0); hasNormals = false; }
          col = dv.getUint32(q, true) & 0xffffff;
          q += 4;
        }
      }
      if (v >= vertexCount) throw new Error('too many vertices');
      posIndex[v] = pi;
      color[v * 3] = (col >> 16) & 255; color[v * 3 + 1] = (col >> 8) & 255; color[v * 3 + 2] = col & 255;
      if (f & 0x12) { uv[v * 2] = dv.getFloat32(q, true); uv[v * 2 + 1] = dv.getFloat32(q + 4, true); hasUV[v] = 1; q += 8; }
      v++;
    }
    if (v !== vertexCount) throw new Error(`vertex count ${v} != ${vertexCount}`);
    const npos = pi + 1;
    if (version >= 2 && npos !== positionCount) throw new Error(`position count ${npos} != ${positionCount}`);

    // Triangles grouped by material
    const groups = [];
    let r = is;
    const iend = is + ibytes;
    while (r + 4 <= iend) {
      const mat = dv.getUint16(r, true), n = dv.getUint16(r + 2, true); r += 4;
      if (!n) break;
      const tri = new Uint16Array(n * 3);
      for (let k = 0; k < n * 3; k++) { tri[k] = dv.getUint16(r, true); r += 2; }
      groups.push({ material: mat, triangles: tri });
    }

    meshes.push({
      id, center: [cx, cy, cz], radius, vertexCount, positionCount: npos, frameCount: animated ? frameCount : 1,
      frameSize, materials, posIndex, color, uv, hasUV, groups, animated, hasNormals,
      staticPositions: animated ? null : new Int16Array(statPos), frames,
    });
  }
  if (tag(b, p) !== 'es  ') throw new Error('es end tag expected at ' + p);
  return { version, textures, meshes };
}

// Positions and normals of one animation frame (or the static pose), as Float32Arrays per position.
export function framePositions(mesh, frame) {
  const n = mesh.positionCount, pos = new Float32Array(n * 3), nrm = new Float32Array(n * 3);
  if (!mesh.animated) {
    const s = mesh.staticPositions;
    for (let i = 0; i < n; i++) {
      pos[i * 3] = s[i * 6]; pos[i * 3 + 1] = s[i * 6 + 1]; pos[i * 3 + 2] = s[i * 6 + 2];
      nrm[i * 3] = s[i * 6 + 3] / 64; nrm[i * 3 + 1] = s[i * 6 + 4] / 64; nrm[i * 3 + 2] = s[i * 6 + 5] / 64;
    }
    return { pos, nrm };
  }
  const f = Math.max(0, Math.min(mesh.frameCount - 1, frame | 0));
  const b = mesh.frames, dv = new DataView(b.buffer, b.byteOffset + f * mesh.frameSize, mesh.frameSize);
  // Two layouts: 12 bytes per position (x, -, y, z int16 + normal int8 x3 + pad: the jumpers) and 8 bytes
  // (x, 0, y, z int16, no normals: GFX/RAMPS/BERGBAHN.ES, GFX/EFFECTS/BIRD.ES). Without normals nrm stays 0
  // and the caller computes them (noNormals).
  if (mesh.frameSize === n * 8) {
    for (let i = 0; i < n; i++) {
      const o = i * 8;
      pos[i * 3] = dv.getInt16(o, true); pos[i * 3 + 1] = dv.getInt16(o + 4, true); pos[i * 3 + 2] = dv.getInt16(o + 6, true);
    }
    return { pos, nrm, noNormals: true };
  }
  for (let i = 0; i < n; i++) {
    const o = i * 12;
    pos[i * 3] = dv.getInt16(o, true); pos[i * 3 + 1] = dv.getInt16(o + 4, true); pos[i * 3 + 2] = dv.getInt16(o + 6, true);
    nrm[i * 3] = dv.getInt8(o + 8) / 64; nrm[i * 3 + 1] = dv.getInt8(o + 9) / 64; nrm[i * 3 + 2] = dv.getInt8(o + 10) / 64;
  }
  return { pos, nrm };
}
