'use strict';
/* The game's files, as the port reads them: the folder the launcher
 * unpacked the cartridge into (extracted/dsd/files), and the members of
 * its archives (ARCHIVE/*.narc) under the paths their own file tables give
 * -- data/player/mario_model.bmd lives in arc0.narc. A mod replaces either
 * kind by the same path (files/<path>), so this is also the list of what a
 * mod can replace. */
const fs = require('fs');
const path = require('path');

const FILES = ['extracted', 'dsd', 'files'];

/* the game folder: the one holding the launcher and extracted/, looked for
 * from the given start upwards */
function findRoot(starts) {
    for (const s of starts) {
        let d = s;
        for (let i = 0; d && i < 5; i++) {
            if (fs.existsSync(path.join(d, ...FILES)) || fs.existsSync(path.join(d, 'SM64DSLauncher.exe'))) return d;
            const up = path.dirname(d);
            if (up === d) break;
            d = up;
        }
    }
    return null;
}

const rd16 = (b, o) => b[o] | (b[o + 1] << 8);
const rd32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

/* { path: [offset, end] } for a NARC */
function narcIndex(d) {
    const out = {};
    let o = rd16(d, 0x0c);
    const fatbSize = rd32(d, o + 4), n = rd32(d, o + 8);
    const fat = [];
    for (let i = 0; i < n; i++) fat.push([rd32(d, o + 12 + i * 8), rd32(d, o + 16 + i * 8)]);
    o += fatbSize;
    const fnt = o + 8;
    o += rd32(d, o + 4);
    const img = o + 8;
    const walk = (dir, p) => {
        let q = fnt + rd32(d, fnt + dir * 8);
        let id = rd16(d, fnt + dir * 8 + 4);
        for (;;) {
            const l = d[q++];
            if (!l) break;
            const name = d.toString('latin1', q, q + (l & 0x7f));
            q += l & 0x7f;
            if (l & 0x80) { walk(rd16(d, q) & 0xfff, p + name + '/'); q += 2; }
            else { const [s, e] = fat[id++]; out[p + name] = [img + s, img + e]; }
        }
    };
    walk(0, '');
    return out;
}

class Rom {
    constructor(root) {
        this.root = root;
        this.base = path.join(root, ...FILES);
        this.arcs = {};          /* member path -> { file, at } */
        this.list = [];
        this.scan();
    }
    get ok() { return fs.existsSync(this.base); }
    scan() {
        this.list = [];
        this.arcs = {};
        if (!this.ok) return;
        const walk = rel => {
            let ents = [];
            try { ents = fs.readdirSync(path.join(this.base, rel), { withFileTypes: true }); } catch (_) { return; }
            for (const e of ents) {
                const r = rel ? rel + '/' + e.name : e.name;
                if (e.isDirectory()) walk(r);
                else {
                    this.list.push(r);
                    if (/\.narc$/i.test(e.name)) {
                        try {
                            const d = fs.readFileSync(path.join(this.base, r));
                            for (const [p, at] of Object.entries(narcIndex(d))) {
                                if (this.arcs[p]) continue;
                                this.arcs[p] = { file: r, at };
                                this.list.push(p);
                            }
                        } catch (_) { /* not a NARC this reads */ }
                    }
                }
            }
        };
        walk('');
        this.list = [...new Set(this.list)].sort();
    }
    read(rel) {
        if (!rel || rel.includes('..')) return null;
        const a = this.arcs[rel];
        if (a) {
            const fd = fs.openSync(path.join(this.base, a.file), 'r');
            try {
                const buf = Buffer.alloc(a.at[1] - a.at[0]);
                fs.readSync(fd, buf, 0, buf.length, a.at[0]);
                return new Uint8Array(buf);
            } finally { fs.closeSync(fd); }
        }
        const p = path.join(this.base, rel);
        return fs.existsSync(p) ? new Uint8Array(fs.readFileSync(p)) : null;
    }
}

module.exports = { Rom, findRoot };
