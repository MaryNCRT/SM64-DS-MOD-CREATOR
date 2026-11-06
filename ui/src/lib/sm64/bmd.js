/* Super Mario 64 DS model files, read the way the port reads them.
 *
 * Layout from the decomp: include/BMD_File.h pins the header, the 0x40-byte
 * bone record, the 0x10-byte display-list record, the 0x30-byte material,
 * the 0x14-byte texture and the 0x10-byte palette; port/ntr/bmd.cpp walks
 * them and port/ntr/gx.cpp runs the packed GX command stream. The bone
 * record's transform (scale 0x10, rotation 0x1c, translation 0x24) and
 * links (parent 0x08, sibling 0x0c) are the fields the game's walker reads.
 *
 * Everything is little-endian and file-relative. Vertices are in their
 * bone's space in units of 2^-scaleShift (the piano note in bmd.cpp).
 *
 * The animation (BCA) has one 0x24-byte track record per bone: nine
 * channels -- scale x y z, rotation x y z, translation x y z -- each
 * { u8 interp, u8 step, u16 start } into one of three value pools.
 */

const FX = 1 / 4096;

export const rd8 = (b, o) => b[o];
export const rd16 = (b, o) => b[o] | (b[o + 1] << 8);
export const rd16s = (b, o) => (rd16(b, o) << 16) >> 16;
export const rd32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
export const rd32s = (b, o) => rd32(b, o) | 0;

export function cstr(b, o) {
    if (!o || o >= b.length) return '';
    let s = '';
    for (let i = o; i < b.length && b[i] && s.length < 64; i++) s += String.fromCharCode(b[i]);
    return s;
}

/* ------------------------------------------------------------ LZ77 -- */

/* the DS BIOS LZ77 (type 0x10), with the "LZ77" magic the game's files
 * carry in front; bytes that are not compressed come back as they are */
export function lz77(b) {
    let o = 0;
    if (b.length > 8 && b[0] === 0x4c && b[1] === 0x5a && b[2] === 0x37 && b[3] === 0x37) o = 4;
    if (b[o] !== 0x10) return b;
    const size = rd32(b, o) >>> 8;
    if (!size || size > 64 << 20) return b;
    const out = new Uint8Array(size);
    let i = o + 4, n = 0;
    while (n < size && i < b.length) {
        const flags = b[i++];
        for (let k = 0; k < 8 && n < size; k++) {
            if (flags & (0x80 >> k)) {
                const x = b[i++], y = b[i++];
                const len = (x >> 4) + 3, disp = (((x & 15) << 8) | y) + 1;
                for (let j = 0; j < len && n < size; j++) { out[n] = out[n - disp]; n++; }
            } else out[n++] = b[i++];
        }
    }
    return out;
}

/* ------------------------------------------------------------ NARC -- */

/* { path: Uint8Array } for every member, by the archive's own names */
export function readNarc(d) {
    const files = {};
    let o = rd16(d, 0x0c);
    const fatbSize = rd32(d, o + 4), n = rd32(d, o + 8);
    const fat = [];
    for (let i = 0; i < n; i++) fat.push([rd32(d, o + 12 + i * 8), rd32(d, o + 16 + i * 8)]);
    o += fatbSize;
    const fnt = o + 8;
    o += rd32(d, o + 4);
    const img = o + 8;
    const walk = (dir, path) => {
        let p = fnt + rd32(d, fnt + dir * 8);
        let id = rd16(d, fnt + dir * 8 + 4);
        for (;;) {
            const l = d[p++];
            if (!l) break;
            let name = '';
            for (let k = 0; k < (l & 0x7f); k++) name += String.fromCharCode(d[p + k]);
            p += l & 0x7f;
            if (l & 0x80) { walk(rd16(d, p) & 0xfff, path + name + '/'); p += 2; }
            else { const [s, e] = fat[id++]; files[path + name] = d.subarray(img + s, img + e); }
        }
    };
    walk(0, '');
    return files;
}

/* ------------------------------------------------------- textures -- */

const c555 = c => [((c & 31) << 3) | ((c & 31) >> 2), (((c >> 5) & 31) << 3) | (((c >> 5) & 31) >> 2), (((c >> 10) & 31) << 3) | (((c >> 10) & 31) >> 2)];
function blend555(a, b, wa, wb) {
    const r = (((a & 31) * wa + (b & 31) * wb) / 8) | 0;
    const g = ((((a >> 5) & 31) * wa + ((b >> 5) & 31) * wb) / 8) | 0;
    const bl = ((((a >> 10) & 31) * wa + ((b >> 10) & 31) * wb) / 8) | 0;
    return r | (g << 5) | (bl << 10);
}

