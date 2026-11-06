/* The DS BIOS LZ77 (type 0x10), packed with the "LZ77" magic in front as
 * the game's own model files carry it (bmd.js lz77 reads both). A greedy
 * match over a 4 KiB window, 3..18 bytes; the BIOS cannot copy from one
 * byte back while it is still writing it, so displacement 1 is avoided
 * (the VRAM-safe form). */
export function lz77Pack(src) {
    const n = src.length;
    const out = [0x4c, 0x5a, 0x37, 0x37, 0x10, n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff];
    const head = new Map();
    const prev = new Int32Array(n).fill(-1);
    const key = i => src[i] | (src[i + 1] << 8) | (src[i + 2] << 16);
    const link = i => { if (i + 2 < n) { const k = key(i); const h = head.get(k); prev[i] = h === undefined ? -1 : h; head.set(k, i); } };
    let i = 0;
    while (i < n) {
        const flagAt = out.length;
        out.push(0);
        let flags = 0;
        for (let bit = 0; bit < 8 && i < n; bit++) {
            let bestLen = 0, bestDisp = 0;
            if (i + 2 < n) {
                let j = head.get(key(i));
                let tries = 0;
                while (j !== undefined && j >= 0 && i - j <= 4096 && tries++ < 256) {
                    const disp = i - j;
                    if (disp >= 2) {
                        let l = 0;
                        while (l < 18 && i + l < n && src[j + l] === src[i + l]) l++;
                        if (l > bestLen) { bestLen = l; bestDisp = disp; if (l === 18) break; }
                    }
                    j = prev[j];
                }
            }
            if (bestLen >= 3) {
                flags |= 0x80 >> bit;
                const d = bestDisp - 1;
                out.push(((bestLen - 3) << 4) | (d >> 8), d & 0xff);
                for (let k = 0; k < bestLen; k++) link(i + k);
                i += bestLen;
            } else {
                out.push(src[i]);
                link(i);
                i++;
            }
        }
        out[flagAt] = flags;
    }
    while (out.length % 4) out.push(0);
    return Uint8Array.from(out);
}
