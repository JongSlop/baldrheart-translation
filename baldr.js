// BALDR HEART script translation tool. Needs only Node.js.
//   node baldr.js export [game dir]   write translation\*.csv and images\ (never overwrites existing files)
//   node baldr.js build  [game dir]   write output\Update2.pac and output\report.txt
// The game folder is only ever read.
const fs = require('fs'), path = require('path');
const { readPac, writePac, parseScript, buildScript, sjis } = require('./pac.js');
const ui = require('./ui.js'), images = require('./images.js');
const DIR = path.join(__dirname, 'translation'), OUT = path.join(__dirname, 'output');

// ---------- limits measured in game ----------
const COLS = 65, LINES = 3;       // message window: 66 half-width columns, one kept spare
const RADIO_COLS = 56;            // widest original line of battle radio text
const FONT = 22;                  // message font size; @fNN lines scale from it
const FULL_OPEN = '「『《（〔【';   // the engine indents wrapped lines after these by 2 columns
const HALF_OPEN = '"(\'[';        // for these the tool adds 1 space itself

// ---------- text helpers ----------
const SJIS = new Map();
for (let h = 0x81; h <= 0xfc; h++) if (h < 0xa0 || h > 0xdf) for (let l = 0x40; l <= 0xfc; l++) {
  if (l === 0x7f) continue; const b = Buffer.from([h, l]), c = sjis.decode(b); if (c.length === 1 && c !== '\ufffd' && !SJIS.has(c)) SJIS.set(c, b);
}
for (let k = 0xa1; k <= 0xdf; k++) SJIS.set(sjis.decode(Buffer.from([k])), Buffer.from([k]));
const encode = s => Buffer.concat([...s].map(c => { const n = c.codePointAt(0); if (n >= 0x20 && n < 0x7f) return Buffer.from([n]); const b = SJIS.get(c); if (!b) throw Error(`character "${c}" does not exist in the game's encoding`); return b; }));
const width = s => [...s].reduce((n, c) => n + (c.charCodeAt(0) < 0x80 || (c >= '\uff61' && c <= '\uff9f') ? 1 : 2), 0);
const SWAP = { '“': '"', '”': '"', '‘': "'", '’': "'", '…': '...', '—': '--', '–': '-', '\u00a0': ' ' };
const tidy = s => s.replace(/[“”‘’…—–\u00a0]/g, c => SWAP[c]).replace(/[\u00c0-\u024f]/g, c => c.normalize('NFD').replace(/[\u0300-\u036f]/g, ''));

// ---------- control codes ----------
const CODE = /@r([^@]*)@([^@]*)@|@v[0-9A-Za-z_]*|@h[0-9A-Za-z_]*|@[tsw]\d{4}|@o\d{3}|@[mf]\d{2}|@g－|@[nkedpb]|[^@]/gu;
function parse(s) {
  const a = []; let n = 0;
  for (const m of s.matchAll(CODE)) { n += m[0].length; a.push(m[0][0] !== '@' ? { text: m[0] } : m[0][1] === 'r' ? { base: m[1], ruby: m[2] } : m[0] === '@g－' ? { text: '―' } : { code: m[0] }); }
  if (n !== s.length) throw Error('unknown control code in: ' + s);
  return a;
}
// Splits a line into hidden leading/trailing codes and the readable text shown to the translator.
function view(raw) {
  const a = parse(raw); let i = 0, j = a.length; while (i < j && a[i].code) i++; while (j > i && a[j - 1].code) j--;
  const mid = [], lead = a.slice(0, i).map(x => x.code), trail = a.slice(j).map(x => x.code);
  const show = a.slice(i, j).map(x => x.code === '@n' ? '' : x.code ? `{${mid.push(x.code)}}` : x.ruby !== undefined ? `{${x.base}|${x.ruby}}` : x.text).join('');
  let col = 0, max = 0, lines = 1; for (const x of a) if (x.code === '@n') { lines++; col = 0; } else if (!x.code) max = Math.max(max, col += width(x.base ?? x.text));
  return { lead, mid, trail, show, max, lines, col };
}

