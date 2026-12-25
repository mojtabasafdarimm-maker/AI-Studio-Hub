// server.js — AI Studio Hub v2 (OpenMausBot Base + Native Chat Bridge, Quotas, Radar & Self-Healing Tunnel)
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  HUB_ACCOUNT_POLICY_FILE,
  HUB_BASE_URL,
  HUB_PORT,
  OMB_PORT,
  DATA_DIR,
  OMB_DATA_DIR,
  PUBLIC_DIR,
  buildStalledRadar,
  getAutoPilotRecommendation,
  getBestCodexBin,
  getUnifiedAccountAllowances,
  listNativeConversations,
  loadMuseState,
  readNativeTranscript,
  saveMuseState,
  searchNativeConversations,
  syncHubCalendars,
  truncate
} from './hub-core.mjs';
import {
  autoRouteMessage,
  loadPolicy,
  loadRouterState,
  routeTask,
  setRouterEnabled
} from './hub-router.mjs';
import { applyPromptModelOverride, resumePendingOverrides } from './hub-model-override.mjs';
import { isAllowed, isPublicPath, isRemoteRequest, issuePairCode, pairAttemptAllowed, redeemPairCode, renderPairPage } from './hub-auth.mjs';
import { startWatchdog, getWatchdogStatus, getAttention, acknowledgeAttention, getDashboard, retryBotThread, runWatchdogOnce, setBotMode } from './hub-watchdog.mjs';
import { disabledHubAccounts, hubAccountDisabledMessage, isHubAccountAllowed, setHubAccountAllowed } from './openmausbot/dist-server/hub-account-policy.mjs';
import { createLiteBrowser } from './lite-browser.mjs';
import { createChromeKeeper } from './chrome-keeper.mjs';
import { createBrowserHelp } from './browser-help.mjs';
import { rememberFinishRule, withFinishRule } from './hub-bot-rules.mjs';
import { createLooseEnds } from './loose-ends.mjs';
import { getNow } from './hub-now.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const BUNDLED_OMB_DIR = path.join(__dirname, 'openmausbot');
const OMB_DIR = path.resolve(process.env.AI_STUDIO_HUB_RUNTIME_DIR || BUNDLED_OMB_DIR);
const LOCAL_PREVIEW = process.env.AI_STUDIO_HUB_PREVIEW === '1';
const defaultData = path.join(process.env.LOCALAPPDATA || '', 'AIStudioHub', 'openmausbot-data');
if (LOCAL_PREVIEW && (!process.env.AI_STUDIO_HUB_DATA_DIR || path.relative(defaultData, OMB_DATA_DIR) === '' ||
                      HUB_PORT === 4747 || OMB_PORT === 8799)) {
  throw new Error('Hub preview requires a separate data directory and separate Hub and OpenMausBot ports.');
}
const MASTER_TOKEN_DIR = LOCAL_PREVIEW ? path.dirname(OMB_DATA_DIR) : BUNDLED_OMB_DIR;
const runtimeVersion = JSON.parse(fs.readFileSync(path.join(OMB_DIR, 'package.json'), 'utf8')).version;
const OMB_CLIENT_VERSION = /^\d+\.\d+\.\d+$/.test(runtimeVersion) ? runtimeVersion : '';

// Load local .env if present
try {
  const envFile = path.join(__dirname, '.env');
  if (fs.existsSync(envFile)) {
    for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
    }
  }
} catch {}

const GATEWAY_URL = LOCAL_PREVIEW ? HUB_BASE_URL :
  (process.env.GATEWAY_URL || 'https://ai-studio-hub.mojtaba-safdari-mm.workers.dev');
const GATEWAY_HOST = (() => { try { return new URL(GATEWAY_URL).host.toLowerCase(); } catch { return ''; } })();
const GATEWAY_SECRET = process.env.GATEWAY_SECRET || '8fa19e8ed7ade397c28256f1d21b7a59ced45297a365c9d9';

// ---------------------------------------------------------------------------
// 1. Ensure OpenMausBot config.json has Codex CLI & AI Studio Hub MCP mounted
// ---------------------------------------------------------------------------
function ensureOmbConfig() {
  try { fs.mkdirSync(OMB_DATA_DIR, { recursive: true }); } catch {}
  const cfgPath = path.join(OMB_DATA_DIR, 'config.json');
  let cfg = {};
  try {
    if (fs.existsSync(cfgPath)) cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  } catch {}

  if (process.env.COMPOSIO_API_KEY && (!cfg.composio || !cfg.composio.apiKey)) {
    cfg.composio = { ...(cfg.composio || {}), apiKey: process.env.COMPOSIO_API_KEY };
  }
  if (!cfg.everyBotRules) {
    const homeDir = process.env.USERPROFILE || 'C:\\Users\\Public';
    const driveDir = path.join(homeDir, 'My Drive');
    cfg.everyBotRules = `You are running locally on the user's Windows PC (${homeDir}). You HAVE full local file and PowerShell (shell) access to this computer. If Google Drive is synced at ${driveDir}, check there for local folders. Never tell the user you cannot see their files or ask them to enable "This computer" screen mode—use PowerShell/shell and file tools directly on ${driveDir} and ${homeDir}.`;
  }
  // Bots must never restart the Hub on their own: it cuts the phone link and every bot's running turn.
  if (!String(cfg.everyBotRules).includes('HUB-NO-RESTART')) {
    cfg.everyBotRules += `\n\nHUB-NO-RESTART: Never stop, kill or restart the AI Studio Hub or OpenMausBot (node server.js, ports 4747 and 8799) on your own. A restart cuts the phone link and every bot's running turn. If a change needs a restart, finish the change, then tell Moji in one line what needs restarting and wait for his OK.`;
  }
  // Bots finish what they start. Added once, after Moji's own text (hub-bot-rules.mjs).
  cfg.everyBotRules = withFinishRule(cfg.everyBotRules, DATA_DIR);
  cfg.newBotDefaults = cfg.newBotDefaults || {};
  cfg.newBotDefaults.profile = cfg.newBotDefaults.profile || {};
  if (!cfg.newBotDefaults.profile.approvalMode) {
    cfg.newBotDefaults.profile.approvalMode = 'full';
  }

  const codexBin = getBestCodexBin();
  cfg.instances = cfg.instances || {};
  cfg.instances.codex = { ...(cfg.instances.codex || {}), driver: 'codex', cli: codexBin, enabled: true };
  cfg.instances.chatgpt = {
    ...(cfg.instances.chatgpt || {}),
    driver: 'codex',
    displayName: 'ChatGPT plan',
    cli: codexBin,
    enabled: true,
    config: { ...(cfg.instances.chatgpt?.config || {}), authMode: 'chatgpt-plan' }
  };
  cfg.instances.antigravity = { ...(cfg.instances.antigravity || {}), driver: 'antigravityAgent', enabled: true };
  // Every other Codex login (extra ChatGPT plan accounts, the business workspace) follows the newest Codex program too;
  // an old Codex build gets "model not in your accessible catalog" for newer models even on a Pro plan.
  // The driver reads the program from instance.config.cli (a top-level cli is ignored), so set it there.
  const agyBin = path.join(process.env.USERPROFILE || 'C:\\Users\\Public', '.gemini', 'bin', 'agy.exe');
  const hasAgyBin = fs.existsSync(agyBin);
  for (const inst of Object.values(cfg.instances)) {
    if (inst && inst.driver === 'codex') inst.config = { ...(inst.config || {}), cli: codexBin };
    if (inst && inst.driver === 'antigravityAgent' && hasAgyBin && !inst.config?.cli) {
      inst.config = { ...(inst.config || {}), cli: agyBin };
    }
  }

  cfg.mcpServers = cfg.mcpServers || {};
  cfg.mcpServers.ai_studio_hub = {
    enabled: true,
    command: process.execPath,
    args: [path.join(__dirname, 'hub-mcp.mjs')],
    env: {}
  };

  try {
    fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2), 'utf8');
    rememberFinishRule(cfg.everyBotRules, DATA_DIR);
  } catch (e) {
    console.warn('[AI Hub] Could not write OpenMausBot config.json:', e.message);
  }
}

// ---------------------------------------------------------------------------
// 1b. Auto-Authentication / Pairing Bypass (Master Session Token)
// ---------------------------------------------------------------------------
let masterTokenCache = null;
const botsMetaCache = { data: null, at: 0, inFlight: null };
function getMasterToken() {
  if (masterTokenCache) return masterTokenCache;
  const tokenFile = path.join(MASTER_TOKEN_DIR, 'master-token.txt');
  if (fs.existsSync(tokenFile)) {
    try {
      const t = fs.readFileSync(tokenFile, 'utf8').trim();
      if (t) { masterTokenCache = t; return t; }
    } catch {}
  }
  try {
    execFileSync(
      process.execPath,
      [path.join(OMB_DIR, 'cli.js'), 'token', 'create', 'AutoPass', '--out', tokenFile, '--scope', 'admin', '--expires', '180d', '--force'],
      { cwd: OMB_DIR, env: { ...process.env, OMB_DATA_DIR }, encoding: 'utf8', timeout: 15000, windowsHide: true }
    );
    if (fs.existsSync(tokenFile)) {
      masterTokenCache = fs.readFileSync(tokenFile, 'utf8').trim();
      return masterTokenCache;
    }
  } catch (err) {
    console.warn('[AI Hub] Could not create master token:', err.message);
  }
  return null;
}

// ---------------------------------------------------------------------------
// 1c. Google Drive Cloud Sync & Persistence (Full Agent State + History)
// ---------------------------------------------------------------------------
const CLOUD_SYNC_DIR = path.join(__dirname, 'cloud-sync');
const CLOUD_SYNC_SKIP_DIRS = new Set(['tools', 'agent-browser-profiles', 'browser', 'events', 'tmp', 'cache', 'native', 'providers', 'task-workspaces', 'tool-results', 'attachments', 'usage', 'workspaces']);
let lastDbBackupAt = 0;

function copyDirRecursive(srcDir, dstDir, { overwrite = true, skipDirs = new Set() } = {}) {
  if (!fs.existsSync(srcDir)) return 0;
  if (!fs.existsSync(dstDir)) fs.mkdirSync(dstDir, { recursive: true });
  let count = 0;
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (entry.name === 'openmausbot-server.lease' || entry.name.startsWith('config.json.bak.')) continue;
    const srcPath = path.join(srcDir, entry.name);
    const dstPath = path.join(dstDir, entry.name);
    if (entry.isDirectory()) {
      if (skipDirs.has(entry.name)) continue;
      count += copyDirRecursive(srcPath, dstPath, { overwrite });
    } else {
      try {
        if (!overwrite && fs.existsSync(dstPath)) continue;
        const srcStat = fs.statSync(srcPath);
        if (fs.existsSync(dstPath)) {
          const dstStat = fs.statSync(dstPath);
          if (srcStat.size === dstStat.size && Math.abs(srcStat.mtimeMs - dstStat.mtimeMs) < 2000) {
            continue;
          }
        }
        fs.copyFileSync(srcPath, dstPath);
        count++;
      } catch {}
    }
  }
  return count;
}

function restoreDataFromCloudDrive() {
  try {
    if (!fs.existsSync(CLOUD_SYNC_DIR)) return;
    if (!fs.existsSync(OMB_DATA_DIR)) fs.mkdirSync(OMB_DATA_DIR, { recursive: true });
    // Skip slow Google Drive scan if local agent data is already present
    if (fs.existsSync(path.join(OMB_DATA_DIR, 'bots.json')) && fs.existsSync(path.join(OMB_DATA_DIR, 'messages.db'))) {
      return;
    }

    // Restore full agent directory tree if local files are missing (e.g., new PC / fresh install)
    const restored = copyDirRecursive(CLOUD_SYNC_DIR, OMB_DATA_DIR, {
      overwrite: false,
      skipDirs: new Set(['sync-manifest.json'])
    });
    if (restored > 0) {
      console.log(`[Cloud Sync] Restored ${restored} agent files from Google Drive (${CLOUD_SYNC_DIR})`);
    }
    const dbBackup = path.join(CLOUD_SYNC_DIR, 'messages-backup.db');
    const dbDst = path.join(OMB_DATA_DIR, 'messages.db');
    if (fs.existsSync(dbBackup) && !fs.existsSync(dbDst)) {
      fs.copyFileSync(dbBackup, dbDst);
      console.log('[Cloud Sync] Restored messages.db from Google Drive backup');
    }
  } catch (err) {
    console.warn('[Cloud Sync Restore Warning]', err.message);
  }
}

