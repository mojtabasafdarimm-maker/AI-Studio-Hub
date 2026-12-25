// scripts/network-connector.mjs
import { lookup } from "node:dns/promises";
import { readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

// electron/device-link-protocol.mjs
var LINK_ASLEEP = 4001;
var STREAM_WINDOW = 256 * 1024;
var MAX_CHUNK = 64 * 1024;
var MAX_STREAMS = 128;
var OPEN_MS = 2e4;
var MAX_WRITES = 64;
var MAX_ID = 4294967295;
var header = (id) => {
  const bytes = Buffer.allocUnsafe(4);
  bytes.writeUInt32BE(id);
  return bytes;
};
var validId = (id) => Number.isInteger(id) && id > 0 && id <= MAX_ID;
function createLinkMux({ send, accept = null, window = STREAM_WINDOW, maxStreams = MAX_STREAMS, openMs = OPEN_MS, traffic = () => {
} }) {
  const streams = /* @__PURE__ */ new Map();
  let nextId = 1;
  let closed = false;
  const control = (message) => {
    if (!closed) send(JSON.stringify(message));
  };
  const stream = (id) => ({ id, socket: null, pending: [], room: window, unread: 0, consumed: 0, credited: 0, queued: [], writes: 0, ended: false, endSent: false, peerEnded: false, endedHere: false, settle: null, timer: null });
  const flush = (entry) => {
    while (entry.pending.length && entry.room > 0 && !closed) {
      const chunk = entry.pending[0];
      const size = Math.min(chunk.length, entry.room, MAX_CHUNK);
      if (size === chunk.length) entry.pending.shift();
      else entry.pending[0] = chunk.subarray(size);
      entry.room -= size;
      send(Buffer.concat([header(entry.id), chunk.subarray(0, size)]));
      traffic();
    }
    if (entry.pending.length) {
      entry.socket?.pause();
      return;
    }
    entry.socket?.resume();
    if (entry.ended && !entry.endSent) {
      entry.endSent = true;
      control({ t: "end", id: entry.id });
    }
  };
  const forget = (entry, tellPeer) => {
    if (streams.get(entry.id) !== entry) return;
    streams.delete(entry.id);
    clearTimeout(entry.timer);
    if (tellPeer) control({ t: "close", id: entry.id });
    entry.settle?.({ failed: "refused" });
    entry.settle = null;
    entry.socket?.destroy();
  };
  const drained = (entry, size) => {
    entry.consumed += size;
    if (entry.consumed - entry.credited >= window / 4 && streams.get(entry.id) === entry) {
      control({ t: "credit", id: entry.id, bytes: entry.consumed - entry.credited });
      entry.credited = entry.consumed;
    }
  };
  const writeOut = (entry, bytes) => {
    entry.writes += 1;
    entry.socket.write(bytes, (error) => {
      entry.writes -= 1;
      if (error) return;
      drained(entry, bytes.length);
      if (streams.get(entry.id) === entry) pump(entry);
    });
  };
  const pump = (entry) => {
    if (!entry.socket) return;
    while (entry.writes < MAX_WRITES && entry.queued.length) {
      const next = entry.queued.shift();
      writeOut(entry, next.block.subarray(0, next.used));
    }
    if (entry.peerEnded && !entry.queued.length && !entry.endedHere) {
      entry.endedHere = true;
      entry.socket.end();
    }
  };
  const write = (entry, bytes) => {
    if (entry.socket && entry.writes < MAX_WRITES && !entry.queued.length) return writeOut(entry, Buffer.from(bytes));
    let last = entry.queued.at(-1);
    if (!last || last.used + bytes.length > last.block.length) entry.queued.push(last = { block: Buffer.allocUnsafe(Math.max(MAX_CHUNK, bytes.length)), used: 0 });
    last.used += bytes.copy(last.block, last.used);
  };
  const attach = (entry, socket, early = []) => {
    entry.socket = socket;
    socket.allowHalfOpen = true;
    socket.on("data", (chunk) => {
      entry.pending.push(chunk);
      flush(entry);
    });
    socket.on("end", () => {
      entry.ended = true;
      flush(entry);
    });
    socket.on("close", () => forget(entry, true));
    socket.on("error", () => socket.destroy());
    pump(entry);
    for (const chunk of early) if (chunk.length) entry.pending.push(chunk);
    flush(entry);
  };
  const onControl = (message) => {
    const entry = validId(message?.id) ? streams.get(message.id) : void 0;
    switch (message?.t) {
      case "open": {
        if (!accept || !validId(message.id) || streams.has(message.id)) return;
        if (streams.size >= maxStreams) return control({ t: "failed", id: message.id, reason: "busy" });
        const opening = stream(message.id);
        streams.set(opening.id, opening);
        void Promise.resolve().then(() => accept(message.chrome === true ? { chrome: true } : { host: message.host, port: message.port })).catch(() => ({ failed: "unreachable" })).then((result) => {
          if (streams.get(opening.id) !== opening || closed) {
            result?.socket?.destroy();
            return;
          }
          if (result?.socket) {
            control({ t: "opened", id: opening.id });
            attach(opening, result.socket);
            return;
          }
          streams.delete(opening.id);
          control(result?.refused ? { t: "refused", id: opening.id, reason: result.refused } : { t: "failed", id: opening.id, reason: result?.failed ?? "unreachable" });
        });
        return;
      }
      case "opened":
        if (!entry?.settle) return;
        clearTimeout(entry.timer);
        entry.settle({ join: (socket, early) => attach(entry, socket, early), cancel: () => forget(entry, true) });
        entry.settle = null;
        return;
      case "refused":
      case "failed":
        if (!entry?.settle) return;
        clearTimeout(entry.timer);
        streams.delete(entry.id);
        entry.settle(message.t === "refused" ? { refused: String(message.reason) } : { failed: String(message.reason) });
        entry.settle = null;
        return;
      case "credit":
        if (!entry || !Number.isInteger(message.bytes) || message.bytes <= 0) return;
        entry.room += message.bytes;
        if (entry.room > window) return forget(entry, true);
        return flush(entry);
      case "end":
        if (!entry) return;
        entry.peerEnded = true;
        pump(entry);
        return;
      case "close":
        if (entry) forget(entry, false);
        return;
    }
  };
  const onData = (frame) => {
    if (frame.length <= 4) return;
    const entry = streams.get(frame.readUInt32BE(0));
    if (!entry || entry.settle) return;
    const bytes = frame.subarray(4);
    entry.unread += bytes.length;
    if (entry.unread - entry.credited > window) return forget(entry, true);
    traffic();
    write(entry, bytes);
  };
  return {
    /** A WebSocket message: a JSON control frame, or a stream's bytes. */
    receive(data) {
      if (closed) return;
      if (typeof data === "string") {
        let message;
        try {
          message = JSON.parse(data);
        } catch {
          return;
        }
        onControl(message);
        return;
      }
      onData(Buffer.isBuffer(data) ? data : Buffer.from(data instanceof ArrayBuffer ? new Uint8Array(data) : data));
    },
    /** My Cloud's side: a stream to `host:port`, or to the computer's Chrome, through the computer. `{ gone }` when the link ended before it answered. */
    open(target) {
      if (closed) return Promise.resolve({ gone: true });
      if (streams.size >= maxStreams) return Promise.resolve({ failed: "busy" });
      while (streams.has(nextId)) nextId = nextId >= MAX_ID ? 1 : nextId + 1;
      const entry = stream(nextId);
      nextId = nextId >= MAX_ID ? 1 : nextId + 1;
      streams.set(entry.id, entry);
      return new Promise((settle) => {
        entry.settle = settle;
        entry.timer = setTimeout(() => {
          if (entry.settle) {
            entry.settle({ gone: true });
            entry.settle = null;
            forget(entry, true);
          }
        }, openMs);
        entry.timer.unref?.();
        control(target.chrome === true ? { t: "open", id: entry.id, chrome: true } : { t: "open", id: entry.id, host: target.host, port: target.port });
      });
    },
    get size() {
      return streams.size;
    },
    /** The link ended: every stream ends with it, and one still opening goes another way. */
    close() {
      if (closed) return;
      closed = true;
      for (const entry of streams.values()) {
        streams.delete(entry.id);
        clearTimeout(entry.timer);
        entry.settle?.({ gone: true });
        entry.settle = null;
        entry.socket?.destroy();
      }
    }
  };
}

// shared/network-sites.ts
var NAME = /^(?:\*\.)?(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;
var IPV4 = /^(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})$/;
var NUMERIC = /^(?:\d+|0x[\da-f]*)(?:\.(?:\d+|0x[\da-f]*))*$/;
var ipv4 = (value) => {
  const parts = IPV4.exec(value);
  if (!parts) return null;
  const octets = parts.slice(1).map(Number);
  return octets.every((octet) => octet <= 255) ? (octets[0] << 24 | octets[1] << 16 | octets[2] << 8 | octets[3]) >>> 0 : null;
};
function networkHost(raw) {
  const host = raw.toLowerCase().replace(/\.$/, "");
  if (!/^[a-z0-9_-]+(?:\.[a-z0-9_-]+)*$/.test(host)) return null;
  if (ipv4(host) !== null) return { host, address: true };
  return NUMERIC.test(host) ? null : { host, address: false };
}
function parseNetworkSite(raw) {
  const match = /^([^:\s]+):(\d{1,5})$/.exec(raw.trim().toLowerCase());
  if (!match) return null;
  const port = Number(match[2]);
  if (port < 1 || port > 65535) return null;
  const host = match[1];
  const range = /^([\d.]+)\/(\d{1,2})$/.exec(host);
  if (range) return ipv4(range[1]) !== null && /^[1-9]\d?$/.test(range[2]) && Number(range[2]) >= 8 && Number(range[2]) <= 32 ? { host, port } : null;
  if (ipv4(host) !== null) return { host, port };
  return NAME.test(host) && !NUMERIC.test(host.replace(/^\*\./, "")) ? { host, port } : null;
}
var formatNetworkSite = (site) => `${site.host}:${site.port}`;
function siteMatches(site, target) {
  if (site.port !== target.port) return false;
  const wanted = networkHost(target.host);
  if (!wanted) return false;
  const { host } = wanted;
  if (site.host.startsWith("*.")) return !wanted.address && host.endsWith(site.host.slice(1)) && host.length > site.host.length - 1;
  const range = /^([\d.]+)\/(\d{1,2})$/.exec(site.host);
  if (range) {
    const address = ipv4(host), base = ipv4(range[1]);
    if (address === null || base === null) return false;
    const bits = Number(range[2]), mask = bits === 0 ? 0 : 4294967295 << 32 - bits >>> 0;
    return (address & mask) === (base & mask);
  }
  return host === site.host;
}

// scripts/network-connector.mjs
var VERSION = "1";
var LINK_REMOVED = 4003;
var LINK_UNREAD = 1008;
var CONNECT_MS = 1e4;
var PING_MS = 2e4;
var SILENT_MS = 6e4;
var ASLEEP_MS = 15e4;
var BACKOFF_MAX_MS = 6e4;
var MAX_LINGERING = 3;
var MAX_UNSENT = MAX_STREAMS * STREAM_WINDOW + 8 * 1024 * 1024;
var MESSAGE_COST = 512;
function unsentMeter(limit = MAX_UNSENT) {
  let sent = 0, head = 0;
  const ends = [];
  return (buffered, size) => {
    const flushed = sent - buffered;
    while (head < ends.length && ends[head] <= flushed) head++;
    if (head > 1024 && head * 2 > ends.length) {
      ends.splice(0, head);
      head = 0;
    }
    if (buffered + size + (ends.length - head + 1) * MESSAGE_COST > limit) return false;
    sent += size;
    ends.push(sent);
    return true;
  };
}
var log = (line) => console.log(`${(/* @__PURE__ */ new Date()).toISOString()} ${line}`);
var shown = (text, max = 253) => String(text).slice(0, max).replace(/[^\x20-\x7e]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`).slice(0, max);
var stop = (line) => {
  console.error(line);
  process.exit(1);
};
async function allowed(allow, target, resolve = async (host) => (await lookup(host, { all: true })).map((entry) => entry.address)) {
  const wanted = networkHost(target.host);
  if (!wanted) return null;
  const sites = allow.map(parseNetworkSite).filter(Boolean);
  if (sites.some((site) => siteMatches(site, { host: wanted.host, port: target.port }))) return wanted.host;
  const ranges = sites.filter((site) => site.host.includes("/") && site.port === target.port);
  if (!ranges.length || wanted.address) return null;
  const addresses = await resolve(wanted.host).catch(() => []);
  return addresses.length > 0 && addresses.every((address) => ranges.some((site) => siteMatches(site, { host: address, port: target.port }))) ? addresses[0] : null;
}
async function acceptTarget(allow, target, connectTo = connect, resolve = void 0) {
  const host = typeof target.host === "string" ? target.host : "", port = Number(target.port);
  if (target.chrome || !host || !Number.isInteger(port) || port < 1 || port > 65535) return { refused: "unsupported" };
  const to = await allowed(allow, { host, port }, resolve);
  if (!to) {
    log(`refused ${shown(host)}:${port}: not in this connector's allow list`);
    return { refused: "not-allowed" };
  }
  return new Promise((done) => {
    const socket = connectTo({ host: to, port, allowHalfOpen: true });
    const timer = setTimeout(() => {
      socket.destroy();
      done({ failed: "timeout" });
    }, CONNECT_MS);
    socket.once("connect", () => {
      clearTimeout(timer);
      log(`open ${shown(host)}:${port}`);
      done({ socket });
    });
    socket.once("error", (error) => {
      clearTimeout(timer);
      log(`failed ${shown(host)}:${port}: ${error.code ?? error.message}`);
      done({ failed: error.code === "ECONNREFUSED" ? "refused" : "unreachable" });
    });
  });
}
async function enrol(cloud, code) {
  const response = await fetch(`${cloud}/api/network-connectors/enrol`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }), redirect: "manual" });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) stop(body.error !== void 0 ? shown(body.error, 500) : `The Cloud answered ${response.status}.`);
  return body;
}
function saveConfig(file, config) {
  const temp = join(dirname(file), `.${basename(file)}.${process.pid}.tmp`);
  try {
    rmSync(temp, { force: true });
    writeFileSync(temp, `${JSON.stringify(config, null, 2)}
`, { mode: 384, flag: "wx" });
    renameSync(temp, file);
  } catch (error) {
    rmSync(temp, { force: true });
    stop(`Could not save ${file}: ${error.code ?? error.message}`);
  }
}
var lingering = 0;
var lingeringLinks = () => lingering;
function link(config, { silentMs = SILENT_MS, pingMs = PING_MS } = {}) {
  return new Promise((done) => {
    const url = `${config.cloud.replace(/^http/, "ws")}/api/network-connectors/${config.id}/link`;
    const ws = new WebSocket(url, { headers: { "x-omb-connector-secret": config.secret } });
    ws.binaryType = "arraybuffer";
    let heard = Date.now(), opened = false, over = false, closed = false, counted = false;
    const fits = unsentMeter();
    const end = (code) => {
      if (over) return;
      over = true;
      if (!closed) {
        counted = true;
        lingering += 1;
      }
      clearInterval(timer);
      mux.close();
      done({ code, opened });
    };
    const send = (frame) => {
      if (over || ws.readyState !== WebSocket.OPEN) return;
      if (!fits(ws.bufferedAmount, typeof frame === "string" ? Buffer.byteLength(frame) : frame.length)) {
        ws.close();
        end(LINK_UNREAD);
        return;
      }
      ws.send(frame);
    };
    const mux = createLinkMux({ send, accept: (target) => acceptTarget(config.allow, target) });
    const timer = setInterval(() => {
      if (Date.now() - heard > silentMs) {
        ws.close();
        end(1006);
        return;
      }
      send(JSON.stringify({ t: "ping" }));
    }, pingMs);
    ws.onopen = () => {
      opened = true;
      log(`connected to ${config.cloud} as "${shown(config.name)}"`);
      send(JSON.stringify({ t: "about", reaches: config.allow, version: VERSION }));
    };
    ws.onmessage = (event) => {
      if (over) return;
      heard = Date.now();
      if (typeof event.data === "string") {
        if (!/^\{"t":"(?:hello|pong)"/.test(event.data)) mux.receive(event.data);
        return;
      }
      mux.receive(Buffer.from(event.data));
    };
    ws.onerror = () => {
    };
    ws.onclose = (event) => {
      closed = true;
      if (counted) {
        counted = false;
        lingering -= 1;
      }
      end(event.code);
    };
  });
}
async function refused(config) {
  const answer = await fetch(`${config.cloud}/api/network-connectors/${config.id}/link`, { headers: { "x-omb-connector-secret": config.secret }, redirect: "manual" }).catch(() => null);
  return answer?.status === 401;
}
async function main(argv = process.argv.slice(2)) {
  if (Number(process.versions.node.split(".")[0]) < 22) stop("This connector needs Node 22 or newer.");
  const { values } = parseArgs({ args: argv, options: { cloud: { type: "string" }, code: { type: "string" }, config: { type: "string" } } });
  const file = values.config ?? join(dirname(fileURLToPath(import.meta.url)), "network-connector.json");
  let config = null;
  try {
    config = JSON.parse(readFileSync(file, "utf8"));
  } catch {
  }
  if (values.code) {
    const cloud = (values.cloud ?? config?.cloud ?? "").replace(/\/+$/, "");
    if (!cloud.startsWith("https://") && !/^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/.test(cloud)) stop("Give your Cloud's https address: --cloud https://\u2026");
    const enrolled = await enrol(cloud, values.code);
    config = { cloud, id: enrolled.id, secret: enrolled.secret, name: enrolled.name, allow: enrolled.sites };
    saveConfig(file, config);
    log(`enrolled as "${shown(config.name)}"; saved ${file}. Edit its "allow" list to narrow what this connector reaches.`);
  }
  if (!config?.id || !config.secret) stop("Not enrolled yet: run with --cloud and --code from Team admin.");
  config.allow = (config.allow ?? []).map((raw) => parseNetworkSite(String(raw))).filter(Boolean).map(formatNetworkSite);
  if (!config.allow.length) stop(`"allow" in ${file} lists no site this connector may reach.`);
  log(`reaches: ${config.allow.join(", ")}`);
  for (let wait = 2e3; ; ) {
    const ended = await link(config);
    if (ended.code === LINK_REMOVED) stop("An admin removed this connector. Ask for a new code to connect again.");
    if (ended.code === LINK_UNREAD) stop("The Cloud kept asking without reading this connector's answers, so it stopped rather than hold them. Start it again to reconnect.");
    if (!ended.opened && await refused(config)) stop("The Cloud refused this connector: it was removed, or its secret changed. Ask an admin for a new code.");
    if (lingeringLinks() > MAX_LINGERING) stop("Earlier links to the Cloud never finished closing, so it stopped rather than keep them all open. Start it again to reconnect.");
    if (ended.code === LINK_ASLEEP) {
      log("the Cloud is asleep; trying again in a few minutes");
      await new Promise((resolve) => setTimeout(resolve, ASLEEP_MS));
      wait = 2e3;
      continue;
    }
    if (ended.opened) wait = 2e3;
    log(`link ended (${ended.code}); trying again in ${Math.round(wait / 1e3)} s`);
    await new Promise((resolve) => setTimeout(resolve, wait));
    wait = Math.min(wait * 2, BACKOFF_MAX_MS);
  }
}
var runDirectly = () => {
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1] ?? "");
  } catch {
    return false;
  }
};
if (runDirectly()) void main();
export {
  MAX_LINGERING,
  MAX_UNSENT,
  MESSAGE_COST,
  acceptTarget,
  allowed,
  lingeringLinks,
  link,
  main,
  saveConfig,
  shown,
  unsentMeter
};
