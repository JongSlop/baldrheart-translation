// BALDR HEART English test patch builder.
// usage: node build.js <game dir> <output dir>
// Only reads the game dir. Writes Update2.pac (text); add --fonts to also write the experimental Update3.pac.
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const sjis = new TextDecoder('shift_jis');

// ---------- PAC ----------
function huffDecode(src, outLen) {
  let p = 0; const bit = () => { if ((p >> 3) >= src.length) throw Error('huffman overrun'); const b = (src[p >> 3] >> (7 - (p & 7))) & 1; p++; return b; };
  const L = [], R = []; let tok = 256;
  const tree = () => { if (bit()) { const v = tok++; L[v] = tree(); R[v] = tree(); return v; } let v = 0; for (let i = 0; i < 8; i++) v = v * 2 + bit(); return v; };
  const root = tree(), out = Buffer.alloc(outLen);
  for (let i = 0; i < outLen; i++) { let t = root; while (t >= 256) t = bit() ? R[t] : L[t]; out[i] = t; }
  return out;
}
function huffEncode(buf) {
  const f = new Map(); for (const b of buf) f.set(b, (f.get(b) || 0) + 1);
  let nodes = [...f].map(([v, n]) => ({ v, n })), order = 0; nodes.forEach(n => n.o = order++);
  if (nodes.length < 2) throw Error('need at least two symbols');
  while (nodes.length > 1) { nodes.sort((a, b) => a.n - b.n || a.o - b.o); const [l, r] = nodes.splice(0, 2); nodes.push({ l, r, n: l.n + r.n, o: order++ }); }
  const bits = [], code = {};
  const walk = (n, c) => { if (n.l) { bits.push(1); walk(n.l, [...c, 0]); walk(n.r, [...c, 1]); } else { bits.push(0); for (let i = 7; i >= 0; i--) bits.push((n.v >> i) & 1); code[n.v] = c; } };
  walk(nodes[0], []); for (const b of buf) for (const x of code[b]) bits.push(x);
  const out = Buffer.alloc(Math.ceil(bits.length / 8)); bits.forEach((b, i) => { if (b) out[i >> 3] |= 128 >> (i & 7); });
  return out;
}
function readPac(file) {
  const fd = fs.openSync(file, 'r'), size = fs.fstatSync(fd).size;
  const rd = (o, n) => { const b = Buffer.alloc(n); if (fs.readSync(fd, b, 0, n, o) !== n) throw Error('short read'); return b; };
  const h = rd(0, 12); if (h.toString('latin1', 0, 4) !== 'PAC\0') throw Error('not a PAC: ' + file);
  const count = h.readUInt32LE(4), il = rd(size - 4, 4).readUInt32LE(0);
  const index = huffDecode(rd(size - 4 - il, il).map(x => x ^ 255), count * 76), entries = [];
  for (let i = 0; i < count; i++) {
    const e = index.subarray(i * 76, i * 76 + 76), raw = e.subarray(0, e.indexOf(0));
    entries.push({ raw: Buffer.from(raw), name: sjis.decode(raw), off: e.readUInt32LE(64), size: e.readUInt32LE(68), csize: e.readUInt32LE(72) });
  }
  const get = name => { const e = entries.find(e => e.name.toLowerCase() === name.toLowerCase()); if (!e) return null; const b = rd(e.off, e.csize); return { raw: e.raw, data: STORED.test(e.name) ? b : zlib.inflateSync(b) }; };
  return { count, index, entries, get, close: () => fs.closeSync(fd) };
}
// The engine picks stored/deflated from the extension, not from the sizes.
const STORED = /\.(ogg|wav|png|fnt|nmv|mpg|mpeg|avi)$/i;
function writePac(file, items) {
  const parts = [Buffer.from('PAC\0\0\0\0\0\x04\0\0\0', 'latin1')]; parts[0].writeUInt32LE(items.length, 4);
  const index = Buffer.alloc(items.length * 76); let off = 12;
  items.forEach((it, i) => {
    const body = STORED.test(sjis.decode(it.raw)) ? it.data : zlib.deflateSync(it.data, { level: 9 });
    it.raw.copy(index, i * 76); index.writeUInt32LE(off, i * 76 + 64); index.writeUInt32LE(it.data.length, i * 76 + 68); index.writeUInt32LE(body.length, i * 76 + 72);
    parts.push(body); off += body.length;
  });
  const enc = huffEncode(index).map(x => x ^ 255), len = Buffer.alloc(4); len.writeUInt32LE(enc.length);
  fs.writeFileSync(file, Buffer.concat([...parts, enc, len]));
}

// ---------- script ----------
function parseScript(b) {
  let p = 0; const u = () => { const v = b.readUInt32LE(p); p += 4; return v; };
  p = 4 + 8 * b.readUInt32LE(0); const n = u(); p += 8 * n; const start = p, count = u(), strings = [];
  for (let i = 0; i < count; i++) { const z = b.indexOf(0, p); strings.push(b.subarray(p, z)); p = z + 1; }
  return { head: b.subarray(0, start), strings, tail: b.subarray(p) };
}
function buildScript(s) {
  const c = Buffer.alloc(4); c.writeUInt32LE(s.strings.length);
  return Buffer.concat([s.head, c, ...s.strings.flatMap(x => [x, Buffer.from([0])]), s.tail]);
}

