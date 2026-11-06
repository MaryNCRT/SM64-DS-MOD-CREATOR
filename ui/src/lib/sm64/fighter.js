/* A Super Mario 64 DS model as the MK3 tools know a fighter: the rig
 * (rig.js makeRig: .bones, .skin blocks, one long animation), its bind
 * pose, names, mesh topology and weights, and the animations as clips.
 *
 * What the engine does that this keeps:
 *   - a bone's rest is the BMD's own scale/rotation/translation (0x10..0x2c
 *     of the 0x40-byte record), and the rest is a T-pose, so the bind pose
 *     IS frame 0 -- there is nothing to solve as MK3's bindPose does;
 *   - every vertex rides ONE bone (the display list's MTX_RESTORE picks the
 *     matrix through the group's transform list and the header's
 *     matrix->bone map), stored in that bone's space, scaled by
 *     2^scaleShift;
 *   - an animation (BCA) turns AND moves every bone (rig.js anim.trans), as
 *     func_0204547c fills its per-bone record; the scale tracks are left out
 *     of the preview (they are kept when a model is written back);
 *   - a block is one material: the texture and its UVs (texels / size, v
 *     down as the DS draws them). */
import { parseBmd, parseBca, materialPicture, eulerMat, decodeTexture } from './bmd.js';
import { makeRig, meshTopology, vertexWeights, framePose, matToQuat, boneNames, mul3, vmul } from '../mk3/rig.js';

/* the playable characters, as the game files them (arc0.narc) */
export const CHARACTERS = [
    { id: 'mario', name: 'Mario', body: 'data/player/mario_model.bmd', heads: ['data/player/mario_head_cap.bmd', 'data/player/mario_head_nocap.bmd'], prefix: 'M_' },
    { id: 'luigi', name: 'Luigi', body: 'data/player/luigi_model.bmd', heads: ['data/player/luigi_head_cap.bmd', 'data/player/luigi_head_nocap.bmd'], prefix: 'L_' },
    { id: 'wario', name: 'Wario', body: 'data/player/wario_model.bmd', heads: ['data/player/wario_head_cap.bmd', 'data/player/wario_head_nocap.bmd'], prefix: 'W_' },
    { id: 'yoshi', name: 'Yoshi', body: 'data/player/yoshi_model.bmd', heads: ['data/player/yoshi_head.bmd'], prefix: 'Y_' },
];
const PREFIXES = CHARACTERS.map(c => c.prefix);

/* the SM64DS bone names, as the MK3 roles (retarget.js reads them) */
const ROLE = {
    skl_root: 'hips', spin: 'chest', face_1: 'head', head: 'head', neck: 'neck',
    leg_l1: 'thigh.L', leg_l2: 'shin.L', ankle_l1: 'foot.L', leg_r1: 'thigh.R', leg_r2: 'shin.R', ankle_r1: 'foot.R',
    arm_l1: 'upperarm.L', arm_l2: 'forearm.L', wrist_l1: 'hand.L', arm_r1: 'upperarm.R', arm_r2: 'forearm.R', wrist_r1: 'hand.R',
};

/* a bone's rest, local to its parent: { R, T } row-vector */
function restLocal(bn) {
    const R = eulerMat(...bn.rot).map((x, k) => x * bn.scale[Math.floor(k / 3)]);
    return { R, T: bn.trans.slice() };
}

/* which animations a model can play: same number of bones, its own
 * prefix or no character prefix at all */
export function animsFor(files, model, bones, prefix) {
    const dir = model.slice(0, model.lastIndexOf('/') + 1);
    return files.filter(p => p.endsWith('.bca') && p.startsWith(dir)).filter(p => {
        const n = p.slice(dir.length);
        const pre = PREFIXES.find(x => n.startsWith(x));
        return !pre || !prefix || pre === prefix;
    });
}

/* Load a model and the animations given: rom.read(path) -> bytes.
 * Returns the MK3 fighter shape plus { bmd, labels, pictures, heads }. */
