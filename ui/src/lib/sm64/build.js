/* From the editor to the game's file: what REPLACE MODEL (ModelImport)
 * made -- a .skin on the model's own bones, its parts and their pictures --
 * or the game's model with textures swapped, written as a BMD
 * (bmdwrite.js) for mods/<id>/files/<the model's path>.
 *
 * The engine draws a vertex with ONE bone: each vertex goes to its
 * heaviest influence, at the place it has in that bone's space (the .skin
 * keeps the vertex once per influence, A / w). Shape keys are the editor's
 * only, as they were in MK3: the game has none. */
import { parseSkin } from '../mk3/formats.js';
import { encodeTexture } from './texenc.js';
import { writeBmd } from './bmdwrite.js';

/* any drawable picture (ImageBitmap, canvas, img) as { width, height, rgba } */
export function pictureRgba(im) {
    if (!im) return null;
    if (im.rgba) return im;
    const w = im.width || im.naturalWidth, h = im.height || im.naturalHeight;
    const c = new OffscreenCanvas(w, h);
    const g = c.getContext('2d');
    g.drawImage(im, 0, 0);
    return { width: w, height: h, rgba: new Uint8Array(g.getImageData(0, 0, w, h).data.buffer) };
}

/* What fits: the game heap keeps every character's BMD unpacked, with
 * about 370 KB free for everything after boot -- a body of 234 KB and a
 * head of 175 KB were enough to end in Crash(). Mario's own are 12 KB and
 * 10 KB. A model past `max` is written all the same, with a warning: the
 * limit is the game's, not this tool's. */
export const BUDGET = { warn: 40 * 1024, max: 64 * 1024 };
export const sizeOk = bytes => (bytes.rawSize ?? bytes.length) <= BUDGET.max;
export function checkSize(bytes) {
    return bytes;
}
export function sizeWarning(bytes) {
    const n = bytes.rawSize ?? bytes.length;
    if (n > BUDGET.max)
        return ('EL MODELO OCUPA ' + (n / 1024).toFixed(0) + ' KB Y EL JUEGO SOLO TIENE SITIO PARA ' + BUDGET.max / 1024 + ' KB POR MODELO (PUEDE CERRARSE AL CARGARLO). SI PASA, BAJA LOS POLÍGONOS O EL TAMAÑO DE LAS TEXTURAS.');
    return '';
}

const cleanName = s => String(s || 'tex').replace(/\.\w+$/, '').replace(/[^\w-]+/g, '_').slice(0, 24) || 'tex';

/* one block's triangles first..first+count as draw triangles, the UVs in
 * texels of a W x H texture */
function blockTris(blk, first, count, W, H) {
    const tris = [];
    const vert = v => {
        let k = 0, best = -1;
        for (let j = 0; j < 4; j++) {
            const b = blk.bones[v * 4 + j], w = blk.weights[v * 4 + j];
            if (b !== 0xff && w > best) { best = w; k = j; }
        }
        const w = blk.weights[v * 4 + k] || 1;
        const a = blk.a.subarray(v * 12 + k * 3, v * 12 + k * 3 + 3);
        const n = blk.n.subarray(v * 12 + k * 3, v * 12 + k * 3 + 3);
        return { bone: blk.bones[v * 4 + k], pos: [a[0] / w, a[1] / w, a[2] / w], nrm: [n[0] / w, n[1] / w, n[2] / w] };
    };
    for (let t = first; t < first + count; t++) {
        const tri = [];
        for (let c = 0; c < 3; c++) {
            const x = vert(blk.tri[t * 3 + c]);
            x.uv = [blk.triUv[t * 6 + c * 2] * W, blk.triUv[t * 6 + c * 2 + 1] * H];
            tri.push(x);
        }
        tris.push(tri);
    }
    return tris;
}

/* the game's texture index of a stem, or -1 */
const texIndex = (f, stem) => f.bmd.textures.findIndex(t => t.name === stem);

/* REPLACE MODEL's answer as a BMD. o.maxTex the largest texture side. */
export function bmdFromImport(f, { r, mdl }, o = {}) {
    const blocks = parseSkin(r.bytes);
    const mats = [], draws = [];
    const key = new Map();               /* one BMD material per what it draws */
    const encs = new Map();
    const report = { textures: 0, replaced: 0, game: 0 };
    blocks.forEach((blk, bi) => {
        const om = f.bmd.materials[f.blockMat[bi]] || f.bmd.materials[0];
        const ownTex = om && om.texture >= 0 ? om.texture : -1;
        const parts = r.parts[bi] && r.parts[bi].length ? r.parts[bi] : [{ mat: -1, first: 0, count: blk.numTris }];
        for (const p of parts) {
            const M = p.mat >= 0 ? mdl.materials[p.mat] : null;
            let spec, k, W = 1, H = 1;
            if (!M || (!M.image && (M.game || M.rep))) {
                /* the game's own texture, as it is */
                const ti = M && M.rep ? texIndex(f, M.rep) : ownTex;
                const t = f.bmd.textures[ti];
                if (t) { W = t.width; H = t.height; }
                k = 'g' + bi + ':' + ti;
                spec = { name: om.name, template: om.raw, texture: ti >= 0 ? { orig: ti } : null, alpha: om.alpha };
                report.game++;
            } else {
                const pic = pictureRgba(M.image) || null;
                let enc = encs.get(p.mat);
                if (!enc) {
                    enc = pic ? encodeTexture(pic, o.maxTex || 128) : encodeTexture({ width: 8, height: 8, rgba: solid(M.color) }, 8);
                    encs.set(p.mat, enc);
                }
                W = enc.width; H = enc.height;
                const stem = String(M.file || M.name || '').replace(/\.\w+$/, '');
                const ti = M.rep ? texIndex(f, M.rep) : texIndex(f, stem);
                if (ti >= 0) {
                    /* its picture saved as that game texture */
                    k = 'r' + ti;
                    spec = { name: om.name, template: om.raw, texture: { replace: ti, enc }, alpha: M.alpha ? 1 : om.alpha };
                    report.replaced++;
                } else {
                    k = 'n' + p.mat + ':' + bi;
                    spec = { name: cleanName(M.name), template: om.raw, texture: { name: cleanName(M.file || M.name), enc }, alpha: 1 };
                    report.textures++;
                }
            }
            let mi = key.get(k);
            if (mi === undefined) {
                /* the block's first material keeps the game's name (the game
                 * finds materials by name: the eyes' blinking, a hidden cap) */
                if (mats.some(m => m.name === spec.name)) spec.name = spec.name + '_' + mats.length;
                mi = mats.length;
                mats.push(spec);
                key.set(k, mi);
            }
            draws.push({ mat: mi, tris: blockTris(blk, p.first, p.count, W, H) });
        }
    });
    /* the game's materials the model left unused stay, by name, so the
     * game can still find (and hide or animate) them */
    for (const om of f.bmd.materials)
        if (!mats.some(m => m.name === om.name))
            mats.push({ name: om.name, template: om.raw, texture: om.texture >= 0 ? { orig: om.texture } : null, alpha: om.alpha });
    const bytes = writeBmd(f.bmd, mats, merge(draws));
    return { bytes, report, tris: draws.reduce((s, d) => s + d.tris.length, 0), size: bytes.rawSize };
}