// index: [expected Japanese (guards against a different game version), English]
const TEXT = {
  // Opening narration: the message string (backlog/voice) and the separately drawn on-screen lines.
  10: ['@d@v00000000睡眠から覚醒に向かう夢路の中@n俺はいつも決まって同じ様な夢を見る。@k', "@d@v00000000On the road from sleep to waking,@nI always have the same kind of dream.@k"],
  12: ['睡眠から覚醒に向かう夢路の中', 'On the road from sleep to waking,'],
  13: ['俺はいつも決まって同じ様な夢を見る。', 'I always have the same kind of dream.'],
  14: ['@d@v00000001それは失われた時と場所の光景。@k', "@d@v00000001A vision of a time and place now lost.@k"],
  15: ['それは失われた時と場所の光景。', 'A vision of a time and place now lost.'],
  16: ['@d@v00000002人が故郷と呼ぶ、二度と戻れない時空の記憶。@k', "@d@v00000002The memory of a home I can never return to.@k"],
  17: ['人が故郷と呼ぶ、二度と戻れない時空の記憶。', 'The memory of a home I can never return to.'],
  // Normal message window.
  47: ['@v00000010「はぁっ…はぁっ……はぁっ……」', "@v00000010\"A: ASCII quotes. Hah... hah... hah... This quoted line is long enough to wrap, which shows whether its second line is indented.\""],
  48: ['@v00000011どうして、こんな事になった……。', "How@v00000011 did it come to this...? (B: voice code after the first word)"],
  49: ['@v00000012俺の人生は、こんなところで終わってしまうのか？', "@v00000012C: automatic wrap. Is my life really going to end in a place like this, without my ever understanding what happened or finding out who was responsible for everything?"],
  50: ['@v00000013そうだ。@nあの日、あの少女に出会わなければ……。', "@v00000013D: That's right. If only I had never met that girl on that day, none of this would have happened, and I would still be living an ordinary life..."],
  51: ['@v00000014しかし後悔しても、もう遅い。', "@v00000014E: spacing@niiiiiiiiiiiiiiiiiiii|@nWWWWWWWWWWWWWWWWWWWW|"],
  54: ['そう、あの日からというもの@n俺の人生は転落していったのだ……。', "F: Ever since that day, my @rlife@reading@ has@nbeen going steadily downhill..."],
  55: ['小隊長', 'Squad Leader'],
  56: ['@v00990000「全員整列！@n急げっお前ら、仕事の時間だぞっ！」', "@v00990000「G: All units, fall in! Move it, you lot, time to go to work! This one is long enough to wrap inside the Japanese brackets.」"],
  58: ['目蓋を開けば、@n不毛の荒野が地平線の向こうまで、@n終わりなく続いている。', 'I open my eyes to a barren wasteland@nstretching endlessly past the horizon.'],
};
// Drawn captions and speaker names are not message-window text.
const DRAWN = new Set([12, 13, 15, 17, 55]);
// ---------- layout ----------
// The message window is 66 half-width columns by 3 lines (measured in game); keep one column spare.
// Lines opening with a Japanese bracket get a 2-column hanging indent from the engine.
const COLS = 65, MAX_LINES = 3;
// Codes such as @v00000011 swallow every following letter/digit, so separate them from English text.
const guard = s => s.replace(/(@[vthsmwo][0-9A-Za-z_]*)/g, (m, c, i) => { const d = /^@(v\d{8}|[ts]\d{4}|m\d{2}|w\d{4}|o\d{3})(?=[0-9A-Za-z_])/.exec(m); return d ? d[0] + ' ' + m.slice(d[0].length) : m; });
const visible = s => s.replace(/@r([^@]*)@[^@]*@/g, '$1').replace(/@[vthsmwo][0-9A-Za-z_]*/g, '').replace(/@[a-z]/g, '');
const cols = s => [...visible(s)].reduce((n, c) => n + (c.charCodeAt(0) < 0x80 ? 1 : 2), 0);
function layout(text, id) {
  const s = guard(text); if (/@d/.test(s)) return s; // captions are placed by the script itself
  const indent = /^[「〔《（『]/.test(visible(s)) ? 2 : 0, lines = [];
  for (const part of s.split('@n')) {
    let line = '';
    // Keep @rbase@reading@ together even when it contains spaces.
    for (const word of part.match(/(?:@r[^@]*@[^@]*@|[^ ])+| +/g) || ['']) {
      const max = COLS - (lines.length ? indent : 0);
      if (word[0] !== ' ' && line.trim() && cols(line + word) > max) { lines.push(line.trimEnd()); line = word; } else line += word;
    }
    lines.push(line.trimEnd());
  }
  if (lines.length > MAX_LINES) throw Error('string ' + id + ' needs ' + lines.length + ' lines');
  return lines.join('@n');
}
// ASCII passes through; the few Japanese brackets are mapped by hand.
const enc = s => Buffer.concat([...s].map(c => c === '「' ? Buffer.from([0x81, 0x75]) : c === '」' ? Buffer.from([0x81, 0x76]) : c.charCodeAt(0) < 0x7f ? Buffer.from(c) : (() => { throw Error('unencodable ' + c); })()));

