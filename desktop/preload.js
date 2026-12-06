// =====================================================================
// THE DESKTOP PROGRAM'S HAND-OVER TO THE GAME (v363.0)
// ---------------------------------------------------------------------
// Runs inside the game's window just before the game itself. It gives the page ONE thing, window.ewDesktop: the few calls the game's
// platform layer (src/js/00a-0a-platform.js) uses to keep its stored things as files in the save folder (main.js does the writing).
// Everything stored is read once here, at start, so reading is instant; a write is handed to main.js and only counts once the file is
// on the disk, so the game's "write and read back" check (section 5z, safer autosaves) still means what it says.
// =====================================================================
const { contextBridge, ipcRenderer } = require('electron');

const first = ipcRenderer.sendSync('ew-store-all') || { entries: [], folder: '' };
const cache = new Map(first.entries);

contextBridge.exposeInMainWorld('ewDesktop', {
  kind: 'desktop',
  saveFolder: first.folder,
  storeGet: function (key) { return cache.has(key) ? cache.get(key) : null; },
  storeSet: function (key, value) {
    const r = ipcRenderer.sendSync('ew-store-set', key, value);
    if (r !== 'ok') {
      const e = new Error('The save folder refused the write: ' + r);
      if (r === 'full') e.name = 'QuotaExceededError';   // the game tells the player "full", as a full browser would
      throw e;
    }
    cache.set(key, value);
  },
  storeRemove: function (key) { ipcRenderer.sendSync('ew-store-remove', key); cache.delete(key); },
  storeKeys: function () { return Array.from(cache.keys()); },
  openSaveFolder: function () { ipcRenderer.send('ew-open-save-folder'); },
  // (v363.3) the Interface size setting (the game's section 7i3c): the window's zoom, as a browser's Ctrl + / Ctrl - does
  setZoom: function (f) { ipcRenderer.send('ew-zoom', Number(f)); },
  // (v363.9) the speed test's frame recording (main.js): 'start', then 'stop' with a name gives back a short sum of what each part did
  trace: function (cmd, name) { return ipcRenderer.invoke('ew-trace', String(cmd), String(name || '')); },
  // (v363.16) a campaign save for the speed test (speedtest-save.json next to EngineersWar.exe), or null
  speedTestSave: function () { return ipcRenderer.sendSync('ew-speedtest-save'); },
  // (v363.26) STEAM (main.js): info() says whether Steam is on ({ on, appId, name, overlay, error }); achieve(name) switches an
  // achievement on (true when it is on); has(name) asks whether it is on. With Steam off they do nothing and give false.
  steam: {
    info: function () { return ipcRenderer.sendSync('ew-steam-info'); },
    achieve: function (name) { return ipcRenderer.sendSync('ew-steam-achieve', String(name)); },
    has: function (name) { return ipcRenderer.sendSync('ew-steam-has', String(name)); }
  }
});
