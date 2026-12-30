// Exports the listed game images and packs the ones that were edited.
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const { readPac } = require('./pac.js');
const DIR = path.join(__dirname, 'images'), LIST = path.join(__dirname, 'images.csv');
const PACKS = ['Update.pac', 'System.pac'];   // the first one wins, as in the game
const key = s => s.normalize('NFC').toLowerCase();

// ---------- PNG ----------
const SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const PASSES = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];
// Reads any kind of PNG into 8-bit RGBA.
function readPng(b) {
  if (!b.subarray(0, 8).equals(SIG)) throw Error('this is not a PNG file, whatever its name says. Save it again as PNG');
  let o = 8, h, pal, trns, end = false; const idat = [];
  while (o + 12 <= b.length) {
    const n = b.readUInt32BE(o), t = b.toString('latin1', o + 4, o + 8), d = b.subarray(o + 8, o + 8 + n);
    if (o + 12 + n > b.length) break;
    if (zlib.crc32(b.subarray(o + 4, o + 8 + n)) !== b.readUInt32BE(o + 8 + n)) throw Error('the file is damaged');
    if (t === 'IHDR') h = { w: d.readUInt32BE(0), h: d.readUInt32BE(4), depth: d[8], type: d[9], lace: d[12] };
    else if (t === 'PLTE') pal = d; else if (t === 'tRNS') trns = d; else if (t === 'IDAT') idat.push(d); else if (t === 'IEND') { end = true; break; }
    o += 12 + n;
  }
  if (!h || !end || !idat.length) throw Error('the file is incomplete');
  return { ...h, pixels: () => pixels(h, pal, trns, idat) };
}
function pixels({ w, h, depth, type, lace }, pal, trns, idat) {
  const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type], bits = ch * depth, step = Math.max(1, bits >> 3), out = Buffer.alloc(w * h * 4), max = (1 << Math.min(depth, 8)) - 1;
  if (!ch || (type === 3 && !pal)) throw Error('the file is damaged');
  let s; try { s = zlib.inflateSync(Buffer.concat(idat)); } catch { throw Error('the file is damaged'); }
  const clear = trns && (type === 0 || type === 2) ? Array.from({ length: ch }, (_, i) => trns.readUInt16BE(2 * i)) : null;
  let p = 0;
  for (const [x0, y0, dx, dy] of lace ? PASSES : [[0, 0, 1, 1]]) {
    const pw = Math.ceil((w - x0) / dx), ph = Math.ceil((h - y0) / dy); if (pw <= 0 || ph <= 0) continue;
    const len = Math.ceil(pw * bits / 8); let prev = Buffer.alloc(len);
    for (let y = 0; y < ph; y++) {
      const f = s[p++], row = s.subarray(p, p + len); p += len; if (row.length < len || f > 4) throw Error('the file is damaged');
      if (f) for (let i = 0; i < len; i++) {
        const a = i >= step ? row[i - step] : 0, u = prev[i], c = i >= step ? prev[i - step] : 0; let v;
        if (f === 1) v = a; else if (f === 2) v = u; else if (f === 3) v = (a + u) >> 1; else { const e = a + u - c, pa = Math.abs(e - a), pb = Math.abs(e - u), pc = Math.abs(e - c); v = pa <= pb && pa <= pc ? a : pb <= pc ? u : c; }
        row[i] += v;
      }
      prev = row;
      const raw = i => depth === 8 ? row[i] : depth === 16 ? row[2 * i] << 8 | row[2 * i + 1] : (row[(i * depth) >> 3] >> (8 - depth - (i * depth) % 8)) & max;
      const to8 = v => depth === 8 ? v : depth === 16 ? v >> 8 : v * 255 / max;
      for (let x = 0; x < pw; x++) {
        const q = ((y0 + y * dy) * w + x0 + x * dx) * 4, i = x * ch; let r, g, l, al = 255;
        if (type === 3) { const c = raw(i); if (c * 3 + 2 >= pal.length) throw Error('the file is damaged'); r = pal[c * 3]; g = pal[c * 3 + 1]; l = pal[c * 3 + 2]; if (trns && c < trns.length) al = trns[c]; }
        else if (ch < 3) { r = g = l = to8(raw(i)); if (ch === 2) al = to8(raw(i + 1)); }
        else { r = to8(raw(i)); g = to8(raw(i + 1)); l = to8(raw(i + 2)); if (ch === 4) al = to8(raw(i + 3)); }
        if (clear && clear.every((c, k) => c === raw(i + k))) al = 0;
        out[q] = r; out[q + 1] = g; out[q + 2] = l; out[q + 3] = al;
      }
    }
  }
  return out;
}
// Writes the only kinds the game itself uses: 8-bit, not interlaced, RGBA or RGB.
function writePng(w, h, rgba, alpha) {
  const n = alpha ? 4 : 3, raw = Buffer.alloc(h * (1 + w * n));
  for (let y = 0; y < h; y++) {
    const o = y * (1 + w * n); raw[o] = y ? 2 : 0;   // rows are stored as the difference to the row above
    for (let x = 0; x < w; x++) for (let c = 0; c < n; c++) raw[o + 1 + x * n + c] = rgba[(y * w + x) * 4 + c] - (y ? rgba[((y - 1) * w + x) * 4 + c] : 0);
  }
  const chunk = (t, d) => { const b = Buffer.alloc(12 + d.length); b.writeUInt32BE(d.length); b.write(t, 4, 'latin1'); d.copy(b, 8); b.writeUInt32BE(zlib.crc32(b.subarray(4, 8 + d.length)), 8 + d.length); return b; };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = alpha ? 6 : 2;
  return Buffer.concat([SIG, chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}
const sizeError = (a, b) => Error(`the picture is ${a.w}x${a.h} but must stay ${b.w}x${b.h}`);
function convertPng(edited, original) {
  const e = readPng(edited), o = readPng(original); if (e.w !== o.w || e.h !== o.h) throw sizeError(e, o);
  const a = e.pixels(), b = o.pixels(), alpha = o.type === 6; let same = true, clearA = 0, clearB = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (a[i + 3] < 255) clearA++; if (b[i + 3] < 255) clearB++;
    if (same && (a[i + 3] !== b[i + 3] || (b[i + 3] && (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2])))) same = false;
  }
  if (same) return null;
  if (clearB > a.length / 400 && !clearA) throw Error('the transparent background was lost. Save it with transparency');
  if (!alpha && clearA) throw Error('this picture cannot have transparent parts');
  return writePng(e.w, e.h, a, alpha);
}