/* the game's own model, its textures swapped: repl { textureIndex: picture } */
export function bmdWithTextures(f, repl, o = {}) {
    const mats = f.bmd.materials.map(m => ({ name: m.name, template: m.raw, texture: m.texture >= 0 ? { orig: m.texture } : null, alpha: m.alpha }));
    for (const [ti, pic] of Object.entries(repl)) {
        const enc = encodeTexture(pictureRgba(pic), o.maxTex || 128);
        const mi = f.bmd.materials.findIndex(m => m.texture === Number(ti));
        if (mi >= 0) mats[mi].texture = { replace: Number(ti), enc };
        else mats.push({ name: f.bmd.textures[ti].name, template: null, texture: { replace: Number(ti), enc }, alpha: 1 });
    }
    /* the display lists as they are, the UVs in the new texture's texels */
    const draws = f.bmd.polys.map(p => {
        const m = f.bmd.materials[p.material];
        const t = m && m.texture >= 0 ? f.bmd.textures[m.texture] : null;
        const sp = mats[p.material] && mats[p.material].texture && mats[p.material].texture.enc;
        const kx = t && sp ? (sp.width / t.width) * (m.texScale[0] || 1) : (m ? m.texScale[0] || 1 : 1);
        const ky = t && sp ? (sp.height / t.height) * (m.texScale[1] || 1) : (m ? m.texScale[1] || 1 : 1);
        const tris = [];
        for (let i = 0; i < p.bone.length; i += 3)
            tris.push([0, 1, 2].map(c => {
                const k = i + c;
                return { bone: p.bone[k], pos: p.pos.slice(k * 3, k * 3 + 3), nrm: p.nrm.slice(k * 3, k * 3 + 3), uv: [p.uv[k * 2] * kx, p.uv[k * 2 + 1] * ky] };
            }));
        return { mat: p.material, tris };
    });
    return writeBmd(f.bmd, mats, draws);
}

/* draws of the same material, one display list */
function merge(draws) {
    const by = new Map();
    for (const d of draws) {
        if (!by.has(d.mat)) by.set(d.mat, { mat: d.mat, tris: [] });
        by.get(d.mat).tris.push(...d.tris);
    }
    return [...by.values()];
}

function solid(c) {
    const out = new Uint8Array(8 * 8 * 4);
    const [r, g, b] = c || [180, 180, 180];
    for (let i = 0; i < 64; i++) { out[i * 4] = r; out[i * 4 + 1] = g; out[i * 4 + 2] = b; out[i * 4 + 3] = 255; }
    return out;
}

const blank = () => ({ width: 8, height: 8, rgba: new Uint8Array(8 * 8 * 4).fill(255) });

/* a texture taken out: an 8 x 8 white picture under its name (the game
 * finds textures by name, the eyes' animation among them; the surface is
 * then drawn in its plain lit colour) */
export function bmdWithoutTextures(f, list) {
    const repl = {};
    for (const ti of list) repl[ti] = blank();
    return bmdWithTextures(f, repl, { maxTex: 8 });
}

/* the model taken out: nothing drawn (one triangle of no size, so the game
 * still has a display list to walk), its materials and textures kept by
 * name and shrunk -- a character whose new body brings its own head drops
 * the game's head this way */
export function bmdEmpty(f) {
    const mats = f.bmd.materials.map(m => ({ name: m.name, template: m.raw, texture: m.texture >= 0 ? { replace: m.texture, enc: encodeTexture(blank(), 8) } : null, alpha: m.alpha }));
    /* every texture small, those no material draws too */
    f.bmd.textures.forEach((t, ti) => {
        if (!mats.some(m => m.texture && m.texture.replace === ti)) mats.push({ name: t.name + '_x', template: null, texture: { replace: ti, enc: encodeTexture(blank(), 8) }, alpha: 1 });
    });
    const bone = f.bmd.polys.length ? f.bmd.polys[0].bone[0] : 0;
    const v = { bone, pos: [0, 0, 0], nrm: [0, 1, 0], uv: [0, 0] };
    return writeBmd(f.bmd, mats, [{ mat: 0, tris: [[v, v, v]] }]);
}
