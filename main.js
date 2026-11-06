'use strict';
/* SM64DS Mod Creator: the model viewer and the character model editor of
 * the UMK3 launcher's MODS section, on Super Mario 64 DS's models and rigs,
 * in a window of its own that looks like the port's launcher and can be
 * maximised. It reads the game's files where the launcher unpacked them
 * and writes mods where the launcher finds them (lib/mods.js). */
const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const { Rom, findRoot } = require('./lib/rom.js');
const { launcherArt } = require('./lib/art.js');
const mods = require('./lib/mods.js');
const gamepatch = require('./lib/gamepatch.js');

let g_win = null;
let g_root = null;
let g_rom = null;

const cfgPath = () => path.join(app.getPath('userData'), 'config.json');
function loadCfg() { try { return JSON.parse(fs.readFileSync(cfgPath(), 'utf8')); } catch (_) { return {}; } }
function saveCfg(delta) {
    const c = { ...loadCfg(), ...delta };
    try { fs.mkdirSync(path.dirname(cfgPath()), { recursive: true }); fs.writeFileSync(cfgPath(), JSON.stringify(c, null, 2)); } catch (_) { /* read-only */ }
    return c;
}

/* where the game is: beside the exe (the portable's own folder), the
 * folder given before, or up from here while developing */
function locate() {
    const starts = [process.env.PORTABLE_EXECUTABLE_DIR, path.dirname(process.execPath), loadCfg().root, process.cwd(), __dirname].filter(Boolean);
    g_root = findRoot(starts);
    g_rom = g_root ? new Rom(g_root) : null;
}

function createWindow() {
    const c = loadCfg();
    g_win = new BrowserWindow({
        width: c.width || 1280, height: c.height || 800,
        minWidth: 960, minHeight: 600,
        useContentSize: true, resizable: true, maximizable: true, fullscreenable: true,
        frame: false, backgroundColor: '#6680ff', show: false,
        icon: path.join(__dirname, 'build', 'icon.ico'),
        webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
    });
    g_win.setMenu(null);
    if (c.maximized) g_win.maximize();
    g_win.webContents.on('will-navigate', e => e.preventDefault());
    g_win.loadFile(path.join(__dirname, 'renderer', 'index.html'), { query: { page: process.env.SM64MC_PAGE || '' } });
    /* A development aid: SM64MC_PROBE=<file> waits SM64MC_WAIT ms, writes
     * the page's console errors and SM64MC_EVAL's answer there (and
     * SM64MC_SHOT=<png> a picture of the window), then quits. */
    if (process.env.SM64MC_PROBE) {
        const log = [];
        g_win.webContents.on('console-message', (_e, level, message) => { if (level >= 2) log.push('console<' + level + '>: ' + message); });
        g_win.webContents.once('did-finish-load', () => setTimeout(async () => {
            try {
                if (process.env.SM64MC_EVAL) log.push('eval: ' + JSON.stringify(await g_win.webContents.executeJavaScript(process.env.SM64MC_EVAL)));
                if (process.env.SM64MC_SHOT) fs.writeFileSync(process.env.SM64MC_SHOT, (await g_win.webContents.capturePage()).toPNG());
            } catch (e) { log.push('probe: ' + e.message); }
            fs.writeFileSync(process.env.SM64MC_PROBE, log.join('\n') + '\n');
            app.exit(0);
        }, Number(process.env.SM64MC_WAIT) || 5000));
    }
    g_win.once('ready-to-show', () => g_win.show());
    const tell = () => g_win && g_win.webContents.send('window:state', { maximized: g_win.isMaximized(), full: g_win.isFullScreen() });
    g_win.on('maximize', tell);
    g_win.on('unmaximize', tell);
    g_win.on('enter-full-screen', tell);
    g_win.on('leave-full-screen', tell);
    g_win.on('close', () => {
        const max = g_win.isMaximized();
        const [width, height] = g_win.getContentSize();
        saveCfg(max ? { maximized: true } : { maximized: false, width, height });
    });
    g_win.on('closed', () => { g_win = null; });
}

/* ------------------------------------------------------------- ipc ---- */

ipcMain.handle('window:close', () => { if (g_win) g_win.close(); return true; });
ipcMain.handle('window:minimize', () => { if (g_win) g_win.minimize(); return true; });
ipcMain.handle('window:maximize', () => {
    if (!g_win) return false;
    if (g_win.isMaximized()) g_win.unmaximize(); else g_win.maximize();
    return g_win.isMaximized();
});
ipcMain.handle('window:fullscreen', () => {
    if (!g_win) return false;
    g_win.setFullScreen(!g_win.isFullScreen());
    return g_win.isFullScreen();
});
ipcMain.handle('window:state', () => ({ maximized: !!(g_win && g_win.isMaximized()), full: !!(g_win && g_win.isFullScreen()) }));

