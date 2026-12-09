// The 20 hills of the game. The table mirrors the one compiled into ski2002.exe (20 records of 208 bytes from
// file offset 0x92ac4): in-run length [m], in-run angle [deg], K-point [m], take-off speed [m/s] (5th float), city, country (Polish edition),
// hill name and the file stem used for DATA/PROFILE, DATA/COLLI, GFX/RAMPS/<stem>_NAH.ES etc.
// The exe is not inside packfile.pak, so the page carries these few facts itself; all geometry comes from the pak.
export const HILLS = [
  { stem: 'OSLO', city: 'Oslo', country: 'Norwegia', name: 'Holmenkollbakken', k: 115, inrun: 94, angle: 36, speed: 25.7 },
  { stem: 'OBERSTDORF', city: 'Oberstdorf', country: 'Niemcy', name: 'Schattenberg', k: 115, inrun: 93, angle: 38, speed: 25.4 },
  { stem: 'LIBEREC', city: 'Liberec', country: 'Czechy', name: 'Ještěd A', k: 120, inrun: 122, angle: 27.5, speed: 25.75 },
  { stem: 'SAPPORO', city: 'Sapporo', country: 'Japonia', name: 'Okura', k: 120, inrun: 94, angle: 35, speed: 26.5 },
  { stem: 'ENGELBERG', city: 'Engelberg', country: 'Szwajcaria', name: 'Gross-Titlis', k: 120, inrun: 123, angle: 33, speed: 26.0 },
  { stem: 'HAKUBA', city: 'Hakuba', country: 'Japonia', name: 'Duża skocznia K120', k: 120, inrun: 101.8, angle: 35, speed: 25.5 },
  { stem: 'WILLINGEN', city: 'Willingen', country: 'Niemcy', name: 'Große Mühlenkopf', k: 120, inrun: 84.9, angle: 35, speed: 25.0 },
  { stem: 'GARMISCH', city: 'Garmisch-Partenkirchen', country: 'Niemcy', name: 'Große Olympiaschanze', k: 115, inrun: 82.7, angle: 35, speed: 25.3 },
  { stem: 'BISCHOFSHOFEN', city: 'Bischofshofen', country: 'Austria', name: 'Paul-Außerleitner-Schanze', k: 120, inrun: 118.8, angle: 27, speed: 25.8 },
  { stem: 'FALUN', city: 'Falun', country: 'Szwecja', name: 'Lugnet', k: 115, inrun: 93.2, angle: 35, speed: 25.0 },
  { stem: 'KUOPIO', city: 'Kuopio', country: 'Finlandia', name: 'Puijo K120', k: 120, inrun: 94, angle: 35, speed: 26.5 },
  { stem: 'INNSBRUCK', city: 'Innsbruck', country: 'Austria', name: 'Bergisel', k: 110, inrun: 91.3, angle: 35, speed: 25.0 },
  { stem: 'LAHTI', city: 'Lahti', country: 'Finlandia', name: 'Salpausselkä', k: 116, inrun: 85.4, angle: 38.6, speed: 25.7 },
  { stem: 'TRONDHEIM', city: 'Trondheim', country: 'Norwegia', name: 'Granåsen', k: 120, inrun: 96, angle: 34, speed: 26.0 },
  { stem: 'LILLEHAMMER', city: 'Lillehammer', country: 'Norwegia', name: 'Lysgårdsbakken', k: 120, inrun: 102.7, angle: 34, speed: 25.8 },
  { stem: 'SALTLAKECITY', city: 'Salt Lake City', country: 'USA', name: 'Utah Olympic Park K120', k: 120, inrun: 98, angle: 34, speed: 25.4 },
  { stem: 'HARRACHOV', city: 'Harrachov', country: 'Czechy', name: 'Čerťák (mamut)', k: 185, inrun: 118.5, angle: 35, speed: 28.0 },
  { stem: 'PLANICA', city: 'Planica', country: 'Słowenia', name: 'Letalnica (mamut)', k: 185, inrun: 133.57, angle: 38.5, speed: 28.5 },
  { stem: 'HAKUBA90', city: 'Hakuba', country: 'Japonia', name: 'Normalna skocznia K90', k: 90, inrun: 80.25, angle: 36, speed: 24.0 },
  { stem: 'ZAKOPANE', city: 'Zakopane', country: 'Polska', name: 'Wielka Krokiew', k: 120, inrun: 91, angle: 35, speed: 25.5 },
];

// Model scales from the developers' own notes (GFX/RAMPS/CONVDOC.TXT: "convs3 levelname_nah 64", "... _fern 16"):
// near terrain is stored at 64 units per metre, the far terrain + sky at 16.
export const NEAR_UNITS_PER_M = 64;
export const FAR_UNITS_PER_M = 16;

export const QUALITY = {
  high: { near: '_NAH', far: '_FERN2', label: 'wysoka (niebo w wysokiej rozdz.)' },
  normal: { near: '_NAH', far: '_FERN', label: 'normalna' },
  low: { near: '_NAH3', far: '_FERN3', label: 'niska (lekkie tekstury)' },
};

export function hillFiles(stem, quality = 'normal') {
  const q = QUALITY[quality] || QUALITY.normal;
  return {
    near: `GFX/RAMPS/${stem}${q.near}.ES`,
    far: `GFX/RAMPS/${stem}${q.far}.ES`,
    profile: `DATA/PROFILE/${stem}.TXT`,
    colli: `DATA/COLLI/${stem}.TXT`,
    theme: `GFX/RAMPS/THEMES/${stem}.BMP`,
  };
}

// DATA/PROFILE and DATA/COLLI are OBJ-like text: "v x y halfwidth" in metres, x along the hill, y up,
// origin at the take-off edge; the in-run has x < 0. Points run from the top of the in-run to the outrun.
export function parseProfile(bytes) {
  const text = typeof bytes === 'string' ? bytes : new TextDecoder('latin1').decode(bytes);
  const pts = [];
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^v\s+(\S+)\s+(\S+)(?:\s+(\S+))?/);
    if (m) pts.push({ x: +m[1], y: +m[2], w: m[3] !== undefined ? +m[3] : 0 });
  }
  return pts;
}

// Height of the profile at x (linear between points).
export function profileY(pts, x) {
  if (x <= pts[0].x) return pts[0].y;
  for (let i = 1; i < pts.length; i++) {
    if (pts[i].x >= x) {
      const a = pts[i - 1], b = pts[i];
      return a.y + ((x - a.x) / (b.x - a.x || 1)) * (b.y - a.y);
    }
  }
  return pts[pts.length - 1].y;
}

// Distance in ski jumping is measured along the landing hill from the take-off edge. Walks the profile from
// the first landing point (x >= 0) and returns the point at that arc length (with the half-width there).
export function pointAtDistance(pts, dist) {
  const land = pts.filter((p) => p.x >= 0);
  let s = 0;
  for (let i = 1; i < land.length; i++) {
    const a = land[i - 1], b = land[i];
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    if (s + d >= dist) {
      const t = (dist - s) / d;
      return { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y), w: a.w + t * (b.w - a.w) };
    }
    s += d;
  }
  return land[land.length - 1];
}

// Slope angle (radians, positive = downhill) of the profile around x.
export function slopeAt(pts, x, h = 0.5) {
  return Math.atan2(profileY(pts, x - h) - profileY(pts, x + h), 2 * h);
}
