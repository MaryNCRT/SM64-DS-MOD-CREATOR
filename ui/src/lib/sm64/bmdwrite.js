/* A BMD the game can load in place of one of its own.
 *
 * Laid out as the game's files are (mario_model.bmd, the heads):
 *
 *   0x00  header, 0x3c bytes; 0x38 is where the texture and palette
 *         pixels start -- they come LAST, the game hands everything from
 *         there to VRAM
 *   0x3c  display-list groups { count, record }, then per group its 0x10
 *         record { matrices, matrix list, size, data }, the u8 matrix list
 *         and the packed GX commands
 *         bones (0x40 each, the original's records: names, links, rest and
 *         flags kept, so every animation and attachment still finds them),
 *         names, bone 0's material / display-list pairs, the matrix -> bone
 *         map (u16), texture records (0x14), palette records (0x10),
 *         materials (0x30), their names
 *   end   texture pixels (format 5 keeps its index table after them),
 *         palettes
 *
 * Every vertex rides one bone: MTX_RESTORE slot k loads matrix k, and the
 * map says which bone that is. A group's matrix list is the identity, so
 * the slot IS the matrix whichever way the engine reads it. Positions are
 * VTX_16 (4.12) in the bone's space over 2^scaleShift; normals NORMAL
 * (1.9); UVs TEXCOORD (12.4 texels). */
import { lz77Pack } from './lz77.js';

const enc = new TextEncoder();

