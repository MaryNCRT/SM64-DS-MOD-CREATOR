/* Fewer triangles for a model brought in (modelin.js readModel's
 * description), so it fits where the game keeps its models: the game heap
 * holds every character's BMD unpacked, ~370 KB for everything, and Mario's
 * own body and head are 246 + 206 triangles.
 *
 * Vertex clustering: the model's space cut into cubes, every vertex in a
 * cube moved onto the one nearest the cube's middle, the triangles that
 * fold flat dropped. The cube is the smallest that brings the model under
 * the count asked for (found by halving). Each corner keeps its own UV and
 * material, each vertex its own weights, and the vertex numbers do not
 * change (WEIGHT PAINT's and the shape keys' "mesh:vertex" still hold). */

export function triCount(mdl) {
    return mdl.meshes.reduce((s, m) => s + m.tm.length, 0);
}

function cluster(mdl, cell, lo) {
    const meshes = mdl.meshes.map(m => {
        const nv = m.pos.length / 3;
        const cells = new Map();
        for (let v = 0; v < nv; v++) {
            const k = Math.floor((m.pos[v * 3] - lo[0]) / cell) + ',' + Math.floor((m.pos[v * 3 + 1] - lo[1]) / cell) + ',' + Math.floor((m.pos[v * 3 + 2] - lo[2]) / cell);
            let c = cells.get(k);
            if (!c) { c = { vs: [], s: [0, 0, 0] }; cells.set(k, c); }
            c.vs.push(v);
            for (let i = 0; i < 3; i++) c.s[i] += m.pos[v * 3 + i];
        }
        const rep = new Int32Array(nv);
        for (const c of cells.values()) {
            const mid = c.s.map(x => x / c.vs.length);
            let best = c.vs[0], bd = Infinity;
            for (const v of c.vs) {
                const d = (m.pos[v * 3] - mid[0]) ** 2 + (m.pos[v * 3 + 1] - mid[1]) ** 2 + (m.pos[v * 3 + 2] - mid[2]) ** 2;
                if (d < bd) { bd = d; best = v; }
            }
            for (const v of c.vs) rep[v] = best;
        }
        const tv = [], tuv = [], tn = m.tn ? [] : null, tm = [];
        for (let t = 0; t < m.tm.length; t++) {
            const a = rep[m.tv[t * 3]], b = rep[m.tv[t * 3 + 1]], c = rep[m.tv[t * 3 + 2]];
            if (a === b || b === c || a === c) continue;
            tv.push(a, b, c);
            for (let i = 0; i < 6; i++) tuv.push(m.tuv[t * 6 + i]);
            if (tn) for (let i = 0; i < 9; i++) tn.push(m.tn[t * 9 + i]);
            tm.push(m.tm[t]);
        }
        return { ...m, tv: Uint32Array.from(tv), tuv: Float32Array.from(tuv), tn: tn ? Float32Array.from(tn) : null, tm: Uint32Array.from(tm) };
    });
    return { ...mdl, meshes };
}

/* the model with at most `target` triangles (itself when it has fewer) */
export function decimate(mdl, target) {
    const n = triCount(mdl);
    if (!target || n <= target) return mdl;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const m of mdl.meshes)
        for (let i = 0; i < m.pos.length; i += 3)
            for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], m.pos[i + k]); hi[k] = Math.max(hi[k], m.pos[i + k]); }
    const size = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) || 1;
    let a = size / 4000, b = size / 4, best = null;
    for (let it = 0; it < 22; it++) {
        const c = Math.sqrt(a * b);
        const r = cluster(mdl, c, lo);
        if (triCount(r) <= target) { best = r; b = c; } else a = c;
    }
    return best || cluster(mdl, b, lo);
}