/* GBATEK's seven formats to RGBA (port/ntr/texture.cpp) */
export function decodeTexture({ format, width, height, data, pal, index, color0 }) {
    const n = width * height, out = new Uint8Array(n * 4);
    const pc = i => (pal && i * 2 + 1 < pal.length ? rd16(pal, i * 2) : 0);
    const put = (i, c, a) => { const [r, g, b] = c555(c); out[i * 4] = r; out[i * 4 + 1] = g; out[i * 4 + 2] = b; out[i * 4 + 3] = a; };
    switch (format) {
        case 1: for (let i = 0; i < n; i++) { const b = data[i]; put(i, pc(b & 31), (((b >> 5) & 7) * 255 / 7) | 0); } break;
        case 2: for (let i = 0; i < n; i++) { const x = (data[i >> 2] >> ((i & 3) * 2)) & 3; put(i, pc(x), x === 0 && color0 ? 0 : 255); } break;
        case 3: for (let i = 0; i < n; i++) { const x = (i & 1) ? data[i >> 1] >> 4 : data[i >> 1] & 15; put(i, pc(x), x === 0 && color0 ? 0 : 255); } break;
        case 4: for (let i = 0; i < n; i++) { const x = data[i]; put(i, pc(x), x === 0 && color0 ? 0 : 255); } break;
        case 5: {
            const bw = width >> 2, bh = height >> 2;
            for (let by = 0; by < bh; by++)
                for (let bx = 0; bx < bw; bx++) {
                    const k = by * bw + bx;
                    if (k * 4 + 3 >= data.length || !index || k * 2 + 1 >= index.length) continue;
                    const tex = rd32(data, k * 4), info = rd16(index, k * 2);
                    const base = (info & 0x3fff) * 2, mode = info >> 14;
                    const c0 = pc(base), c1 = pc(base + 1);
                    let c2 = 0, c3 = 0, a3 = true;
                    if (mode === 0) { c2 = pc(base + 2); a3 = false; }
                    else if (mode === 1) { c2 = blend555(c0, c1, 4, 4); a3 = false; }
                    else if (mode === 2) { c2 = pc(base + 2); c3 = pc(base + 3); }
                    else { c2 = blend555(c0, c1, 5, 3); c3 = blend555(c0, c1, 3, 5); }
                    const cols = [c0, c1, c2, c3];
                    for (let y = 0; y < 4; y++)
                        for (let x = 0; x < 4; x++) {
                            const s = (tex >>> ((y * 4 + x) * 2)) & 3;
                            put((by * 4 + y) * width + bx * 4 + x, cols[s], s === 3 && !a3 ? 0 : 255);
                        }
                }
            break;
        }
        case 6: for (let i = 0; i < n; i++) { const b = data[i]; put(i, pc(b & 7), (((b >> 3) & 31) * 255 / 31) | 0); } break;
        case 7: for (let i = 0; i < n; i++) { const c = rd16(data, i * 2); put(i, c, c & 0x8000 ? 255 : 0); } break;
        default: break;
    }
    return out;
}

/* ------------------------------------------------------------ BMD -- */

/* a bone's local matrix from scale, rotation (radians, XYZ Euler) and
 * translation, row-vector, as func_02045178 builds it: { R (3x3, scale
 * folded in), T } */
export function eulerMat(rx, ry, rz) {
    const a0 = Math.sin(rx), a1 = Math.cos(rx), b0 = Math.sin(ry), b1 = Math.cos(ry), c0 = Math.sin(rz), c1 = Math.cos(rz);
    return [b1 * c1, b1 * c0, -b0,
        b0 * a0 * c1 - a1 * c0, a1 * c1 + b0 * a0 * c0, b1 * a0,
        a0 * c0 + b0 * a1 * c1, b0 * a1 * c0 - a0 * c1, b1 * a1];
}

const PARAMS = c => {
    switch (c) {
        case 0x00: case 0x11: case 0x15: case 0x41: return 0;
        case 0x16: case 0x18: return 16;
        case 0x17: case 0x19: return 12;
        case 0x1a: return 9;
        case 0x1b: case 0x1c: case 0x70: return 3;
        case 0x23: case 0x71: return 2;
        case 0x34: return 32;
        default: return 1;
    }
};

