// World Cup season: the calendar is DATA/RAMPS.TXT from the player's pak ("1;Kuopio" ... "16;Hollmenkollen"),
// World Cup points for the top 30 of each competition, overall standings, saved in the browser.
import { HILLS } from './hills.js';

// FIS World Cup points for places 1..30.
export const WC_POINTS = [100, 80, 60, 50, 45, 40, 36, 32, 29, 26, 24, 22, 20, 18, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1];

const norm = (s) => s.normalize('NFD').replace(/[^A-Za-z]/g, '').toUpperCase();
// Names in RAMPS.TXT are city names (one spelled "Hollmenkollen" for the Holmenkollen hill in Oslo).
const ALIASES = { HOLLMENKOLLEN: 'OSLO', HOLMENKOLLEN: 'OSLO', GARMISCHPARTENKIRCHEN: 'GARMISCH' };

export function parseCalendar(bytes) {
  const text = typeof bytes === 'string' ? bytes : new TextDecoder('windows-1252').decode(bytes);
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    const [n, name] = line.split(';');
    if (!name || !/^\d+$/.test(n.trim())) continue;
    const key = norm(name);
    const stem = ALIASES[key] || HILLS.find((h) => norm(h.stem) === key || norm(h.city) === key)?.stem;
    if (stem) out.push({ round: +n, name: name.trim(), stem });
  }
  return out.sort((a, b) => a.round - b.round);
}

export function newSeason(calendar, seed = Date.now()) {
  return { version: 1, seed, calendar, done: [], points: {}, names: {} };
}

// Add one finished competition: standings as [{ who: {id, name, country}, total }], best first.
export function addResult(season, stem, standings) {
  const top = standings.slice(0, 30).map((s, i) => ({ id: s.who.id, name: s.who.name, country: s.who.country, total: s.total, wc: WC_POINTS[i] }));
  season.done.push({ stem, top });
  for (const r of top) {
    season.points[r.id] = (season.points[r.id] || 0) + r.wc;
    season.names[r.id] = { name: r.name, country: r.country };
  }
  return season;
}

export function nextRound(season) {
  return season.calendar[season.done.length] || null;
}

export function overall(season) {
  return Object.entries(season.points)
    .map(([id, pts]) => ({ id: +id, pts, ...season.names[id], wins: season.done.filter((d) => d.top[0]?.id === +id).length }))
    .sort((a, b) => b.pts - a.pts || b.wins - a.wins);
}

// Per-viewer save in localStorage (may be unavailable: private mode, blocked storage).
const KEY = 'skoki2002.worldcup';
export function saveSeason(season) {
  try { localStorage.setItem(KEY, JSON.stringify(season)); return true; } catch { return false; }
}
export function loadSeason() {
  try { const s = JSON.parse(localStorage.getItem(KEY) || 'null'); return s?.version === 1 ? s : null; } catch { return null; }
}
export function clearSeason() {
  try { localStorage.removeItem(KEY); } catch { /* nothing saved */ }
}