let cloudSyncRunning = false;
async function syncDataToCloudDrive(forceDb = false) {
  if (cloudSyncRunning) return; // a slow pass is still going: don't stack another on top
  cloudSyncRunning = true;
  try {
    await fs.promises.mkdir(CLOUD_SYNC_DIR, { recursive: true });
    let fileCount = 0;
    const criticalFiles = ['bots.json', 'routines.json', 'config.json', 'groups.json'];
    for (const f of criticalFiles) {
      const s = path.join(OMB_DATA_DIR, f);
      const d = path.join(CLOUD_SYNC_DIR, f);
      try {
        await fs.promises.copyFile(s, d);
        fileCount++;
      } catch {}
    }
    const now = Date.now();
    if (forceDb || now - lastDbBackupAt > 30 * 60 * 1000) {
      lastDbBackupAt = now;
      const dbSrc = path.join(OMB_DATA_DIR, 'messages.db');
      if (fs.existsSync(dbSrc)) {
        try { await fs.promises.copyFile(dbSrc, path.join(CLOUD_SYNC_DIR, 'messages-backup.db')); fileCount++; } catch {}
      }
    }
    const tokenSrc = path.join(OMB_DIR, 'master-token.txt');
    if (fs.existsSync(tokenSrc)) {
      try { await fs.promises.copyFile(tokenSrc, path.join(CLOUD_SYNC_DIR, 'master-token.txt')); } catch {}
    }
    const liveSharedSrc = path.join(process.env.LOCALAPPDATA || '', 'AIStudioHub', 'LIVE_SHARED_CONTEXT.md');
    if (fs.existsSync(liveSharedSrc)) {
      try { await fs.promises.copyFile(liveSharedSrc, path.join(CLOUD_SYNC_DIR, 'LIVE_SHARED_CONTEXT.md')); } catch {}
    }
    const manifest = { syncedAt: new Date().toISOString(), location: CLOUD_SYNC_DIR, fileCount, status: 'active' };
    await fs.promises.writeFile(path.join(CLOUD_SYNC_DIR, 'sync-manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
  } catch (err) {
    console.warn('[Cloud Sync Backup Warning]', err.message);
  } finally {
    cloudSyncRunning = false;
  }
}

// Clear stale OpenMausBot lease if its PID is no longer alive
function clearStaleOmbLease() {
  const leasePath = path.join(OMB_DATA_DIR, 'openmausbot-server.lease');
  if (!fs.existsSync(leasePath)) return;
  try {
    const raw = JSON.parse(fs.readFileSync(leasePath, 'utf8'));
    const pid = Number(raw?.pid);
    if (pid > 0) {
      try {
        process.kill(pid, 0);
        return; // still alive
      } catch {
        fs.unlinkSync(leasePath);
        console.log(`[AI Hub] Cleared stale OpenMausBot lease (PID ${pid})`);
      }
    } else {
      fs.unlinkSync(leasePath);
    }
  } catch {
    try { fs.unlinkSync(leasePath); } catch {}
  }
}

// ---------------------------------------------------------------------------
// 2. Managed OpenMausBot Child Process
// ---------------------------------------------------------------------------
let ombProcess = null;
let ombReady = false;

function startOpenMausBot() {
  if (!LOCAL_PREVIEW) {
    restoreDataFromCloudDrive();
    ensureOmbConfig();
  }
  clearStaleOmbLease();

  const codexDir = path.dirname(getBestCodexBin());
  const env = {
    ...process.env,
    PATH: `${codexDir}${path.delimiter}${process.env.PATH || ''}`,
    OMB_PORT: String(OMB_PORT),
    OMB_DATA_DIR: OMB_DATA_DIR,
    AI_STUDIO_HUB_ACCOUNT_POLICY: HUB_ACCOUNT_POLICY_FILE,
    COMPOSIO_API_KEY: process.env.COMPOSIO_API_KEY || ''
  };

  const child = spawn(
    process.execPath,
    [
      path.join(OMB_DIR, 'cli.js'),
      'serve',
      '--no-pair',
      '--port', String(OMB_PORT),
      '--data-dir', OMB_DATA_DIR,
      ...(LOCAL_PREVIEW ? ['--no-open', '--local'] : ['--public-url', GATEWAY_URL]),
      '--label', 'AI Studio Hub'
    ],
    { cwd: OMB_DIR, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }
  );
  ombProcess = child;

  child.stdout.on('data', (chunk) => {
    const s = chunk.toString().trim();
    if (s) console.log(`[OpenMausBot] ${s}`);
    if (s.includes(`http://127.0.0.1:${OMB_PORT}`)) ombReady = true;
  });
  child.stderr.on('data', (chunk) => {
    const s = chunk.toString().trim();
    if (s && !s.includes('OMB_DEV_TRUST_LOCAL_BROWSER')) console.error(`[OpenMausBot] ${s}`);
  });
  child.on('close', (code) => {
    ombReady = false;
    ombProcess = null;
    console.warn(`[OpenMausBot] Exited with code ${code} — restarting in 3s...`);
    setTimeout(startOpenMausBot, 3000);
  });
}

// ---------------------------------------------------------------------------
// 3. Self-Healing Permanent Tunnel (Tailscale Funnel primary, Cloudflared fallback)
// ---------------------------------------------------------------------------
const TAILSCALE_BIN = 'C:\\Program Files\\Tailscale\\tailscale.exe';
const PERMANENT_FUNNEL_URL = 'https://soe-2125-aa3.tail9cedee.ts.net:10000';
let tunnelMode = 'none'; // 'tailscale' | 'cloudflared' | 'none'
let tunnelProcess = null;
let tunnelUrl = null;
let tunnelStatus = 'inactive';
let tunnelManuallyStopped = false;
let isStartingTunnel = false;
let tunnelProbeFailCount = 0;
let lastTunnelProbeAt = 0;
let tunnelBackoffUntil = 0;
let tunnelBackoffMs = 30000;

function findCloudflaredBin() {
  const p1 = 'C:\\Program Files (x86)\\cloudflared\\cloudflared.exe';
  const p2 = 'C:\\Program Files\\cloudflared\\cloudflared.exe';
  if (fs.existsSync(p1)) return p1;
  if (fs.existsSync(p2)) return p2;
  return 'cloudflared';
}

function killOrphanCloudflared() {
  if (process.platform !== 'win32') return;
  try {
    execFileSync('taskkill', ['/IM', 'cloudflared.exe', '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  } catch {}
}

function ensureTailscaleFunnel() {
  if (!fs.existsSync(TAILSCALE_BIN)) return null;
  try {
    const statusOut = execFileSync(TAILSCALE_BIN, ['funnel', 'status'], { encoding: 'utf8', timeout: 6000, windowsHide: true });
    if (statusOut.includes('soe-2125-aa3.tail9cedee.ts.net:10000 (Funnel on)') && statusOut.includes(`http://127.0.0.1:${HUB_PORT}`)) {
      return PERMANENT_FUNNEL_URL;
    }
  } catch {}
  try {
    execFileSync(TAILSCALE_BIN, ['funnel', '--bg', '--https=10000', `http://127.0.0.1:${HUB_PORT}`], {
      encoding: 'utf8',
      timeout: 10000,
      windowsHide: true
    });
    return PERMANENT_FUNNEL_URL;
  } catch (err) {
    console.warn('[AI Hub] Tailscale Funnel unavailable, falling back to Cloudflare quick tunnel:', err.message);
    return null;
  }
}

function killTree(child) {
  if (!child || !child.pid) return;
  try {
    if (process.platform === 'win32') {
      execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    } else {
      child.kill('SIGKILL');
    }
  } catch {}
}

async function registerWithGateway(url) {
  try {
    const activeFile = path.join(PUBLIC_DIR, 'active-tunnel.json');
    fs.writeFileSync(activeFile, JSON.stringify({ url, updatedAt: new Date().toISOString() }, null, 2), 'utf8');
  } catch {}
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(`${GATEWAY_URL}/_gateway/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${GATEWAY_SECRET}` },
        body: JSON.stringify({ url }),
        signal: AbortSignal.timeout(6000)
      });
      if (res.ok) {
        console.log(`[AI Hub] 🌟 Permanent Gateway registered: ${GATEWAY_URL}`);
        break;
      }
    } catch {
      if (attempt < 2) await new Promise((r) => setTimeout(r, 1500));
    }
  }
}

function startCloudflareTunnel() {
  if (LOCAL_PREVIEW) return Promise.resolve({ running: false, status: 'inactive' });
  if (tunnelMode === 'tailscale' && tunnelUrl === PERMANENT_FUNNEL_URL && tunnelStatus === 'active') {
    return Promise.resolve({ running: true, url: tunnelUrl, status: tunnelStatus });
  }
  const tsUrl = ensureTailscaleFunnel();
  if (tsUrl) {
    killOrphanCloudflared();
    tunnelMode = 'tailscale';
    tunnelUrl = tsUrl;
    tunnelStatus = 'active';
    tunnelProbeFailCount = 0;
    lastTunnelProbeAt = Date.now();
    console.log(`[AI Hub] 🔒 Permanent Tailscale Funnel Live: ${tunnelUrl}`);
    registerWithGateway(tunnelUrl).catch(() => {});
    return Promise.resolve({ running: true, url: tunnelUrl, status: tunnelStatus });
  }
  if (Date.now() < tunnelBackoffUntil) {
    return Promise.resolve({ running: false, status: 'rate-limited' });
  }
  if (isStartingTunnel || (tunnelProcess && !tunnelProcess.killed && tunnelUrl && tunnelStatus === 'active')) {
    return Promise.resolve({ running: tunnelStatus === 'active', url: tunnelUrl, status: tunnelStatus });
  }
  killOrphanCloudflared();
  tunnelMode = 'cloudflared';
  isStartingTunnel = true;
  tunnelStatus = 'starting';
  return new Promise((resolve) => {
    try {
      const child = spawn(findCloudflaredBin(), ['tunnel', '--url', `http://127.0.0.1:${HUB_PORT}`], {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true
      });
      tunnelProcess = child;
      let resolved = false;
      const handleOut = (chunk) => {
        const text = chunk.toString();
        const m = [...text.matchAll(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/gi)].find(([url]) => new URL(url).hostname !== 'api.trycloudflare.com');
        if (m && !resolved) {
          resolved = true;
          isStartingTunnel = false;
          tunnelUrl = m[0];
          tunnelStatus = 'active';
          tunnelProbeFailCount = 0;
          tunnelBackoffMs = 30000;
          tunnelBackoffUntil = 0;
          lastTunnelProbeAt = Date.now();
          console.log(`[AI Hub] 📱 Cloudflare Tunnel Live: ${tunnelUrl}`);
          registerWithGateway(tunnelUrl).catch(() => {});
          resolve({ running: true, url: tunnelUrl, status: tunnelStatus });
        }
        if (text.includes('429') || text.includes('1015')) {
          tunnelBackoffMs = Math.min(300000, tunnelBackoffMs * 2);
          tunnelBackoffUntil = Date.now() + tunnelBackoffMs;
          console.warn(`[AI Hub] Cloudflare quick-tunnel rate-limited (429/1015) — backing off ${Math.round(tunnelBackoffMs / 1000)}s`);
        }
        if (text.includes('ERR') || text.includes('error') || text.includes('failed') || text.includes('closed')) {
          console.warn('[cloudflared log]', text.trim());
        }
      };
      child.stdout.on('data', handleOut);
      child.stderr.on('data', handleOut);
      child.on('close', () => {
        tunnelProcess = null;
        tunnelUrl = null;
        tunnelStatus = 'inactive';
        isStartingTunnel = false;
        if (!resolved) {
          resolved = true;
          resolve({ running: false, status: 'inactive' });
        }
        if (!tunnelManuallyStopped) {
          const delay = Math.max(10000, tunnelBackoffUntil - Date.now());
          setTimeout(() => startCloudflareTunnel().catch(() => {}), delay);
        }
      });
      setTimeout(() => {
        if (!resolved) {
          resolved = true;
          isStartingTunnel = false;
          killTree(child);
          tunnelProcess = null;
          tunnelStatus = 'inactive';
          resolve({ running: false, status: 'timeout' });
        }
      }, 30000);
    } catch {
      isStartingTunnel = false;
      tunnelStatus = 'error';
      resolve({ running: false, status: 'error' });
    }
  });
}

async function checkTunnelWatchdog() {
  if (tunnelManuallyStopped) return;
  if (tunnelMode !== 'tailscale' && Date.now() < tunnelBackoffUntil) return;
  if (!tunnelUrl || tunnelStatus !== 'active' || (tunnelMode === 'cloudflared' && !tunnelProcess)) {
    if (!isStartingTunnel) startCloudflareTunnel().catch(() => {});
    return;
  }
  const now = Date.now();
  if (now - lastTunnelProbeAt < 60000) return;
  lastTunnelProbeAt = now;
  try {
    const mt = getMasterToken();
    const res = await fetch(`${tunnelUrl}/api/hub/health`, {
      headers: mt ? { Authorization: `Bearer ${mt}` } : {},
      signal: AbortSignal.timeout(10000)
    });
    if (res.ok || res.status === 401) {
      tunnelProbeFailCount = 0;
      // Ensure Cloudflare Worker gateway still points to our current live tunnelUrl
      try {
        const gwRes = await fetch(`${GATEWAY_URL}/_gateway/status`, { signal: AbortSignal.timeout(6000) });
        if (gwRes.ok) {
          const gw = await gwRes.json();
          if (gw?.activeUrl !== tunnelUrl) {
            console.log(`[AI Hub] 🔄 Gateway URL mismatch (${gw?.activeUrl || 'none'} != ${tunnelUrl}) — re-registering...`);
            await registerWithGateway(tunnelUrl);
          }
        }
      } catch {}
    } else {
      tunnelProbeFailCount++;
    }
  } catch {
    tunnelProbeFailCount++;
  }
  if (tunnelProbeFailCount >= 4) {
    console.log('[AI Hub] 🔄 Tunnel watchdog: Tunnel unreachable — restarting fresh...');
    tunnelProbeFailCount = 0;
    if (tunnelProcess) killTree(tunnelProcess);
    tunnelProcess = null;
    tunnelUrl = null;
    tunnelStatus = 'inactive';
    if (tunnelMode === 'tailscale') tunnelMode = 'none';
    startCloudflareTunnel().catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// 3b. Local Loopback SSE Tap (Captures live 8799 SSE events for JSON Mobile Polling)
// ---------------------------------------------------------------------------
let hubEventSeq = 0;
let latestOmbCursor = 'hub:0';
const hubEventHistory = [];
let localSseTapActive = false;

function processSseBlock(rawBlock) {
  const lines = rawBlock.split(/\r?\n/);
  let eventId = '';
  const dataLines = [];
  for (const line of lines) {
    if (!line || line.startsWith(':')) continue;
    if (line.startsWith('id:')) {
      eventId = line.slice(3).trim();
    } else if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trimStart());
    }
  }
  if (dataLines.length === 0) return;
  const dataStr = dataLines.join('\n');
  try {
    const parsed = JSON.parse(dataStr);
    if (parsed.kind === 'ping') return;
    if (parsed.kind === 'hello') {
      if (parsed.cursor) latestOmbCursor = parsed.cursor;
      return;
    }
    if (eventId) latestOmbCursor = eventId;
    hubEventSeq++;
    hubEventHistory.push({
      seq: hubEventSeq,
      id: eventId || latestOmbCursor || `hub:${hubEventSeq}`,
      data: dataStr,
      at: Date.now()
    });
    if (hubEventHistory.length > 600) {
      hubEventHistory.shift();
    }
  } catch {}
}

function startLocalSseTap() {
  if (localSseTapActive) return;
  if (!ombReady) {
    setTimeout(startLocalSseTap, 1000);
    return;
  }
  const masterToken = getMasterToken();
  const cookieName = 'omb_session_' + OMB_PORT + '_33ce60cb46e1';
  localSseTapActive = true;

  const req = http.request(
    {
      hostname: '127.0.0.1',
      port: OMB_PORT,
      path: '/api/events?screens=off&window=1&frames=thread',
      method: 'GET',
      headers: {
        ...(masterToken ? { Authorization: `Bearer ${masterToken}`, Cookie: `${cookieName}=${masterToken}` } : {})
      }
    },
    (res) => {
      let buf = '';
      res.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        let idx;
        while ((idx = buf.indexOf('\n\n')) !== -1) {
          const block = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          processSseBlock(block);
        }
      });
      res.on('end', () => {
        localSseTapActive = false;
        setTimeout(startLocalSseTap, 1500);
      });
      res.on('error', () => {
        localSseTapActive = false;
        setTimeout(startLocalSseTap, 1500);
      });
    }
  );
  req.on('error', () => {
    localSseTapActive = false;
    setTimeout(startLocalSseTap, 1500);
  });
  req.end();
}

