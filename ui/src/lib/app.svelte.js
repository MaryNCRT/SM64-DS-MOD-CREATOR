/* The Mod Creator's state: the language, the game folder, the launcher's
 * art, and the mod being made -- the files it will replace, kept until it
 * is saved into mods/<id>/. */
import { T } from './i18n.js';
import { S } from './i18n_sm64.js';
import { api } from './platform.js';

export const app = $state({
    lang: 'ES',
    cfg: {},
    overlay: 0,
    root: null, rom: false, launcher: false,
    art: {},
    files: [],              /* every ROM path (narc members too) */
    page: 'chars',
});

export function tx(k) {
    const L = app.lang;
    const v = (S[L] && S[L][k]) ?? (T[L] && T[L][k]) ?? S.EN[k] ?? T.EN[k];
    return v === undefined ? k : v;
}

/* the mod being made: { id, name, version, author, summary, maxTex,
 * files: { romPath: { bytes, what, creator: { name: bytes } } } } */
export const draft = $state({
    id: '', name: '', version: '1.0', author: '', summary: '', maxTex: 128,
    files: {},
    saved: '',
});

export function putFile(path, bytes, what, creator = {}) {
    draft.files = { ...draft.files, [path]: { bytes, what, creator } };
    draft.saved = '';
}
export function dropFile(path) {
    const f = { ...draft.files };
    delete f[path];
    draft.files = f;
}

/* a picture file's bytes from the ROM path's draft, or null */
export const pending = path => (draft.files[path] ? draft.files[path].bytes : null);

export async function boot() {
    const r = await api.root();
    app.root = r.root; app.rom = r.rom; app.launcher = r.launcher;
    app.cfg = await api.loadConfig();
    if (app.cfg.lang) app.lang = app.cfg.lang;
    if (app.cfg.author) draft.author = app.cfg.author;
    if (app.cfg.maxTex) draft.maxTex = app.cfg.maxTex;
    app.files = app.rom ? await api.romList() : [];
    app.art = r.root ? await api.art() : {};
}

export async function saveCfg(delta) {
    app.cfg = await api.saveConfig(delta);
}

/* the ROM as the tools read it: a draft's file first (what the mod will
 * make the game read), else the game's */
export const rom = {
    read: async p => pending(p) || (await api.romRead(p)),
    readGame: p => api.romRead(p),
};
