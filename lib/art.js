'use strict';
/* The launcher's own look, read out of SM64DSLauncher.exe at run time --
 * nothing of it ships with the Mod Creator. The launcher is a .NET
 * single-file bundle; SM64DSLauncher.Ava.dll inside it holds the Avalonia
 * resources (/art/*.png and the fonts), indexed by path. Cached in the
 * Mod Creator's user folder against the launcher's size and date. */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const SIG = Buffer.from([0x8b, 0x12, 0x02, 0xb9, 0x6a, 0x61, 0x20, 0x38, 0x72, 0x7b, 0x93, 0x02, 0x14, 0xd7, 0xa0, 0x32,
    0x13, 0xf5, 0xb9, 0xe6, 0xef, 0xae, 0x33, 0x18, 0xee, 0x3b, 0x2d, 0xce, 0x24, 0xb3, 0x6a, 0xae]);

function str7(d, o) {
    let n = 0, s = 0;
    for (;;) { const b = d[o++]; n |= (b & 0x7f) << s; s += 7; if (b < 0x80) break; }
    return [d.toString('utf8', o, o + n), o + n];
}

/* the bundle's member by name */
function bundleMember(d, want) {
    const i = d.indexOf(SIG);
    if (i < 8) return null;
    const hdr = Number(d.readBigInt64LE(i - 8));
    const major = d.readUInt32LE(hdr), count = d.readInt32LE(hdr + 8);
    let o = hdr + 12;
    [, o] = str7(d, o);
    if (major >= 2) o += 40;
    for (let k = 0; k < count; k++) {
        const off = Number(d.readBigInt64LE(o)), size = Number(d.readBigInt64LE(o + 8));
        o += 16;
        let csz = 0;
        if (major >= 6) { csz = Number(d.readBigInt64LE(o)); o += 8; }
        o += 1;
        let name;
        [name, o] = str7(d, o);
        if (name === want) {
            const raw = d.subarray(off, off + (csz || size));
            return csz ? zlib.inflateRawSync(raw) : Buffer.from(raw);
        }
    }
    return null;
}

/* !AvaloniaResources: int32 index size, then { version, count, entries
 * (7-bit-prefixed path, int32 offset, int32 size) }, then the data */
function avaloniaResources(dll) {
    const probe = dll.indexOf(Buffer.from('/art/'));
    if (probe < 0) return {};
    const start = probe - 13;
    const isz = dll.readInt32LE(start);
    let o = start + 4;
    const base = o + isz;
    const count = dll.readInt32LE(o + 4);
    o += 8;
    const out = {};
    for (let k = 0; k < count; k++) {
        const n = dll[o++];
        const name = dll.toString('utf8', o, o + n);
        o += n;
        const off = dll.readInt32LE(o), size = dll.readInt32LE(o + 4);
        o += 8;
        out[name] = dll.subarray(base + off, base + off + size);
    }
    return out;
}

/* { name: data URL } for /art/*, or {} when there is no launcher */
function launcherArt(root, cacheDir) {
    const exe = path.join(root || '', 'SM64DSLauncher.exe');
    if (!root || !fs.existsSync(exe)) return {};
    const st = fs.statSync(exe);
    const stamp = st.size + '-' + Math.floor(st.mtimeMs);
    const cache = path.join(cacheDir, 'launcher-art.json');
    try {
        const c = JSON.parse(fs.readFileSync(cache, 'utf8'));
        if (c.stamp === stamp) return c.art;
    } catch (_) { /* first run */ }
    const art = {};
    try {
        const dll = bundleMember(fs.readFileSync(exe), 'SM64DSLauncher.Ava.dll');
        if (dll) {
            for (const [name, data] of Object.entries(avaloniaResources(dll))) {
                if (!name.startsWith('/art/')) continue;
                const ext = path.extname(name).slice(1).toLowerCase();
                const mime = ext === 'png' ? 'image/png' : ext === 'ttf' ? 'font/ttf' : ext === 'otf' ? 'font/otf' : null;
                if (mime) art[name.slice(5)] = 'data:' + mime + ';base64,' + data.toString('base64');
            }
        }
    } catch (_) { /* a launcher this does not read: the plain look */ }
    try { fs.mkdirSync(cacheDir, { recursive: true }); fs.writeFileSync(cache, JSON.stringify({ stamp, art })); } catch (_) { /* no cache */ }
    return art;
}

module.exports = { launcherArt };
