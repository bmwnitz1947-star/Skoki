// Jump physics in the vertical plane of the hill (x along the hill, y up, metres, origin at the take-off edge).
// Own model, not a decompiled one: the in-run friction is calibrated per hill so that the speed at the edge
// equals the take-off speed from the game's hill table; flight uses lift and drag scaled by the jumper's posture.
import { profileY, slopeAt } from './hills.js';

export const G = 9.81;
// Flight coefficients per unit mass (1/m): tuned so that a good jump lands a little past K on a K120 hill.
export const FLIGHT = { lift: 0.0055, drag: 0.0035, liftBad: 0.0035, dragBad: 0.005 };
export const WIND = { gain: 1.5 }; // lift per m/s of wind, as a share of the lift at 1 m/s air speed
export const TARGET = 1.06; // a perfect jump (best take-off, ideal posture all the way) lands at K x TARGET
const AIR_INRUN = 0.0006; // in-run air drag per unit mass
const JUMP_IMPULSE = 3.0; // m/s perpendicular to the table for a perfect take-off
const TIMING_WINDOW = 0.3; // s: take-off quality falls to its floor this far from the edge
const TAKEOFF_FLOOR = 0.3; // any press in the window still gives this much of the jump
const TELEMARK_WINDOW = 0.8; // s before touch-down
// Knoll cushion: before the landing zone (x < zone * K) a jumper sinking closer than `height` metres to the snow
// is held up (as by the air pressed under the skis) but pays for it with speed. A weak jump then loses distance
// smoothly instead of touching the knoll and ending at 40 m (stages 3-8 had that cliff).
// The cushion is full up to from * K and fades out linearly by to * K (a hard edge made jumps pile up there).
export const CUSHION = { from: 0.5, to: 0.8, height: 2.5, lift: 14, drag: 10 };

// Arc length of the landing hill from the edge to x (distance as the judges measure it).
export function distanceAt(pts, x) {
  const land = pts.filter((p) => p.x >= 0);
  let s = 0;
  for (let i = 1; i < land.length; i++) {
    const a = land[i - 1], b = land[i];
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    if (b.x >= x) return s + d * ((x - a.x) / (b.x - a.x || 1));
    s += d;
  }
  return s;
}

// Slide down the in-run from x0 with friction mu; returns the speed at the edge (x = 0).
export function inrunSpeed(pts, x0, mu, dt = 1 / 200) {
  let x = x0, v = 0;
  for (let t = 0; t < 60 && x < 0; t += dt) {
    const th = slopeAt(pts, x);
    v += (G * Math.sin(th) - mu * G * Math.cos(th) - AIR_INRUN * v * v) * dt;
    if (v < 0) v = 0;
    x += v * Math.cos(th) * dt;
  }
  return v;
}

