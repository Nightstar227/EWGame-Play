// =====================================================================
// THE DESKTOP PROGRAM (v363.0, Steam version step 2)
// ---------------------------------------------------------------------
// This is the small Electron program that turns the game into a Windows program (and later the Steam version).
// It opens ONE window and shows the very same built game file the browser plays (app/index.html, copied in by
// tools/build-desktop.js), so the game, its rules and its battles are exactly the browser's.
// What it adds around the game:
//   - SAVES AS REAL FILES: everything the game stores (autosaves, libraries, remembered choices) is one file per stored thing in
//     the player's save folder (on Windows %APPDATA%\Engineer's War\saves), with no 5 MB box. preload.js hands the game the calls.
//   - ITS OWN ADDRESS (ew://game/): the game is served from inside the program with the two security settings that let a page use
//     shared memory between threads (needed by the later multi-core battle steps; a file opened from a folder cannot have them).
//   - A plain window: no browser bars, F11 for full screen, links to the web open in the player's own browser.
//   - (v363.26) STEAM, when the program knows its Steam App ID: achievements, the overlay, the player's Steam name (see STEAM below).
// Nothing here changes a rule of the game.
// =====================================================================
const { app, BrowserWindow, protocol, ipcMain, shell, Menu, net, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const url = require('url');

const GAME_DIR = path.join(__dirname, 'app');           // the built game (index.html), put there by tools/build-desktop.js
const SCHEME = 'ew';                                    // the game's own address: ew://game/index.html

// ---- Only one copy of the game at a time (two copies would write the same save files) ----
if (!app.requestSingleInstanceLock()) { app.quit(); }
// (v363.16) The speed test keeps drawing at full pace even when its window is covered or not in front: Windows otherwise pauses a covered
// window's frames, and Alex's runs had turns of half a second a frame that looked like that.
const SPEED_TEST = process.argv.some(function (a) { return a === '--boot=speedtest' || a === '--boot=speedtestbig'; });   // ((v373.2) speedtestbig = the big-battle test)
if (SPEED_TEST) {
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
  app.commandLine.appendSwitch('disable-background-timer-throttling');
  app.commandLine.appendSwitch('disable-renderer-backgrounding');
}
// =====================================================================
// STEAM (v363.26, Steam version step 4)
// The program talks to Steam only when it knows which Steam game it is (its App ID). It finds it, in this order:
//   - Steam itself, when Steam started the game (Steam sets SteamAppId);
//   - app/steam.json, packed into a Steam build by tools/build-desktop.js --steam=<App ID>;
//   - steam_appid.txt next to EngineersWar.exe (Valve's own way for test builds; never shipped).
// With none of these (every build so far, and the play site), Steam is never touched and nothing changes.
// When Steam is on it gives: achievements (the game asks for them, section 0a2), the Steam overlay (Shift+Tab), and the player's
// Steam name. Saves reach Steam Cloud with no code at all: Steam's own Auto-Cloud copies the save folder (desktop/README.md).
//   --no-steam           start without Steam even when an App ID is found
//   --no-steam-overlay   start without the Steam overlay (the overlay makes Chrome draw on the program's main process)
//   --steam-test         a self-check on Valve's free test game Spacewar (App ID 480) when no App ID is set: switches one
//                        of its achievements on and off again, writes steam-test.txt next to EngineersWar.exe, and closes.
// =====================================================================
const STEAM_TEST = process.argv.includes('--steam-test');
const STEAM = { on: false, appId: 0, from: '', name: '', overlay: false, error: '', api: null, lib: null };
function steamFindAppId() {
  if (process.argv.includes('--no-steam')) return;
  const ok = function (n) { n = Number(n); return n > 0 && n < 4294967296 && Math.floor(n) === n ? n : 0; };
  let id = ok(process.env.SteamAppId);
  if (id) { STEAM.appId = id; STEAM.from = 'steam'; return; }
  try { id = ok(JSON.parse(fs.readFileSync(path.join(GAME_DIR, 'steam.json'), 'utf8')).appId); } catch (e) { id = 0; }
  if (id) { STEAM.appId = id; STEAM.from = 'build'; return; }
  try { id = ok(fs.readFileSync(path.join(path.dirname(process.execPath), 'steam_appid.txt'), 'utf8').trim()); } catch (e) { id = 0; }
  if (id) { STEAM.appId = id; STEAM.from = 'file'; return; }
  if (STEAM_TEST) { STEAM.appId = 480; STEAM.from = 'test'; }
}
// Gives 'restart' when Steam is starting the game again itself (a Steam build opened outside Steam): this copy then just closes.
function steamStart() {
  steamFindAppId();
  if (!STEAM.appId) return '';
  try { STEAM.lib = require('steamworks.js'); } catch (e) { STEAM.error = 'the Steam part of the program is missing (' + (e && e.message || e) + ')'; return ''; }
  // A real Steam build double-clicked outside Steam is handed to Steam, so the player is signed in and owns the game (Valve's rule).
  if (STEAM.from === 'build' && app.isPackaged) {
    try { if (STEAM.lib.restartAppIfNecessary(STEAM.appId)) return 'restart'; } catch (e) { /* (then just carry on) */ }
  }
  try { STEAM.api = STEAM.lib.init(STEAM.appId); STEAM.on = true; }
  catch (e) { STEAM.error = 'Steam did not answer: is Steam running and signed in? (' + (e && e.message || e) + ')'; return ''; }
  try { STEAM.name = STEAM.api.localplayer.getName(); } catch (e) { /* (no name) */ }
  // The overlay needs two Chrome switches set before the program is ready. Left off for the speed test and the Steam test,
  // so speed tests stay comparable with earlier ones.
  if (!SPEED_TEST && !STEAM_TEST && !process.argv.includes('--no-steam-overlay')) {
    try { STEAM.lib.electronEnableSteamOverlay(); STEAM.overlay = true; } catch (e) { /* (the game works without it) */ }
  }
  return '';
}
const ACH_NAME = /^[A-Za-z0-9_]{1,64}$/;          // an achievement's Steam name (its "API name" on the Steamworks site)
function steamAchieve(name) {
  if (!STEAM.on || !ACH_NAME.test(name)) return false;
  try { return STEAM.api.achievement.isActivated(name) || STEAM.api.achievement.activate(name); } catch (e) { return false; }
}
function steamHas(name) {
  if (!STEAM.on || !ACH_NAME.test(name)) return false;
  try { return STEAM.api.achievement.isActivated(name); } catch (e) { return false; }
}
ipcMain.on('ew-steam-info', function (ev) { ev.returnValue = { on: STEAM.on, appId: STEAM.appId, from: STEAM.from, name: STEAM.name, overlay: STEAM.overlay, error: STEAM.error }; });
ipcMain.on('ew-steam-achieve', function (ev, name) { ev.returnValue = steamAchieve(String(name)); });
ipcMain.on('ew-steam-has', function (ev, name) { ev.returnValue = steamHas(String(name)); });
// The Steam test (--steam-test): Steam can take a moment to hand over the player's achievements after it starts, so each step is
// tried for up to 10 seconds. The result is written next to EngineersWar.exe (and to the screen of whoever ran it, as the window title).
async function steamSelfTest() {
  const lines = ['Engineer\'s War Steam test, ' + new Date().toISOString(), 'App ID ' + (STEAM.appId || 'none') + ' (' + (STEAM.from || '-') + ')'];
  const wait = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  const until = async function (fn) { for (let t = 0; t < 40; t++) { let v = false; try { v = fn(); } catch (e) { v = false; } if (v) return true; await wait(250); } return false; };
  let pass = false;
  if (!STEAM.on) lines.push('Steam: OFF. ' + (STEAM.error || 'No App ID.'));
  else {
    lines.push('Steam: ON, signed in as ' + (STEAM.name || '(no name)'));
    const A = STEAM.api.achievement, name = STEAM.appId === 480 ? 'ACH_WIN_ONE_GAME' : 'EW_TEST';
    const had = A.isActivated(name);
    lines.push('Achievement ' + name + ' before: ' + (had ? 'on' : 'off'));
    const on = await until(function () { return A.activate(name) && A.isActivated(name); });
    lines.push('Switched on: ' + (on ? 'yes' : 'NO'));
    let back = true;
    if (!had) { back = await until(function () { return A.clear(name) && !A.isActivated(name); }); lines.push('Switched off again: ' + (back ? 'yes' : 'NO')); }
    try { lines.push('Steam Cloud: ' + (STEAM.api.cloud.isEnabledForAccount() ? 'on for this account' : 'off for this account') + ', ' + (STEAM.api.cloud.isEnabledForApp() ? 'on' : 'off') + ' for this game'); } catch (e) { lines.push('Steam Cloud: could not ask'); }
    try { lines.push('Running on a Steam Deck: ' + (STEAM.api.utils.isSteamRunningOnSteamDeck() ? 'yes' : 'no')); } catch (e) { /* (older Steam) */ }
    pass = on && back;
    await wait(1500);        // (time for Steam to store the switch-off)
  }
  lines.push(pass ? 'RESULT: PASS' : 'RESULT: FAIL');
  const text = lines.join('\r\n') + '\r\n';
  try { fs.writeFileSync(path.join(path.dirname(process.execPath), 'steam-test.txt'), text); } catch (e) { /* (printed below too) */ }
  try { fs.writeFileSync(path.join(app.getPath('userData'), 'steam-test.txt'), text); } catch (e) { /* */ }
  console.log(text);
  app.exit(pass ? 0 : 1);
}
const STEAM_RESTART = steamStart() === 'restart';
if (STEAM_RESTART) app.exit(0);

app.on('second-instance', function () { const w = BrowserWindow.getAllWindows()[0]; if (w) { if (w.isMinimized()) w.restore(); w.focus(); } });

// The game's address counts as a proper secure web address, so storage, workers and shared memory behave as on the play site.
protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);

