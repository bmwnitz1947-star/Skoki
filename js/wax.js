// Ski waxes and the weather they are chosen for.
// The wax table is copied from ski2002.exe (32 records of 32 bytes at file offset 0x96450, names at 0x96850..):
// [name, a, b, snow, temperature °C, moisture, quality, colour RGB]. Decoded:
//   snow: 0 all, 1 powder, 5 coarse (the exe's name list at 0x96414 has these slots);
//   moisture: 0 universal, 1 dry, 2 medium, 3 wet (list at 0x9642c / Polish at 0x963f0);
//   quality: 0 normal, 1 improved, 2 good, 3 very good, 4 perfect (list at 0x9643c / Polish at 0x96400);
//   colour: the tube colour of GFX/MENU/SHOPGRAPHIC/WAX_<index + 1>.PIC.
// a (0..2890) is most likely the shop price; b (100..350) falls as the quality rises — we read it as the
// temperature tolerance in 1/100 °C. Both readings are guesses. How the game turns this into speed is not
// known; the model below is ours.
const RAW = [
  ['Slickline Base', 0, 0, 0, -5, 0, 0, 0xff772d],
  ['Slickline Powder', 1000, 350, 1, -5, 3, 0, 0x353da6],
  ['Slickline Coarse', 1000, 350, 5, -3, 2, 0, 0x8b8867],
  ['Rotex alpha', 1300, 250, 1, -2, 2, 1, 0x4da635],
  ['Rotex beta', 1400, 250, 1, -7, 2, 1, 0x678b82],
  ['Rotex gama', 1400, 250, 1, -12, 1, 1, 0xa64435],
  ['Rotex delta', 1600, 250, 1, -20, 1, 1, 0x6c70a7],
  ['Rotex ultra', 2100, 250, 1, -15, 2, 1, 0x35a69f],
  ['Hydroglide alpha', 1300, 250, 1, 0, 3, 1, 0xaf7d9e],
  ['Hydroglide beta', 1400, 250, 1, -4, 3, 1, 0xa13fa6],
  ['Hydroglide gamma', 1600, 250, 1, -15, 3, 1, 0xa886ab],
  ['Hydroglide G alpha', 1300, 250, 5, 5, 3, 1, 0xa68a35],
  ['Hydroglide G beta', 1400, 250, 5, -1, 3, 1, 0x93a078],
  ['Hydroglide G gamma', 1400, 250, 5, -10, 3, 1, 0x5335a6],
  ['Hydroglide supra', 1990, 200, 5, 0, 3, 2, 0x78a09d],
  ['Oxyran A', 1200, 200, 5, 6, 2, 1, 0x357ca6],
  ['Oxyran B', 1200, 200, 5, 2, 2, 1, 0x8c78a0],
  ['Oxyran C', 1300, 200, 5, -4, 1, 1, 0xa67835],
  ['Oxyran D', 1300, 200, 5, -10, 1, 1, 0xa08278],
  ['HighOxyran WET', 1800, 200, 5, -7, 3, 2, 0x84a635],
  ['HighOxyran DRY', 1800, 200, 5, 5, 1, 2, 0xa76d8a],
  ['Quotitanspeed 1', 1950, 150, 1, -5, 1, 3, 0xa6357c],
  ['Quotitanspeed 2', 2120, 150, 1, -19, 1, 3, 0x607d1b],
  ['Quotitanspeed 2+', 2220, 150, 1, -19, 2, 3, 0x8e667e],
  ['Hydrocarborat-System A', 1490, 120, 1, -5, 3, 3, 0x79715b],
  ['Hydrocarborat-System A-', 1590, 120, 1, -15, 3, 4, 0x85968b],
  ['Hydrocarborat-System B', 1490, 120, 5, 2, 3, 3, 0x6c3c64],
  ['Hydrocarborat-System B-', 1590, 120, 5, -9, 3, 4, 0xa57b46],
  ['Tetroxyd-Complex ultra', 1690, 100, 5, 3, 2, 4, 0x78506a],
  ['Tetroxyd-Complex supra', 1490, 100, 5, -7, 2, 3, 0xa88184],
  ['Hybrid Max', 2890, 150, 1, -12, 0, 4, 0xa398a4],
  ['Hybrid Tech', 2690, 150, 5, -4, 1, 4, 0x4833ca],
];

export const WAXES = RAW.map(([name, price, tol, snow, temp, moisture, quality, color], index) => ({
  index, name, price, tol: tol / 100, snow, temp, moisture, quality, color: `#${color.toString(16).padStart(6, '0')}`,
}));

export const SNOW = { 0: 'na każdy śnieg', 1: 'puch', 5: 'gruboziarnisty' };
export const MOISTURE = ['uniwersalny', 'suchy', 'średni', 'wilgotny'];
export const QUALITY = ['normalny', 'ulepszony', 'dobry', 'bardzo dobry', 'idealny'];

export const waxPicture = (w) => `GFX/MENU/SHOPGRAPHIC/WAX_${String(w.index + 1).padStart(2, '0')}.PIC`;

// Weather of one competition (our model; the exe only shows that it tracks air and snow temperature and
// moisture and powder/coarse snow). rnd: () => 0..1.
export function makeWeather(rnd = Math.random) {
  const air = Math.round(-14 + rnd() * 17); // -14..+3 °C
  const snowT = Math.min(0, air - Math.round(rnd() * 4)); // the snow is a little colder than the air, never above 0
  const humidity = Math.round(40 + rnd() * 55); // %
  const snow = snowT > -4 || rnd() < 0.25 ? 5 : 1; // old, warm snow turns coarse
  const moisture = snowT > -3 || humidity > 85 ? 3 : snowT < -10 && humidity < 65 ? 1 : 2;
  const falling = humidity > 75 && air <= 1 && rnd() < 0.7;
  return { air, snowT, humidity, snow, moisture, falling };
}

export const weatherText = (w) =>
  `${w.air} °C, śnieg ${w.snowT} °C, ${SNOW[w.snow]}, ${MOISTURE[w.moisture]}, wilgotność ${w.humidity}%${w.falling ? ', pada śnieg' : ''}`;

// How well a wax suits the weather: 0..1 per factor, multiplied.
export function waxMatch(w, weather) {
  const snow = w.snow === 0 ? 0.8 : w.snow === weather.snow ? 1 : 0.45;
  const off = Math.abs(w.temp - weather.snowT);
  const tol = w.tol || 3.5; // Slickline Base has none: it works everywhere, equally plainly
  const temp = Math.max(0.2, 1 - Math.max(0, off - tol) / 8);
  const d = Math.abs(w.moisture - weather.moisture);
  const moist = w.moisture === 0 ? 0.8 : d === 0 ? 1 : d === 1 ? 0.75 : 0.5;
  return snow * temp * moist;
}

// Extra speed at the table edge, m/s (+-0.25 m/s = +-0.9 km/h, about +-4 m on a K120 hill). A perfect wax that fits gives the most;
// the plain base wax is about neutral; a wrong wax costs speed.
export function waxGlide(w, weather) {
  const m = waxMatch(w, weather);
  return Math.round((-0.25 + 0.5 * m * (0.5 + 0.5 * w.quality / 4)) * 100) / 100;
}

// The best wax for the weather (used by the strongest computer jumpers and as the hint).
export function bestWax(weather) {
  return WAXES.reduce((a, b) => (waxGlide(b, weather) > waxGlide(a, weather) ? b : a));
}
