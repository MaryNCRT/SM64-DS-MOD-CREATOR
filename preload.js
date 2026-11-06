'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('sm64mc', {
    platform: process.platform,
    root: () => ipcRenderer.invoke('root:get'),
    pickRoot: () => ipcRenderer.invoke('root:pick'),
    art: () => ipcRenderer.invoke('art:get'),
    loadConfig: () => ipcRenderer.invoke('config:load'),
    saveConfig: delta => ipcRenderer.invoke('config:save', delta),
    close: () => ipcRenderer.invoke('window:close'),
    minimize: () => ipcRenderer.invoke('window:minimize'),
    maximize: () => ipcRenderer.invoke('window:maximize'),
    fullscreen: () => ipcRenderer.invoke('window:fullscreen'),
    windowState: () => ipcRenderer.invoke('window:state'),
    onWindowState: cb => ipcRenderer.on('window:state', (_e, s) => cb(s)),
    romList: () => ipcRenderer.invoke('rom:list'),
    romRead: rel => ipcRenderer.invoke('rom:read', rel),
    modsList: () => ipcRenderer.invoke('mods:list'),
    modsWrite: (id, meta, files, creator) => ipcRenderer.invoke('mods:write', id, meta, files, creator),
    modsUnput: (id, rel) => ipcRenderer.invoke('mods:unput', id, rel),
    modsRead: (id, rel) => ipcRenderer.invoke('mods:read', id, rel),
    modsOpen: id => ipcRenderer.invoke('mods:open', id),
    openLauncher: () => ipcRenderer.invoke('launcher:open'),
    heapState: () => ipcRenderer.invoke('heap:state'),
    heapSet: extra => ipcRenderer.invoke('heap:set', extra),
    pickFile: kind => ipcRenderer.invoke('file:pick', kind),
    saveFile: (name, files) => ipcRenderer.invoke('file:save', name, files),
});