/* the packed command stream: [{ cmd, p: [words] }] */
export function readCommands(b, off, size) {
    const out = [];
    let i = off;
    const end = off + size;
    while (i + 4 <= end) {
        const w = rd32(b, i); i += 4;
        const cmds = [w & 0xff, (w >> 8) & 0xff, (w >> 16) & 0xff, w >>> 24];
        /* trailing NOPs pad a command word */
        let last = 3;
        while (last > 0 && cmds[last] === 0) last--;
        for (let k = 0; k <= last; k++) {
            const c = cmds[k], n = PARAMS(c), p = [];
            for (let j = 0; j < n && i + 4 <= end; j++) { p.push(rd32(b, i)); i += 4; }
            if (c) out.push({ cmd: c, p });
        }
    }
    return out;
}

const s10 = v => ((v << 22) >> 22);

/* Parse a BMD (already unpacked). Returns
 * { scaleShift, bones: [{ name, id, parent, sibling, scale, rot, trans,
 *   billboard, pairs: [{ material, dl }] }], materials, textures, palettes,
 *   dls: [{ transforms, prims: [...] }], polys } where polys is every
 *   triangle the display lists draw, flattened per (dl, material):
 *   [{ dl, material, bone[], pos[], uv[], nrm[], col[] }] -- pos in the
 *   vertex's bone space, already scaled by 2^scaleShift. */
