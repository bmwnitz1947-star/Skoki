// Game sounds from the player's packfile.pak (SOUND/GAME/*.WAV, plain PCM), played with Web Audio.
// The file names are German; which one is which is our reading of the names, checked by ear.
export const SFX = {
  inrun: 'SOUND/GAME/ANFAHRT.WAV', // skis on the in-run track
  takeoff: 'SOUND/GAME/ABSPRUNG.WAV',
  wind: 'SOUND/GAME/WINDBG01.WAV', // air in flight (looped)
  land: 'SOUND/GAME/LANDUNG.WAV',
  fall: 'SOUND/GAME/STURZ.WAV',
  crowd: 'SOUND/GAME/A_NORM01.WAV', // crowd murmur (looped, quiet)
  cheer: 'SOUND/GAME/A_JUBEL01.WAV', // a long jump
  bravo: 'SOUND/GAME/A_BRAVO01.WAV',
  oh: 'SOUND/GAME/A_OH01.WAV', // a fall
  aw: 'SOUND/GAME/A_AW01.WAV', // a short jump
  bells: 'SOUND/GAME/GLOCKEN.WAV', // cow bells
  hello: 'SOUND/MENU/MALYSZ.WAV', // 4 s voice from the menu, played once at the first touch / key
  ceremony: 'SOUND/GAME/EHRUNG.WAV', // "Ehrung" = the award ceremony (8 s fanfare)
};

export class Sound {
  constructor(pak) {
    this.pak = pak;
    this.ctx = null;
    this.buffers = new Map();
    this.loops = new Map();
    this.shots = new Set();
    this.enabled = true;
  }

  // Browsers start audio only after a user gesture; call from a key or click handler.
  unlock() {
    if (!this.ctx) {
      const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.connect(this.ctx.destination);
      this.master.gain.value = this.enabled ? 1 : 0;
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  setEnabled(on) {
    this.enabled = on;
    if (this.master) this.master.gain.value = on ? 1 : 0;
  }

  async buffer(name) {
    const file = SFX[name] || name;
    if (this.buffers.has(file)) return this.buffers.get(file);
    const p = (async () => {
      if (!this.ctx || !this.pak.has(file)) return null;
      const bytes = await this.pak.get(file);
      return this.ctx.decodeAudioData(bytes.slice().buffer);
    })().catch(() => null);
    this.buffers.set(file, p);
    return p;
  }

  async play(name, { volume = 1, rate = 1 } = {}) {
    if (!this.ctx || !this.enabled) return;
    const buf = await this.buffer(name);
    if (!buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const g = this.ctx.createGain();
    g.gain.value = volume;
    src.connect(g).connect(this.master);
    this.shots.add(src);
    src.onended = () => this.shots.delete(src);
    src.start();
    return buf.duration;
  }

  async loop(name, volume = 1) {
    if (!this.ctx) return;
    const cur = this.loops.get(name);
    if (cur) { cur.gain.gain.value = volume; return; }
    const entry = { gain: this.ctx.createGain(), src: null };
    this.loops.set(name, entry);
    const buf = await this.buffer(name);
    if (!buf || this.loops.get(name) !== entry) return;
    entry.src = this.ctx.createBufferSource();
    entry.src.buffer = buf;
    entry.src.loop = true;
    entry.gain.gain.value = volume;
    entry.src.connect(entry.gain).connect(this.master);
    entry.src.start();
  }

  setLoop(name, volume, rate) {
    const e = this.loops.get(name);
    if (!e) return;
    e.gain.gain.value = volume;
    if (rate && e.src) e.src.playbackRate.value = rate;
  }

  stop(name) {
    const e = this.loops.get(name);
    if (!e) return;
    this.loops.delete(name);
    try { e.src?.stop(); } catch { /* not started */ }
  }

  stopAll() {
    for (const k of [...this.loops.keys()]) this.stop(k);
    for (const s of this.shots) { try { s.stop(); } catch { /* ended */ } }
    this.shots.clear();
  }
}