// =====================================================================
// THE SAVE FOLDER
// Each stored thing (one key, for example "engineersWar.campaign.autosave.1") is one text file named after its key.
// A write goes to a new file first and then takes the old one's place, so a crash or power cut mid-write never leaves a half-written
// save: the old file stays whole until the new one is complete.
// =====================================================================
let saveDir = '';
const store = new Map();                                // every key and its text, read once when the game starts
function keyToFile(key) { return path.join(saveDir, encodeURIComponent(key).replace(/\*/g, '%2A') + '.txt'); }
function fileToKey(name) { try { return decodeURIComponent(name.slice(0, -4)); } catch (e) { return null; } }
function storeLoad() {
  saveDir = path.join(app.getPath('userData'), 'saves');
  fs.mkdirSync(saveDir, { recursive: true });
  for (const name of fs.readdirSync(saveDir)) {
    if (!name.endsWith('.txt')) continue;                // (a left-over .tmp from a write that never finished is ignored)
    const key = fileToKey(name);
    if (key === null) continue;
    try { store.set(key, fs.readFileSync(path.join(saveDir, name), 'utf8')); } catch (e) { /* an unreadable file is skipped */ }
  }
}
function storeWrite(key, value) {
  const file = keyToFile(key), tmp = file + '.tmp';
  fs.writeFileSync(tmp, value, 'utf8');
  fs.renameSync(tmp, file);
  store.set(key, value);
}
function storeRemove(key) {
  try { fs.unlinkSync(keyToFile(key)); } catch (e) { /* already gone */ }
  store.delete(key);
}
// The page asks for these while it runs (preload.js). They are answered at once, so the game's own code can stay as it is.
ipcMain.on('ew-store-all', function (ev) { ev.returnValue = { entries: Array.from(store.entries()), folder: saveDir }; });
ipcMain.on('ew-store-set', function (ev, key, value) {
  try { storeWrite(String(key), String(value)); speedTestCopyBeside(String(key), String(value)); ev.returnValue = 'ok'; }
  catch (e) { ev.returnValue = (e && e.code === 'ENOSPC') ? 'full' : 'failed: ' + (e && e.message || e); }
});
// (v363.12) The speed test's result is also written next to EngineersWar.exe (engineersWar.speedTest.txt), so whoever unpacked the program
// finds it beside the program, without looking in the hidden save folder. Only the packed program does this; a failure is ignored.
function speedTestCopyBeside(key, value) {
  if ((key !== 'engineersWar.speedTest' && key !== 'engineersWar.speedTestBig') || !app.isPackaged) return;   // ((v373.2) the big-battle test's result too)
  try { fs.writeFileSync(path.join(path.dirname(process.execPath), key + '.txt'), value); } catch (e) { /* (the save folder still has it) */ }
}
// (v363.16) A campaign save for the speed test to time: speedtest-save.json next to EngineersWar.exe (or null)
ipcMain.on('ew-speedtest-save', function (ev) {
  try { ev.returnValue = fs.readFileSync(path.join(path.dirname(process.execPath), 'speedtest-save.json'), 'utf8'); }
  catch (e) { ev.returnValue = null; }
});
ipcMain.on('ew-store-remove', function (ev, key) { storeRemove(String(key)); ev.returnValue = 'ok'; });
ipcMain.on('ew-open-save-folder', function () { shell.openPath(saveDir); });
// (v363.9) THE SPEED TEST'S FRAME RECORDING: Chrome's own record of what every part of the program did (the game's page, the picture
// maker, the graphics card's helper), for a second or two of the speed test. The record is kept in the save folder
// (engineersWar.speedTrace.<name>.json) and a short sum is handed back to the speed test: for each part, how busy it was, and on what.
const TRACE_CATEGORIES = ['toplevel', 'gpu', 'viz', 'cc', 'blink', 'v8.execute', 'skia', 'disabled-by-default-devtools.timeline', 'disabled-by-default-devtools.timeline.frame'];
ipcMain.handle('ew-trace', async function (ev, cmd, name) {
  // (through Chrome's own debugging channel on the game's window, asking for the record as JSON text)
  const dbg = ev.sender.debugger;
  if (cmd === 'start') {
    if (!dbg.isAttached()) dbg.attach('1.3');
    await dbg.sendCommand('Tracing.start', { transferMode: 'ReturnAsStream', streamFormat: 'json', traceConfig: { includedCategories: TRACE_CATEGORIES, excludedCategories: ['*'] } });
    return 'ok';
  }
  const done = new Promise(function (resolve) {
    const on = function (e, method, params) { if (method === 'Tracing.tracingComplete') { dbg.removeListener('message', on); resolve(params.stream); } };
    dbg.on('message', on);
  });
  await dbg.sendCommand('Tracing.end');
  const stream = await done;
  let text = '';
  for (;;) { const r = await dbg.sendCommand('IO.read', { handle: stream, size: 1 << 20 }); text += r.base64Encoded ? Buffer.from(r.data, 'base64').toString('utf8') : r.data; if (r.eof) break; }
  await dbg.sendCommand('IO.close', { handle: stream });
  const file = path.join(saveDir, 'engineersWar.speedTrace.' + String(name || 'frames').replace(/[^\w.-]/g, '') + '.json');
  try { fs.writeFileSync(file, text, 'utf8'); } catch (e) { /* (the sum still comes back) */ }
  try { return traceSum(JSON.parse(text)); } catch (e) { return { error: String(e && e.message || e) }; }
});
// The sum of a record: for each thread (by its name), the time covered by its outermost events, and the kinds of work that took longest
// on it (each event's own time, without the time of the events inside it).
function traceSum(t) {
  const ev = Array.isArray(t) ? t : (t.traceEvents || []);
  const names = {}, open = {}, spans = [];
  for (const e of ev) if (e.ph === 'M' && e.name === 'thread_name') names[e.pid + ':' + e.tid] = e.args && e.args.name;
  for (const e of ev.slice().sort(function (a, b) { return a.ts - b.ts; })) {          // (begin/end pairs made into spans)
    const key = e.pid + ':' + e.tid;
    if (e.ph === 'X') spans.push({ key: key, name: e.name, ts: e.ts, dur: e.dur || 0 });
    else if (e.ph === 'B') (open[key] || (open[key] = [])).push(e);
    else if (e.ph === 'E') { const st = open[key] && open[key].pop(); if (st) spans.push({ key: key, name: st.name, ts: st.ts, dur: e.ts - st.ts }); }
  }
  spans.sort(function (a, b) { return a.ts - b.ts || b.dur - a.dur; });
  let t0 = Infinity, t1 = -Infinity;
  const per = {};
  const close = function (P, sp) { P.self[sp.name] = (P.self[sp.name] || 0) + Math.max(0, sp.dur - sp.kids); };
  for (const sp of spans) {
    if (sp.ts < t0) t0 = sp.ts; if (sp.ts + sp.dur > t1) t1 = sp.ts + sp.dur;
    const P = per[sp.key] || (per[sp.key] = { stack: [], self: {}, busy: 0, end: -Infinity });
    while (P.stack.length && P.stack[P.stack.length - 1].ts + P.stack[P.stack.length - 1].dur <= sp.ts) close(P, P.stack.pop());
    sp.kids = 0;
    if (P.stack.length) P.stack[P.stack.length - 1].kids += sp.dur;
    else { if (sp.ts >= P.end) P.busy += sp.dur; else if (sp.ts + sp.dur > P.end) P.busy += sp.ts + sp.dur - P.end; P.end = Math.max(P.end, sp.ts + sp.dur); }
    P.stack.push(sp);
  }
  const out = { seconds: +((t1 - t0) / 1e6).toFixed(2), threads: [] };
  const byThread = {};
  for (const key of Object.keys(per)) {
    const P = per[key]; while (P.stack.length) close(P, P.stack.pop());
    const th = names[key] || key, T = byThread[th] || (byThread[th] = { busy: 0, self: {} });
    T.busy += P.busy; for (const nm in P.self) T.self[nm] = (T.self[nm] || 0) + P.self[nm];
  }
  for (const th of Object.keys(byThread)) {
    const T = byThread[th];
    const top = Object.entries(T.self).sort(function (a, b) { return b[1] - a[1]; }).slice(0, 8).map(function (x) { return x[0] + ' ' + (x[1] / 1000).toFixed(0) + 'ms'; });
    out.threads.push({ thread: th, busyMs: Math.round(T.busy / 1000), top: top });
  }
  out.threads.sort(function (a, b) { return b.busyMs - a.busyMs; });
  out.threads = out.threads.slice(0, 8);
  return out;
}
// (v363.3) The game's Interface size setting: the window drawn bigger or smaller, exactly as a browser's zoom (80% to 200%).
ipcMain.on('ew-zoom', function (ev, f) { const z = Number(f); if (z >= 0.5 && z <= 3) ev.sender.setZoomFactor(z); });