export function parseBmd(src) {
    const b = lz77(src);
    const scaleShift = rd32(b, 0x00);
    const nb = rd32(b, 0x04), pb = rd32(b, 0x08);
    const ng = rd32(b, 0x0c), pg = rd32(b, 0x10);
    const nt = rd32(b, 0x14), pt = rd32(b, 0x18);
    const np = rd32(b, 0x1c), pp = rd32(b, 0x20);
    const nm = rd32(b, 0x24), pm = rd32(b, 0x28);
    const pmap = rd32(b, 0x2c);
    const k = 2 * Math.PI / 4096;

    const bones = [];
    for (let i = 0; i < nb; i++) {
        const o = pb + i * 0x40;
        const npair = rd16(b, o + 0x30), pmat = rd32(b, o + 0x34), pdl = rd32(b, o + 0x38);
        const pairs = [];
        for (let j = 0; j < npair; j++) pairs.push({ material: b[pmat + j], dl: b[pdl + j] });
        const par = rd16s(b, o + 0x08);
        const sib = rd16s(b, o + 0x0c);
        bones.push({
            id: rd32(b, o), name: cstr(b, rd32(b, o + 0x04)),
            parent: par ? i + par : -1, hasChild: rd16(b, o + 0x0a), sibling: sib ? i + sib : -1,
            scale: [rd32s(b, o + 0x10) * FX, rd32s(b, o + 0x14) * FX, rd32s(b, o + 0x18) * FX],
            rot: [rd16s(b, o + 0x1c) * k, rd16s(b, o + 0x1e) * k, rd16s(b, o + 0x20) * k],
            rotRaw: [rd16s(b, o + 0x1c), rd16s(b, o + 0x1e), rd16s(b, o + 0x20)],
            trans: [rd32s(b, o + 0x24) * FX, rd32s(b, o + 0x28) * FX, rd32s(b, o + 0x2c) * FX],
            pairs, flags: rd32(b, o + 0x3c), billboard: !!(rd32(b, o + 0x3c) & 1),
        });
    }

    const textures = [];
    for (let i = 0; i < nt; i++) {
        const o = pt + i * 0x14;
        const p = rd32(b, o + 0x10);
        const size = rd32(b, o + 0x08), data = rd32(b, o + 0x04);
        const format = (p >> 26) & 7;
        textures.push({
            name: cstr(b, rd32(b, o)), format, param: p,
            width: 8 << ((p >> 20) & 7), height: 8 << ((p >> 23) & 7), color0: !!((p >> 29) & 1),
            data: b.subarray(data, data + size),
            index: format === 5 ? b.subarray(data + size, data + size + size / 2) : null,
            wh: rd32(b, o + 0x0c),
        });
    }
    const palettes = [];
    for (let i = 0; i < np; i++) {
        const o = pp + i * 0x10;
        const data = rd32(b, o + 0x04), size = rd32(b, o + 0x08);
        palettes.push({ name: cstr(b, rd32(b, o)), data: b.subarray(data, data + size) });
    }
    const materials = [];
    for (let i = 0; i < nm; i++) {
        const o = pm + i * 0x30;
        const tex = rd32(b, o + 0x04), pal = rd32(b, o + 0x08);
        const texParam = rd32(b, o + 0x20), polyAttr = rd32(b, o + 0x24);
        materials.push({
            name: cstr(b, rd32(b, o)), texture: tex === 0xffffffff ? -1 : tex, palette: pal === 0xffffffff ? -1 : pal,
            raw: b.slice(o, o + 0x30), texParam, polyAttr,
            alpha: ((polyAttr >> 16) & 31) / 31, cull: (polyAttr >> 6) & 3,
            difAmb: rd32(b, o + 0x28), speEmi: rd32(b, o + 0x2c),
            repeatS: !!(texParam & 0x10000), repeatT: !!(texParam & 0x20000),
            flipS: !!(texParam & 0x40000), flipT: !!(texParam & 0x80000),
            texScale: [rd32s(b, o + 0x0c) * FX, rd32s(b, o + 0x10) * FX],
        });
    }
    /* which matrix-stack slot is which bone: the header's u16 map */
    const boneOfMatrix = mi => (pmap ? rd16(b, pmap + mi * 2) : mi);

    const dls = [];
    for (let g = 0; g < ng; g++) {
        const ro = pg + g * 8;
        const cnt = rd32(b, ro), ptr = rd32(b, ro + 4);
        /* the group's transform list: matrix IDs, one byte each */
        const transforms = [];
        for (let j = 0; j < cnt; j++) transforms.push(b[ptr + j]);
        const lists = [];
        const sub = rd32(b, ro + 4);
        void sub;
        dls.push({ transforms, lists });
    }
    /* the 0x10-byte records: the group table is { count, transform ids }
     * then a pointer to its record; port/ntr/bmd.cpp reads +8 size, +0xc data */
    for (let g = 0; g < ng; g++) {
        const ro = pg + g * 8;
        const cnt = rd32(b, ro), rec = rd32(b, ro + 4);
        const ids = [];
        for (let j = 0; j < cnt; j++) ids.push(rd32(b, rec + j * 0x10));
        dls[g].records = [];
        for (let j = 0; j < cnt; j++) {
            const r = rec + j * 0x10;
            dls[g].records.push({ n: rd32(b, r), list: rd32(b, r + 4), size: rd32(b, r + 8), data: rd32(b, r + 0xc) });
        }
    }

    const scale = 1 << scaleShift;
    const polys = [];
    const dlMaterial = new Map();
    bones.forEach(bn => bn.pairs.forEach(p => { if (!dlMaterial.has(p.dl)) dlMaterial.set(p.dl, p.material); }));
    dls.forEach((g, gi) => {
        for (const r of g.records) {
            if (!r.size || !r.data) continue;
            const trans = [];
            for (let j = 0; j < r.n; j++) trans.push(b[r.list + j]);
            g.transforms = trans;
            const out = { dl: gi, material: dlMaterial.has(gi) ? dlMaterial.get(gi) : 0, bone: [], pos: [], uv: [], nrm: [], col: [] };
            let slot = 0, mtx = 0, u = 0, v = 0, n = [0, 1, 0], c = [255, 255, 255];
            let vx = 0, vy = 0, vz = 0, prim = -1, strip = [];
            let parity = 0;
            const sx = [1, 1, 1];
            const emit = q => {
                for (const x of q) {
                    out.bone.push(x.bone); out.pos.push(...x.pos); out.uv.push(...x.uv); out.nrm.push(...x.n); out.col.push(...x.c);
                }
            };
            const vert = () => {
                if (prim < 0) return;
                const x = { bone: mtx, pos: [vx * FX * scale * sx[0], vy * FX * scale * sx[1], vz * FX * scale * sx[2]], uv: [u, v], n, c };
                strip.push(x);
                if (prim === 0 && strip.length === 3) { emit(strip); strip = []; }
                else if (prim === 1 && strip.length === 4) { emit([strip[0], strip[1], strip[2]]); emit([strip[0], strip[2], strip[3]]); strip = []; }
                else if (prim === 2 && strip.length === 3) {
                    emit(parity ? [strip[1], strip[0], strip[2]] : strip);
                    parity ^= 1; strip = strip.slice(1);
                } else if (prim === 3 && strip.length === 4) {
                    emit([strip[0], strip[1], strip[3]]); emit([strip[0], strip[3], strip[2]]);
                    strip = strip.slice(2);
                }
            };
            for (const { cmd, p } of readCommands(b, r.data, r.size)) {
                switch (cmd) {
                    case 0x14: slot = p[0] & 31; mtx = boneOfMatrix(trans[slot] !== undefined ? trans[slot] : slot); break;
                    case 0x1b: sx[0] = (p[0] | 0) * FX; sx[1] = (p[1] | 0) * FX; sx[2] = (p[2] | 0) * FX; break;
                    case 0x20: c = c555(p[0] & 0x7fff); break;
                    case 0x21: { const x = s10(p[0] & 0x3ff) / 512, y = s10((p[0] >> 10) & 0x3ff) / 512, z = s10((p[0] >> 20) & 0x3ff) / 512; n = [x, y, z]; break; }
                    case 0x22: u = ((p[0] & 0xffff) << 16 >> 16) / 16; v = (p[0] >> 16 << 16 >> 16) / 16; break;
                    case 0x23: vx = (p[0] & 0xffff) << 16 >> 16; vy = p[0] >> 16; vz = (p[1] & 0xffff) << 16 >> 16; vert(); break;
                    case 0x24: vx = s10(p[0] & 0x3ff) << 6; vy = s10((p[0] >> 10) & 0x3ff) << 6; vz = s10((p[0] >> 20) & 0x3ff) << 6; vert(); break;
                    case 0x25: vx = (p[0] & 0xffff) << 16 >> 16; vy = p[0] >> 16; vert(); break;
                    case 0x26: vx = (p[0] & 0xffff) << 16 >> 16; vz = p[0] >> 16; vert(); break;
                    case 0x27: vy = (p[0] & 0xffff) << 16 >> 16; vz = p[0] >> 16; vert(); break;
                    case 0x28: vx = (vx + s10(p[0] & 0x3ff)) << 16 >> 16; vy = (vy + s10((p[0] >> 10) & 0x3ff)) << 16 >> 16; vz = (vz + s10((p[0] >> 20) & 0x3ff)) << 16 >> 16; vert(); break;
                    case 0x40: prim = p[0] & 3; strip = []; parity = 0; break;
                    case 0x41: prim = -1; strip = []; break;
                    default: break;
                }
            }
            polys.push(out);
        }
    });

    return { data: b, scaleShift, bones, materials, textures, palettes, dls, polys, mapOffset: pmap, header: b.slice(0, 0x38) };
}