// Friction that gives the table's take-off speed (bisection; mu stays within 0..0.2).
export function calibrateFriction(pts, x0, target) {
  let lo = 0, hi = 0.2;
  if (inrunSpeed(pts, x0, lo) < target) return 0;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    if (inrunSpeed(pts, x0, mid) > target) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

// A perfect jumper: presses at the edge, holds the ideal posture. Returns the landing distance.
export function perfectJump(pts, hill, opts = {}) {
  const j = new Jump(pts, hill, opts);
  j.start();
  let pressed = false;
  for (let i = 0; i < 20000 && !j.result; i++) {
    if (!pressed && j.phase === 'inrun' && j.x >= -0.1) { j.press(); pressed = true; }
    const lean = j.phase === 'flight' ? Math.max(-1, Math.min(1, (j.ideal - j.posture) * 8)) : 0;
    j.step(1 / 100, { lean });
  }
  return j.result.distance;
}

function calibrateLift(pts, hill, startX) {
  const want = hill.k * TARGET;
  let lo = 0.5, hi = 1.6;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    if (perfectJump(pts, hill, { startX, liftScale: mid }) < want) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

export class Jump {
  // glide: extra speed at the edge in m/s from the ski wax (wax.js); the lift is calibrated without it.
  constructor(pts, hill, { startX = pts[0].x + 4, wind = 0, liftScale, glide = 0 } = {}) {
    this.pts = pts;
    this.hill = hill;
    this.startX = startX;
    this.glide = glide;
    this.mu = calibrateFriction(pts, startX, hill.speed + glide);
    this.wind = wind; // m/s, positive = head wind (more lift)
    // The hills differ in table speed and profile; one lift factor per hill makes a perfect jump land at the
    // same place relative to K everywhere (the game's table has more per-hill numbers we have not decoded).
    this.liftScale = liftScale ?? calibrateLift(pts, hill, startX);
    this.phase = 'gate';
    this.t = 0;
    this.x = startX; this.y = profileY(pts, startX); this.vx = 0; this.vy = 0; this.v = 0;
    this.posture = 0.5; // 0..1, the flight position; ideal is around 0.75 and drifts
    this.ideal = 0.75;
    this.takeoff = null; // { speed, timing (s, negative = early), quality }
    this.telemarkAt = null;
    this.result = null;
    this.trail = [];
  }

  start() { if (this.phase === 'gate') this.phase = 'inrun'; }

  // The jump key: take-off near the edge, telemark before landing.
  press() {
    if (this.phase === 'gate') return this.start();
    if (this.phase === 'inrun' && !this.takeoff && this.x > -8) {
      // Early press: remembered and applied at the edge with a penalty for the time it was early.
      const early = -this.x / Math.max(1, this.v);
      this.takeoff = { timing: -early, quality: early > TIMING_WINDOW ? 0 : Math.max(TAKEOFF_FLOOR, 1 - early / TIMING_WINDOW) };
    } else if (this.phase === 'flight' && !this.takeoff?.late) {
      if (this.t - this.flightT0 < TIMING_WINDOW && !this.takeoff) {
        // Late press just after the edge: a weaker jump.
        const late = this.t - this.flightT0;
        const q = Math.max(TAKEOFF_FLOOR, 1 - late / TIMING_WINDOW);
        this.takeoff = { timing: late, quality: q, late: true };
        this._impulse(q);
      } else if (this.telemarkAt === null) this.telemarkAt = this.t;
    }
  }

  _impulse(q) {
    const th = slopeAt(this.pts, -0.5); // table slope
    const j = JUMP_IMPULSE * q;
    this.vx += j * Math.sin(th);
    this.vy += j * Math.cos(th);
  }

  // input.lean: -1 (lean back) .. +1 (lean forward), held keys or a drag.
  step(dt, input = {}) {
    if (this.phase === 'gate' || this.phase === 'done') return;
    this.t += dt;
    const pts = this.pts;
    if (this.phase === 'inrun') {
      const th = slopeAt(pts, this.x);
      this.v += (G * Math.sin(th) - this.mu * G * Math.cos(th) - AIR_INRUN * this.v * this.v) * dt;
      this.x += this.v * Math.cos(th) * dt;
      this.y = profileY(pts, this.x);
      if (this.x >= 0) {
        // Leave the table along its slope, plus the jump impulse if the key was pressed in time.
        const t0 = slopeAt(pts, -0.5);
        this.vx = this.v * Math.cos(t0); this.vy = -this.v * Math.sin(t0);
        this.x = 0; this.y = profileY(pts, -0.01);
        this.edgeSpeed = this.v;
        this.flightT0 = this.t;
        if (this.takeoff) this._impulse(this.takeoff.quality);
        this.phase = 'flight';
      }
    } else if (this.phase === 'flight') {
      // Posture: wobbles around on its own, the player keeps it near the ideal.
      const wobble = 0.35 * Math.sin(this.t * 2.3) + 0.25 * Math.sin(this.t * 3.7 + 1);
      this.posture += ((input.lean || 0) * 1.1 + wobble * 0.5) * dt;
      this.posture = Math.min(1, Math.max(0, this.posture));
      const q = Math.max(0, 1 - Math.abs(this.posture - this.ideal) * 2.2);
      this.qSum = (this.qSum || 0) + q * dt;
      const cl = (FLIGHT.liftBad + (FLIGHT.lift - FLIGHT.liftBad) * q) * this.liftScale;
      const cd = FLIGHT.dragBad + (FLIGHT.drag - FLIGHT.dragBad) * q;
      const ax = this.vx, ay = this.vy;
      const va = Math.hypot(ax, ay);
      let fx = -cd * va * ax - cl * va * ay, fy = -G - cd * va * ay + cl * va * ax; // lift: air velocity turned 90° up
      // Wind only adds or removes lift (head wind +, tail wind -). Feeding it into the air velocity also changed
      // the drag, and on some hills a tail wind then flew further than no wind (stage 9 note).
      fy += cl * va * this.wind * WIND.gain;
      const hNow = this.y - profileY(pts, this.x);
      const fade = Math.min(1, Math.max(0, (this.hill.k * CUSHION.to - this.x) / (this.hill.k * (CUSHION.to - CUSHION.from))));
      const hc = CUSHION.height * fade;
      if (hc > 0 && hNow < hc) {
        const push = Math.min(1.5, (hc - hNow) / CUSHION.height);
        // Both grow with the square of the speed (25 m/s = the nominal values), so a slow jumper cannot hover.
        const v = Math.hypot(this.vx, this.vy) || 1, k = push * (v / 25) ** 2;
        fy += k * CUSHION.lift;
        fx -= k * CUSHION.drag * (this.vx / v); fy -= k * CUSHION.drag * (this.vy / v);
      }
      this.vx += fx * dt;
      this.vy += fy * dt;
      this.x += this.vx * dt; this.y += this.vy * dt;
      const ground = profileY(pts, this.x);
      // (Stages 3-9 let a grazing touch on the knoll skim on; the cushion replaced it in stage 10, as the skim
      // made a weak jump with tail wind fly further than one without.)
      if (this.x > 0.5 && this.y <= ground) this._land(ground);
      else if (this.x > pts[pts.length - 1].x) this._land(ground);
    } else if (this.phase === 'landed') {
      const th = slopeAt(pts, this.x);
      this.v = Math.max(0, this.v + (G * Math.sin(th) - 0.35 * G * Math.cos(th) - 0.004 * this.v * this.v) * dt);
      this.x += this.v * Math.cos(th) * dt;
      this.y = profileY(pts, this.x);
      if (this.v < 2 || this.x > pts[pts.length - 1].x - 5) this.phase = 'done';
    }
    this.v = this.phase === 'flight' ? Math.hypot(this.vx, this.vy) : this.v;
    // Replay track: x, y, t, vx, vy, posture, phase, every 1/25 s (used to show computer jumps).
    if (this.trail.length === 0 || this.t - this.trail[this.trail.length - 1][2] >= 0.039) this.trail.push([this.x, this.y, this.t, this.vx, this.vy, this.posture, this.phase]);
  }

  _land(ground) {
    const slope = slopeAt(this.pts, this.x);
    const path = Math.atan2(-this.vy, this.vx);
    const impact = path - slope; // angle between flight path and the snow
    const dist = Math.floor(distanceAt(this.pts, this.x) * 2) / 2;
    const flightTime = this.t - this.flightT0;
    const telemark = this.telemarkAt !== null && this.t - this.telemarkAt <= TELEMARK_WINDOW;
    // Without a telemark, landing past the hill size (about K x 1.15, flying hills x 1.2) ends in a fall.
    const hs = this.hill.k * (this.hill.k >= 185 ? 1.2 : 1.15);
    const fall = impact > 0.45 || (this.telemarkAt === null && dist > hs);
    this.y = ground;
    this.v = Math.hypot(this.vx, this.vy) * Math.cos(Math.max(0, impact));
    this.result = {
      distance: dist,
      telemark: telemark && !fall,
      fall,
      edgeSpeed: this.edgeSpeed,
      takeoff: this.takeoff ? Math.round(this.takeoff.quality * 100) : 0,
      flightTime,
      posture: flightTime > 0 ? Math.round(((this.qSum || 0) / flightTime) * 100) : 0,
      impactDeg: (impact * 180) / Math.PI,
    };
    this.phase = 'landed';
    this.landT = this.t;
  }
}

// Points as the judges' rule of thumb: 60 for K, ±1.8 per metre (2.0 for K90, 1.2 for ski-flying K185),
// plus style 3 x 20 at most; telemark and falls change style.
export function score(hill, r) {
  const perM = hill.k >= 185 ? 1.2 : hill.k <= 90 ? 2 : 1.8;
  const distPts = Math.max(0, 60 + (r.distance - hill.k) * perM);
  const style = r.fall ? 3 * 10 : r.telemark ? 3 * 18.5 : 3 * 16.5;
  return { distPts: Math.round(distPts * 10) / 10, style, total: Math.round((distPts + style) * 10) / 10 };
}
