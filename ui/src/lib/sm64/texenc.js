/* Pictures to DS textures, for a BMD the game draws.
 *
 *   opaque, or holes only     format 4 (256 colours), colour 0 the hole
 *   see-through in between    format 1 (A3I5: 32 colours, 8 alpha levels)
 *
 * The size is a power of two from 8 to `max` (the DS's TEXIMAGE_PARAM
 * holds 8 << n); the picture is resampled to it. Colours are found by
 * median cut in BGR555, as the hardware stores them. */

const pow2 = (n, max) => { let s = 8; while (s < n && s < max) s <<= 1; return s; };

/* bilinear resample of RGBA to w x h */
export function resample(src, sw, sh, w, h) {
    if (sw === w && sh === h) return src;
    const out = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
            const fx = ((x + 0.5) * sw) / w - 0.5, fy = ((y + 0.5) * sh) / h - 0.5;
            const x0 = Math.max(0, Math.floor(fx)), y0 = Math.max(0, Math.floor(fy));
            const x1 = Math.min(sw - 1, x0 + 1), y1 = Math.min(sh - 1, y0 + 1);
            const tx = Math.min(1, Math.max(0, fx - x0)), ty = Math.min(1, Math.max(0, fy - y0));
            for (let c = 0; c < 4; c++) {
                const a = src[(y0 * sw + x0) * 4 + c], b = src[(y0 * sw + x1) * 4 + c];
                const d = src[(y1 * sw + x0) * 4 + c], e = src[(y1 * sw + x1) * 4 + c];
                out[(y * w + x) * 4 + c] = Math.round((a * (1 - tx) + b * tx) * (1 - ty) + (d * (1 - tx) + e * tx) * ty);
            }
        }
    return out;
}

const to555 = (r, g, b) => (r >> 3) | ((g >> 3) << 5) | ((b >> 3) << 10);

/* median cut: up to n colours (555) for the given pixels' colours */
function medianCut(cols, n) {
    if (!cols.length) return [0];
    let boxes = [cols];
    const ch = (c, k) => (c >> (k * 5)) & 31;
    while (boxes.length < n) {
        let bi = -1, best = 0, bk = 0;
        boxes.forEach((b, i) => {
            if (b.length < 2) return;
            for (let k = 0; k < 3; k++) {
                let lo = 31, hi = 0;
                for (const c of b) { const v = ch(c, k); if (v < lo) lo = v; if (v > hi) hi = v; }
                if (hi - lo > best) { best = hi - lo; bi = i; bk = k; }
            }
        });
        if (bi < 0) break;
        const b = boxes[bi].sort((x, y) => ch(x, bk) - ch(y, bk));
        const mid = b.length >> 1;
        boxes.splice(bi, 1, b.slice(0, mid), b.slice(mid));
    }
    return boxes.map(b => {
        const s = [0, 0, 0];
        for (const c of b) for (let k = 0; k < 3; k++) s[k] += ch(c, k);
        return s.map(v => Math.round(v / b.length)).reduce((a, v, k) => a | (v << (k * 5)), 0);
    });
}

function nearest(pal, c, from = 0) {
    let bi = from, bd = 1e9;
    const r = c & 31, g = (c >> 5) & 31, b = (c >> 10) & 31;
    for (let i = from; i < pal.length; i++) {
        const p = pal[i], d = (r - (p & 31)) ** 2 + (g - ((p >> 5) & 31)) ** 2 + (b - ((p >> 10) & 31)) ** 2;
        if (d < bd) { bd = d; bi = i; if (!d) break; }
    }
    return bi;
}

/* { format, width, height, data, palette (Uint8Array, 555 words),
 *   color0, param (TEXIMAGE_PARAM without repeat bits) } */
export function encodeTexture({ width, height, rgba }, max = 128) {
    const w = pow2(width, max), h = pow2(height, max);
    const px = resample(rgba, width, height, w, h);
    const n = w * h;
    let holes = false, partial = false;
    for (let i = 0; i < n; i++) {
        const a = px[i * 4 + 3];
        if (a < 16) holes = true;
        else if (a < 240) partial = true;
    }
    const cols = [];
    const seen = new Map();
    for (let i = 0; i < n; i++) {
        if (px[i * 4 + 3] < 16) continue;
        const c = to555(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]);
        seen.set(c, (seen.get(c) || 0) + 1);
    }
    for (const c of seen.keys()) cols.push(c);
    let format, data, pal, color0 = false;
    if (partial) {
        format = 1;
        pal = medianCut(cols, 32);
        data = new Uint8Array(n);
        const memo = new Map();
        for (let i = 0; i < n; i++) {
            const a = Math.round((px[i * 4 + 3] * 7) / 255);
            const c = to555(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]);
            let k = memo.get(c);
            if (k === undefined) { k = nearest(pal, c); memo.set(c, k); }
            data[i] = (a << 5) | k;
        }
    } else {
        format = 4;
        color0 = holes;
        const base = holes ? 1 : 0;
        pal = (holes ? [0] : []).concat(cols.length <= 256 - base ? cols : medianCut(cols, 256 - base));
        data = new Uint8Array(n);
        const memo = new Map();
        for (let i = 0; i < n; i++) {
            if (holes && px[i * 4 + 3] < 128) { data[i] = 0; continue; }
            const c = to555(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]);
            let k = memo.get(c);
            if (k === undefined) { k = nearest(pal, c, base); memo.set(c, k); }
            data[i] = k;
        }
    }
    /* palettes are loaded in 8-byte steps */
    while (pal.length % 4) pal.push(0);
    const palette = new Uint8Array(pal.length * 2);
    pal.forEach((c, i) => { palette[i * 2] = c & 0xff; palette[i * 2 + 1] = c >> 8; });
    const lg = s => Math.log2(s / 8);
    const param = (format << 26) | (lg(w) << 20) | (lg(h) << 23) | (color0 ? 1 << 29 : 0);
    return { format, width: w, height: h, data, palette, color0, param };
}