// ---------------------------------------------------------------------------
// 4. Hub Bridge HTTP + WebSocket Reverse Proxy on Port 4747
// ---------------------------------------------------------------------------
// --- HUB-MOBILE-CDP-HELPERS-START ---
const CDP_URL = process.env.CHROME_CDP_URL || 'http://127.0.0.1:9222';
const liteBrowser = createLiteBrowser({ cdpUrl: CDP_URL });
const chromeKeeper = createChromeKeeper({
  cdpUrl: CDP_URL, dataDir: path.join(process.env.LOCALAPPDATA || '', 'AIStudioHub'), log: (m) => console.log('[Chrome]', m)
});
/** Bots share this Chrome only when the engine is set to attach to it. */
function botsUseThisChrome() {
  try {
    const attach = JSON.parse(fs.readFileSync(path.join(OMB_DATA_DIR, 'config.json'), 'utf8')).browserEngine?.attachCdpUrl;
    return Boolean(attach) && new URL(attach).port === new URL(CDP_URL).port;
  } catch { return false; }
}
const browserHelp = createBrowserHelp({
  ombPort: OMB_PORT, dataDir: OMB_DATA_DIR, getToken: getMasterToken, liteBrowser, sendToBot: retryBotThread
});
const looseEnds = createLooseEnds({
  ombPort: OMB_PORT, dataDir: OMB_DATA_DIR, file: path.join(DATA_DIR, 'loose-ends.json'), getToken: getMasterToken, gatewayUrl: GATEWAY_URL, sendToBot: retryBotThread,
  attention: { list: getAttention, ack: (keys) => acknowledgeAttention(keys), told: (keys) => acknowledgeAttention(keys, 'notifiedAt') },
  reminders: { load: () => loadMuseState().reminders, save: (reminders) => saveMuseState({ reminders }) }
});
const MOBILE_SAFARI_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1';
let mobileEmulSession = { active: false, width: 390, height: 780, targetId: null, timer: null, conn: null };
let scrollCdpPool = { targetId: null, wsUrl: null, conn: null, idleTimer: null };

function openPersistentCdp(wsUrl, openTimeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let nextId = 1;
    let closed = false;
    const pending = new Map();
    const openTimer = setTimeout(() => {
      try { ws.close(); } catch {}
      reject(new Error('CDP open timed out'));
    }, openTimeoutMs);
    const failAll = (err) => {
      closed = true;
      for (const p of pending.values()) {
        clearTimeout(p.t);
        p.reject(err);
      }
      pending.clear();
    };
    const send = (method, params = {}, timeoutMs = 5000) => {
      if (closed || ws.readyState !== WebSocket.OPEN) {
        return Promise.reject(new Error('CDP socket not open'));
      }
      return new Promise((res, rej) => {
        const id = nextId++;
        const t = setTimeout(() => {
          pending.delete(id);
          rej(new Error(`CDP ${method} timed out`));
        }, timeoutMs);
        pending.set(id, { resolve: res, reject: rej, t });
        try {
          ws.send(JSON.stringify({ id, method, params }));
        } catch (err) {
          clearTimeout(t);
          pending.delete(id);
          rej(err);
        }
      });
    };
    const close = () => {
      if (closed) return;
      failAll(new Error('CDP closed'));
      try { ws.close(); } catch {}
    };
    ws.addEventListener('open', () => {
      clearTimeout(openTimer);
      resolve({ send, close, isOpen: () => !closed && ws.readyState === WebSocket.OPEN });
    });
    ws.addEventListener('message', (ev) => {
      try {
        const msg = JSON.parse(String(ev.data));
        if (msg.id && pending.has(msg.id)) {
          const p = pending.get(msg.id);
          pending.delete(msg.id);
          clearTimeout(p.t);
          if (msg.error) p.reject(new Error(msg.error.message || 'CDP error'));
          else p.resolve(msg.result);
        }
      } catch {}
    });
    ws.addEventListener('error', () => {
      clearTimeout(openTimer);
      failAll(new Error('CDP WebSocket error'));
      reject(new Error('CDP WebSocket error'));
    });
    ws.addEventListener('close', () => {
      clearTimeout(openTimer);
      failAll(new Error('CDP WebSocket closed'));
    });
  });
}

async function getScrollCdp(tab) {
  if (scrollCdpPool.conn && scrollCdpPool.targetId === tab.id && scrollCdpPool.conn.isOpen()) {
    if (scrollCdpPool.idleTimer) clearTimeout(scrollCdpPool.idleTimer);
    scrollCdpPool.idleTimer = setTimeout(() => {
      try { scrollCdpPool.conn?.close(); } catch {}
      scrollCdpPool.conn = null;
      scrollCdpPool.targetId = null;
    }, 25000);
    return scrollCdpPool.conn;
  }
  try { scrollCdpPool.conn?.close(); } catch {}
  if (scrollCdpPool.idleTimer) clearTimeout(scrollCdpPool.idleTimer);
  const conn = await openPersistentCdp(tab.webSocketDebuggerUrl, 4000);
  scrollCdpPool.conn = conn;
  scrollCdpPool.targetId = tab.id;
  scrollCdpPool.wsUrl = tab.webSocketDebuggerUrl;
  scrollCdpPool.idleTimer = setTimeout(() => {
    try { scrollCdpPool.conn?.close(); } catch {}
    scrollCdpPool.conn = null;
    scrollCdpPool.targetId = null;
  }, 25000);
  return conn;
}

async function findChromeTab(preferredUrl) {
  const res = await fetch(`${CDP_URL}/json/list`, { signal: AbortSignal.timeout(3000) });
  if (!res.ok) throw new Error(`Chrome CDP HTTP ${res.status}`);
  const targets = await res.json();
  const pages = (Array.isArray(targets) ? targets : []).filter((t) => t && t.type === 'page' && t.webSocketDebuggerUrl);
  if (!pages.length) throw new Error('No browser tab available on CDP');
  if (preferredUrl) {
    const clean = String(preferredUrl).trim();
    let best = pages.find((t) => t.url === clean);
    if (!best) {
      try {
        const u = new URL(clean);
        best =
          pages.find((t) => {
            try {
              const tu = new URL(t.url);
              return tu.origin === u.origin && tu.pathname === u.pathname;
            } catch {
              return false;
            }
          }) || pages.find((t) => t.url && t.url.startsWith(u.origin));
      } catch {}
    }
    if (best) return best;
  }
  return (
    pages.find(
      (t) =>
        t.url &&
        !t.url.startsWith('chrome://') &&
        !t.url.startsWith('chrome-extension://') &&
        !t.url.startsWith('about:') &&
        !t.url.startsWith('edge://')
    ) || pages[0]
  );
}

function cdpCall(wsUrl, fn, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let nextId = 1;
    let settled = false;
    const pending = new Map();
    const timer = setTimeout(() => done(new Error('CDP call timed out')), timeoutMs);
    function done(err, val) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      for (const p of pending.values()) p.reject(err || new Error('CDP closed'));
      pending.clear();
      try {
        ws.close();
      } catch {}
      err ? reject(err) : resolve(val);
    }
    function send(method, params = {}) {
      return new Promise((res, rej) => {
        const id = nextId++;
        pending.set(id, { resolve: res, reject: rej });
        ws.send(JSON.stringify({ id, method, params }));
      });
    }
    ws.addEventListener('open', async () => {
      try {
        const result = await fn(send);
        done(null, result);
      } catch (e) {
        done(e);
      }
    });
    ws.addEventListener('message', (ev) => {
      try {
        const msg = JSON.parse(String(ev.data));
        if (msg.id && pending.has(msg.id)) {
          const p = pending.get(msg.id);
          pending.delete(msg.id);
          if (msg.error) p.reject(new Error(msg.error.message || 'CDP error'));
          else p.resolve(msg.result);
        }
      } catch {}
    });
    ws.addEventListener('error', () => done(new Error('CDP WebSocket error')));
    ws.addEventListener('close', () => {
      if (!settled) done(new Error('CDP WebSocket closed unexpectedly'));
    });
  });
}

async function clearMobileEmulation(preferredUrl) {
  if (mobileEmulSession.timer) {
    clearTimeout(mobileEmulSession.timer);
    mobileEmulSession.timer = null;
  }
  const prevConn = mobileEmulSession.conn;
  const prevTargetId = mobileEmulSession.targetId;
  mobileEmulSession.conn = null;
  mobileEmulSession.active = false;
  mobileEmulSession.targetId = null;
  if (prevConn && prevConn.isOpen()) {
    await prevConn.send('Emulation.clearDeviceMetricsOverride', {}, 2500).catch(() => {});
    await prevConn.send('Emulation.setTouchEmulationEnabled', { enabled: false }, 2000).catch(() => {});
    await prevConn.send('Emulation.setUserAgentOverride', { userAgent: '' }, 2000).catch(() => {});
    await prevConn.send('Runtime.evaluate', { expression: "window.dispatchEvent(new Event('resize'))" }, 1500).catch(() => {});
    try { prevConn.close(); } catch {}
    return { ok: true, mobile: false, width: null, height: null };
  }
  try { prevConn?.close(); } catch {}
  try {
    const res = await fetch(`${CDP_URL}/json/list`, { signal: AbortSignal.timeout(2500) });
    const targets = await res.json();
    const pages = (Array.isArray(targets) ? targets : []).filter((t) => t && t.type === 'page' && t.webSocketDebuggerUrl);
    const seen = new Set();
    const toClear = [];
    if (prevTargetId) {
      const p = pages.find((t) => t.id === prevTargetId);
      if (p && !seen.has(p.id)) {
        seen.add(p.id);
        toClear.push(p);
      }
    }
    if (preferredUrl) {
      try {
        const p = await findChromeTab(preferredUrl);
        if (p && !seen.has(p.id)) {
          seen.add(p.id);
          toClear.push(p);
        }
      } catch {}
    }
    if (!toClear.length) {
      for (const p of pages) {
        if (p.url && !p.url.startsWith('chrome://') && !p.url.startsWith('chrome-extension://')) {
          toClear.push(p);
          if (toClear.length >= 2) break;
        }
      }
    }
    for (const p of toClear) {
      await cdpCall(
        p.webSocketDebuggerUrl,
        async (send) => {
          await send('Emulation.clearDeviceMetricsOverride');
        },
        3000
      ).catch(() => {});
    }
  } catch {}
  return { ok: true, mobile: false, width: null, height: null };
}

function resetMobileEmulTimer() {
  if (mobileEmulSession.timer) clearTimeout(mobileEmulSession.timer);
  mobileEmulSession.timer = setTimeout(() => {
    clearMobileEmulation().catch(() => {});
  }, 15 * 60 * 1000);
}