class Out {
    constructor() { this.b = new Uint8Array(1 << 16); this.n = 0; }
    grow(k) { if (this.n + k > this.b.length) { const nb = new Uint8Array(Math.max(this.b.length * 2, this.n + k)); nb.set(this.b); this.b = nb; } }
    align(a) { while (this.n % a) { this.grow(1); this.b[this.n++] = 0; } return this.n; }
    u8(v) { this.grow(1); this.b[this.n++] = v & 0xff; }
    u16(v) { this.u8(v); this.u8(v >> 8); }
    u32(v) { this.u16(v & 0xffff); this.u16((v >>> 16) & 0xffff); }
    bytes(a) { this.grow(a.length); this.b.set(a, this.n); this.n += a.length; }
    skip(k) { this.grow(k); this.n += k; }
    at32(o, v) { const s = this.n; this.n = o; this.u32(v); this.n = s; }
    at16(o, v) { const s = this.n; this.n = o; this.u16(v); this.n = s; }
    str(s) { const at = this.n; this.bytes(enc.encode(s)); this.u8(0); return at; }
    done() { return this.b.slice(0, this.n); }
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const fx16 = v => clamp(Math.round(v * 4096), -32768, 32767) & 0xffff;
const n10 = v => clamp(Math.round(v * 511), -512, 511) & 0x3ff;

/* commands -> packed words: four command bytes, then their parameters */
function pack(cmds) {
    const words = [];
    for (let i = 0; i < cmds.length; i += 4) {
        const g = cmds.slice(i, i + 4);
        words.push((g[0] ? g[0].c : 0) | ((g[1] ? g[1].c : 0) << 8) | ((g[2] ? g[2].c : 0) << 16) | ((g[3] ? g[3].c : 0) << 24));
        for (const x of g) for (const p of x.p) words.push(p >>> 0);
    }
    return words;
}

/* One draw's triangles as a display list. tris: [[{ bone, pos, nrm, uv }
 * x3]], uv in texels; slotOf(bone) the matrix slot; shift the scaleShift.
 * Kept small, as the game holds the model in its heap: a vertex is VTX_10
 * (one word, 1/64 of a unit -- a hundredth of a percent of Mario's height)
 * and a UV or normal is sent only when it changes. */
function displayList(tris, slotOf, shift) {
    const k = 1 / (1 << shift);
    const cmds = [];
    let cur = -1, lastUv = -1, lastN = -1;
    const v10 = x => clamp(Math.round(x * k * 64), -512, 511) & 0x3ff;
    cmds.push({ c: 0x40, p: [0] });                     /* BEGIN_VTXS triangles */
    for (const t of tris)
        for (const v of t) {
            const s = slotOf(v.bone);
            if (s !== cur) { cmds.push({ c: 0x14, p: [s] }); cur = s; lastN = -1; }
            const uv = ((clamp(Math.round(v.uv[0] * 16), -32768, 32767) & 0xffff) | ((clamp(Math.round(v.uv[1] * 16), -32768, 32767) & 0xffff) << 16)) >>> 0;
            if (uv !== lastUv) { cmds.push({ c: 0x22, p: [uv] }); lastUv = uv; }
            const l = Math.hypot(v.nrm[0], v.nrm[1], v.nrm[2]) || 1;
            const n = (n10(v.nrm[0] / l) | (n10(v.nrm[1] / l) << 10) | (n10(v.nrm[2] / l) << 20)) >>> 0;
            if (n !== lastN) { cmds.push({ c: 0x21, p: [n] }); lastN = n; }
            cmds.push({ c: 0x24, p: [(v10(v.pos[0]) | (v10(v.pos[1]) << 10) | (v10(v.pos[2]) << 20)) >>> 0] });
        }
    cmds.push({ c: 0x41, p: [] });                      /* END_VTXS */
    return pack(cmds);
}

/* the smallest scaleShift that keeps every coordinate inside 4.12 */
export function shiftFor(draws) {
    let m = 0;
    for (const d of draws) for (const t of d.tris) for (const v of t) for (const x of v.pos) m = Math.max(m, Math.abs(x));
    let s = 0;
    while (m / (1 << s) >= 7.99 && s < 8) s++;
    return s;
}

/* base: parseBmd of the model replaced (its bones are kept)
 * mats: [{ name, template (0x30 bytes or null), texture: { orig: i } |
 *         { name, enc (texenc.js), } | null, alpha (0..1) }]
 * draws: [{ mat, tris }] -- one display list each
 * Returns the BMD, LZ77-packed as the game ships it. */
export function writeBmd(base, mats, draws, o = {}) {
    const out = new Out();
    const shift = o.scaleShift ?? shiftFor(draws);
    const bones = base.bones;

    /* the bones the vertices ride, in slot order */
    const used = [];
    for (const d of draws) for (const t of d.tris) for (const v of t) if (!used.includes(v.bone)) used.push(v.bone);
    used.sort((a, b) => a - b);
    if (used.length > 31) throw new Error('el modelo usa ' + used.length + ' huesos; el DS dibuja con 31 matrices como mucho');
    const slotOf = b => used.indexOf(b);

    /* header, filled in at the end */
    out.skip(0x3c);
    const H = {};

    /* display-list groups */
    const live = draws.filter(d => d.tris.length);
    H.groups = out.n;
    const grp = live.map(() => { const at = out.n; out.u32(1); out.u32(0); return at; });
    live.forEach((d, i) => {
        out.align(4);
        const rec = out.n;
        out.at32(grp[i] + 4, rec);
        out.skip(0x10);
        const list = out.n;
        for (let k = 0; k < used.length; k++) out.u8(k);
        out.align(4);
        const words = displayList(d.tris, slotOf, shift);
        const data = out.n;
        for (const w of words) out.u32(w);
        out.at32(rec, used.length); out.at32(rec + 4, list); out.at32(rec + 8, words.length * 4); out.at32(rec + 12, data);
    });

    /* bones: the original records, re-pointed */
    out.align(4);
    H.bones = out.n;
    const boneAt = bones.map(() => { const at = out.n; out.skip(0x40); return at; });
    const src = base.data, pb = src[8] | (src[9] << 8) | (src[10] << 16) | (src[11] << 24);
    bones.forEach((bn, i) => out.b.set(src.subarray(pb + i * 0x40, pb + i * 0x40 + 0x40), boneAt[i]));
    bones.forEach((bn, i) => out.at32(boneAt[i] + 4, out.str(bn.name)));
    const pairMat = out.n;
    live.forEach(d => out.u8(d.mat));
    const pairDl = out.n;
    live.forEach((_, i) => out.u8(i));
    out.align(2);
    H.map = out.n;
    for (const b of used) out.u16(b);
    out.align(4);
    bones.forEach((bn, i) => {
        out.at32(boneAt[i] + 0x30, i === 0 ? live.length : 0);
        out.at32(boneAt[i] + 0x34, i === 0 ? pairMat : H.map);
        out.at32(boneAt[i] + 0x38, i === 0 ? pairDl : H.map);
    });

    /* textures and palettes: the original's kept (BTP animations swap
     * them by name) plus the new ones */
    const texList = [], palList = [];
    base.textures.forEach((t, i) => {
        texList.push({ name: t.name, param: t.param, w: t.width, h: t.height, data: t.index ? concat(t.data, t.index) : t.data, size: t.data.length });
    });
    base.palettes.forEach(p => palList.push({ name: p.name, data: p.data }));
    /* a game texture given a new picture: the same name and slot, so the
     * game's texture animations (BTP, by name) still find it */
    for (const m of mats) {
        const r = m.texture && m.texture.replace;
        if (r === undefined || !texList[r]) continue;
        const e = m.texture.enc, t = texList[r];
        texList[r] = { name: t.name, param: e.param, w: e.width, h: e.height, data: e.data, size: e.data.length };
        const om = base.materials.find(x => x.texture === r);
        const pi = om && om.palette >= 0 ? om.palette : -1;
        if (pi >= 0) palList[pi] = { name: palList[pi].name, data: e.palette };
        else { palList.push({ name: t.name + '_pl', data: e.palette }); m.texture.palette = palList.length - 1; }
    }
    const matTex = mats.map(m => {
        if (!m.texture) return { t: -1, p: -1 };
        if (m.texture.replace !== undefined) {
            const om = base.materials.find(x => x.texture === m.texture.replace);
            return { t: m.texture.replace, p: m.texture.palette ?? (om ? om.palette : -1) };
        }
        if (m.texture.orig !== undefined) {
            const om = base.materials.find(x => x.texture === m.texture.orig);
            return { t: m.texture.orig, p: om ? om.palette : (m.texture.palette ?? 0) };
        }
        const e = m.texture.enc;
        let name = m.texture.name;
        while (texList.some(t => t.name === name)) name += '_';
        texList.push({ name, param: e.param, w: e.width, h: e.height, data: e.data, size: e.data.length });
        palList.push({ name: name + '_pl', data: e.palette });
        return { t: texList.length - 1, p: palList.length - 1, enc: e };
    });

    H.tex = out.n;
    const texAt = texList.map(() => { const at = out.n; out.skip(0x14); return at; });
    H.pal = out.n;
    const palAt = palList.map(() => { const at = out.n; out.skip(0x10); return at; });
    H.mat = out.n;
    const matAt = mats.map(() => { const at = out.n; out.skip(0x30); return at; });
    texList.forEach((t, i) => out.at32(texAt[i], out.str(t.name)));
    palList.forEach((p, i) => out.at32(palAt[i], out.str(p.name)));
    mats.forEach((m, i) => {
        const at = matAt[i];
        const tpl = m.template || DEFAULT_MAT;
        out.b.set(tpl.subarray ? tpl.subarray(0, 0x30) : tpl, at);
        out.at32(at, out.str(m.name));
        const { t, p } = matTex[i];
        out.at32(at + 4, t < 0 ? 0xffffffff : t);
        out.at32(at + 8, p < 0 ? 0xffffffff : p);
        if (!m.keepMatrix) {
            /* the texture matrix: none, the UVs are written in texels */
            out.at32(at + 0x0c, 0x1000); out.at32(at + 0x10, 0x1000);
            out.at32(at + 0x14, 0); out.at32(at + 0x18, 0); out.at32(at + 0x1c, 0);
        }
        /* repeat S/T for a new texture; the polygon's alpha */
        if (!m.template || (m.texture && m.texture.enc && m.texture.replace === undefined)) {
            const tp = rd32(out.b, at + 0x20);
            out.at32(at + 0x20, (tp & ~0x000f0000) | 0x00030000);
        }
        const pa = rd32(out.b, at + 0x24);
        const a = Math.round(clamp(m.alpha ?? 1, 0, 1) * 31);
        out.at32(at + 0x24, (pa & ~(31 << 16)) | (a << 16));
    });

    /* pixels last */
    out.align(8);
    H.pixels = out.n;
    texList.forEach((t, i) => {
        out.align(8);
        const d = out.n;
        out.bytes(t.data);
        out.at32(texAt[i] + 4, d); out.at32(texAt[i] + 8, t.size);
        out.at16(texAt[i] + 0x0c, t.w); out.at16(texAt[i] + 0x0e, t.h);
        out.at32(texAt[i] + 0x10, t.param);
    });
    palList.forEach((p, i) => {
        out.align(8);
        const d = out.n;
        out.bytes(p.data);
        out.at32(palAt[i] + 4, d); out.at32(palAt[i] + 8, p.data.length); out.at32(palAt[i] + 0x0c, 0xffffffff);
    });
    out.align(4);

    out.at32(0x00, shift); out.at32(0x04, bones.length); out.at32(0x08, H.bones);
    out.at32(0x0c, live.length); out.at32(0x10, H.groups);
    out.at32(0x14, texList.length); out.at32(0x18, H.tex);
    out.at32(0x1c, palList.length); out.at32(0x20, H.pal);
    out.at32(0x24, mats.length); out.at32(0x28, H.mat);
    out.at32(0x2c, H.map); out.at32(0x30, 0); out.at32(0x34, 0); out.at32(0x38, H.pixels);
    const raw = out.done();
    if (o.raw) return raw;
    const packed = lz77Pack(raw);
    /* what the game's heap will hold: the file unpacked */
    packed.rawSize = raw.length;
    return packed;
}

const rd32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
function concat(a, b) { const o = new Uint8Array(a.length + b.length); o.set(a); o.set(b, a.length); return o; }

/* a lit, opaque material drawn front side (Mario's mat_body) */
const DEFAULT_MAT = Uint8Array.from([
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x10, 0, 0, 0, 0x10, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3, 0, 0x81, 0, 0x1f, 0, 0xff, 0xff, 0x10, 0x42, 0, 0, 0, 0,
]);