const ALNUM = /^[0-9A-Za-z_]$/;
// Turns an English cell into a game string. st is the page state shared with appended text.
function compile(en, v, st, { max, lines, append }) {
  // {blank} hides a text, such as a small reading above a word that is no longer there. It becomes one wide space.
  if (en.trim() === '{blank}') return { text: [...v.lead, '\u3000', ...v.mid, ...v.trail].join(''), st: st || { col: 0, line: 1, hang: 0, own: true, last: '' }, warn: [] };
  const warn = [], items = [], used = new Set(); let pre = [];
  const push = x => { items.push({ ...x, pre }); pre = []; };
  for (const m of tidy(en).trim().matchAll(/\{(\d+)\}|\{n\}|\{([^{}|]+)\|([^{}|]+)\}|\r?\n|[\s\S]/gu)) {
    if (m[1]) { const c = v.mid[m[1] - 1]; if (!c || used.has(m[1])) throw Error(`${m[0]} is ${c ? 'used twice' : 'not in the Japanese line'}`); used.add(m[1]); pre.push(c); }
    else if (m[2]) { if (/@/.test(m[0])) throw Error('"@" is reserved by the game'); push({ raw: `@r${m[2]}@${m[3]}@`, w: width(m[2]) }); }
    else if (m[0] === '{n}' || m[0].endsWith('\n')) push({ br: true });
    else if ('{}@'.includes(m[0])) throw Error(`"${m[0]}" cannot be used here`);
    else push({ raw: m[0], w: width(m[0]), sp: m[0] === ' ', an: ALNUM.test(m[0]) });
  }
  const missing = v.mid.filter((c, i) => !used.has(String(i + 1))); if (missing.length) { warn.push('missing ' + v.mid.map((c, i) => used.has(String(i + 1)) ? '' : `{${i + 1}}`).join('') + ', moved to the end'); pre.push(...missing); }
  push({ end: true });
  // Fixed codes stay in front; the rest are timed effects that may follow the first word.
  const fixed = v.lead.filter(c => /^@[ndbpmfk e]/.test(c)), movable = v.lead.filter(c => !fixed.includes(c));
  items[0].pre = [...movable, ...items[0].pre];
  // A code with an argument swallows letters and digits that follow it, so never leave it directly before one.
  for (let i = 0; i < items.length; i++) {
    if (!items[i].pre.length || !items[i].an) continue; let j = i;
    if (i && items[i - 1].sp) while (j && items[j - 1].sp) j--; else while (items[j].an) j++;
    const c = items[i].pre; items[i].pre = []; items[j].pre = j < i ? [...items[j].pre, ...c] : [...c, ...items[j].pre];
  }
  const first = items[0].raw || '';
  if (!append || !st) st = { col: 0, line: 1, hang: FULL_OPEN.includes(first) ? 2 : HALF_OPEN.includes(first) ? 1 : 0, own: !FULL_OPEN.includes(first), last: '' };
  if (!first) st.hang = 0;
  const run = keepBreak => {
    const s = { ...st }; let out = fixed.filter(c => keepBreak || c !== '@n').join('');
    const nl = () => { out += '@n' + (s.own ? ' '.repeat(s.hang) : ''); s.line++; s.col = s.hang; s.fresh = true; };
    if (keepBreak) for (const c of fixed) if (c === '@n') { s.line++; s.col = append ? s.hang : 0; if (append && s.own) out += ' '.repeat(s.hang); }
    if (/[0-9]$/.test(out) && items[0].an) { out += ' '; s.col++; }
    if (append && s.col > s.hang && /[!-~]$/.test(s.last) && !/-$/.test(s.last) && !/^[.,!?'")\]\s-]/.test(first || ' ')) { if (s.col + 1 + (items[0].w || 0) <= max) { out += ' '; s.col++; } }
    s.fresh = s.col <= s.hang;
    for (let i = 0; i < items.length;) {
      let j = i, sw = 0; while (items[j].sp) sw += items[j++].w; let k = j, ww = 0; while (!items[k].sp && !items[k].br && !items[k].end) ww += items[k++].w;
      const codes = (a, b) => items.slice(a, b).map(x => x.pre.join('')).join('');
      if (k > j && s.col + sw + ww > max && !s.fresh) { out += codes(i, j); nl(); } else if (k > j) { out += items.slice(i, j).map(x => x.pre.join('') + x.raw).join(''); s.col += sw; } else out += codes(i, j);
      for (; j < k; j++) { if (s.col + items[j].w > max) nl(); out += items[j].pre.join('') + items[j].raw; s.col += items[j].w; s.last = items[j].raw; s.fresh = false; }
      out += items[k].pre.length && !items[k].sp ? items[k].pre.join('') : ''; if (items[k].end) break; if (items[k].br) { nl(); k++; } i = k;
    }
    return { s, out: out + v.trail.join('') };
  };
  let r = run(true); if (r.s.line > lines && fixed.includes('@n')) r = run(false);
  if (r.s.line > lines) throw Error(`too long: needs ${r.s.line} lines of ${max} characters, only ${lines} fit` + (append ? ' (shared with the line before it)' : ''));
  for (const c of v.trail) if (c === '@n') { r.s.line++; r.s.col = r.s.own ? 0 : r.s.hang; }
  return { text: r.out, st: r.s, warn };
}

// ---------- scripts ----------
// Which script calls show text: call id + number of values pushed between the text and the call.
const ROLE = { '8074:0': 'line', '68:0': 'continued', '1ee:1': 'radio', '8074:1': 'name', '1ee:2': 'name', '60:1': 'choice', '13a:10': 'caption', '17e:1': 'caption', '205:0': 'notice', '15:1': 'notice', '23:0': 'notice', '6c:2': 'notice', '1f1:0': 'key' }; // 1f1 takes a tutorial name that also picks an image file, so it must stay Japanese
const JP = /[^\x00-\x7f]/;
function uses(data, strings) {
  let p = 4 + 8 * data.readUInt32LE(0); const n = data.readUInt32LE(p); p += 4; const op = i => data.readUInt32LE(p + 8 * i), arg = i => data.readUInt32LE(p + 8 * i + 4), r = []; let name = '';
  for (let i = 0; i < n - 2; i++) {
    if (op(i) !== 0 || op(i + 1) !== 5 || arg(i + 1) !== 1 || arg(i) >= strings.length) continue;
    let j = i + 2, k = 0; while (j < n && op(j) !== 7) if (op(j++) === 5) k++; if (j >= n) continue;
    const role = ROLE[(arg(j) & 0xffff).toString(16) + ':' + k] || 'other', idx = arg(i);
    if (role === 'name') name = strings[idx]; r.push({ idx, role, speaker: role === 'line' || role === 'radio' || role === 'continued' ? name : '' });
  }
  // Radio calls push the name before the text, like messages, so "name" is always current.
  return r;
}
function loadGame(game) {
  const pacs = ['Update.pac', 'Script.pac', 'Config.pac'].map(f => readPac(path.join(game, f))), seen = new Map();
  for (const p of pacs.slice(0, 2)) for (const e of p.entries) if (/\.bin$/i.test(e.name) && !seen.has(e.name.toLowerCase())) seen.set(e.name.toLowerCase(), { p, name: e.name });
  const scripts = [...seen.values()].filter(x => !/^(system|title)\.bin$/i.test(x.name)).sort((a, b) => a.name < b.name ? -1 : 1).map(({ p, name }) => {
    const { raw, data } = p.get(name), s = parseScript(data), text = s.strings.map(b => sjis.decode(b));
    return { name: name.replace(/\.bin$/i, ''), raw, s, text, uses: uses(data, text) };
  });
  const fc = pacs[0].get('fontcolor.dat') || pacs[2].get('fontcolor.dat'); pacs.forEach(p => p.close());
  return { scripts, fontcolor: fc };
}
function rows(sc) {
  const out = new Map();
  for (const u of sc.uses) { if (['name', 'other', 'key'].includes(u.role) || out.has(u.idx)) continue; const raw = sc.text[u.idx]; if (!JP.test(raw)) continue; const v = view(raw); if (v.show) out.set(u.idx, { ...u, v }); }
  return out;
}

// ---------- CSV ----------
const cell = s => /[",;\t\r\n]|^\s|\s$/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
const writeCsv = (f, r) => fs.writeFileSync(f, '\ufeff' + r.map(x => x.map(c => cell(String(c))).join(',')).join('\r\n') + '\r\n');
function readCsv(f) {
  const buf = fs.readFileSync(f); let t; try { t = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { throw Error(path.basename(f) + ' is not saved as UTF-8'); }
  const d = /^[^\r\n]*?([,;\t])/.exec(t)?.[1] || ',', r = []; let row = [], c = '', q = false;
  for (let i = 0; i < t.length; i++) { const x = t[i]; if (q) { if (x !== '"') c += x; else if (t[i + 1] === '"') { c += '"'; i++; } else q = false; } else if (x === '"' && c === '') q = true; else if (x === d) { row.push(c); c = ''; } else if (x === '\n') { row.push(c.replace(/\r$/, '')); r.push(row); row = []; c = ''; } else c += x; }
  if (q) throw Error(path.basename(f) + ' has an unclosed quote'); if (c || row.length) { row.push(c.replace(/\r$/, '')); r.push(row); }
  return r;
}

// ---------- commands ----------
function doExport(game) {
  const { scripts } = loadGame(game); fs.mkdirSync(DIR, { recursive: true }); let made = 0, kept = 0, total = 0; const names = new Map();
  const save = (f, r) => { if (fs.existsSync(f)) kept++; else { writeCsv(f, r); made++; } };
  for (const sc of scripts) {
    for (const u of sc.uses) if (u.role === 'name' && JP.test(sc.text[u.idx])) names.set(sc.text[u.idx], (names.get(sc.text[u.idx]) || 0) + 1);
    const r = [...rows(sc)].map(([i, x]) => [i, x.role, x.speaker, x.v.show, '', '']); total += r.length;
    if (r.length) save(path.join(DIR, sc.name + '.csv'), [['ID', 'Type', 'Speaker', 'Japanese', 'English', 'Notes'], ...r]);
  }
  save(path.join(DIR, '_names.csv'), [['Japanese', 'Lines', 'English', 'Notes'], ...[...names].sort((a, b) => b[1] - a[1]).map(([n, c]) => [n, c, '', ''])]);
  const data = ui.load(game); let texts = 0;
  for (const [n, g] of Object.entries(ui.GROUPS)) { const r = ui.rows(data, g); texts += r.length; save(path.join(DIR, n + '.csv'), [['Where', 'Japanese', 'English', 'Notes'], ...r]); }
  console.log(`${total} lines, ${texts} interface texts and ${names.size} speaker names. Files written: ${made}, existing files left alone: ${kept}`);
  const im = images.exportImages(game, readCsv);
  console.log(im ? `Images written: ${im.made}, existing images left alone: ${im.kept}` : 'images.csv is missing, so no images were written');
}
function doBuild(game) {
  const { scripts, fontcolor } = loadGame(game), report = [], items = [], count = { done: 0, total: 0, bad: 0, warn: 0 };
  const say = (kind, where, msg) => { count[kind]++; report.push(`${kind === 'bad' ? 'NOT USED' : 'CHECK'}\t${where}\t${msg}`); };
  const names = new Map(), nf = path.join(DIR, '_names.csv');
  if (fs.existsSync(nf)) for (const [jp, , en] of readCsv(nf).slice(1)) if (en?.trim()) try { const t = tidy(en.trim()); if (/[@{}]/.test(t)) throw Error('names cannot contain @ { }'); encode(t); names.set(jp, t); } catch (e) { say('bad', '_names.csv ' + jp, e.message); }
  for (const sc of scripts) {
    const all = rows(sc), f = path.join(DIR, sc.name + '.csv'), en = new Map(), done = new Map(); count.total += all.size;
    if (fs.existsSync(f)) for (const r of readCsv(f).slice(1)) {
      if (!r[4]?.trim()) continue; const id = +r[0], x = all.get(id), at = `${sc.name}.csv ID ${r[0]}`;
      if (!x) say('bad', at, r[1] === 'title' ? 'tutorial titles pick image files, so they must stay Japanese' : 'unknown ID'); else if (r[3] !== x.v.show) say('bad', at, 'the Japanese column was changed or the file encoding is damaged'); else if (en.has(id)) say('bad', at, 'duplicate ID'); else en.set(id, r[4]);
    }
    const page = {};
    for (const u of sc.uses) {
      const raw = sc.text[u.idx], at = `${sc.name}.csv ID ${u.idx}`;
      if (u.role === 'name') { if (names.has(raw)) done.set(u.idx, names.get(raw)); continue; }
      if (u.role === 'other' || u.role === 'key') continue;
      const paged = u.role === 'line' || u.role === 'continued', append = u.role === 'continued', v = view(raw);
      const jpState = () => { const p = append && page.st, o = v.show[0] || ''; page.st = { col: (p && v.lines === 1 ? p.col : 0) + v.col, line: (p ? p.line - 1 : 0) + v.lines, hang: p ? p.hang : 0, own: p ? p.own : !FULL_OPEN.includes(o), last: v.show.slice(-1) }; };
      if (done.has(u.idx)) { if (paged) page.st = done.get(u.idx).st; continue; }
      if (!en.has(u.idx)) { if (paged) jpState(); continue; }
      const size = +(/@f(\d\d)/.exec(raw)?.[1] || FONT), free = v.lead.includes('@d') || !(paged || u.role === 'radio');
      const lim = free ? { max: 9999, lines: u.role === 'line' ? 9 : 1 } : u.role === 'radio' ? { max: RADIO_COLS, lines: LINES } : { max: size === FONT ? COLS : Math.max(v.max, Math.floor(COLS * FONT / size)), lines: LINES };
      try { const c = compile(en.get(u.idx), v, append ? page.st : null, { ...lim, append }); encode(c.text); c.warn.forEach(w => say('warn', at, w)); done.set(u.idx, c); if (paged) page.st = c.st; count.done++; }
      catch (e) { say('bad', at, e.message); en.delete(u.idx); if (paged) jpState(); }
    }
    if (!done.size) continue;
    const clash = sc.uses.find(u => (u.role === 'other' || u.role === 'key') && done.has(u.idx)); if (clash) throw Error(`${sc.name}: string ${clash.idx} is also used as data`);
    const strings = sc.s.strings.map((b, i) => done.has(i) ? encode(done.get(i).text ?? done.get(i)) : b);
    items.push({ raw: sc.raw, data: buildScript({ ...sc.s, strings }) });
  }
  const data = ui.load(game); let uiDone = 0, uiTotal = 0;
  for (const n of Object.keys(ui.GROUPS)) {
    const f = path.join(DIR, n + '.csv'), en = new Map(); if (fs.existsSync(f)) for (const r of readCsv(f).slice(1)) if (r[2]?.trim()) { if (en.has(r[1]) && en.get(r[1]) !== r[2]) say('warn', `${n}.csv "${r[1].slice(0, 20)}"`, 'listed twice with different English'); en.set(r[1], r[2]); }
    const c = ui.apply(data, n, en, { tidy, encode, width, say }); uiDone += c.done; uiTotal += c.total;
  }
  ui.checkLookups(data);
  items.push(...ui.changed(data));
  if (names.size) items.push({ raw: data.tables.get('char.dat').raw, data: renameColours(data.tables.get('char.dat').data, names) });
  if (names.size) items.push({ raw: fontcolor.raw, data: renameColours(fontcolor.data, names) });
  const pics = images.editedImages(game, say); items.push(...pics);
  fs.mkdirSync(OUT, { recursive: true });
  // every row whose Notes start with FLAG, for review by hand
  const flags = fs.readdirSync(DIR).filter(f => /\.csv$/i.test(f)).sort().flatMap(f => readCsv(path.join(DIR, f)).slice(1).filter(r => /^FLAG/i.test(r[r.length - 1] || '')).map(r => r.length > 4 ? [f, 'ID ' + r[0], r[2], r[3], r[4], r[5]] : [f, r[0], '', r[1], r[2], r[3]]));
  writeCsv(path.join(OUT, 'flagged.csv'), [['File', 'Where', 'Speaker', 'Japanese', 'English', 'Notes'], ...flags]);
  fs.writeFileSync(path.join(OUT, 'report.txt'), '\ufeff' + (report.join('\r\n') || 'No problems found.') + '\r\n');
  if (!items.length) { console.log('Nothing usable is translated or edited yet, so no pack was written.'); return; }
  const tmp = path.join(OUT, 'Update2.tmp'); writePac(tmp, items); fs.renameSync(tmp, path.join(OUT, 'Update2.pac'));
  console.log(`Update2.pac: ${count.done} of ${count.total} lines, ${uiDone} of ${uiTotal} interface texts, ${names.size} names, ${pics.length} images. Not used: ${count.bad}, to check: ${count.warn} (see output\\report.txt)`);
}
// fontcolor.dat and char.dat find a character's settings by speaker name, in their first column.
function renameColours(b, names) {
  const nc = b.readUInt32LE(0), parts = [b.subarray(0, 4 + 4 * nc)]; let p = 4 + 4 * nc;
  // A row such as 岩永 also covers the longer speaker name 岩永中将.
  const find = n => names.get(n) ?? (l => l.length === 1 ? l[0][1] : undefined)([...names].filter(([k]) => n.length > 1 && k.startsWith(n)));
  while (p < b.length) for (let i = 0; i < nc; i++) if (b.readUInt32LE(4 + 4 * i) === 1) { const z = b.indexOf(0, p), en = i === 0 && find(sjis.decode(b.subarray(p, z))); parts.push(en ? encode(en) : b.subarray(p, z), Buffer.from([0])); p = z + 1; } else { parts.push(b.subarray(p, p + 4)); p += 4; }
  return Buffer.concat(parts);
}

module.exports = { parse, view, compile, encode, uses, rows, loadGame, readCsv, writeCsv, renameColours, width, DIR, OUT };
if (require.main === module) {
  const [cmd, game = 'C:\\EROGE\\BALDRHEART'] = process.argv.slice(2);
  try { if (cmd === 'export') doExport(game); else if (cmd === 'build') doBuild(game); else console.log('usage: node baldr.js export|build [game dir]'); }
  catch (e) { console.error('Stopped: ' + e.message); process.exit(1); }
}