ipcMain.handle('root:get', () => ({
    root: g_root, rom: !!(g_rom && g_rom.ok),
    launcher: !!(g_root && fs.existsSync(path.join(g_root, 'SM64DSLauncher.exe'))),
}));
ipcMain.handle('root:pick', async () => {
    const r = await dialog.showOpenDialog(g_win, { title: 'Carpeta del port de SM64DS (la del SM64DSLauncher.exe)', properties: ['openDirectory'] });
    if (r.canceled) return null;
    const root = findRoot([r.filePaths[0]]);
    if (!root) return null;
    saveCfg({ root });
    locate();
    return g_root;
});
ipcMain.handle('art:get', () => launcherArt(g_root, path.join(app.getPath('userData'), 'cache')));
ipcMain.handle('config:load', () => loadCfg());
ipcMain.handle('config:save', (_e, delta) => saveCfg(delta || {}));

ipcMain.handle('rom:list', () => (g_rom && g_rom.ok ? g_rom.list : []));
ipcMain.handle('rom:read', (_e, rel) => (g_rom ? g_rom.read(rel) : null));

ipcMain.handle('mods:list', () => (g_root ? mods.list(g_root) : []));
ipcMain.handle('mods:write', (_e, id, meta, files, creator) => {
    if (!g_root) throw new Error('no se encontró la carpeta del juego');
    return mods.write(g_root, id, meta, files, creator);
});
ipcMain.handle('mods:unput', (_e, id, rel) => g_root && mods.unput(g_root, id, rel));
ipcMain.handle('mods:read', (_e, id, rel) => g_root && mods.readFile(g_root, id, rel));
ipcMain.handle('mods:open', (_e, id) => {
    if (!g_root) return false;
    const p = path.join(g_root, 'mods', id && mods.ID.test(id) ? id : '');
    fs.mkdirSync(p, { recursive: true });
    shell.openPath(p);
    return true;
});
ipcMain.handle('heap:state', () => gamepatch.state(g_root));
ipcMain.handle('heap:set', (_e, extra) => gamepatch.set(g_root, extra));
ipcMain.handle('launcher:open', () => {
    const exe = g_root && path.join(g_root, 'SM64DSLauncher.exe');
    if (!exe || !fs.existsSync(exe)) return false;
    shell.openPath(exe);
    return true;
});

/* The file picker; a dialog owned by a fullscreen window opens behind it
 * on Windows, so fullscreen is left while it is up. */
async function pickFile(opts, save = false) {
    const full = g_win.isFullScreen();
    if (full) g_win.setFullScreen(false);
    g_win.focus();
    try { return save ? await dialog.showSaveDialog(g_win, opts) : await dialog.showOpenDialog(g_win, opts); }
    finally { if (full) g_win.setFullScreen(true); }
}

const PICTURES = ['png', 'jpg', 'jpeg', 'jfif', 'webp', 'gif', 'bmp', 'ico', 'avif', 'svg', 'tga'];

/* a model's textures and .mtl from its folder (and textures/ beside it) */
function besideModel(file) {
    const out = {};
    let n = 0, size = 0;
    const dir = path.dirname(file);
    for (const sub of ['', 'textures', 'Textures', 'tex', 'images']) {
        let names = [];
        try { names = fs.readdirSync(path.join(dir, sub)); } catch (_) { continue; }
        for (const nm of names) {
            const ext = path.extname(nm).slice(1).toLowerCase();
            if (ext !== 'mtl' && !PICTURES.includes(ext)) continue;
            const p = path.join(dir, sub, nm);
            let st;
            try { st = fs.statSync(p); } catch (_) { continue; }
            if (!st.isFile() || n >= 40 || size + st.size > 128 << 20 || out[nm]) continue;
            out[nm] = new Uint8Array(fs.readFileSync(p));
            n++;
            size += st.size;
        }
    }
    return out;
}

ipcMain.handle('file:pick', async (_e, kind) => {
    const r = g_win && await pickFile({
        title: kind === 'picture' ? 'Imagen' : kind === 'bmd' ? 'Modelo BMD' : 'Modelo',
        properties: ['openFile'],
        filters: kind === 'picture' ? [{ name: 'Imágenes', extensions: PICTURES }, { name: 'Todos', extensions: ['*'] }]
            : kind === 'bmd' ? [{ name: 'BMD de SM64DS', extensions: ['bmd'] }]
                : [{ name: 'Modelos (FBX, GLB, OBJ)', extensions: ['fbx', 'glb', 'obj'] }],
    });
    if (!r || r.canceled) return null;
    const file = r.filePaths[0];
    const got = { name: path.basename(file), bytes: new Uint8Array(fs.readFileSync(file)) };
    if (kind === 'model') got.beside = besideModel(file);
    return got;
});

/* exports (GLB / FBX / OBJ / PNG): the user picks where */
ipcMain.handle('file:save', async (_e, name, files) => {
    const r = g_win && await pickFile({ title: 'Exportar', defaultPath: path.join(app.getPath('documents'), name) }, true);
    if (!r || r.canceled || !r.filePath) return null;
    const dir = path.dirname(r.filePath);
    const main = path.basename(r.filePath);
    const entries = Object.entries(files);
    entries.forEach(([n, bytes], i) => fs.writeFileSync(path.join(dir, i === 0 ? main : n), Buffer.from(bytes)));
    shell.showItemInFolder(r.filePath);
    return r.filePath;
});

app.whenReady().then(() => {
    locate();
    createWindow();
});
app.on('window-all-closed', () => app.quit());