export async function loadModel(rom, ch, animPaths = [], o = {}) {
    const bytes = await rom.read(ch.body);
    if (!bytes) throw new Error(ch.body + ' no está en tu ROM');
    const bmd = parseBmd(bytes);
    const nb = bmd.bones.length;

    /* .bones: parent, children, depth-first order, offsets (the rest) */
    const parent = new Int32Array(nb).fill(-1), children = Array.from({ length: nb }, () => []);
    bmd.bones.forEach((bn, i) => { if (bn.parent >= 0 && bn.parent < nb && bn.parent !== i) { parent[i] = bn.parent; children[bn.parent].push(i); } });
    const roots = [];
    for (let i = 0; i < nb; i++) if (parent[i] < 0) roots.push(i);
    /* a BMD may have several top bones; the first is the root, the rest
     * hang from it so the rig has one tree */
    for (const r of roots.slice(1)) { parent[r] = roots[0]; children[roots[0]].push(r); }
    const root = roots[0];
    const order = [];
    (function walk(i) { order.push(i); for (const c of children[i]) walk(c); })(root);
    const rest = bmd.bones.map(restLocal);
    /* o.attach { R, T }: the body bone the model rides (a head on face_1),
     * at rest. The root is put there, so the model stands where the game
     * draws it, upright in the body's space -- what an imported head is
     * fitted to -- while its vertices are still kept in its own bones'
     * space, which is what its BMD holds (the bone records are not changed) */
    if (o.attach) {
        const r = rest[roots[0]], A = o.attach;
        rest[roots[0]] = { R: mul3(r.R, A.R), T: vmul(r.T, A.R).map((x, k) => x + A.T[k]) };
    }
    const offset = new Float32Array(nb * 3);
    rest.forEach((r, i) => offset.set(r.T, i * 3));
    const bones = { num: nb, offset, children, parent, root, order };

    /* .skin: a block a material, each vertex once (bone + place), a UV per
     * triangle corner */
    const byMat = new Map();
    for (const p of bmd.polys) {
        if (!byMat.has(p.material)) byMat.set(p.material, []);
        byMat.get(p.material).push(p);
    }
    const mats = [...byMat.keys()].sort((a, b) => a - b);
    const pictures = {};
    const skin = [], blockTex = [], blockMat = [];
    for (const mi of mats) {
        let pic = materialPicture(bmd, mi);
        /* a texture with numbered looks (Luigi's luigi_head_1 / _2): the
         * file can name another than the one the game wears -- _2 is the
         * see-through vanish cap's -- so the model is shown in _1, its
         * plain look (the BMD written back keeps the file's own) */
        const tn = pic && /^(.*)_(\d+)$/.exec(pic.name);
        if (tn && tn[2] !== '1') {
            const t1 = bmd.textures.findIndex(t => t.name === tn[1] + '_1');
            const p1 = bmd.palettes.findIndex(p => p.name === tn[1] + '_1_pl');
            if (t1 >= 0 && p1 >= 0) {
                const t = bmd.textures[t1];
                pic = { name: t.name, width: t.width, height: t.height, rgba: decodeTexture({ ...t, pal: bmd.palettes[p1].data }) };
            }
        }
        const m = bmd.materials[mi];
        const stem = (pic ? pic.name : m.name) || 'mat' + mi;
        if (pic) pictures[stem] = pic;
        /* the texture matrix's scale (the eyes': 2 across, mirrored) is in
         * the UVs, so a material written back needs none */
        const W = (pic ? pic.width : 1) / (m.texScale[0] || 1), H = (pic ? pic.height : 1) / (m.texScale[1] || 1);
        const key = new Map(), vb = [], va = [], vn = [], tri = [], triUv = [], vc = [];
        for (const p of byMat.get(mi)) {
            const n = p.bone.length;
            for (let i = 0; i < n; i++) {
                const b = p.bone[i] < nb ? p.bone[i] : root;
                const x = p.pos[i * 3], y = p.pos[i * 3 + 1], z = p.pos[i * 3 + 2];
                const k = b + ':' + x.toFixed(5) + ':' + y.toFixed(5) + ':' + z.toFixed(5);
                let v = key.get(k);
                if (v === undefined) {
                    v = vb.length;
                    key.set(k, v);
                    vb.push(b);
                    va.push(x, y, z);
                    vn.push(p.nrm[i * 3], p.nrm[i * 3 + 1], p.nrm[i * 3 + 2]);
                    vc.push(p.col[i * 3], p.col[i * 3 + 1], p.col[i * 3 + 2]);
                }
                tri.push(v);
                triUv.push(p.uv[i * 2] / W, p.uv[i * 2 + 1] / H);
            }
        }
        const nv = vb.length;
        const blk = {
            numVerts: nv, numTris: tri.length / 3,
            bones: new Uint8Array(nv * 4).fill(0xff), weights: new Float32Array(nv * 4),
            a: new Float32Array(nv * 12), n: new Float32Array(nv * 12),
            tri: Uint32Array.from(tri), triUv: Float32Array.from(triUv), colors: Uint8Array.from(vc),
        };
        for (let v = 0; v < nv; v++) {
            blk.bones[v * 4] = vb[v];
            blk.weights[v * 4] = 1;
            blk.a.set(va.slice(v * 3, v * 3 + 3), v * 12);
            blk.n.set(vn.slice(v * 3, v * 3 + 3), v * 12);
        }
        skin.push(blk);
        blockTex.push(stem);
        blockMat.push(mi);
    }
    if (!skin.length) throw new Error('el modelo no dibuja triángulos');
    /* the textures no material draws now (the eyes' other frames, swapped
     * in by the game's texture animations): their palette by name */
    bmd.textures.forEach((t, ti) => {
        if (pictures[t.name]) return;
        const mi = bmd.materials.findIndex(m => m.texture === ti);
        let pi = mi >= 0 ? bmd.materials[mi].palette : bmd.palettes.findIndex(p => p.name === t.name + '_pl');
        if (pi < 0 && bmd.palettes.length) pi = Math.min(ti, bmd.palettes.length - 1);
        const pal = pi >= 0 ? bmd.palettes[pi].data : null;
        pictures[t.name] = { name: t.name, width: t.width, height: t.height, rgba: decodeTexture({ ...t, pal }) };
    });
    skin.counted = true;

    /* the animation: frame 0 the rest (the T-pose the mesh was made in),
     * then each BCA's frames, as clips */
    const clips = [{ name: 'T-POSE', from: 0, to: 0, file: null }];
    const loaded = [];
    for (const p of animPaths) {
        try {
            const raw = await rom.read(p);
            if (!raw) continue;
            const a = parseBca(raw);
            if (a.numBones !== nb || !a.frames) continue;
            loaded.push({ p, a });
        } catch { /* not a BCA this reads */ }
    }
    const frames = 1 + loaded.reduce((s, x) => s + x.a.frames, 0);
    const quat = new Float32Array(frames * nb * 4), trans = new Float32Array(frames * nb * 3), rootT = new Float32Array(frames * 3);
    const put = (f, get) => {
        order.forEach((i, k) => {
            const { R, T } = get(i);
            /* row-vector R: matToQuat inverts quatToMat's row form */
            quat.set(matToQuat(orthonormal(R)), (f * nb + k) * 4);
            trans.set(T, (f * nb + k) * 3);
            if (k === 0) rootT.set(T, f * 3);
        });
    };
    put(0, i => rest[i]);
    let at = 1;
    for (const { p, a } of loaded) {
        /* a bone whose place does not move in the animation keeps the
         * model's own: the shared animations carry Mario's proportions on
         * every bone, and Wario's and Yoshi's arms and legs are their own */
        const moves = a.tracks.map(t => t.trans.some(ch => { let lo = Infinity, hi = -Infinity; for (const v of ch) { if (v < lo) lo = v; if (v > hi) hi = v; } return hi - lo > 1e-3; }));
        for (let f = 0; f < a.frames; f++)
            put(at + f, i => {
                const t = a.tracks[i];
                const T = moves[i] || i === root ? [t.trans[0][f], t.trans[1][f], t.trans[2][f]] : rest[i].T;
                return { R: eulerMat(t.rot[0][f], t.rot[1][f], t.rot[2][f]), T };
            });
        const name = p.split('/').pop().replace(/\.bca$/i, '');
        clips.push({ name, from: at, to: at + a.frames - 1, file: p, loop: a.loop });
        at += a.frames;
    }
    const anim = { frames, bones: nb, root: rootT, quat, trans };

    const rig = makeRig(bones, skin, anim);
    const bindPose = framePose(rig, 0);
    const labels = bmd.bones.map(b => b.name || 'bone');
    /* the roles: by the game's names, else rig.js's reading of the shape */
    let names = labels.map(n => ROLE[n] || null);
    if (names.filter(Boolean).length < 6) names = boneNames(rig, bindPose);
    const seen = new Set();
    names = names.map((n, i) => (n && !seen.has(n) ? (seen.add(n), n) : 'bone_' + String(i).padStart(2, '0') + '_' + labels[i]));
    if (!names.includes('hips')) names[root] = 'root';
    const topo = meshTopology(rig);
    const weights = vertexWeights(rig, topo);

    return {
        ch: { ...ch, file: ch.body.split('/').pop().replace(/\.bmd$/i, '') },
        rig, bind: { pose: bindPose, frame: 0, error: 0 }, tpose: bindPose,
        names, labels, topo, weights, blockTex, blockMat, parts: skin.map(() => []),
        variants: [blockTex[0]], clips, frameNames: [], attach: [],
        bmd, pictures, restLocal: rest, attach: o.attach || null,
    };
}

