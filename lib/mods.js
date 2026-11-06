'use strict';
/* Mods as the port and its launcher keep them (walk_window.exe reads
 * them; SM64DSLauncher's Mods page lists, orders and switches them):
 *
 *   mods/<id>/mod.json      { id (the folder's name), name, version,
 *                             authors, summary, kind: "files", ... }
 *   mods/<id>/files/<path>  replaces the ROM file at <path>, archive
 *                           members included (data/player/mario_model.bmd)
 *   mods/order.json         the load order, later wins
 *   settings.json           EnabledMods: what the launcher switched on
 *
 * The Mod Creator writes the folder and puts it in the order; switching it
 * on is the launcher's (its Mods page), as the user asked. Its own working
 * state (the model brought in, the settings) goes in mods/<id>/creator/,
 * which the game ignores. */
const fs = require('fs');
const path = require('path');

const ID = /^[a-z0-9][a-z0-9-]{0,47}$/;

function readJson(p, dflt) {
    try { return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^﻿/, '')); } catch (_) { return dflt; }
}

function list(root) {
    const dir = path.join(root, 'mods');
    const order = readJson(path.join(dir, 'order.json'), []);
    const enabled = new Set(readJson(path.join(root, 'settings.json'), {}).EnabledMods || []);
    let ents = [];
    try { ents = fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory()); } catch (_) { /* none */ }
    const out = ents.map(e => {
        const meta = readJson(path.join(dir, e.name, 'mod.json'), null);
        const files = [];
        const walk = (rel) => {
            let xs = [];
            try { xs = fs.readdirSync(path.join(dir, e.name, 'files', rel), { withFileTypes: true }); } catch (_) { return; }
            for (const x of xs) { const r = rel ? rel + '/' + x.name : x.name; if (x.isDirectory()) walk(r); else files.push(r); }
        };
        walk('');
        return {
            id: e.name, meta, files, enabled: enabled.has(e.name),
            ours: fs.existsSync(path.join(dir, e.name, 'creator')),
            order: order.indexOf(e.name),
        };
    });
    return out.sort((a, b) => (a.order < 0 ? 1e9 : a.order) - (b.order < 0 ? 1e9 : b.order));
}

/* write a mod: meta (mod.json fields), files { 'data/player/x.bmd': bytes },
 * creator { name: bytes } (the editor's own state). Files the mod had and
 * no longer has are removed only under files/ of a mod the creator made. */
function write(root, id, meta, files, creator) {
    if (!ID.test(id)) throw new Error('el id del mod solo puede tener a-z, 0-9 y guiones');
    const dir = path.join(root, 'mods', id);
    const exists = fs.existsSync(dir);
    if (exists && !fs.existsSync(path.join(dir, 'creator')) && fs.existsSync(path.join(dir, 'mod.json')))
        throw new Error('ya hay un mod "' + id + '" que no hizo el Mod Creator; elige otro id');
    fs.mkdirSync(path.join(dir, 'files'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'creator'), { recursive: true });
    const old = readJson(path.join(dir, 'mod.json'), {});
    const json = {
        id, name: meta.name || id, version: meta.version || '1.0',
        authors: meta.authors && meta.authors.length ? meta.authors : (old.authors || []),
        summary: meta.summary || '', kind: 'files', readme: meta.readme || '', media: [], description: meta.description || '',
        credits: meta.credits || [], minGameVersion: meta.minGameVersion || old.minGameVersion || '0.9.3',
        recommended: false, onlineCompatible: false,
    };
    fs.writeFileSync(path.join(dir, 'mod.json'), JSON.stringify(json, null, 2));
    for (const [rel, bytes] of Object.entries(files || {})) {
        if (!rel || rel.includes('..') || path.isAbsolute(rel)) continue;
        const p = path.join(dir, 'files', rel);
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, Buffer.from(bytes));
    }
    for (const [name, bytes] of Object.entries(creator || {})) {
        if (!/^[\w.-]+$/.test(name)) continue;
        fs.writeFileSync(path.join(dir, 'creator', name), Buffer.from(bytes));
    }
    /* in the load order, last (wins over the ones before) */
    const op = path.join(root, 'mods', 'order.json');
    const order = readJson(op, []);
    if (!order.includes(id)) { order.push(id); fs.writeFileSync(op, JSON.stringify(order)); }
    return { dir, created: !exists };
}

/* drop one replaced file from a mod the creator made */
function unput(root, id, rel) {
    if (!ID.test(id) || !rel || rel.includes('..')) return false;
    const dir = path.join(root, 'mods', id);
    if (!fs.existsSync(path.join(dir, 'creator'))) return false;
    const p = path.join(dir, 'files', rel);
    if (fs.existsSync(p)) fs.unlinkSync(p);
    return true;
}

function readFile(root, id, rel) {
    if (!ID.test(id) || !rel || rel.includes('..')) return null;
    const p = path.join(root, 'mods', id, rel);
    return fs.existsSync(p) ? new Uint8Array(fs.readFileSync(p)) : null;
}

module.exports = { list, write, unput, readFile, ID };