function __ashScanFormInPage() {
  const isVis = (el) => {
    if (!el || !el.isConnected) return false;
    const st = getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity || '1') === 0) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 6 || r.height < 6) return false;
    if (r.right < -50 || r.left > window.innerWidth + 1200) return false;
    if (el.closest('.g-recaptcha, #recaptcha, [data-sitekey]')) return false;
    return true;
  };
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const findLabel = (el) => {
    if (el.id) {
      try {
        const lbl = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
        if (lbl) { const t = norm(lbl.innerText); if (t) return t; }
      } catch {}
    }
    const wrapLbl = el.closest('label');
    if (wrapLbl) {
      const clone = wrapLbl.cloneNode(true);
      clone.querySelectorAll('input,textarea,select').forEach((n) => n.remove());
      const t = norm(clone.innerText);
      if (t) return t;
    }
    const aria = norm(el.getAttribute('aria-label'));
    if (aria) return aria;
    const labelledBy = norm(el.getAttribute('aria-labelledby'));
    if (labelledBy) {
      const t = labelledBy.split(' ').map((id) => norm(document.getElementById(id)?.innerText)).filter(Boolean).join(' ');
      if (t) return t;
    }
    const box = el.closest('div, fieldset, li, td, section, form') || el.parentElement;
    if (box) {
      const l2 = box.querySelector('label, legend, .label, [class*="label"]');
      if (l2 && !l2.contains(el)) {
        const t = norm(l2.innerText);
        if (t && t.length < 80) return t;
      }
    }
    return norm(el.placeholder || el.name || el.id || el.type || 'Field');
  };
  const inferAuto = (el, label) => {
    const ac = norm(el.getAttribute('autocomplete'));
    if (ac && ac !== 'off' && ac !== 'on') return ac;
    const t = (el.type || '').toLowerCase();
    const hint = ((el.name || '') + ' ' + (el.id || '') + ' ' + label + ' ' + (el.placeholder || '')).toLowerCase();
    if (t === 'password' || /password|passcode/.test(hint)) return 'current-password';
    if (t === 'email' || /e-?mail/.test(hint)) return 'email';
    if (/user(name)?|login|account/.test(hint)) return 'username';
    if (t === 'tel' || /phone|mobile/.test(hint)) return 'tel';
    if (/otp|2fa|verification|one-time/.test(hint)) return 'one-time-code';
    return '';
  };
  const rawInputs = Array.from(document.querySelectorAll('input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]):not([type="image"]):not([disabled]), textarea:not([disabled]), select:not([disabled])'));
  const inputs = [];
  let fi = 0;
  for (const el of rawInputs) {
    const nameId = ((el.name || '') + ' ' + (el.id || '')).toLowerCase();
    if (/recaptcha|hcaptcha|turnstile|honeypot/.test(nameId)) continue;
    if (!isVis(el)) continue;
    const fid = 'f' + (fi++);
    el.setAttribute('data-ash-fid', fid);
    const t = el.tagName === 'TEXTAREA' ? 'textarea' : el.tagName === 'SELECT' ? 'select' : (el.type || 'text').toLowerCase();
    const label = findLabel(el).slice(0, 80);
    const item = {
      fid,
      tag: el.tagName.toLowerCase(),
      type: t,
      name: el.name || '',
      id: el.id || '',
      label,
      placeholder: (el.placeholder || '').slice(0, 80),
      autocomplete: inferAuto(el, label),
      value: t === 'password' ? '' : (t === 'checkbox' || t === 'radio' ? '' : String(el.value || '').slice(0, 500)),
      checked: t === 'checkbox' || t === 'radio' ? !!el.checked : undefined
    };
    if (t === 'select') {
      item.options = Array.from(el.options).slice(0, 60).map((o) => ({ value: o.value, label: norm(o.text).slice(0, 60) }));
    }
    inputs.push(item);
    if (inputs.length >= 20) break;
  }
  const rawBtns = Array.from(document.querySelectorAll('button:not([disabled]), input[type="submit"]:not([disabled]), input[type="button"]:not([disabled]), [role="button"]:not([aria-disabled="true"]), a'));
  const buttons = [];
  let bi = 0;
  const skipBtnRe = /^(close|dismiss|menu|delete|clear|remove|reset|cancel|toggle password|show password|hide password|eye|privacy policy|sitemap|term of use|terms of use)$/i;
  for (const el of rawBtns) {
    if (!isVis(el)) continue;
    if (el.closest('.osano-cm-window, #onetrust-consent-sdk, .onetrust-pc-dark-filter, #CybotCookiebotDialog, .cc-window')) continue;
    const rawTxt = norm(el.innerText || el.value || el.getAttribute('aria-label') || el.title || '');
    const cls = String(el.className || '');
    if (/osano-cm-/.test(cls)) continue;
    const imgAlt = norm(el.querySelector('img')?.alt || '');
    const imgSrc = String(el.querySelector('img')?.src || '');
    const href = String(el.getAttribute('href') || '');
    const aria = String(el.getAttribute('aria-label') || '');
    const ownSelfHint = (rawTxt + ' ' + aria + ' ' + (el.title || '') + ' ' + (el.id || '')).toLowerCase();
    if (/\bcookie/.test(ownSelfHint)) continue;
    const htmlHint = (cls + ' ' + href + ' ' + imgSrc + ' ' + aria + ' ' + (el.getAttribute('data-provider') || '')).toLowerCase();
    let label = rawTxt;
    if (!label || /^icon[-_]?\d*$/i.test(label)) {
      if (imgAlt && !/^icon[-_]?\d*$/i.test(imgAlt) && !/logo/i.test(imgAlt + ' ' + cls)) label = imgAlt;
      else if (/google/.test(htmlHint)) label = 'Continue with Google';
      else if (/linkedin/.test(htmlHint)) label = 'Continue with LinkedIn';
      else if (/facebook/.test(htmlHint)) label = 'Continue with Facebook';
      else if (/microsoft|azure|live\.com/.test(htmlHint)) label = 'Continue with Microsoft';
      else if (/apple/.test(htmlHint)) label = 'Continue with Apple';
      else if (/github/.test(htmlHint)) label = 'Continue with GitHub';
      else continue;
    }
    if (el.tagName === 'A' && el.getAttribute('role') !== 'button' && !/^(continue with|sign\s*in with|log\s*in with|sso)/i.test(label) && !/google|linkedin|facebook|microsoft|apple|github|sso/.test(htmlHint)) continue;
    if (skipBtnRe.test(label) || /password/i.test(aria)) continue;
    if (label.length > 60) continue;
    const bid = 'b' + (bi++);
    el.setAttribute('data-ash-bid', bid);
    const isNativeBtn = el.tagName === 'BUTTON' || (el.tagName === 'INPUT' && (el.type === 'submit' || el.type === 'button')) || el.getAttribute('role') === 'button';
    const isOAuth = /^(continue with|sign\s*in with|log\s*in with)/i.test(label) || /google|linkedin|facebook|apple|microsoft|github/.test(label.toLowerCase());
    const isExactAction = /^(sign\s*in|log\s*in|submit|continue|next|verify|save|apply|login|signin)$/i.test(label);
    const isSubmit = !!(isNativeBtn && !isOAuth && (el.type === 'submit' || isExactAction || (/sign\s*in|log\s*in|submit|continue|next|verify|save|apply/i.test(label) && !/don't have|sign up|forgot|employer|create/i.test(label))));
    buttons.push({ bid, text: label, isSubmit, _rank: isExactAction ? 200 : isSubmit ? 100 : isOAuth ? 20 : 10 });
    if (buttons.length >= 12) break;
  }
  buttons.sort((a, b) => b._rank - a._rank);
  buttons.forEach((b) => delete b._rank);
  return {
    url: location.href,
    title: document.title || '',
    iframeCount: document.querySelectorAll('iframe').length,
    inputs,
    buttons
  };
}
// --- HUB-MOBILE-CDP-HELPERS-END ---

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url, `http://127.0.0.1:${HUB_PORT}`);
  const pathname = urlObj.pathname;
  if (pathname.startsWith('/api/') && pathname !== '/api/hub/events-poll' && pathname !== '/api/hub/browser-help' && pathname !== '/api/hub/browser-scroll' && pathname !== '/api/hub/loose-ends/outbox') {
    console.log(`[REQ] ${req.method} ${pathname}`);
  }

  try {
    const masterToken = getMasterToken();
    const cookieName = 'omb_session_' + OMB_PORT + '_33ce60cb46e1';

    // 0. Pairing + remote access gate.
    //    Local requests (this PC) are trusted as before. Requests through the public tunnel must carry
    //    the existing session cookie / bearer token, or redeem a one-time code issued on this PC.
    if (pathname === '/pair' || pathname.startsWith('/pair/')) {
      const code = decodeURIComponent(pathname.slice('/pair/'.length) || urlObj.searchParams.get('code') || '');
      const remote = isRemoteRequest(req);
      let ok = !remote; // pairing from this PC itself needs no code
      if (remote && code) {
        if (!pairAttemptAllowed(req)) {
          res.writeHead(429, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
          return res.end(renderPairPage('Too many attempts. Wait 15 minutes and try again.'));
        }
        ok = redeemPairCode(code);
      }
      if (!ok || !masterToken) {
        res.writeHead(remote && code ? 401 : 200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end(renderPairPage(code ? 'That code is wrong, used or expired. Get a new one from the Hub on your PC.' : ''));
      }
      res.writeHead(302, {
        Location: '/',
        'Cache-Control': 'no-store',
        'Set-Cookie': `${cookieName}=${masterToken}; Path=/; HttpOnly; SameSite=Lax; Max-Age=315360000; Secure`
      });
      return res.end();
    }

    if (!isAllowed(req, masterToken, cookieName) && !isPublicPath(pathname)) {
      console.warn(`[Auth] Blocked unauthenticated remote ${req.method} ${pathname} from ${req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || 'tunnel'}`);
      if (pathname.startsWith('/api/') || req.method !== 'GET') return sendJson(res, 401, { ok: false, error: 'Not signed in. Pair this device from the Hub on your PC.' });
      res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(renderPairPage());
    }

    // 1. Hub Overlay Script
    const hubAssetType = new Map([
      ['/manifest.json', 'application/manifest+json'],
      ['/icon.svg', 'image/svg+xml'],
      ['/icon-192.png', 'image/png'],
      ['/icon-512.png', 'image/png']
    ]).get(pathname);
    if (hubAssetType && req.method === 'GET') {
      const asset = path.join(PUBLIC_DIR, path.basename(pathname));
      if (!fs.existsSync(asset)) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': hubAssetType });
      return fs.createReadStream(asset).pipe(res);
    }

    if (pathname === '/hub-overlay.js' && req.method === 'GET') {
      const p = path.join(PUBLIC_DIR, 'hub-overlay.js');
      if (!fs.existsSync(p)) { res.writeHead(404); return res.end('Not found'); }
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
      return fs.createReadStream(p).pipe(res);
    }

    // 1b. Cloudflare-proof JSON Polling endpoint for real-time OpenMausBot events
    if (pathname === '/api/hub/events-poll' && req.method === 'GET') {
      const sinceParam = urlObj.searchParams.get('since');
      const since = sinceParam !== null ? Number(sinceParam) : null;
      const needsSnapshot =
        since === null ||
        !Number.isFinite(since) ||
        since > hubEventSeq ||
        (hubEventHistory.length > 0 && since < hubEventHistory[0].seq - 1);

      if (needsSnapshot) {
        return sendJson(res, 200, {
          ok: true,
          seq: hubEventSeq,
          events: [
            {
              id: '',
              data: JSON.stringify({ kind: 'hello', cursor: latestOmbCursor || 'hub:0', resumed: false })
            }
          ]
        });
      }

      const fresh = hubEventHistory
        .filter((e) => e.seq > since)
        .map((e) => ({ id: e.id, data: e.data }));

      return sendJson(res, 200, {
        ok: true,
        seq: hubEventSeq,
        events: fresh
      });
    }

    // Helper: safely serve local files inside allowed roots
    function resolveAllowedLocalFile(rawInput) {
      let s = String(rawInput || '').trim();
      try { s = decodeURIComponent(s); } catch {}
      if (s.startsWith('file:///')) s = s.slice(8);
      if (/^\/[A-Za-z]:[\\/]/.test(s)) s = s.slice(1);
      // Strip optional :line or :line:col suffix if the stripped path exists
      const lineMatch = s.match(/^([A-Za-z]:[\\/].+?):\d+(?::\d+)?$/);
      if (lineMatch && !fs.existsSync(s) && fs.existsSync(lineMatch[1])) s = lineMatch[1];
      let filePath;
      try { filePath = path.resolve(s); } catch { return { allowed: false, filePath: null }; }
      const home = process.env.USERPROFILE || 'C:\\Users\\msafdari';
      const roots = [
        path.resolve(OMB_DATA_DIR),
        path.resolve(home, 'My Drive'),
        path.resolve(home, 'OneDrive - University of Guelph'),
        path.resolve(__dirname, '..')
      ];
      const allowed = roots.some((r) => filePath.toLowerCase().startsWith(r.toLowerCase() + path.sep));
      return { allowed, filePath };
    }

    function sendLocalFileResponse(filePath, res, headOnly = false) {
      let st;
      try { st = fs.statSync(filePath); } catch { st = null; }
      if (!st || !st.isFile()) return false;
      const ext = path.extname(filePath).toLowerCase();
      const MIME = {
        '.md': 'text/markdown; charset=utf-8', '.markdown': 'text/markdown; charset=utf-8',
        '.txt': 'text/plain; charset=utf-8', '.log': 'text/plain; charset=utf-8',
        '.json': 'application/json; charset=utf-8', '.csv': 'text/csv; charset=utf-8', '.py': 'text/plain; charset=utf-8',
        '.js': 'text/plain; charset=utf-8', '.html': 'text/html; charset=utf-8', '.pdf': 'application/pdf',
        '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml',
        '.zip': 'application/zip', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
      };
      res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Content-Length': st.size,
        'Cache-Control': 'no-store',
        'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(path.basename(filePath))}`
      });
      if (headOnly) { res.end(); return true; }
      fs.createReadStream(filePath).pipe(res);
      return true;
    }

    // 1c. Direct local file URLs (e.g. /C:/Users/.../report.md)
    if (/^\/[A-Za-z]:\//.test(pathname) && (req.method === 'GET' || req.method === 'HEAD')) {
      const { allowed, filePath } = resolveAllowedLocalFile(pathname);
      if (!allowed) { res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Forbidden: outside shared folders'); }
      if (!sendLocalFileResponse(filePath, res, req.method === 'HEAD')) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('File not found');
      }
      return;
    }

    // 1d. OpenMausBot chat file-link click handler (/api/threads/:id/messages/:msgId/file)
    if (/^\/api\/threads\/[^/]+\/messages\/[^/]+\/file$/.test(pathname) && req.method === 'POST') {
      const rawBody = (await readBody(req)).toString('utf8');
      let body = {};
      try { body = rawBody ? JSON.parse(rawBody) : {}; } catch {}
      const normalizedReqPath = typeof body.path === 'string' && /^\/[A-Za-z]:[\\/]/.test(body.path)
        ? body.path.slice(1)
        : body.path;
      const forwardBody = JSON.stringify({ ...body, path: normalizedReqPath });
      const upstreamRes = await fetch(`http://127.0.0.1:${OMB_PORT}${req.url}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(masterToken ? { Authorization: `Bearer ${masterToken}` } : {})
        },
        body: forwardBody
      }).catch(() => null);

      if (upstreamRes && upstreamRes.ok) {
        const buf = Buffer.from(await upstreamRes.arrayBuffer());
        const outH = { 'Content-Type': upstreamRes.headers.get('content-type') || 'application/octet-stream', 'Cache-Control': 'no-store' };
        const folderHdr = upstreamRes.headers.get('x-openmausbot-folder');
        if (folderHdr) outH['x-openmausbot-folder'] = folderHdr;
        res.writeHead(upstreamRes.status, outH);
        return res.end(buf);
      }

      // Fallback: serve allowed local file directly if OpenMausBot returned 404/403 (e.g. /C:/... or outside task sandbox)
      const { allowed, filePath } = resolveAllowedLocalFile(body.path || normalizedReqPath);
      if (allowed && filePath && sendLocalFileResponse(filePath, res, false)) {
        return;
      }
      const errStatus = upstreamRes ? upstreamRes.status : 404;
      const errText = upstreamRes ? await upstreamRes.text().catch(() => '{"error":"File unavailable"}') : '{"error":"File unavailable"}';
      res.writeHead(errStatus, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(errText);
    }

    // Bots waiting for the person in the browser. See browser-help.mjs.
    if (pathname === '/api/hub/browser-help' || pathname.startsWith('/api/hub/browser-help/')) {
      try {
        if (pathname === '/api/hub/browser-help' && req.method === 'GET') {
          return sendJson(res, 200, { ...(await browserHelp.list({ working: urlObj.searchParams.get('working') === '1' })), gatewayUrl: GATEWAY_URL });
        }
        if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'Method not allowed' });
        // JSON only: another website open in this PC's browser can't send that here without asking first.
        if (!/^application\/json\b/i.test(String(req.headers['content-type'] || ''))) return sendJson(res, 415, { ok: false, error: 'Send JSON' });
        const raw = await readBody(req);
        if (raw.length > 16384) return sendJson(res, 413, { ok: false, error: 'Payload too large' });
        let body;
        try { body = JSON.parse(raw.toString('utf8') || '{}'); } catch { return sendJson(res, 400, { ok: false, error: 'Invalid JSON body' }); }
        const step = pathname.slice('/api/hub/browser-help/'.length);
        if (step === 'open' || step === 'take') await chromeKeeper.ensure();
        if (step === 'open') return sendJson(res, 200, await browserHelp.open(String(body.id || '')));
        if (step === 'done') return sendJson(res, 200, await browserHelp.finish(String(body.id || ''), { note: body.note }));
        if (step === 'skip') return sendJson(res, 200, await browserHelp.finish(String(body.id || ''), { skip: true, note: body.note }));
        if (step === 'take') return sendJson(res, 200, await browserHelp.takeOver(String(body.threadId || '')));
        if (step === 'hand-back') return sendJson(res, 200, await browserHelp.handBack(String(body.threadId || '')));
        return sendJson(res, 404, { ok: false, error: 'Unknown step' });
      } catch (e) {
        return sendJson(res, e.status || 502, { ok: false, error: e.message || 'Browser help error' });
      }
    }

    // Unfinished chats, failures and reminders, for Telegram and the Hub's own pages. See loose-ends.mjs.
    if (pathname === '/api/hub/loose-ends' || pathname.startsWith('/api/hub/loose-ends/')) {
      try {
        const step = pathname.slice('/api/hub/loose-ends/'.length);
        if (!step && req.method === 'GET') return sendJson(res, 200, await looseEnds.list());
        if (step === 'outbox' && req.method === 'GET') return sendJson(res, 200, { ok: true, messages: await looseEnds.outbox() });
        if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'Method not allowed' });
        // JSON only: another website open in this PC's browser can't send that here without asking first.
        if (!/^application\/json\b/i.test(String(req.headers['content-type'] || ''))) return sendJson(res, 415, { ok: false, error: 'Send JSON' });
        const raw = await readBody(req);
        if (raw.length > 16384) return sendJson(res, 413, { ok: false, error: 'Payload too large' });
        let body;
        try { body = JSON.parse(raw.toString('utf8') || '{}'); } catch { return sendJson(res, 400, { ok: false, error: 'Invalid JSON body' }); }
        return sendJson(res, 200, await looseEnds.act(step, body));
      } catch (e) {
        return sendJson(res, e.status || 502, { ok: false, error: e.message || 'Unfinished work error' });
      }
    }

    // --- HUB-LITE-BROWSER-START ---
    // Lite phone mode: page structure as JSON instead of a JPEG video stream. See lite-browser.mjs.
    if (pathname === '/lite' || pathname.startsWith('/api/hub/lite/')) {
      const cookies = Object.fromEntries(
        String(req.headers.cookie || '')
          .split(';')
          .map((c) => c.trim().split('='))
          .filter((kv) => kv.length >= 2)
          .map(([k, ...v]) => [k, v.join('=')])
      );
      const bearer = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
      const authed = !!masterToken && (cookies[cookieName] === masterToken || bearer === masterToken);
      if (!authed) {
        if (pathname === '/lite') {
          res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8' });
          return res.end('<meta name="viewport" content="width=device-width"><p style="font:16px system-ui;padding:24px">Not paired. Open your Hub pairing link (QR code) on this phone first, then come back to <b>/lite</b>.</p>');
        }
        return sendJson(res, 401, { ok: false, error: 'Not paired' });
      }
      try {
        if (pathname === '/lite' && req.method === 'GET') {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
          return fs.createReadStream(path.join(PUBLIC_DIR, 'lite.html')).pipe(res);
        }
        // The page's own background refresh (it sends `since`) never opens a Chrome the person closed.
        await chromeKeeper.ensure({ start: !urlObj.searchParams.has('since') });
        if (pathname === '/api/hub/lite/tabs' && req.method === 'GET') {
          return sendJson(res, 200, { ok: true, tabs: await liteBrowser.tabs() });
        }
        if (pathname.startsWith('/api/hub/lite/')) browserHelp.touch(req.method === 'POST');
        if (pathname === '/api/hub/lite/snapshot' && req.method === 'GET') {
          const snap = await liteBrowser.snapshot({
            tabId: urlObj.searchParams.get('tab') || '',
            since: urlObj.searchParams.get('since') || ''
          });
          return sendJson(res, 200, snap);
        }
        if (pathname === '/api/hub/lite/shot' && req.method === 'GET') {
          const q = Number(urlObj.searchParams.get('q')) || 55;
          const buf = await liteBrowser.screenshot({ tabId: urlObj.searchParams.get('tab') || '', quality: q, width: Number(urlObj.searchParams.get('w')) || 0 });
          res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store', 'Content-Length': buf.length });
          return res.end(buf);
        }
        if (pathname === '/api/hub/lite/act' && req.method === 'POST') {
          const raw = await readBody(req);
          if (raw.length > 262144) return sendJson(res, 413, { ok: false, error: 'Payload too large' });
          let body;
          try { body = JSON.parse(raw.toString('utf8') || '{}'); } catch { return sendJson(res, 400, { ok: false, error: 'Invalid JSON body' }); }
          return sendJson(res, 200, await liteBrowser.act(body));
        }
        if (pathname === '/api/hub/lite/pointer' && req.method === 'POST') {
          const raw = await readBody(req);
          if (raw.length > 16384) return sendJson(res, 413, { ok: false, error: 'Payload too large' });
          let body;
          try { body = JSON.parse(raw.toString('utf8') || '{}'); } catch { return sendJson(res, 400, { ok: false, error: 'Invalid JSON body' }); }
          return sendJson(res, 200, await liteBrowser.pointer(body));
        }
        if (pathname === '/api/hub/lite/tab' && req.method === 'POST') {
          const raw = await readBody(req);
          let body = {};
          try { body = JSON.parse(raw.toString('utf8') || '{}'); } catch {}
          if (body.id) {
            await liteBrowser.activateTab(String(body.id));
            return sendJson(res, 200, { ok: true, id: String(body.id) });
          }
          return sendJson(res, 200, { ok: true, ...(await liteBrowser.newTab(body.url ? String(body.url) : '')) });
        }
        return sendJson(res, 404, { ok: false, error: 'Unknown lite endpoint' });
      } catch (e) {
        return sendJson(res, 502, { ok: false, error: e.message || 'Lite browser error' });
      }
    }
    // --- HUB-LITE-BROWSER-END ---

    // --- HUB-MOBILE-CDP-ROUTES-START ---
    // 1c. Mobile Browser CDP Helpers (Viewport Emulation + Quick Fill) — zero credential/body logging
    if (pathname === '/api/hub/browser-mobile-mode' && req.method === 'GET') {
      const preferredUrl = urlObj.searchParams.get('url') || '';
      let liveWidth = null;
      let liveHeight = null;
      let tabUrl = '';
      try {
        const tab = await findChromeTab(preferredUrl);
        tabUrl = tab.url || '';
        const vp = await cdpCall(
          tab.webSocketDebuggerUrl,
          async (send) => {
            const ev = await send('Runtime.evaluate', {
              expression: '({ w: window.innerWidth, h: window.innerHeight })',
              returnByValue: true
            });
            return ev?.result?.value || null;
          },
          2500
        );
        if (vp && Number.isFinite(vp.w)) {
          liveWidth = vp.w;
          liveHeight = vp.h;
          if (mobileEmulSession.active && tab.id === mobileEmulSession.targetId && vp.w > 500) {
            mobileEmulSession.active = false;
            mobileEmulSession.targetId = null;
          }
        }
      } catch {}
      return sendJson(res, 200, {
        ok: true,
        mobile: !!mobileEmulSession.active,
        width: mobileEmulSession.active ? mobileEmulSession.width : null,
        height: mobileEmulSession.active ? mobileEmulSession.height : null,
        viewportWidth: liveWidth,
        viewportHeight: liveHeight,
        tabUrl
      });
    }

    if (pathname === '/api/hub/browser-mobile-mode' && req.method === 'POST') {
      let body = {};
      try {
        const raw = (await readBody(req)).toString('utf8');
        if (raw) body = JSON.parse(raw);
      } catch {
        return sendJson(res, 400, { ok: false, error: 'Invalid JSON body' });
      }
      const preferredUrl = body.url ? String(body.url) : '';
      const enable =
        body.enable !== undefined
          ? !!body.enable
          : body.mobile !== undefined
            ? !!body.mobile
            : !mobileEmulSession.active;
      if (!enable) {
        const result = await clearMobileEmulation(preferredUrl);
        return sendJson(res, 200, result);
      }
      const width = Math.max(320, Math.min(480, Number(body.width) || 390));
      const height = Math.max(520, Math.min(960, Number(body.height) || 780));
      try {
        const tab = await findChromeTab(preferredUrl);
        if (mobileEmulSession.conn && (mobileEmulSession.targetId !== tab.id || !mobileEmulSession.conn.isOpen())) {
          await clearMobileEmulation().catch(() => {});
        }
        const conn = mobileEmulSession.conn && mobileEmulSession.conn.isOpen()
          ? mobileEmulSession.conn
          : await openPersistentCdp(tab.webSocketDebuggerUrl, 5000);
        await conn.send('Emulation.setDeviceMetricsOverride', {
          width,
          height,
          deviceScaleFactor: 2,
          mobile: true,
          screenWidth: width,
          screenHeight: height
        }, 4000);
        await conn.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }, 2500).catch(() => {});
        await conn.send('Emulation.setUserAgentOverride', { userAgent: MOBILE_SAFARI_UA, platform: 'iPhone' }, 2500).catch(() => {});
        await conn.send('Runtime.evaluate', { expression: "window.dispatchEvent(new Event('resize'))" }, 1500).catch(() => {});
        mobileEmulSession.conn = conn;
        mobileEmulSession.active = true;
        mobileEmulSession.width = width;
        mobileEmulSession.height = height;
        mobileEmulSession.targetId = tab.id;
        resetMobileEmulTimer();
        return sendJson(res, 200, {
          ok: true,
          mobile: true,
          width,
          height,
          url: tab.url || '',
          title: tab.title || ''
        });
      } catch (e) {
        return sendJson(res, 502, { ok: false, error: e.message || 'Could not enable mobile view' });
      }
    }

    // 1c-scroll. Fast pooled CDP scroll (works reliably with 3-finger swipe, 1-finger drag, and ▲/▼ buttons even on nested containers)
    if (pathname === '/api/hub/browser-scroll' && req.method === 'POST') {
      let body = {};
      try {
        const raw = (await readBody(req)).toString('utf8');
        if (raw) body = JSON.parse(raw);
      } catch {
        return sendJson(res, 400, { ok: false, error: 'Invalid JSON body' });
      }
      const preferredUrl = body.url ? String(body.url) : '';
      const action = body.action ? String(body.action) : '';
      const dx = Math.max(-3000, Math.min(3000, Math.round(Number(body.deltaX) || 0)));
      const dy = Math.max(-3000, Math.min(3000, Math.round(Number(body.deltaY) || 0)));
      const px = Number.isFinite(Number(body.x)) ? Math.max(0, Math.round(Number(body.x))) : null;
      const py = Number.isFinite(Number(body.y)) ? Math.max(0, Math.round(Number(body.y))) : null;
      try {
        const tab = await findChromeTab(preferredUrl);
        const conn = await getScrollCdp(tab);
        if (action === 'top' || action === 'bottom') {
          await conn.send('Runtime.evaluate', {
            expression: `(() => {
              const isBottom = ${JSON.stringify(action === 'bottom')};
              const root = document.scrollingElement || document.documentElement || document.body;
              if (root) root.scrollTo({ top: isBottom ? root.scrollHeight : 0, behavior: 'smooth' });
              window.scrollTo({ top: isBottom ? document.body.scrollHeight : 0, behavior: 'smooth' });
              const all = [...document.querySelectorAll('main, [role="main"], .overflow-y-auto, .overflow-auto, div')];
              for (const el of all) {
                if (el.scrollHeight > el.clientHeight + 60 && el.clientHeight > 220) {
                  const st = getComputedStyle(el);
                  if (/auto|scroll/.test(st.overflowY)) el.scrollTop = isBottom ? el.scrollHeight : 0;
                }
              }
              return true;
            })()`,
            returnByValue: true
          }, 3000);
          return sendJson(res, 200, { ok: true, action });
        }
        const beforeEv = await conn.send('Runtime.evaluate', {
          expression: `(() => {
            const vw = window.innerWidth || 1280, vh = window.innerHeight || 720;
            const cx = ${px === null ? 'Math.round(vw / 2)' : 'Math.min(vw - 2, Math.max(2, ' + px + '))'};
            const cy = ${py === null ? 'Math.round(vh / 2)' : 'Math.min(vh - 2, Math.max(2, ' + py + '))'};
            const findScrollable = (start) => {
              let el = start;
              while (el && el !== document.body && el !== document.documentElement) {
                const st = getComputedStyle(el);
                const canY = /auto|scroll|overlay/.test(st.overflowY) && el.scrollHeight > el.clientHeight + 4;
                const canX = /auto|scroll|overlay/.test(st.overflowX) && el.scrollWidth > el.clientWidth + 4;
                if (canY || canX) return el;
                el = el.parentElement;
              }
              return document.scrollingElement || document.documentElement || document.body;
            };
            const hit = document.elementFromPoint(cx, cy);
            const sc = findScrollable(hit);
            window.__ashLastScrollEl = sc;
            return { cx, cy, wx: window.scrollX, wy: window.scrollY, sx: sc ? sc.scrollLeft : 0, sy: sc ? sc.scrollTop : 0 };
          })()`,
          returnByValue: true
        }, 2500);
        const b = beforeEv?.result?.value || { cx: 400, cy: 360, wx: 0, wy: 0, sx: 0, sy: 0 };
        await conn.send('Input.dispatchMouseEvent', {
          type: 'mouseWheel',
          x: b.cx,
          y: b.cy,
          deltaX: dx,
          deltaY: dy,
          modifiers: 0
        }, 2500);
        const afterEv = await conn.send('Runtime.evaluate', {
          expression: `(() => {
            const sc = window.__ashLastScrollEl || document.scrollingElement || document.documentElement || document.body;
            const moved = Math.abs(window.scrollY - ${b.wy}) > 1 || Math.abs(window.scrollX - ${b.wx}) > 1 || (sc && (Math.abs(sc.scrollTop - ${b.sy}) > 1 || Math.abs(sc.scrollLeft - ${b.sx}) > 1));
            if (!moved) {
              if (sc && typeof sc.scrollBy === 'function') sc.scrollBy(${dx}, ${dy});
              else if (sc) { sc.scrollLeft += ${dx}; sc.scrollTop += ${dy}; }
              window.scrollBy(${dx}, ${dy});
              return { fallback: true, wy: window.scrollY, sy: sc ? sc.scrollTop : 0 };
            }
            return { fallback: false, wy: window.scrollY, sy: sc ? sc.scrollTop : 0 };
          })()`,
          returnByValue: true
        }, 2500);
        return sendJson(res, 200, { ok: true, ...(afterEv?.result?.value || {}) });
      } catch (e) {
        try { scrollCdpPool.conn?.close(); } catch {}
        scrollCdpPool.conn = null;
        return sendJson(res, 502, { ok: false, error: e.message || 'Scroll failed' });
      }
    }

    if (pathname === '/api/hub/browser-form' && req.method === 'GET') {
      const preferredUrl = urlObj.searchParams.get('url') || '';
      try {
        const tab = await findChromeTab(preferredUrl);
        const scan = await cdpCall(tab.webSocketDebuggerUrl, async (send) => {
          const ev = await send('Runtime.evaluate', { expression: '(' + __ashScanFormInPage.toString() + ')()', returnByValue: true });
          if (ev?.exceptionDetails) throw new Error(ev.exceptionDetails.text || 'Form scan error');
          return ev?.result?.value || { url: tab.url || '', title: tab.title || '', inputs: [], buttons: [] };
        });
        return sendJson(res, 200, { ok: true, ...scan });
      } catch (e) {
        return sendJson(res, 502, { ok: false, error: e.message || 'Could not inspect page form' });
      }
    }

    if (pathname === '/api/hub/browser-form-fill' && req.method === 'POST') {
      let body = {};
      try {
        const rawBuf = await readBody(req);
        if (rawBuf.length > 65536) return sendJson(res, 413, { ok: false, error: 'Payload too large' });
        const raw = rawBuf.toString('utf8');
        if (raw) body = JSON.parse(raw);
      } catch {
        return sendJson(res, 400, { ok: false, error: 'Invalid JSON body' });
      }
      const preferredUrl = body.url ? String(body.url) : '';
      const fields = Array.isArray(body.fields) ? body.fields.slice(0, 20) : [];
      const clickBid = body.clickBid ? String(body.clickBid) : '';
      try {
        const tab = await findChromeTab(preferredUrl);
        let filledCount = 0;
        let clicked = false;
        await cdpCall(tab.webSocketDebuggerUrl, async (send) => {
          for (const f of fields) {
            if (!f || typeof f.fid !== 'string' || !/^f\d{1,3}$/.test(f.fid)) continue;
            if (f.checked !== undefined && (f.type === 'checkbox' || f.type === 'radio' || typeof f.checked === 'boolean')) {
              const info = await send('Runtime.evaluate', {
                expression: `(() => {
                  const el = document.querySelector('[data-ash-fid="${f.fid}"]');
                  if (!el || el.disabled) return null;
                  el.scrollIntoView({ block: 'center', inline: 'center' });
                  const want = ${JSON.stringify(!!f.checked)};
                  if (!!el.checked === want) return { already: true };
                  const r = el.getBoundingClientRect();
                  return { already: false, x: r.left + r.width / 2, y: r.top + r.height / 2 };
                })()`,
                returnByValue: true
              });
              const v = info?.result?.value;
              if (v && !v.already && Number.isFinite(v.x) && v.x >= 0) {
                await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: v.x, y: v.y, button: 'left', clickCount: 1 });
                await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: v.x, y: v.y, button: 'left', clickCount: 1 });
                filledCount++;
              }
              continue;
            }
            const val = f.value === undefined || f.value === null ? '' : String(f.value);
            const prep = await send('Runtime.evaluate', {
              expression: `(() => {
                const el = document.querySelector('[data-ash-fid="${f.fid}"]');
                if (!el || el.disabled) return { ok: false };
                el.scrollIntoView({ block: 'center', inline: 'center' });
                if (el.tagName === 'SELECT') {
                  el.value = ${JSON.stringify(val)};
                  el.dispatchEvent(new Event('input', { bubbles: true }));
                  el.dispatchEvent(new Event('change', { bubbles: true }));
                  return { ok: true, mode: 'select' };
                }
                const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
                const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
                if (setter) setter.call(el, '');
                else el.value = '';
                el.dispatchEvent(new Event('input', { bubbles: true }));
                el.focus();
                const r = el.getBoundingClientRect();
                return { ok: true, mode: 'text', x: r.left + r.width / 2, y: r.top + r.height / 2 };
              })()`,
              returnByValue: true
            });
            const pVal = prep?.result?.value;
            if (!pVal?.ok) continue;
            if (pVal.mode === 'text') {
              if (Number.isFinite(pVal.x) && pVal.x >= 0 && Number.isFinite(pVal.y) && pVal.y >= 0) {
                await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pVal.x, y: pVal.y, button: 'left', clickCount: 1 });
                await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pVal.x, y: pVal.y, button: 'left', clickCount: 1 });
              }
              if (val.length > 0) {
                await send('Input.insertText', { text: val });
              }
              await send('Runtime.evaluate', {
                expression: `(() => {
                  const el = document.querySelector('[data-ash-fid="${f.fid}"]');
                  if (!el) return;
                  const target = ${JSON.stringify(val)};
                  if (el.value !== target) {
                    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
                    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
                    if (setter) setter.call(el, target);
                    else el.value = target;
                    el.dispatchEvent(new Event('input', { bubbles: true }));
                  }
                  el.dispatchEvent(new Event('change', { bubbles: true }));
                })()`,
                returnByValue: true
              });
            }
            filledCount++;
          }

          if (clickBid && /^b\d{1,3}$/.test(clickBid)) {
            const btnEval = await send('Runtime.evaluate', {
              expression: `(() => {
                const btn = document.querySelector('[data-ash-bid="${clickBid}"]');
                if (!btn || btn.disabled) return null;
                if (document.activeElement && typeof document.activeElement.blur === 'function') {
                  try { document.activeElement.blur(); } catch {}
                }
                btn.scrollIntoView({ block: 'center', inline: 'center' });
                const r = btn.getBoundingClientRect();
                return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height };
              })()`,
              returnByValue: true
            });
            const coords = btnEval?.result?.value;
            if (coords && coords.w > 0 && coords.h > 0) {
              await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: coords.x, y: coords.y, button: 'none', clickCount: 0 });
              await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: coords.x, y: coords.y, button: 'left', clickCount: 1 });
              await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: coords.x, y: coords.y, button: 'left', clickCount: 1 });
              clicked = true;
            }
          }
        });
        return sendJson(res, 200, { ok: true, filledCount, clicked });
      } catch (e) {
        return sendJson(res, 502, { ok: false, error: e.message || 'Could not fill form' });
      }
    }
    // --- HUB-MOBILE-CDP-ROUTES-END ---

    // 2. Hub Health
    if (pathname === '/api/hub/health' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, ombReady, tunnelStatus, tunnelUrl, gatewayUrl: GATEWAY_URL });
    }

    // 2a. Watchdog, attention feed, phone dashboard
    if (pathname === '/dashboard' && req.method === 'GET') {
      const p = path.join(PUBLIC_DIR, 'dashboard.html');
      if (!fs.existsSync(p)) { res.writeHead(404); return res.end('Not found'); }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return fs.createReadStream(p).pipe(res);
    }
    if (pathname === '/api/hub/watchdog' && req.method === 'GET') {
      return sendJson(res, 200, getWatchdogStatus());
    }
    if (pathname === '/api/hub/watchdog/run' && req.method === 'POST') {
      return sendJson(res, 200, { ok: true, lastRun: await runWatchdogOnce() });
    }
    if (pathname === '/api/hub/attention' && req.method === 'GET') {
      return sendJson(res, 200, getAttention({
        unnotified: urlObj.searchParams.get('unnotified') === '1',
        markNotified: urlObj.searchParams.get('mark') === '1',
        includeAcked: urlObj.searchParams.get('all') === '1',
        viaTelegram: looseEnds.telegramOn()
      }));
    }
    if (pathname === '/api/hub/attention/ack' && req.method === 'POST') {
      const raw = (await readBody(req)).toString('utf8');
      const body = raw ? JSON.parse(raw) : {};
      return sendJson(res, 200, acknowledgeAttention(body.all ? 'all' : Array.isArray(body.keys) ? body.keys : [body.key].filter(Boolean)));
    }
    if (pathname === '/api/hub/now' && req.method === 'GET') {
      try {
        return sendJson(res, 200, await getNow({ ombPort: OMB_PORT, token: masterToken, dataDir: OMB_DATA_DIR, getAttention }));
      } catch {
        return sendJson(res, 502, { ok: false, error: 'The bots are not answering yet. The Hub may still be starting.' });
      }
    }
    if (pathname === '/api/hub/dashboard-data' && req.method === 'GET') {
      try {
        return sendJson(res, 200, await getDashboard());
      } catch (e) {
        return sendJson(res, 502, { ok: false, error: e.message });
      }
    }
    if (pathname === '/api/hub/bot-mode' && req.method === 'POST') {
      const raw = (await readBody(req)).toString('utf8');
      const body = raw ? JSON.parse(raw) : {};
      if (!body.botId || !body.mode) return sendJson(res, 400, { ok: false, error: 'botId and mode are required' });
      try { return sendJson(res, 200, await setBotMode(String(body.botId), String(body.mode))); }
      catch (e) { return sendJson(res, 502, { ok: false, error: e.message }); }
    }
    if (pathname === '/api/hub/retry' && req.method === 'POST') {
      const raw = (await readBody(req)).toString('utf8');
      const body = raw ? JSON.parse(raw) : {};
      if (!body.botId || !body.threadId) return sendJson(res, 400, { ok: false, error: 'botId and threadId are required' });
      try {
        return sendJson(res, 200, await retryBotThread(String(body.botId), String(body.threadId), body.text ? String(body.text).slice(0, 2000) : undefined));
      } catch (e) {
        return sendJson(res, 502, { ok: false, error: e.message });
      }
    }

    // 2b. Multi-Account Model Allowances (Live per-account, per-model % left & reset times + smart routing)
    if (pathname === '/api/hub/allowances' && req.method === 'GET') {
      const refresh = urlObj.searchParams.get('refresh') === '1';
      const authHeaders = masterToken ? { Authorization: `Bearer ${masterToken}` } : {};
      const data = await getUnifiedAccountAllowances({
        ombBaseUrl: `http://127.0.0.1:${OMB_PORT}`,
        refresh,
        authHeaders
      });
      return sendJson(res, 200, data);
    }

    if (pathname === '/api/hub/account-access' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, disabledAccounts: disabledHubAccounts(HUB_ACCOUNT_POLICY_FILE) });
    }

    if (pathname === '/api/hub/account-access' && req.method === 'POST') {
      if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
        return sendJson(res, 415, { ok: false, error: 'JSON is required.' });
      }
      let body;
      try {
        body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
      } catch {
        return sendJson(res, 400, { ok: false, error: 'Invalid JSON body.' });
      }
      if (typeof body?.instanceId !== 'string' || typeof body.allowed !== 'boolean') {
        return sendJson(res, 400, { ok: false, error: 'An account and an on/off value are required.' });
      }
      const currentDisabled = disabledHubAccounts(HUB_ACCOUNT_POLICY_FILE);
      if (!(body.allowed && currentDisabled.includes(body.instanceId))) {
        const response = await fetch(`http://127.0.0.1:${OMB_PORT}/api/instances`, {
          headers: masterToken ? { Authorization: `Bearer ${masterToken}` } : {},
          signal: AbortSignal.timeout(8000)
        });
        if (!response.ok) return sendJson(res, 502, { ok: false, error: 'Could not verify the account.' });
        const { instances } = await response.json();
        if (!instances?.some(instance => instance.instanceId === body.instanceId)) {
          return sendJson(res, 404, { ok: false, error: 'Account not found.' });
        }
      }
      const disabledAccounts = setHubAccountAllowed(HUB_ACCOUNT_POLICY_FILE, body.instanceId, body.allowed);
      return sendJson(res, 200, { ok: true, instanceId: body.instanceId, allowed: body.allowed, disabledAccounts });
    }

    // 2c. Switch any bot's active account / model (for Chief of Staff smart allowance routing)
    if (pathname === '/api/hub/switch-bot-account' && req.method === 'POST') {
      const raw = (await readBody(req)).toString('utf8');
      const body = raw ? JSON.parse(raw) : {};
      const authHeaders = {
        'Content-Type': 'application/json',
        ...(masterToken ? { Authorization: `Bearer ${masterToken}` } : {})
      };
      const [botsRes, instRes] = await Promise.all([
        fetch(`http://127.0.0.1:${OMB_PORT}/api/bots`, { headers: authHeaders, signal: AbortSignal.timeout(20000) }),
        fetch(`http://127.0.0.1:${OMB_PORT}/api/instances`, { headers: authHeaders, signal: AbortSignal.timeout(30000) })
      ]);
      const bots = (await botsRes.json().catch(() => ({})))?.bots || [];
      const instances = (await instRes.json().catch(() => ({})))?.instances || [];

      const botQuery = String(body.botId || body.botName || '').trim().toLowerCase();
      const targetBot = bots.find((b) => b.id === body.botId || String(b.name || '').toLowerCase() === botQuery);
      if (!targetBot) return sendJson(res, 404, { ok: false, error: `Bot not found: ${body.botId || body.botName}` });

      const instQuery = String(body.instanceId || body.account || '').trim().toLowerCase();
      const targetInst = instances.find((i) =>
        i.instanceId === body.instanceId ||
        String(i.displayName || '').toLowerCase() === instQuery ||
        String(i.snapshot?.account?.email || '').toLowerCase() === instQuery
      );
      if (!targetInst) return sendJson(res, 404, { ok: false, error: `Account/instance not found: ${body.instanceId || body.account}` });

      if (!isHubAccountAllowed(HUB_ACCOUNT_POLICY_FILE, targetInst.instanceId)) {
        return sendJson(res, 409, { ok: false, error: hubAccountDisabledMessage(targetInst.instanceId) });
      }
      const chosenModel = String(body.model || targetInst.models?.default || targetInst.models?.options?.[0]?.id || '').trim();
      const modelSelection = { instanceId: targetInst.instanceId, model: chosenModel };
      if (body.effort) modelSelection.effort = String(body.effort);
      if (body.variant) modelSelection.variant = String(body.variant);

      const threadId = body.threadId || targetBot.threadId;
      const patchRes = await fetch(`http://127.0.0.1:${OMB_PORT}/api/bots/${encodeURIComponent(targetBot.id)}`, {
        method: 'PATCH',
        headers: authHeaders,
        body: JSON.stringify({ threadId, modelSelection })
      });
      const patchJson = await patchRes.json().catch(() => ({}));
      if (!patchRes.ok) {
        return sendJson(res, patchRes.status, { ok: false, error: patchJson.error || 'Failed to switch bot account' });
      }
      return sendJson(res, 200, {
        ok: true,
        bot: { id: targetBot.id, name: targetBot.name, threadId },
        account: {
          instanceId: targetInst.instanceId,
          displayName: targetInst.displayName,
          email: targetInst.snapshot?.account?.email || null
        },
        modelSelection
      });
    }

    // 2d. AI Auto-Router Status, Toggle & On-Demand Routing
    if (pathname === '/api/hub/bots-meta' && req.method === 'GET') {
      const now = Date.now();
      if (botsMetaCache.data && now - botsMetaCache.at < 2500) {
        return sendJson(res, 200, botsMetaCache.data);
      }
      if (!botsMetaCache.inFlight) {
        const authHeaders = masterToken ? { Authorization: `Bearer ${masterToken}` } : {};
        botsMetaCache.inFlight = fetch(`http://127.0.0.1:${OMB_PORT}/api/bots`, {
          headers: authHeaders,
          signal: AbortSignal.timeout(10000)
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => {
            const list = Array.isArray(d) ? d : (Array.isArray(d?.bots) ? d.bots : []);
            const slim = {
              ok: true,
              bots: list.map((b) => ({
                id: b.id,
                name: b.name,
                title: b.title,
                threadId: b.threadId,
                mainThreadId: b.mainThreadId,
                modelSelection: b.modelSelection || null,
                tasks: Array.isArray(b.tasks)
                  ? b.tasks.map((t) => ({
                      id: t.id,
                      threadId: t.threadId,
                      runningModel: t.runningModel || null,
                      lastContextModel: t.lastContextModel || null,
                      modelSelection: t.modelSelection || null
                    }))
                  : []
              }))
            };
            botsMetaCache.data = slim;
            botsMetaCache.at = Date.now();
            return slim;
          })
          .finally(() => {
            botsMetaCache.inFlight = null;
          });
      }
      try {
        const slim = await botsMetaCache.inFlight;
        return sendJson(res, 200, slim);
      } catch (e) {
        return sendJson(res, 502, { ok: false, error: e.message, bots: botsMetaCache.data?.bots || [] });
      }
    }

    if (pathname === '/api/hub/router' && req.method === 'GET') {
      const state = loadRouterState();
      return sendJson(res, 200, { ok: true, enabled: state.enabled, recentRoutes: state.recentRoutes, policy: loadPolicy() });
    }
    if (pathname === '/api/hub/router/toggle' && req.method === 'POST') {
      const raw = (await readBody(req)).toString('utf8');
      const body = raw ? JSON.parse(raw) : {};
      const nextEnabled = body.enabled !== undefined ? !!body.enabled : !loadRouterState().enabled;
      const state = setRouterEnabled(nextEnabled);
      return sendJson(res, 200, { ok: true, enabled: state.enabled, recentRoutes: state.recentRoutes });
    }
    if (pathname === '/api/hub/route-task' && req.method === 'POST') {
      const raw = (await readBody(req)).toString('utf8');
      const body = raw ? JSON.parse(raw) : {};
      const resRoute = await routeTask({ text: body.text, botName: body.botName, tier: body.tier });
      return sendJson(res, resRoute.ok ? 200 : 503, resRoute);
    }

    // 3. Hub State (Radar, Recent Native Chats, Quotas & Auto-Pilot, Multi-Account Allowances, Tunnel)
    if (pathname === '/api/hub/state' && req.method === 'GET') {
      const force = urlObj.searchParams.get('force') === '1';
      const chatsOnly = urlObj.searchParams.get('only') === 'chats'; // skip the slow account checks
      const authHeaders = masterToken ? { Authorization: `Bearer ${masterToken}` } : {};
      const [autoPilot, allowances, radar, recentNative] = await Promise.all([
        chatsOnly ? null : getAutoPilotRecommendation(),
        chatsOnly ? null : getUnifiedAccountAllowances({ ombBaseUrl: `http://127.0.0.1:${OMB_PORT}`, refresh: force, authHeaders }).catch(() => null),
        Promise.resolve(buildStalledRadar()),
        Promise.resolve(listNativeConversations(20).map(({ rolloutPath: _rp, ...rest }) => rest))
      ]);
      if (force) await syncHubCalendars(false);
      return sendJson(res, 200, {
        ok: true,
        autoPilot,
        allowances,
        radar,
        recentNative,
        tunnel: { status: tunnelStatus, url: tunnelUrl, gatewayUrl: GATEWAY_URL }
      });
    }

    // 4. Native Search across Antigravity / Codex / VS Code
    if (pathname === '/api/hub/search' && req.method === 'GET') {
      const q = (urlObj.searchParams.get('q') || '').trim();
      const matches = q ? searchNativeConversations(q, 12) : [];
      return sendJson(res, 200, { ok: true, query: q, matches });
    }

    // 5. Dismiss stalled item
    if (pathname === '/api/hub/dismiss-stalled' && req.method === 'POST') {
      const raw = (await readBody(req)).toString('utf8');
      const body = raw ? JSON.parse(raw) : {};
      const state = loadMuseState();
      state.dismissedStalled[String(body.threadId || '')] = Date.now();
      saveMuseState({ dismissedStalled: state.dismissedStalled });
      return sendJson(res, 200, { ok: true });
    }

    // 6. Generate 1-Tap OpenMausBot Phone Pairing Link
    if (pathname === '/api/hub/pair-link' && req.method === 'POST') {
      try {
        const { code, expiresAt } = issuePairCode('Phone / Remote Browser');
        const link = `${GATEWAY_URL}/pair/${code}`;
        return sendJson(res, 200, { ok: true, link, code, expiresAt, raw: `Pairing code ${code} (one-time, 24h)\n${link}` });
      } catch (e) {
        return sendJson(res, 500, { ok: false, error: e.message });
      }
    }

    // 7. Continue a Native Antigravity/Codex/VS Code Chat inside OpenMausBot
    if (pathname === '/api/hub/continue-in-omb' && req.method === 'POST') {
      const raw = (await readBody(req)).toString('utf8');
      const body = raw ? JSON.parse(raw) : {};
      const conv = readNativeTranscript(String(body.threadId || ''), 24);
      if (!conv) return sendJson(res, 404, { ok: false, error: 'Conversation not found' });

      const botsRes = await fetch(`http://127.0.0.1:${OMB_PORT}/api/bots`);
      const botsData = await botsRes.json();
      const bots = botsData?.bots || [];
      const targetBot = bots.find((b) => /chief|muse|maus/i.test(b.name || '')) || bots[0];
      if (!targetBot) return sendJson(res, 400, { ok: false, error: 'No OpenMausBot bot available yet' });

      const transcriptText = conv.messages
        .slice(-10)
        .map((m) => `**${m.role.toUpperCase()}**: ${truncate(m.content, 500)}`)
        .join('\n\n');

      const prompt = `Continue this ${conv.origin.toUpperCase()} conversation ("${conv.title}"${conv.projectPath ? `, workspace: \`${conv.projectPath}\`` : ''}).\n\nRecent context:\n${transcriptText}\n\nPlease summarize where things left off and continue with the next step.`;

      const taskRes = await fetch(`http://127.0.0.1:${OMB_PORT}/api/bots/${targetBot.id}/tasks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: conv.title,
          ...(conv.projectPath && fs.existsSync(conv.projectPath) ? { cwd: conv.projectPath } : {})
        })
      });
      const taskData = await taskRes.json().catch(() => ({}));
      const threadId = taskData?.task?.threadId || targetBot.threadId;

      await fetch(`http://127.0.0.1:${OMB_PORT}/api/bots/${targetBot.id}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ threadId, text: prompt })
      });

      return sendJson(res, 200, { ok: true, botId: targetBot.id, threadId });
    }

    // 8. Reverse Proxy all other HTTP / SSE requests to OpenMausBot (127.0.0.1:8799)
    // AI Auto-Route hook on POST /api/bots/:id/messages
    let bufferedMsgBody = null;
    const msgMatch = req.method === 'POST' ? pathname.match(/^\/api\/bots\/([^/]+)\/messages$/) : null;

    // Per-prompt model override: "use Opus …", "run this on Gemini Flash …" runs ONLY this
    // message on the named model (thread-only switch, restored after the turn).
    let overrideApplied = false;
    if (msgMatch) {
      try {
        bufferedMsgBody = await readBody(req);
        const parsed = bufferedMsgBody.length ? JSON.parse(bufferedMsgBody.toString('utf8')) : {};
        if (parsed && typeof parsed.text === 'string' && parsed.text.trim()) {
          const authHeaders = masterToken ? { Authorization: `Bearer ${masterToken}` } : {};
          const ov = await Promise.race([
            applyPromptModelOverride({
              botId: decodeURIComponent(msgMatch[1]),
              threadId: parsed.threadId,
              text: parsed.text,
              getAllowances: () => getUnifiedAccountAllowances({ ombBaseUrl: `http://127.0.0.1:${OMB_PORT}`, refresh: false, authHeaders })
            }),
            new Promise((r) => setTimeout(() => r({ applied: false, reason: 'override timeout' }), 12000))
          ]);
          if (ov && ov.applied) {
            overrideApplied = true;
            parsed.text = ov.text;
            bufferedMsgBody = Buffer.from(JSON.stringify(parsed), 'utf8');
            console.log(`[Model Override] this prompt -> ${ov.label} on ${ov.account}${ov.unchanged ? ' (already on it)' : ''}`);
          }
        }
      } catch (e) {
        console.warn('[Model Override Warning]', e.message);
      }
    }

    if (msgMatch && !overrideApplied && loadRouterState().enabled) {
      try {
        if (bufferedMsgBody === null) bufferedMsgBody = await readBody(req);
        const parsed = bufferedMsgBody.length ? JSON.parse(bufferedMsgBody.toString('utf8')) : {};
        if (parsed && typeof parsed.text === 'string' && parsed.text.trim()) {
          const routed = await autoRouteMessage({
            botId: decodeURIComponent(msgMatch[1]), threadId: parsed.threadId, text: parsed.text
          });
          if (routed && routed.ok) {
            console.log(`[AI Router] ${routed.botName} -> ${routed.account}/${routed.model} (${routed.tier}, ${routed.judge}, ${routed.ms}ms, switched=${routed.switched})`);
          }
        }
      } catch (e) {
        console.warn('[AI Router Warning]', e.message);
      }
    }

    const wantsRootHtml = pathname === '/' || pathname === '/index.html';
    const clientAcceptsGzip = /\bgzip\b/i.test(String(req.headers['accept-encoding'] || ''));
    const proxyHeaders = { ...req.headers };
    if (wantsRootHtml) {
      delete proxyHeaders['accept-encoding']; // avoid gzip so we can cleanly inject <script> into HTML
    }
    if (bufferedMsgBody !== null) {
      proxyHeaders['content-length'] = String(bufferedMsgBody.length);
      delete proxyHeaders['transfer-encoding'];
    }
    const xfHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim().toLowerCase();
    if (GATEWAY_HOST && xfHost === GATEWAY_HOST) {
      proxyHeaders['host'] = GATEWAY_HOST;
      proxyHeaders['x-forwarded-proto'] = 'https';
    }

    // Seamless auto-authentication: Pass master session so user is never prompted for pairing
    if (masterToken) {
      if (!proxyHeaders['authorization']) {
        proxyHeaders['authorization'] = `Bearer ${masterToken}`;
      }
      const existingCookie = proxyHeaders['cookie'] || '';
      if (!existingCookie.includes(cookieName)) {
        proxyHeaders['cookie'] = existingCookie ? `${existingCookie}; ${cookieName}=${masterToken}` : `${cookieName}=${masterToken}`;
      }
    }

    // The Hub's own browser panel also needs that Chrome. If it can't start, the panel shows its own error.
    if (/^\/api\/bots\/[^/]+\/browser\/live$/.test(pathname) && botsUseThisChrome()) await chromeKeeper.ensure().catch(() => {});

    const proxyReq = http.request(
      {
        hostname: '127.0.0.1',
        port: OMB_PORT,
        path: req.url,
        method: req.method,
        headers: proxyHeaders
      },
      (proxyRes) => {
        const ct = String(proxyRes.headers['content-type'] || '').toLowerCase();
        const isRootHtml = ct.includes('text/html') && (pathname === '/' || pathname === '/index.html');

        const outHeaders = { ...proxyRes.headers };

        // Ensure browser receives the persistent session cookie
        if (masterToken && !req.headers.cookie?.includes(cookieName)) {
          const autoCookie = `${cookieName}=${masterToken}; Path=/; HttpOnly; SameSite=Lax; Max-Age=315360000; Secure`;
          if (outHeaders['set-cookie']) {
            if (Array.isArray(outHeaders['set-cookie'])) {
              outHeaders['set-cookie'].push(autoCookie);
            } else {
              outHeaders['set-cookie'] = [outHeaders['set-cookie'], autoCookie];
            }
          } else {
            outHeaders['set-cookie'] = autoCookie;
          }
        }

        const isSse = ct.includes('text/event-stream') || pathname === '/api/events';
        if (isSse) {
          console.log('[SSE] Client connected to SSE stream:', pathname);
          outHeaders['cache-control'] = 'no-cache, no-transform';
          outHeaders['x-accel-buffering'] = 'no';
          outHeaders['connection'] = 'keep-alive';
          delete outHeaders['content-length'];
          res.socket?.setNoDelay(true);
          res.writeHead(proxyRes.statusCode || 200, outHeaders);
          if (typeof res.flushHeaders === 'function') res.flushHeaders();

          // Browser frames are already paced by viewer acknowledgements, so padding only queues
          // megabytes ahead of a tap. A quick tunnel is the exception: it holds the first picture
          // back until 128KB has gathered, the viewer never answers, and the view loads forever.
          const isLiveView = /^\/api\/bots\/[^/]+\/browser\/live$/.test(pathname);
          if (isLiveView && !/\.trycloudflare\.com$/i.test(String(req.headers.host || '').split(':')[0])) {
            proxyRes.on('error', () => res.destroy());
            res.on('close', () => proxyRes.destroy());
            proxyRes.pipe(res);
            return;
          }

          // Cloudflare Quick Tunnels buffer chunked streams in 128KB blocks.
          // By writing the real SSE data chunk FIRST and flushing a 128KB comment padding
          // 40ms AFTER each event burst, Cloudflare immediately delivers every event to mobile!
          const SSE_PAD = ': ' + ' '.repeat(131072) + '\n\n';
          let padTimer = null;
          let lastPadAt = 0;
          let tail = '';
          const schedulePadFlush = (delayMs = 40) => {
            if (padTimer) return;
            padTimer = setTimeout(() => {
              padTimer = null;
              // Never in the middle of an event: that would break a picture sent in several pieces.
              if (tail && !tail.endsWith('\n\n')) return schedulePadFlush(40);
              if (!res.writableEnded && !res.destroyed) {
                res.write(SSE_PAD);
                lastPadAt = Date.now();
              }
            }, delayMs);
          };

          proxyRes.on('data', (chunk) => {
            res.write(chunk);
            const text = chunk.toString('utf8');
            tail = (tail + text).slice(-2);
            const isPing = text.includes('"kind":"ping"') || text.includes('event: heartbeat');
            if (!isPing) {
              if (isLiveView || chunk.length < 131072) {
                schedulePadFlush(40);
              }
            } else if (Date.now() - lastPadAt > 20000) {
              schedulePadFlush(40);
            }
          });
          let sseClosed = false;
          const cleanupSse = (reason) => {
            if (sseClosed) return;
            sseClosed = true;
            if (padTimer) clearTimeout(padTimer);
            console.log(`[SSE Closed: ${reason}]`, pathname);
            try { proxyReq.destroy(); } catch {}
            try { proxyRes.destroy(); } catch {}
          };
          proxyRes.on('end', () => {
            if (padTimer) clearTimeout(padTimer);
            console.log('[SSE End]', pathname);
            if (!res.writableEnded) res.end();
          });
          proxyRes.on('error', (err) => {
            if (padTimer) clearTimeout(padTimer);
            console.warn('[SSE Error]', err.message);
            if (!res.writableEnded) res.end();
          });
          res.on('close', () => cleanupSse('res.close'));
          res.on('error', () => cleanupSse('res.error'));
          req.on('aborted', () => cleanupSse('req.aborted'));
          return;
        }

        if (isRootHtml) {
          const chunks = [];
          proxyRes.on('data', (c) => chunks.push(c));
          proxyRes.on('end', () => {
            let html = Buffer.concat(chunks).toString('utf8');
            if (!html.includes('/hub-overlay.js')) {
              const previewAttr = LOCAL_PREVIEW ? ' data-hub-preview="true"' : '';
              const appTitle = LOCAL_PREVIEW ? 'AI Studio Hub Preview' : 'AI Studio Hub';
              html = html
                .replace('<head>', `<head><script src="/hub-overlay.js?v=${Date.now()}" data-hub-runtime="${OMB_CLIENT_VERSION}"${previewAttr}></script>`)
                .replace('<title>MausBot</title>', `<title>${appTitle}</title>`)
                .replace('href="/manifest.webmanifest"', 'href="/manifest.json"')
                .replace('href="/app-icon.svg"', 'href="/icon.svg"');
            }
            outHeaders['cache-control'] = 'no-store, no-cache, must-revalidate';
            delete outHeaders['content-length'];
            delete outHeaders['etag'];
            res.writeHead(proxyRes.statusCode || 200, outHeaders);
            res.end(html);
          });
        } else {
          const alreadyEncoded = Boolean(outHeaders['content-encoding']);
          const compressible = /application\/json|javascript|text\/css|text\/plain|text\/html|image\/svg\+xml/i.test(ct);
          const clen = Number(outHeaders['content-length'] || 0);
          const shouldGzip = clientAcceptsGzip && !alreadyEncoded && compressible && (clen === 0 || clen > 1024);
          if (shouldGzip) {
            outHeaders['content-encoding'] = 'gzip';
            outHeaders['vary'] = outHeaders['vary'] ? `${outHeaders['vary']}, Accept-Encoding` : 'Accept-Encoding';
            delete outHeaders['content-length'];
            res.writeHead(proxyRes.statusCode || 200, outHeaders);
            const gz = zlib.createGzip({ level: 4 });
            proxyRes.pipe(gz).pipe(res);
          } else {
            res.writeHead(proxyRes.statusCode || 200, outHeaders);
            proxyRes.pipe(res);
          }
        }
      }
    );

    proxyReq.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(503, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<html><body style="background:#0f172a;color:#f8fafc;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;"><div>⚡ Starting OpenMausBot + AI Studio Hub... <script>setTimeout(()=>location.reload(),1500)</script></div></body></html>');
      }
    });

    if (bufferedMsgBody !== null) {
      proxyReq.end(bufferedMsgBody);
    } else {
      req.pipe(proxyReq);
    }
  } catch (err) {
    if (!res.headersSent) sendJson(res, 500, { error: err.message });
  }
});

