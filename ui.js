// Menu and battle text: data tables (.dat) and mech files (.mek). Used by baldr.js.
const path = require('path');
const { readPac, sjis } = require('./pac.js');
const JP = /[^\x00-\x7f]/;

// Which table columns are display text. Deliberately NOT listed, because the game uses them to find files or settings:
//   helpmenu.dat 0 (Help<name>.png), tutorial.dat 1 (Tutorial<name>.png), fei.dat 0 (<name>.png), bgm.dat 0 (music files),
//   ngword*.dat (word filter), system.dat 23 and 156 (window title and font name).
const GROUPS = {
  _ui_labels: { cells: [['plugin.dat', 5], ['system.dat', 649]] },
  _ui_help: { cells: [['button.dat', 6], ['buttonex.dat', 11], ['plugin.dat', 6], ['tutorial.dat', 2], ['system.dat', 650], ['system.dat', 651], ['system.dat', 652]] },
  _ui_system: { cells: [['system.dat', 10], ['system.dat', 20], ['system.dat', 21]] },
  _ui_chapters: { cells: [['chapter.dat', 6], ['chapter.dat', 7], ['chapter.dat', 8, 9], ['event.dat', 1]] },
  _ui_chart: { cells: [['scenariochart.dat', 5]] },
  _ui_music: { cells: [['bgm.dat', 1]] },
  _ui_navigator: { cells: [['mascotmessage.dat', 0]] },
  _ui_companions: { cells: [['feimessage.dat', 7], ['fei.dat', 27], ['fei.dat', 26]] },
  _ui_mechs: { mek: 'info' },
  _ui_weapons: { mek: 'weapon' },
};

// ---------- file formats ----------
function parseTable(b) {
  const nc = b.readUInt32LE(0), types = []; for (let i = 0; i < nc; i++) types.push(b.readUInt32LE(4 + 4 * i));
  let p = 4 + 4 * nc; const cells = [];
  for (let c = 0; p < b.length; c = (c + 1) % nc) if (types[c] === 1) { const z = b.indexOf(0, p); cells.push(b.subarray(p, z)); p = z + 1; } else { cells.push(b.subarray(p, p + 4)); p += 4; }
  return { head: b.subarray(0, 4 + 4 * nc), types, cells };
}
const buildTable = t => Buffer.concat([t.head, ...t.cells.flatMap((c, i) => t.types[i % t.types.length] === 1 ? [c, Buffer.from([0])] : [c])]);
// .mek: six section offsets, then sections. Section 0 starts with mech name, English, pilot, English, description.
// Section 2: count, then per weapon: u32, name, key, description, 104 bytes, u32 n, n * 28 bytes. An empty slot is just a zero u32.
function parseMek(b) {
  const off = [0, 1, 2, 3, 4, 5].map(i => b.readUInt32LE(4 * i)), parts = [], text = []; let last = 24, p = off[0];
  const str = type => { const z = b.indexOf(0, p); if (type) { parts.push(b.subarray(last, p)); text.push({ type, at: p, raw: b.subarray(p, z) }); last = z; } const s = sjis.decode(b.subarray(p, z)); p = z + 1; return s; };
  str('info'); const mech = str(); str('info'); const pilot = str(); str('info');
  p = off[2]; const n = b.readUInt32LE(p); p += 4;
  for (let i = 0; i < n; i++) { const filled = b.readUInt32LE(p); p += 4; if (!filled) continue; str('weapon'); str(); str(); p += 104; p += 4 + 28 * b.readUInt32LE(p); }
  if (p !== off[3]) throw Error('unexpected weapon data'); parts.push(b.subarray(last));
  return { off, parts, text, notes: [mech, pilot, ''] };
}
function buildMek(m) {
  const head = Buffer.alloc(24); m.off.forEach((o, i) => head.writeUInt32LE(o + m.text.reduce((n, t) => t.at < o ? n + (t.out || t.raw).length - t.raw.length : n, 0), 4 * i));
  return Buffer.concat([head, ...m.parts.flatMap((x, i) => m.text[i] ? [x, m.text[i].out || m.text[i].raw] : [x])]);
}