// ---------- BMP ----------
function readBmp(b) {
  if (b.length < 54 || b.toString('latin1', 0, 2) !== 'BM') throw Error('this is not a BMP file, whatever its name says');
  const w = b.readInt32LE(18), hh = b.readInt32LE(22), bpp = b.readUInt16LE(28), h = Math.abs(hh), off = b.readUInt32LE(10), row = Math.ceil(w * bpp / 32) * 4;
  if (bpp !== 24 && bpp !== 32) throw Error('save it as a 24-bit or 32-bit BMP'); if (off + row * h > b.length) throw Error('the file is incomplete');
  return { w, h, n: bpp / 8, at: (x, y) => off + (hh > 0 ? h - 1 - y : y) * row + x * bpp / 8 };
}
function convertBmp(edited, original) {
  const e = readBmp(edited), o = readBmp(original); if (e.w !== o.w || e.h !== o.h) throw sizeError(e, o);
  const out = Buffer.from(original); let same = true;
  for (let y = 0; y < o.h; y++) for (let x = 0; x < o.w; x++) { const p = e.at(x, y), q = o.at(x, y); for (let c = 0; c < 3; c++) if (out[q + c] !== edited[p + c]) { out[q + c] = edited[p + c]; same = false; } }
  return same ? null : out;
}

// ---------- commands ----------
function open(game) {
  const extra = fs.readdirSync(game).filter(f => /^FeiExtra\d+\.pac$/i.test(f));   // add-on weapon girls, only if installed
  const packs = [...PACKS, ...extra].map(f => readPac(path.join(game, f))), all = new Map();
  for (const p of packs) for (const e of p.entries) if (/\.(png|bmp)$/i.test(e.name) && !all.has(key(e.name))) all.set(key(e.name), { p, name: e.name });
  return { get: n => { const x = all.get(key(n)); return x && { name: x.name, ...x.p.get(x.name) }; }, close: () => packs.forEach(p => p.close()) };
}
const files = d => fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(path.join(d, e.name)) : [path.join(d, e.name)]) : [];

function exportImages(game, readCsv) {
  if (!fs.existsSync(LIST)) return null;
  const have = new Set(files(DIR).map(f => key(path.basename(f)))), g = open(game); let made = 0, kept = 0;
  for (const [, group, name] of readCsv(LIST).slice(1)) {
    if (!name) continue; if (have.has(key(name))) { kept++; continue; }
    const x = g.get(name); if (!x) continue;
    const d = path.join(DIR, group.replace(/[\\/:*?"<>|]/g, '').trim()); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, x.name), x.data); made++;
  }
  g.close(); return { made, kept };
}
// Returns pack entries for every image that no longer looks like the game's own.
function editedImages(game, say) {
  const list = files(DIR), items = new Map(); if (!list.length) return [];
  const g = open(game);
  for (const f of list) {
    const name = path.basename(f), at = path.relative(__dirname, f);
    if (/\.(jpe?g|webp|gif|tiff?)$/i.test(name)) { say('bad', at, 'save it as PNG, with the original file name'); continue; }
    if (!/\.(png|bmp)$/i.test(name)) continue;   // project files of image editors may stay here
    const x = g.get(name); if (!x) { say('bad', at, 'the game has no menu image with this name. Keep the original file name'); continue; }
    const data = fs.readFileSync(f); if (data.equals(x.data)) continue;
    try {
      const out = (/\.png$/i.test(name) ? convertPng : convertBmp)(data, x.data); if (!out) continue;
      if (items.has(key(name))) throw Error('a second edited copy of the same image. Only the first one is used');
      items.set(key(name), { raw: x.raw, data: out });
    } catch (e) { say('bad', at, e.message); }
  }
  g.close(); return [...items.values()];
}

module.exports = { exportImages, editedImages, readPng, writePng, convertPng, convertBmp, DIR };