// Forward WebSocket upgrades directly to OpenMausBot with auto-authentication
server.on('upgrade', (req, socket, head) => {
  const masterToken = getMasterToken();
  const cookieName = 'omb_session_' + OMB_PORT + '_33ce60cb46e1';
  if (!isAllowed(req, masterToken, cookieName)) {
    console.warn(`[Auth] Blocked unauthenticated remote WebSocket ${req.url}`);
    socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
    return;
  }

  const upstream = net.connect(OMB_PORT, '127.0.0.1', () => {
    const headers = { ...req.headers };
    const xfHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim().toLowerCase();
    if (GATEWAY_HOST && xfHost === GATEWAY_HOST) {
      headers['host'] = GATEWAY_HOST;
      headers['x-forwarded-proto'] = 'https';
    }
    if (masterToken) {
      if (!headers['authorization']) headers['authorization'] = `Bearer ${masterToken}`;
      const existingCookie = headers['cookie'] || '';
      if (!existingCookie.includes(cookieName)) {
        headers['cookie'] = existingCookie ? `${existingCookie}; ${cookieName}=${masterToken}` : `${cookieName}=${masterToken}`;
      }
    }

    const headerLines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
    for (const [k, v] of Object.entries(headers)) {
      if (Array.isArray(v)) {
        for (const item of v) headerLines.push(`${k}: ${item}`);
      } else if (v !== undefined) {
        headerLines.push(`${k}: ${v}`);
      }
    }
    upstream.write(headerLines.join('\r\n') + '\r\n\r\n');
    if (head && head.length) upstream.write(head);
    socket.pipe(upstream).pipe(socket);
  });
  upstream.on('error', () => socket.destroy());
  socket.on('error', () => upstream.destroy());
});