// ---------- collect ----------
function load(game) {
  const pacs = ['Update.pac', 'Config.pac', 'Dat.pac'].map(f => readPac(path.join(game, f))), tables = new Map(), meks = new Map();
  const wanted = new Set(Object.values(GROUPS).flatMap(g => (g.cells || []).map(c => c[0]))); wanted.add('char.dat'); LOOKUPS.forEach(c => wanted.add(c[0]));
  for (const n of wanted) { const f = pacs[0].get(n) || pacs[1].get(n), t = parseTable(f.data); if (!buildTable(t).equals(f.data)) throw Error(n + ' did not rebuild identically'); tables.set(n, { ...f, t }); }
  for (const p of [pacs[0], pacs[2]]) for (const e of p.entries) {
    const k = e.name.toLowerCase(); if (!k.endsWith('.mek') || meks.has(k)) continue;
    const f = p.get(e.name), m = parseMek(f.data); if (!buildMek(m).equals(f.data)) throw Error(k + ' did not rebuild identically'); meks.set(k, { ...f, m });
  }
  pacs.forEach(p => p.close()); return { tables, meks };
}
const show = raw => raw.replace(/@n|\n/g, '{n}');
// Every place a group's text occurs: { jp, note, where, col, set(buffer) }
// Key names must stay Japanese: system.dat 235-240 name the shortcut keys and the game finds them in key.dat at start-up.
// If one is missing there, the game crashes before the title screen.
const LOOKUPS = [['key.dat', 0], ['system.dat', 238]];
// Unchanged columns that share words with translated text by coincidence (own names, not references).
const SAME_WORDS = new Set(['tutorial.dat 1', 'char.dat 0']);
// Throws when a translated text is still used, whole, in a column that was not translated.
function checkLookups(data) {
  const was = new Map(), now = [];
  for (const [n, f] of data.tables) { const nc = f.t.types.length, old = parseTable(f.data).cells; f.t.cells.forEach((c, i) => { const id = n + ' ' + i % nc, raw = sjis.decode(old[i]); if (!c.equals(old[i])) was.set(raw, id); else if (JP.test(raw)) now.push([raw, id]); }); }
  const bad = now.filter(([raw, id]) => was.has(raw) && !SAME_WORDS.has(id) && was.get(raw) !== id);
  if (bad.length) throw Error('translated text is still looked up by its Japanese name: ' + bad.slice(0, 8).map(([raw, id]) => `${raw} (${was.get(raw)}, used in ${id})`).join('; '));
}
function* places(data, g) {
  for (const [file, col, noteCol] of g.cells || []) {
    const f = data.tables.get(file), nc = f.t.types.length;
    for (let i = col; i < f.t.cells.length; i += nc) { const raw = sjis.decode(f.t.cells[i]); if (JP.test(raw)) yield { raw, jp: show(raw), where: file.replace('.dat', ''), col: file + col, note: noteCol ? sjis.decode(f.t.cells[i - col + noteCol]) : '', set: b => { f.t.cells[i] = b; f.changed = true; } }; }
  }
  if (g.mek) for (const [k, f] of data.meks) { let n = 0; for (const x of f.m.text) { if (x.type !== g.mek) continue; const i = n++, raw = sjis.decode(x.raw); if (JP.test(raw)) yield { raw, jp: show(raw), where: k.replace('.mek', '') + (g.mek === 'info' ? [' mech', ' pilot', ' description'][i] : ''), col: g.mek + (g.mek === 'info' ? i : ''), note: g.mek === 'info' ? f.m.notes[i] : '', set: b => { x.out = b; f.changed = true; } }; } }
}
// One row per distinct text; [Where, Japanese, English, Notes]
function rows(data, g) { const r = new Map(); for (const p of places(data, g)) if (!r.has(p.jp)) r.set(p.jp, [p.where, p.jp, '', p.note && !JP.test(p.note) ? 'Official: ' + p.note : '']); return [...r.values()]; }

// ---------- apply ----------
function apply(data, name, en, { tidy, encode, width, say }) {
  const g = GROUPS[name], all = [...places(data, g)], known = new Set(all.map(p => p.jp)), fixed = new Set([...places(data, { cells: LOOKUPS })].map(p => p.jp)), used = new Set(), skipped = new Set(), limit = {};
  const size = s => { const l = s.split('{n}'); return { lines: l.length, total: width(l.join('')) }; };
  for (const p of all) { const s = size(p.jp), m = limit[p.col] ||= { lines: 0, total: 0 }; m.lines = Math.max(m.lines, s.lines); m.total = Math.max(m.total, s.total); }
  for (const jp of en.keys()) if (!known.has(jp) && !(name === '_ui_labels' && fixed.has(jp))) say('bad', `${name}.csv "${jp.slice(0, 20)}"`, 'the Japanese column was changed or the file encoding is damaged');
  for (const p of all) {
    if (!en.has(p.jp) || skipped.has(p.jp)) continue; const at = `${name}.csv "${p.jp.slice(0, 20)}"`;
    try {
      const t = tidy(en.get(p.jp).trim()).replace(/\r?\n/g, '{n}'), rest = t.replace(/\{n\}/g, '');
      if (/[{}]/.test(rest)) throw Error('only {n} can be used here'); if (/@/.test(rest)) throw Error('"@" is reserved by the game');
      if (/%/.test(rest) && name === '_ui_system' && !/%/.test(p.raw)) throw Error('"%" cannot be used here');
      const nl = Buffer.from(name === '_ui_system' ? '\n' : '@n');
      p.set(Buffer.concat(t.split('{n}').flatMap((l, i) => i ? [nl, encode(l)] : [encode(l)])));
      const s = size(t), m = limit[p.col];
      if (!used.has(p.jp) && (s.total > m.total || s.lines > m.lines)) say('warn', at, `longer than any original text here (${s.total} characters, ${s.lines} lines; longest original ${m.total}, ${m.lines}). Check it in the game`);
      used.add(p.jp);
    } catch (e) { skipped.add(p.jp); say('bad', at, e.message); }
  }
  return { done: used.size, total: known.size };
}
function changed(data) {
  return [...[...data.tables.values()].filter(f => f.changed).map(f => ({ raw: f.raw, data: buildTable(f.t) })), ...[...data.meks.values()].filter(f => f.changed).map(f => ({ raw: f.raw, data: buildMek(f.m) }))];
}

module.exports = { GROUPS, LOOKUPS, checkLookups, load, rows, apply, changed, places, parseTable, buildTable, parseMek, buildMek };
