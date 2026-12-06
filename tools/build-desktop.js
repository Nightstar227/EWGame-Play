// Builds the DESKTOP PROGRAM (the Steam version's shell, v363.0) around a built game file.
// Usage: node tools/build-desktop.js <index_vN.html> <out folder> [platform] [--steam=<App ID>]
//   platform: win32 (the default: a Windows program) or linux (for the cloud machine's own tests)
//   (v363.26) --steam=<App ID>: a STEAM BUILD. The App ID is packed in (app/steam.json), so the program talks to Steam, and when it is
//   double-clicked outside Steam it asks Steam to start it. Without it the program never touches Steam (as every build before).
//   Every Windows build also gets "Steam test.cmd" beside the .exe: a check that the program can talk to Steam, on Valve's free test game.
// What it does:
//   1. copies the built game file into desktop/app/index.html (the desktop program shows exactly that file);
//   2. packs desktop/ with Electron into <out folder>/Engineer's War-<platform>-x64/ (EngineersWar.exe on Windows);
//   (v363.2) on Windows it also puts "Speed test.cmd" beside EngineersWar.exe: it starts the speed test (section 35z of the game);
//   3. zips that folder into <out folder>/EngineersWar-<version>-<platform>.zip, ready to unzip and double-click.
// The first time, run "npm install" in desktop/ (it fetches Electron and its packer; they are not kept in git).
// The game file itself is not changed: the browser and the desktop program run the very same game.
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const root = path.join(__dirname, '..');
const desk = path.join(root, 'desktop');
const flags = process.argv.slice(2).filter(function (a) { return a.startsWith('--'); });
const [html, outArg, platformArg] = process.argv.slice(2).filter(function (a) { return !a.startsWith('--'); });
const steamFlag = flags.find(function (a) { return a.startsWith('--steam='); });
const steamAppId = steamFlag ? Number(steamFlag.slice(8)) : 0;
if (steamFlag && !(steamAppId > 0 && Math.floor(steamAppId) === steamAppId)) { console.error('--steam= needs the game\'s Steam App ID (a whole number)'); process.exit(2); }
if (!html || !outArg) { console.error('usage: node tools/build-desktop.js <index_vN.html> <out folder> [win32|linux] [--steam=<App ID>]'); process.exit(2); }
const platform = platformArg || 'win32';
const out = path.resolve(outArg);
const vm = path.basename(html).match(/v(\d+)\.(\d+)/);
const version = vm ? '0.' + vm[1] + '.' + vm[2] : '0.0.0';      // v363.0 -> 0.363.0 (a program's version must be three numbers)

// The Steam library comes with its parts for every system; only this build's own are packed.
function steamOtherSystems(platform) {
  const keep = { win32: 'win64', linux: 'linux64', darwin: 'osx' }[platform];
  return ['win64', 'linux64', 'osx'].filter(function (d) { return d !== keep; }).map(function (d) { return new RegExp('^/node_modules/steamworks\\.js/dist/' + d + '(/|$)'); });
}

(async function () {
  let packager;   // (the packer is a newer kind of module, loaded with import)
  try { packager = (await import(require('url').pathToFileURL(path.join(desk, 'node_modules', '@electron', 'packager', 'dist', 'index.js')).href)).packager; }
  catch (e) { console.error('Electron is not installed yet: run "npm install" in the desktop folder first. (' + e.message + ')'); process.exit(1); }
  fs.mkdirSync(path.join(desk, 'app'), { recursive: true });
  fs.copyFileSync(path.resolve(html), path.join(desk, 'app', 'index.html'));
  // (v363.26) The Steam App ID goes in only for a Steam build; any left from an earlier build is removed.
  const steamJson = path.join(desk, 'app', 'steam.json');
  if (steamAppId) fs.writeFileSync(steamJson, JSON.stringify({ appId: steamAppId }) + '\n');
  else { try { fs.unlinkSync(steamJson); } catch (e) { /* none */ } }
  fs.mkdirSync(out, { recursive: true });
  const opts = {
    dir: desk, out: out, platform: platform, arch: 'x64', overwrite: true, prune: true,
    name: "Engineer's War", executableName: 'EngineersWar', appVersion: version,
    electronVersion: require(path.join(desk, 'node_modules', 'electron', 'package.json')).version,
    ignore: [/^\/node_modules\/\.bin/, /\.gitignore$/, /README\.md$/, /\.d\.ts$/].concat(steamOtherSystems(platform)),
    // (v363.26) The Steam parts (a .node file and Valve's steam_api library) are kept outside the program's packed archive: Windows
    // can only load a library from a real file.
    asar: { unpack: '**/*.{node,dll,so,dylib}' }
  };
  // Windows details on the .exe (its name and version in Explorer) need the Windows tool "rcedit", which only runs on Windows
  // (or under Wine). On the cloud machine they are left out; the program works the same.
  if (platform === 'win32' && process.platform === 'win32') opts.win32metadata = { CompanyName: 'Nightstar227', ProductName: "Engineer's War", FileDescription: "Engineer's War" };
  const dirs = await packager(opts);
  for (const d of dirs) {
    // (v363.2) "Speed test.cmd": double-clicked, it starts the program on the speed test (the game's ?boot=speedtest, section 35z)
    if (platform === 'win32') fs.writeFileSync(path.join(d, 'Speed test.cmd'), '@echo off\r\nstart "" "%~dp0EngineersWar.exe" --boot=speedtest\r\n');
    // (v373.2) "Speed test (big battles).cmd": the same test at 18,600 and 37,000 ships (the game's ?boot=speedtestbig)
    if (platform === 'win32') fs.writeFileSync(path.join(d, 'Speed test (big battles).cmd'), '@echo off\r\nstart "" "%~dp0EngineersWar.exe" --boot=speedtestbig\r\n');
    // (v363.26) "Steam test.cmd": with Steam running and signed in, checks that the program can talk to Steam (section STEAM in main.js)
    // and shows the result, also kept as steam-test.txt beside the .exe. ("start /wait": a window program would otherwise hand control back
    // before the result is written; "chcp 65001": the result is UTF-8, so names in other alphabets show right.)
    if (platform === 'win32') fs.writeFileSync(path.join(d, 'Steam test.cmd'), '@echo off\r\nchcp 65001 >nul\r\necho Talking to Steam (it must be running and signed in)...\r\ndel "%~dp0steam-test.txt" 2>nul\r\nstart "" /wait "%~dp0EngineersWar.exe" --steam-test\r\ntype "%~dp0steam-test.txt"\r\npause\r\n');
    const zip = path.join(out, 'EngineersWar-v' + version.slice(2) + '-' + platform + '.zip');
    try { fs.unlinkSync(zip); } catch (e) { /* none yet */ }
    execFileSync('zip', ['-qr', '-y', zip, path.basename(d)], { cwd: path.dirname(d) });
    console.log('built ' + d + '\nzipped ' + zip + ' (' + Math.round(fs.statSync(zip).size / 1048576) + ' MB)');
  }
})().catch(function (e) { console.error('desktop build failed: ' + (e && e.stack || e)); process.exit(1); });
