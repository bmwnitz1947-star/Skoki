// What a jumper wears. SPRINGER.ES carries one default skin per body part; the game swaps those textures
// for bitmaps from GFX/SPRINGER/... chosen by the jumper's 8 look numbers in DATA/COMPUTERGEGNER.TXT
// (the file ski2002.exe loads; DEFAULT_HUMAN.TXT has the same columns).
//
// Texture id in SPRINGER.ES -> part, found by comparing each default skin with every bitmap of the same size:
//   16 bib top (ANZUG_TRIKOT_OBEN/01 = ORTEGA, 02 = VEKA "systemy okienne", the Polish sponsor)
//   17 bib bottom with the hill's name (TRIKOT_UNTEN/01..20)   18 trousers (ANZUG_HOSEN)   23 sleeves (ANZUG_ARME)
//   21 helmet (ANZUG_HELME)  25 goggles (ANZUG_BRILLE)  19 gloves (ANZUG_HANDSCHUHE)  24 boots (ANZUG_SCHUHE)
//   20 face (GESICHTER/GESICHTn)  26 eyes (AUGEN)  22 start number (ANZUG_NUMMERN/00..72)
// The default model wears suit 28 on sleeves and trousers and helmet 29, which is Adam Małysz's line
// (00 47 28 28 28 00 12 12): so the suit columns are 0-based indexes into files numbered from 01.
//
// Column meaning (ours): 0 face (the ten best jumpers have faces 0..9 of their own), 1 unknown (1..47),
// 2 sleeves, 3 trousers, 4 helmet (0..29), 5 eyes (0..3), 6 gloves, 7 boots (0..13). Columns 6 and 7 are a guess.

const pad = (n) => String(n).padStart(2, '0');

// Hill name on the bib bottom: TRIKOT_UNTEN/NN, in this order (read from the 20 bitmaps; not the RAMPS.TXT order).
export const BIB_HILLS = ['KUOPIO', 'LILLEHAMMER', 'LIBEREC', 'ENGELBERG', 'OBERSTDORF', 'GARMISCH', 'INNSBRUCK', 'BISCHOFSHOFEN',
  'SALTLAKECITY', 'SAPPORO', 'HAKUBA', 'WILLINGEN', 'LAHTI', 'FALUN', 'TRONDHEIM', 'OSLO', 'HARRACHOV', 'PLANICA', 'HAKUBA90', 'ZAKOPANE'];

export function parseLook(nums) {
  const [face, extra, arms, legs, helmet, eyes, gloves, boots] = nums.map(Number);
  return { face, extra, arms, legs, helmet, eyes, gloves, boots };
}

// texture id -> pak path for a look (null fields keep the model's own skin).
export function outfitFiles(look, { bib = null, stem = null, sponsor = 2, gear = null } = {}) {
  const F = 'GFX/SPRINGER/';
  const out = {};
  const hill = stem ? BIB_HILLS.indexOf(stem) : -1;
  if (hill >= 0) out[17] = `${F}TRIKOT_UNTEN/${pad(hill + 1)}.BMP`;
  if (sponsor) out[16] = `${F}ANZUG_TRIKOT_OBEN/${pad(sponsor)}.BMP`;
  if (bib !== null && bib >= 0 && bib <= 72) out[22] = `${F}ANZUG_NUMMERN/${pad(bib)}.BMP`;
  if (!look) return out;
  const part = (id, dir, n, max) => { if (Number.isInteger(n) && n >= 0 && n < max) out[id] = `${F}${dir}/${pad(n + 1)}.BMP`; };
  part(23, 'ANZUG_ARME', look.arms, 32);
  part(18, 'ANZUG_HOSEN', look.legs, 32);
  part(21, 'ANZUG_HELME', look.helmet, 32);
  part(19, 'ANZUG_HANDSCHUHE', look.gloves, 16);
  part(24, 'ANZUG_SCHUHE', look.boots, 16);
  if (Number.isInteger(look.eyes) && look.eyes >= 0 && look.eyes < 5) out[26] = `${F}AUGEN/${pad(look.eyes + 1)}.BMP`;
  if (Number.isInteger(look.face) && look.face >= 0 && look.face < 22) out[20] = `${F}GESICHTER/GESICHT${look.face + 1}.BMP`;
  return gearFiles(gear, out);
}

// Equipment bought in the game's shop. GFX/MENU/SHOPGRAPHIC/<KIND>_NN.PIC shows file NN of the texture folder
// (checked picture by picture for 01..03 and 16 of each kind); _00 is the model's own skin. 0 = keep the skin.
// No price or performance values for these were found in ski2002.exe (only the wax table): they are looks only.
export const GEAR = {
  goggles: { id: 25, dir: 'ANZUG_BRILLE', shop: 'BRILLEN', count: 32, label: 'Gogle' },
  gloves: { id: 19, dir: 'ANZUG_HANDSCHUHE', shop: 'GLOVES', count: 16, label: 'Rękawice' },
  boots: { id: 24, dir: 'ANZUG_SCHUHE', shop: 'BOOTS', count: 16, label: 'Buty' },
  skis: { id: 27, dir: 'SKIER', shop: 'SKI', count: 32, label: 'Narty', es: 'SKI.ES' }, // texture 27 of SKI.ES, 256x64
};
export const gearPicture = (kind, n) => `GFX/MENU/SHOPGRAPHIC/${GEAR[kind].shop}_${pad(n)}.PIC`;

// Adds the body's equipment (not the skis, which are another model) to a texture map.
export function gearFiles(gear, out = {}) {
  if (!gear) return out;
  for (const kind of ['goggles', 'gloves', 'boots']) {
    const g = GEAR[kind], n = gear[kind];
    if (Number.isInteger(n) && n >= 1 && n <= g.count) out[g.id] = `GFX/SPRINGER/${g.dir}/${pad(n)}.BMP`;
  }
  return out;
}
// Texture map for SKI.ES.
export function skiFiles(gear) {
  const n = gear?.skis;
  return Number.isInteger(n) && n >= 1 && n <= GEAR.skis.count ? { [GEAR.skis.id]: `GFX/SPRINGER/SKIER/${pad(n)}.BMP` } : {};
}
