'use strict';
/* The game heap made larger, in the port itself, as the MK3 port's
 * engine heap was (commit 4f84d140, "limeMalloc's heap 2 GB").
 *
 * walk_window.exe's main sizes the game heap as the ROM does, plus what
 * the port adds for online play:
 *
 *     call port::hub_game_heap_extra     ; SM64DS_HUB_HEAP_EXTRA, or 0
 *     add  eax, 0x3b000                  ; the ROM's own size
 *     push 0
 *     push eax
 *     ...
 *     call mHeap::Heap_t::InitializeGameHeap
 *
 * and every character's BMD lives in it unpacked: ~370 KB free after boot,
 * which a model brought in fills at once (Crash() as the level loads).
 * The heap comes out of the root heap, 32 MB with ~31 MB free, so the
 * ROM's 0x3b000 is raised there -- the one `add eax, imm32` before
 * `push 0; push eax` in the file -- and the original kept beside it. */
const fs = require('fs');
const path = require('path');

const ROM_SIZE = 0x3b000;
const PAT = Buffer.from([0x6a, 0x00, 0x50]);          /* push 0; push eax */

function find(d) {
    /* 05 imm32 6a 00 50, imm32 the ROM's size or one this file wrote */
    const hits = [];
    for (let i = d.indexOf(PAT); i >= 5; i = d.indexOf(PAT, i + 1)) {
        if (d[i - 5] !== 0x05) continue;
        const v = d.readUInt32LE(i - 4);
        if (v === ROM_SIZE || (v > ROM_SIZE && v <= ROM_SIZE + 0x1000000 && (v - ROM_SIZE) % 0x10000 === 0)) hits.push({ at: i - 4, v });
    }
    return hits.length === 1 ? hits[0] : null;
}

function state(root) {
    const exe = path.join(root || '', 'walk_window.exe');
    if (!root || !fs.existsSync(exe)) return { ok: false, why: 'no walk_window.exe' };
    const h = find(fs.readFileSync(exe));
    if (!h) return { ok: false, why: 'esta versión del juego no tiene la instrucción esperada' };
    return { ok: true, size: h.v, extra: h.v - ROM_SIZE, backup: fs.existsSync(exe + '.heap-orig') };
}

/* extra: bytes over the ROM's size (0 puts the ROM's back) */
function set(root, extra) {
    const exe = path.join(root, 'walk_window.exe');
    const d = fs.readFileSync(exe);
    const h = find(d);
    if (!h) throw new Error('esta versión del juego no tiene la instrucción esperada; no se cambió nada');
    extra = Math.max(0, Math.min(0x1000000, Math.round(extra / 0x10000) * 0x10000));
    if (!fs.existsSync(exe + '.heap-orig')) fs.copyFileSync(exe, exe + '.heap-orig');
    d.writeUInt32LE(ROM_SIZE + extra, h.at);
    fs.writeFileSync(exe, d);
    return state(root);
}

module.exports = { state, set, ROM_SIZE };
