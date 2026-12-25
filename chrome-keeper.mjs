// Keeps the PC's Chrome (AI Hub) running: the one the bots and the phone's Browser button share.
// Nothing else starts it, so a restart of the PC or a closed window used to leave both of them
// waiting for a browser that was not there.
//
//   ensure()        used when the person opens the browser: starts Chrome if needed, or throws a plain reason
//   ensure({start:false})  the same check without starting anything
//   watch(wanted)   starts it again within a minute while the bots are set up to use it
//
// Settings (.env): HUB_BROWSER_BIN = path of the browser, HUB_CHROME_DATA_DIR = its profile folder,
// HUB_KEEP_CHROME=0 = only start it when asked from the phone.

import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';

const START_MS = 20000;
const RETRY_MS = 10 * 60000;   // after a failed start, the timer leaves it alone this long
const isLocal = (host) => host === '127.0.0.1' || host === 'localhost' || host === '[::1]';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** The profile folder named in a shortcut's arguments, if the shortcut opens this debugging port. */
export function profileFromShortcut(args, port) {
  const text = String(args || '');
  if (!new RegExp(`--remote-debugging-port=${port}(?!\\d)`).test(text)) return '';
  const m = text.match(/--user-data-dir="([^"]+)"|"--user-data-dir=([^"]+)"|--user-data-dir=([^\s"]+)/);
  return m ? m[1] || m[2] || m[3] : '';
}

export function createChromeKeeper({ cdpUrl, dataDir, log = () => {} }) {
  const { hostname, port } = new URL(cdpUrl);
  let starting = null;
  let upAt = 0;
  let failedAt = 0;

  async function isUp() {
    if (Date.now() - upAt < 3000) return true;
    try {
      const r = await fetch(`${cdpUrl}/json/version`, { signal: AbortSignal.timeout(2500) });
      if (r.ok) { upAt = Date.now(); failedAt = 0; return true; }
    } catch {}
    return false;
  }

  function findBrowser() {
    const local = process.env.LOCALAPPDATA || '';
    return [
      process.env.HUB_BROWSER_BIN,
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      local && path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe')
    ].find((p) => p && fs.existsSync(p)) || '';
  }

  /** The folder with the person's logins: their own setting, their desktop shortcut's, or the setup guide's. */
  async function profileDir() {
    if (process.env.HUB_CHROME_DATA_DIR) return process.env.HUB_CHROME_DATA_DIR;
    if (process.platform === 'win32') {
      const script = "$s = New-Object -ComObject WScript.Shell; 'Desktop','CommonDesktopDirectory','Programs' | ForEach-Object { [Environment]::GetFolderPath($_) } | Where-Object { $_ } | " +
        "ForEach-Object { Get-ChildItem -LiteralPath $_ -Filter *.lnk -ErrorAction SilentlyContinue } | ForEach-Object { $s.CreateShortcut($_.FullName).Arguments }";
      const out = await new Promise((resolve) => execFile('powershell', ['-NoProfile', '-NonInteractive', '-Command', script],
        { timeout: 8000, windowsHide: true, encoding: 'utf8' }, (err, stdout) => resolve(err ? '' : stdout)));
      const dir = out.split(/\r?\n/).map((l) => profileFromShortcut(l, port)).find(Boolean);
      if (dir) return dir.replace(/%([^%]+)%/g, (all, name) => process.env[name] || all);
    }
    return path.join(dataDir, 'chrome-ai-hub');
  }

  async function start() {
    const bin = findBrowser();
    if (!bin) throw new Error('Chrome was not found on your PC.');
    const dir = await profileDir();
    log(`starting Chrome with ${dir}`);
    const child = spawn(bin, [
      `--remote-debugging-port=${port}`, `--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check', '--restore-last-session',
      // Windows stops drawing a page that is covered or minimised, which froze the picture on the phone.
      '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-features=CalculateNativeWinOcclusion'
    ], { detached: true, stdio: 'ignore' });
    let exited = 0;
    child.on('error', () => { exited = Date.now(); });
    child.on('exit', () => { exited = Date.now(); });
    child.unref();
    for (const end = Date.now() + START_MS; Date.now() < end && !(exited && Date.now() - exited > 4000); await wait(300)) {
      if (await isUp()) return;
    }
    // Chrome hands over to a window already using this folder, and that window keeps its own settings.
    throw new Error(exited
      ? 'Chrome (AI Hub) is open on your PC, but not in a way the Hub can use. Close all its windows there, then try again.'
      : 'Chrome did not start on your PC. Try again in a moment.');
  }

  async function ensure({ start: mayStart = true } = {}) {
    if (await isUp()) return;
    if (!mayStart || !isLocal(hostname)) throw new Error('Chrome is not running on your PC.');
    starting ||= start().catch((e) => { failedAt = Date.now(); log(e.message); throw e; }).finally(() => { starting = null; });
    return starting;
  }

  function watch(wanted) {
    if (process.env.HUB_KEEP_CHROME === '0') return;
    const tick = async () => {
      if (starting || Date.now() - failedAt < RETRY_MS) return;
      try { if (wanted()) await ensure(); } catch {}
    };
    setTimeout(tick, 5000).unref();
    setInterval(tick, 60000).unref();
  }

  return { ensure, watch };
}