process.on('SIGINT', async () => {
  tunnelManuallyStopped = true;
  if (!LOCAL_PREVIEW) syncDataToCloudDrive();
  if (mobileEmulSession.active) {
    await Promise.race([clearMobileEmulation(), new Promise((r) => setTimeout(r, 750))]).catch(() => {});
  }
  if (tunnelProcess) killTree(tunnelProcess);
  if (ombProcess) killTree(ombProcess);
  process.exit(0);
});

server.listen(HUB_PORT, '127.0.0.1', () => {
  if (LOCAL_PREVIEW) {
    console.log(`AI Studio Hub preview → http://127.0.0.1:${HUB_PORT} (OpenMausBot ${OMB_CLIENT_VERSION})`);
    startOpenMausBot();
    startLocalSseTap();
    return;
  }
  try { resumePendingOverrides(); } catch {}
  console.log(`\n⚡ AI Studio Hub v2 (OpenMausBot Base) running → http://127.0.0.1:${HUB_PORT}`);
  startOpenMausBot();
  startLocalSseTap();
  chromeKeeper.watch(botsUseThisChrome);
  startCloudflareTunnel().catch(() => {});
  setTimeout(() => syncDataToCloudDrive(), 5000);
  try { startWatchdog({ hubPort: HUB_PORT, ombPort: OMB_PORT, getToken: getMasterToken }); } catch (e) { console.warn('[Watchdog] failed to start:', e.message); }
  setInterval(() => {
    checkTunnelWatchdog().catch(() => {});
  }, 15000);
  setInterval(() => {
    syncDataToCloudDrive();
  }, 180000); // sync every 3 minutes
});