/* a material's picture as RGBA, or null */
export function materialPicture(bmd, mi) {
    const m = bmd.materials[mi];
    if (!m || m.texture < 0 || !bmd.textures[m.texture]) return null;
    const t = bmd.textures[m.texture];
    const pal = m.palette >= 0 && bmd.palettes[m.palette] ? bmd.palettes[m.palette].data : null;
    return { name: t.name, width: t.width, height: t.height, rgba: decodeTexture({ ...t, pal }) };
}

/* ------------------------------------------------------------ BCA -- */

export function parseBca(src) {
    const b = lz77(src);
    const numBones = rd16(b, 0), frames = rd16(b, 2), loop = rd32(b, 4);
    const ps = rd32(b, 8), pr = rd32(b, 0xc), pt = rd32(b, 0x10), tr = rd32(b, 0x14);
    const k = 2 * Math.PI / 4096;
    const sample = (o, pool, size, scale) => {
        const interp = b[o], step = b[o + 1], start = rd16(b, o + 2);
        const at = i => (size === 4 ? rd32s(b, pool + i * 4) : rd16s(b, pool + i * 2)) * scale;
        const out = new Float32Array(frames);
        for (let f = 0; f < frames; f++) {
            if (!step) out[f] = at(start);
            else if (interp) {
                const h = f >> 1;
                out[f] = (f & 1) && f < frames - 1 ? (at(start + h) + at(start + h + 1)) / 2 : at(start + h);
            } else out[f] = at(start + f);
        }
        return out;
    };
    const tracks = [];
    for (let i = 0; i < numBones; i++) {
        const o = tr + i * 0x24;
        tracks.push({
            scale: [0, 1, 2].map(c => sample(o + c * 4, ps, 4, FX)),
            rot: [3, 4, 5].map(c => sample(o + c * 4, pr, 2, k)),
            trans: [6, 7, 8].map(c => sample(o + c * 4, pt, 4, FX)),
        });
    }
    return { numBones, frames, loop: !!loop, tracks };
}
