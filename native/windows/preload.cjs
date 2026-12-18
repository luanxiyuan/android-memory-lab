'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('memoryLabNative', { setLanguage: language => ipcRenderer.send('memory-lab:language', language) });