/* The fighter as the DS will draw it: every vertex on its heaviest bone
 * alone (build.js writes the BMD the same way). */
export function rigidify(f) {
    const skin = f.rig.skin.map(blk => {
        const nv = blk.numVerts;
        const bones = new Uint8Array(nv * 4).fill(0xff), weights = new Float32Array(nv * 4);
        const a = new Float32Array(nv * 12), n = new Float32Array(nv * 12);
        for (let v = 0; v < nv; v++) {
            let k = 0, best = -1;
            for (let j = 0; j < 4; j++) if (blk.bones[v * 4 + j] !== 0xff && blk.weights[v * 4 + j] > best) { best = blk.weights[v * 4 + j]; k = j; }
            const w = blk.weights[v * 4 + k] || 1;
            bones[v * 4] = blk.bones[v * 4 + k];
            weights[v * 4] = 1;
            for (let c = 0; c < 3; c++) { a[v * 12 + c] = blk.a[v * 12 + k * 3 + c] / w; n[v * 12 + c] = blk.n[v * 12 + k * 3 + c] / w; }
        }
        return { ...blk, bones, weights, a, n };
    });
    skin.counted = f.rig.skin.counted;
    const rig = makeRig(f.rig.bones, skin, f.rig.anim);
    const topo = meshTopology(rig);
    return { ...f, rig, topo, weights: vertexWeights(rig, topo), fitted: null };
}

/* a 3x3 with scale folded in, its rotation alone (columns normalised) */
function orthonormal(R) {
    const r = [R.slice(0, 3), R.slice(3, 6), R.slice(6, 9)].map(v => { const l = Math.hypot(...v) || 1; return v.map(x => x / l); });
    return [...r[0], ...r[1], ...r[2]];
}

/* where a head model hangs: the body bone it rides (face_1 / head) */
export function headBone(f) {
    let i = f.labels.indexOf('face_1');
    if (i < 0) i = f.names.indexOf('head');
    return i;
}