// =====================================================================
// THE GAME'S ADDRESS
// ew://game/<file> is a file from the app folder, sent with the two settings ("cross-origin isolated") that let the page share memory
// between threads. Anything outside the app folder is refused.
// =====================================================================
function serveGame() {
  protocol.handle(SCHEME, async function (req) {
    const u = new URL(req.url);
    let rel = decodeURIComponent(u.pathname || '/');
    if (rel === '/' || rel === '') rel = '/index.html';
    const file = path.normalize(path.join(GAME_DIR, rel));
    if (file !== GAME_DIR && !file.startsWith(GAME_DIR + path.sep)) return new Response('Not found', { status: 404 });
    let res;
    try { res = await net.fetch(url.pathToFileURL(file).toString()); } catch (e) { return new Response('Not found', { status: 404 }); }
    const headers = new Headers(res.headers);
    headers.set('Cross-Origin-Opener-Policy', 'same-origin');
    headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
    headers.set('Cross-Origin-Resource-Policy', 'same-origin');
    return new Response(res.body, { status: res.status, headers: headers });
  });
}

// =====================================================================
// THE WINDOW
// =====================================================================
function openWindow() {
  const win = new BrowserWindow({
    width: 1600, height: 900, minWidth: 1024, minHeight: 640,
    backgroundColor: '#0b0f14',                          // the game's dark background while it loads
    title: "Engineer's War",
    icon: path.join(__dirname, 'icon.png'),             // the play site's icon, for the window and the taskbar
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,                            // the page gets only the few calls preload.js hands it
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: !SPEED_TEST                  // (v363.16) the speed test is never slowed in the background
    }
  });
  win.setMenuBarVisibility(false);
  win.once('ready-to-show', function () { win.maximize(); win.show(); });
  // Links to web pages (the feedback page, credits) open in the player's own browser, never inside the game's window.
  win.webContents.setWindowOpenHandler(function (d) {
    if (/^https?:\/\//.test(d.url)) shell.openExternal(d.url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', function (ev, to) {
    if (!to.startsWith(SCHEME + '://')) { ev.preventDefault(); if (/^https?:\/\//.test(to)) shell.openExternal(to); }
  });
  // F11 = full screen; Ctrl+Shift+I = the developer tools (for bug hunting).
  win.webContents.on('before-input-event', function (ev, input) {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') { win.setFullScreen(!win.isFullScreen()); ev.preventDefault(); }
    else if (input.key === 'I' && input.control && input.shift) { win.webContents.toggleDevTools(); ev.preventDefault(); }
  });
  // (v375.0) When the game's page itself dies (out of memory, a crash), Electron leaves an empty window that looks frozen: the big speed
  // test on Alex's PC sat 38 minutes like that with no word of what had happened. Now the program writes down what happened and says so.
  win.webContents.on('render-process-gone', function (ev, details) { pageGone(win, details); });
  win.on('unresponsive', function () { pageNote({ kind: 'not answering', at: new Date().toISOString() }); });
  win.on('responsive', function () { pageNote({ kind: 'answering again', at: new Date().toISOString() }); });
  // Extra start-up words (for tests), e.g. --boot=menu, are passed on to the game as ?boot=menu, as on the play site.
  const boot = (process.argv.find(function (a) { return a.startsWith('--boot='); }) || '').slice(7);
  win.loadURL(SCHEME + '://game/index.html' + (boot ? '?boot=' + encodeURIComponent(boot) : ''));
  return win;
}

// =====================================================================
// (v375.0) WHEN THE GAME'S PAGE DIES OR STOPS ANSWERING
// The note goes to engineersWar.lastCrash.txt in the save folder (and beside EngineersWar.exe, for whoever unpacked the program). During a
// speed test it is also added to the test's own result file, so an unfinished result says the page died, why, and at which stage.
// The player is told, and offered to start the game again (the saves on disk are whole: every write is all or nothing).
// =====================================================================
const PAGE_NOTES = [];
function pageNote(n) {
  PAGE_NOTES.push(n); if (PAGE_NOTES.length > 20) PAGE_NOTES.shift();
  const text = JSON.stringify({ notes: PAGE_NOTES }, null, 1);
  try { if (saveDir) fs.writeFileSync(path.join(saveDir, '..', 'engineersWar.lastCrash.txt'), text); } catch (e) { /* (nothing more to do) */ }
  if (app.isPackaged) { try { fs.writeFileSync(path.join(path.dirname(process.execPath), 'engineersWar.lastCrash.txt'), text); } catch (e) { /* (the save folder has it) */ } }
  if (!SPEED_TEST) return;
  for (const key of ['engineersWar.speedTestBig', 'engineersWar.speedTest']) {
    const v = store.get(key);
    if (!v) continue;
    try { const o = JSON.parse(v); if (!o.unfinished) continue; o.pageNotes = PAGE_NOTES.slice(); const t = JSON.stringify(o, null, 1); storeWrite(key, t); speedTestCopyBeside(key, t); }
    catch (e) { /* (a result that cannot be read is left as it is) */ }
  }
}
function pageGone(win, details) {
  const why = { 'oom': 'it ran out of memory', 'crashed': 'it crashed', 'killed': 'it was closed by the system', 'launch-failed': 'it could not start', 'integrity-failure': 'its code was damaged', 'abnormal-exit': 'it stopped unexpectedly' }[details && details.reason] || ('it stopped (' + (details && details.reason) + ')');
  pageNote({ kind: 'page gone', reason: details && details.reason, exitCode: details && details.exitCode, why: why, at: new Date().toISOString() });
  if (win.isDestroyed()) return;
  const words = SPEED_TEST
    ? 'The speed test stopped: the game\'s page ' + why.replace(/^it /, '') + '.\n\nThe result file (beside EngineersWar.exe) says at which stage. Please send it to Claude.'
    : 'The game stopped: ' + why + '.\n\nYour saves are safe up to the last autosave.';
  dialog.showMessageBox(win, { type: 'error', title: "Engineer's War", message: words, buttons: SPEED_TEST ? ['Close'] : ['Start again', 'Close'], defaultId: 0 })
    .then(function (r) { if (!SPEED_TEST && r.response === 0 && !win.isDestroyed()) win.webContents.reload(); else app.quit(); })
    .catch(function () { /* (nothing more to do) */ });
}

Menu.setApplicationMenu(null);
app.whenReady().then(function () {
  if (STEAM_RESTART) return;
  if (STEAM_TEST) { steamSelfTest(); return; }
  storeLoad();
  serveGame();
  openWindow();
});
app.on('window-all-closed', function () { if (!STEAM_TEST) app.quit(); });
