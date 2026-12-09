// Competition: computer opponents read at run time from the player's own game files (DATA/COMPUTERGEGNER.TXT,
// the file ski2002.exe loads, and DATA/LAND.TXT; nothing of them is shipped with the page), bot jumps on the same physics as the player,
// five judges, two series.
import { makeWeather, bestWax, waxGlide, WAXES } from './wax.js';
import { Jump, score } from './jump.js';
import { parseLook } from './outfit.js';

// One jumper per line: name (any number of words) between the ids and the numbers; country (LAND.TXT), world rank,
// height cm, weight kg, four skills 0..100, then the look numbers.
// Our reading of the skills (not confirmed from the exe): take-off, flight, landing, steadiness.
export function parseOpponents(bytes) {
  const text = typeof bytes === 'string' ? bytes : new TextDecoder('windows-1250').decode(bytes);
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim().split(/\s+/);
    if (t.length < 13 || !/^\d+$/.test(t[0])) continue;
    // Two layouts:
    //   COMPUTERGEGNER.TXT / DEFAULT_HUMAN.TXT (what ski2002.exe loads): index, id, name, country (0-based),
    //     rank, height, weight, 4 skills, 8 look numbers (outfit.js);
    //   COMPUTERGEGNER_POL.TXT (renamed jumpers, not read by the exe): id, name, country (1-based), rank, height,
    //     weight, 4 skills, 3 numbers.
    let k = t.length;
    while (k > 0 && /^\d+$/.test(t[k - 1])) k--;
    const tail = t.length - k;
    const full = tail >= 16 && /^\d+$/.test(t[1]);
    const nums = t.slice(full ? -16 : -11).map(Number);
    if (nums.some((n) => !Number.isFinite(n))) continue;
    const [country, rank, height, weight, takeoff, flight, landing, steady] = nums;
    out.push({
      id: +t[full ? 1 : 0], name: t.slice(full ? 2 : 1, full ? -16 : -11).join(' '), country: full ? country + 1 : country, rank, height, weight,
      skill: { takeoff, flight, landing, steady }, look: full ? parseLook(nums.slice(8)) : null,
    });
  }
  return out;
}

// "1;GER;Deutschland" -> Map(1 -> { code, name })
export function parseCountries(bytes) {
  const text = typeof bytes === 'string' ? bytes : new TextDecoder('windows-1252').decode(bytes);
  const m = new Map();
  for (const line of text.split(/\r?\n/)) {
    const [n, code, name] = line.split(';');
    if (n && code) m.set(+n, { code: code.trim(), name: (name || '').trim() });
  }
  return m;
}

// Small seeded generator so a competition can be replayed (and tested).
export function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}
const gauss = (r) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());

// One computer jump. Skills set the take-off timing spread, how well the posture is held and the telemark.
export function botJump(pts, hill, opp, { liftScale, wind = 0, glide = 0, random = Math.random, replay = false } = {}) {
  const s = opp.skill;
  const j = new Jump(pts, hill, { liftScale, wind, glide });
  const steady = 0.5 + s.steady / 200; // 0.5 .. 1
  // Take-off: aim for the edge; the error in seconds grows as the skill falls.
  const err = gauss(random) * (0.02 + (1 - s.takeoff / 100) * 0.14) / steady;
  const gain = 2 + (s.flight / 100) * 6 * steady;
  const reaction = 0.02 + (1 - s.flight / 100) * 0.25;
  const wantsTelemark = random() < 0.35 + (s.landing / 100) * 0.62;
  j.start();
  let pressed = false, seen = j.posture, nextLook = 0;
  for (let i = 0; i < 20000 && (replay ? j.phase !== 'done' : !j.result); i++) {
    if (!pressed && j.phase === 'inrun' && j.x >= -j.v * Math.max(0, -err) - 0.05) {
      if (err <= 0) { j.press(); pressed = true; }
    }
    if (!pressed && j.phase === 'flight' && j.t - j.flightT0 >= err) { j.press(); pressed = true; }
    let lean = 0;
    if (j.phase === 'flight') {
      if (j.t >= nextLook) { seen = j.posture; nextLook = j.t + reaction; } // reacts to what it saw a moment ago
      lean = Math.max(-1, Math.min(1, (j.ideal - seen) * gain));
      if (wantsTelemark && j.telemarkAt === null && j.t - j.flightT0 > 0.5 && j.y - groundBelow(j) < 1.2) j.press();
    }
    j.step(1 / 100, { lean });
  }
  // Landing balance (our model; the physics alone almost never throws a computer jumper, the real World Cup sees
  // about 1-2 % falls): the risk grows as the landing skill falls and with the square of the distance past K;
  // a telemark far down the hill is a little riskier. One draw always, so the random sequence does not branch.
  const over = Math.max(0, j.result.distance / hill.k - 1);
  const risk = (0.004 + 0.022 * (1 - (s.landing ?? 50) / 100)) * (1 + 60 * over * over) * (j.result.telemark && over > 0.05 ? 1.3 : 1);
  if (random() < risk && !j.result.fall) { j.result.fall = true; j.result.telemark = false; j.result.balanceFall = true; }
  if (replay) j.result.replay = { trail: j.trail, flightT0: j.flightT0, landT: j.landT, telemarkAt: j.telemarkAt, wind };
  return j.result;
}
const groundBelow = (j) => {
  const p = j.pts;
  for (let i = 1; i < p.length; i++) if (p[i].x >= j.x) { const a = p[i - 1], b = p[i]; return a.y + ((j.x - a.x) / (b.x - a.x || 1)) * (b.y - a.y); }
  return p[p.length - 1].y;
};

