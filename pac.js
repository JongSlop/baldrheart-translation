// Reads and writes the game's PAC archives and script files.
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
    const body = STORED.test(sjis.decode(it.raw)) ? it.data : zlib.deflateSync(it.data, { level: 6 });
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

module.exports = { readPac, writePac, huffDecode, huffEncode, parseScript, buildScript, sjis };