// ---------- font ----------
const TABLE = 9042 * 16;
function fontParts(b) {
  if (b.toString('latin1', 0, 12) !== 'FNT\0DATA VER' || b[15] !== 3) throw Error('unexpected font version');
  const size = b.indexOf(0, 17) + 1; let t = size; while (t < 100 && b.readUInt32LE(t) !== TABLE) t++;
  const cs = b.readUInt32LE(t + 4), table = zlib.inflateSync(b.subarray(t + 8, t + 8 + cs));
  if (t >= 100 || table.length !== TABLE) throw Error('glyph table not found');
  return { flag: size + 8, tableAt: t, table, pixels: b.subarray(t + 8 + cs), height: b.readUInt32LE(size) };
}
function makeProportional(b) {
  const f = fontParts(b); if (b[f.flag] !== 0) throw Error('already proportional');
  const head = Buffer.from(b.subarray(0, f.tableAt)), t = Buffer.from(f.table); head[f.flag] = 1;
  // Outlined fonts use black pixels for the outline, so letters can sit closer together.
  const sample = f.pixels.subarray(0, 4000); let black = 0; for (let i = 0; i < sample.length; i += 2) if (sample[i] === 0 && sample[i + 1] === 255) black++;
  const gap = black > 20 ? 0 : Math.max(1, Math.round(f.height / 14));
  for (let i = 0; i < 95; i++) {
    const o = i * 16, w = t.readInt16LE(o + 4), h = t.readInt16LE(o + 6), off = t.readUInt32LE(o + 12);
    let lo = w, hi = -1; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (f.pixels[off + (y * w + x) * 2 + 1]) { lo = Math.min(lo, x); hi = Math.max(hi, x); }
    if (hi < 0) { t.writeInt16LE(Math.round(f.height * 0.3), o + 8); continue; }
    t.writeInt16LE(-lo, o); t.writeInt16LE(hi - lo + 1 + gap, o + 8);
  }
  const z = zlib.deflateSync(t, { level: 9 }), sz = Buffer.alloc(8); sz.writeUInt32LE(TABLE, 0); sz.writeUInt32LE(z.length, 4);
  return Buffer.concat([head, sz, z, f.pixels]);
}

// Shipped proportional fonts can have a zero-width space; give it a real advance.
function fixSpace(b) {
  const f = fontParts(b), t = Buffer.from(f.table); if (t.readInt16LE(8) > 0) throw Error('space already has a width');
  t.writeInt16LE(Math.round(f.height * 0.3), 8);
  const z = zlib.deflateSync(t, { level: 9 }), sz = Buffer.alloc(8); sz.writeUInt32LE(TABLE, 0); sz.writeUInt32LE(z.length, 4);
  return Buffer.concat([b.subarray(0, f.tableAt), sz, z, f.pixels]);
}

module.exports = { layout, cols, visible, readPac, writePac, huffDecode, huffEncode, parseScript, buildScript, fontParts, makeProportional, TEXT, enc, sjis };
if (require.main === module) {
  const [, , game, out, opt] = process.argv; if (!game || !out) { console.log('usage: node build.js <game dir> <output dir>'); process.exit(1); }
  if (path.resolve(game).toLowerCase() === path.resolve(out).toLowerCase()) throw Error('output dir must not be the game dir');
  fs.mkdirSync(out, { recursive: true });
  const upd = readPac(path.join(game, 'Update.pac')), sys = readPac(path.join(game, 'System.pac'));
  const e = upd.get('00月詠01.bin'), s = parseScript(e.data);
  for (const [i, [jp, en]] of Object.entries(TEXT)) { if (sjis.decode(s.strings[i]) !== jp) throw Error('string ' + i + ' differs from the expected game version'); s.strings[i] = enc(DRAWN.has(+i) ? en : layout(en, i)); }
  writePac(path.join(out, 'Update2.pac'), [{ raw: e.raw, data: buildScript(s) }]);
  console.log('Update2.pac: 1 script,', Object.keys(TEXT).length, 'strings');
  if (opt !== '--fonts') { upd.close(); sys.close(); process.exit(0); }
  const fonts = ['system30', 'system24', 'system20', 'system20b', 'system18_14', 'system16'].map(n => { const f = upd.get(n + '.fnt') || sys.get(n + '.fnt'); try { return { raw: f.raw, data: makeProportional(f.data) }; } catch (x) { console.log('skipped', n, x.message); } }).filter(Boolean);
  for (const n of ['system24b', 'systemminiscenario', 'systemplugin']) { const f = upd.get(n + '.fnt') || sys.get(n + '.fnt'); try { fonts.push({ raw: f.raw, data: fixSpace(f.data) }); } catch (x) { console.log('skipped', n, x.message); } }
  writePac(path.join(out, 'Update3.pac'), fonts);
  console.log('Update3.pac:', fonts.map(f => sjis.decode(f.raw)).join(' '));
  upd.close(); sys.close();
}