// Five judges score style 0..20 in half points; the highest and lowest are dropped.
export function judges(result, random = Math.random) {
  const base = result.fall ? 9 : result.telemark ? 18.5 : 16.5;
  // A steep landing and a poor flight position cost style points.
  const pen = Math.max(0, (result.impactDeg - 10) / 10) + Math.max(0, (80 - result.posture) / 40);
  const notes = Array.from({ length: 5 }, () => {
    const v = base - pen + gauss(random) * 0.5;
    return Math.max(0, Math.min(20, Math.round(v * 2) / 2));
  });
  const sorted = [...notes].sort((a, b) => a - b);
  return { notes, style: sorted[1] + sorted[2] + sorted[3] };
}

export function jumpPoints(hill, result, random) {
  const j = judges(result, random);
  const d = score(hill, result).distPts;
  return { distance: result.distance, fall: result.fall, telemark: result.telemark, notes: j.notes, style: j.style, points: Math.round((d + j.style) * 10) / 10 };
}

// The competition: field of fieldSize (the player plus the best opponents by world rank), series 1 in reverse rank
// order, the best `final` go to series 2 in reverse order of the standings.
export class Contest {
  constructor({ hill, pts, liftScale, opponents, countries, player, fieldSize = 30, final = 30, seed = Date.now() }) {
    this.hill = hill; this.pts = pts; this.liftScale = liftScale; this.countries = countries;
    this.random = rng(seed);
    const opp = [...opponents].sort((a, b) => a.rank - b.rank).slice(0, fieldSize - 1);
    this.field = [...opp.map((o) => ({ ...o, human: false })), { ...player, human: true }];
    // The player starts in the middle of the order (like a jumper ranked around 15th).
    const ordered = [...opp].reverse().map((o) => this.field.find((f) => f.id === o.id));
    ordered.splice(Math.floor(ordered.length / 2), 0, this.field[this.field.length - 1]);
    this.series = 1;
    this.order = ordered;
    // Start numbers: the order of series 1 (shown on the bib, ANZUG_NUMMERN).
    this.bibs = new Map(ordered.map((w, i) => [w.id, i + 1]));
    this.pos = 0;
    this.final = final;
    this.jumps = new Map(this.field.map((f) => [f.id, []]));
    // Weather and the computer jumpers' waxes come from their own generator, so the jumps of a seed stay as they
    // were before weather existed. The better the jumper, the likelier he has the best wax for the day.
    const wr = rng((seed ^ 0x5bd1e995) >>> 0);
    this.weather = makeWeather(wr);
    const best = bestWax(this.weather);
    this.wax = new Map(opp.map((o) => {
      const sk = o.skill ? (o.skill.takeoff + o.skill.flight + o.skill.landing + o.skill.steady) / 400 : 0.5;
      const w = wr() < 0.25 + 0.65 * sk ? best : WAXES[Math.floor(wr() * WAXES.length)];
      return [o.id, w];
    }));
  }

  glideOf(who) { const w = this.wax.get(who.id); return w ? waxGlide(w, this.weather) : 0; }

  get current() { return this.order[this.pos] || null; }
  get finished() { return this.series === 2 && this.pos >= this.order.length; }

  windNow() { return Math.round((this.random() * 4 - 2) * 10) / 10; }

  // Jump for the current computer jumper; returns the record.
  botTurn() {
    const who = this.current;
    const wind = this.windNow();
    // The replay track is recorded too (the bot is the same either way: the random draws happen before the flight).
    const r = botJump(this.pts, this.hill, who, { liftScale: this.liftScale, wind, glide: this.glideOf(who), random: this.random, replay: true });
    const rec = this.record(who, r, wind);
    this.lastReplay = { who, result: r, rec, wind };
    return rec;
  }

  record(who, result, wind) {
    const rec = { ...jumpPoints(this.hill, result, this.random), wind };
    this.jumps.get(who.id).push(rec);
    this.pos++;
    if (this.series === 1 && this.pos >= this.order.length) this.startSeries2();
    return rec;
  }

  // Run computer jumpers until the player's turn or the end.
  runBots() {
    const done = [];
    while (!this.finished && this.current && !this.current.human) done.push([this.current, this.botTurn()]);
    return done;
  }

  startSeries2() {
    const st = this.standings().slice(0, this.final);
    this.series = 2;
    this.order = st.map((s) => s.who).reverse();
    this.pos = 0;
  }

  standings() {
    return this.field
      .map((who) => { const js = this.jumps.get(who.id); return { who, jumps: js, total: Math.round(js.reduce((a, j) => a + j.points, 0) * 10) / 10 }; })
      .filter((s) => s.jumps.length)
      .sort((a, b) => b.total - a.total || b.jumps[0].distance - a.jumps[0].distance);
  }

  country(who) { return this.countries?.get(who.country)?.code || ''; }
}
