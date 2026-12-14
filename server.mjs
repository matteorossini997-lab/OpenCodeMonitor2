import http from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile, readdir, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { statfs } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import os from "node:os";
import { OpenCodeClient } from "./lib/opencode.mjs";
import { readConfig } from "./lib/config.mjs";
import { SessionStore } from "./lib/sessions.mjs";
import { SourceRegistry } from "./lib/state.mjs";
import { ReconnectingEventStream } from "./lib/events.mjs";
import { buildContextLimitIndex } from "./lib/providers.mjs";
import { createSessionEventHandler, eventData } from "./lib/session-events.mjs";

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, "public");

const config = readConfig();
Object.assign(process.env, config.env);
const { port: PORT, host: HOST } = config;
const OPENCODE_BIN = process.env.OPENCODE_BIN || "opencode2";
const OPENCODE_USERNAME = process.env.OPENCODE_USERNAME || "opencode";
const QUOTA_EXPORT_PATH =
  process.env.QUOTA_EXPORT_PATH ||
  path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache"), "opencode", "quota-export.json");

const openCodeClient = new OpenCodeClient({
  binary: OPENCODE_BIN,
  username: OPENCODE_USERNAME,
  env: process.env,
  logger: console,
});

const sources = new SourceRegistry();
sources
  .define("opencode", { ttlMs: 90_000, required: true, description: "Authenticated OpenCode daemon" })
  .define("sessions", { ttlMs: 90_000, required: true, description: "Authoritative session snapshot" })
  .define("events", { ttlMs: Infinity, required: true, description: "OpenCode SSE event stream" })
  .define("providers", { ttlMs: 600_000, description: "OpenCode provider/model catalog" })
  .define("system", { ttlMs: 5_000, description: "Linux system metrics" })
  .define("codenomad", { ttlMs: 15_000, description: "CodeNomad service state" })
  .define("quota", { ttlMs: 90_000, description: "Legacy quota source (v0.9 Milestone C will replace this)" });

const MAX_SESSIONS = 12;
const MAX_USAGE_SESSIONS = 16;
const MAX_THUMBNAIL_BYTES = 420_000;

const cache = {
  system: null,
  sessions: [],
  providerUsage: [],
  quota: null,
  quotaError: null,
  sessionError: null,
  opencodeError: null,
  opencodeConnected: false,
  opencodeEventConnected: false,
  codenomad: {
    connected: false,
    version: null,
    address: null,
  },
  updatedAt: 0,
};

const sessionStore = new SessionStore();
const sessionMap = sessionStore.sessions;
const activeMap = sessionStore.active;
const messageCache = new Map();
const modelLimits = new Map();
const clients = new Set();

let cpuPrev = null;
let refreshTimer = null;


function unwrap(value) {
  if (value && typeof value === "object" && "data" in value) return value.data;
  return value;
}

function sendEvent(res, event, data) {
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

function publicState() {
  return {
    system: cache.system,
    sessions: cache.sessions,
    providerUsage: cache.providerUsage,
    quota: cache.quota,
    errors: {
      opencode: cache.opencodeError,
      sessions: cache.sessionError,
      quota: cache.quotaError,
    },
    opencode: {
      connected: cache.opencodeConnected,
      events: cache.opencodeEventConnected,
    },
    codenomad: cache.codenomad,
    sources: {
      summary: sources.summary(),
      items: sources.snapshot(),
    },
    updatedAt: cache.updatedAt,
  };
}

function broadcast(event = "state", data = publicState()) {
  for (const res of clients) {
    try { sendEvent(res, event, data); } catch {}
  }
}

function scheduleBroadcast() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => broadcast("state", publicState()), 60);
}

async function ocFetch(apiPath, options = {}) {
  sources.attempting("opencode");
  try {
    const response = await openCodeClient.request(apiPath, options);
    cache.opencodeConnected = openCodeClient.connected;
    cache.opencodeError = null;
    sources.success("opencode", {
      baseUrl: openCodeClient.connection?.baseUrl || null,
      pid: openCodeClient.connection?.pid || null,
      version: openCodeClient.connection?.version || null,
      lastPath: apiPath,
    });
    return response;
  } catch (error) {
    // Endpoint-level errors belong to the calling subsystem. Only a real
    // transport/auth loss degrades the OpenCode daemon source itself.
    cache.opencodeConnected = openCodeClient.connected;
    const metadata = {
      baseUrl: openCodeClient.connection?.baseUrl || null,
      pid: openCodeClient.connection?.pid || null,
      version: openCodeClient.connection?.version || null,
      lastPath: apiPath,
    };

    if (openCodeClient.connected) {
      sources.success("opencode", {
        ...metadata,
        endpointError: String(error?.message || error),
      });
    } else {
      cache.opencodeError = String(error?.message || error);
      sources.failure("opencode", error, { metadata });
    }
    throw error;
  }
}

async function ocJson(apiPath, options = {}) {
  const response = await ocFetch(apiPath, options);
  return response.json();
}

function pct(used, total) {
  if (!Number.isFinite(used) || !Number.isFinite(total) || total <= 0) return null;
  return Math.max(0, Math.min(100, (used / total) * 100));
}


async function readCodeNomadState() {
  let connected = false;
  let version = null;
  let address = process.env.CODENOMAD_DISPLAY_SERVER || null;

  try {
    const { stdout } = await execFileAsync(
      "systemctl", ["is-active", "codenomad"],
      { encoding: "utf8", timeout: 2500, env: process.env },
    );
    connected = stdout.trim() === "active";
  } catch {}

  try {
    const { stdout } = await execFileAsync(
      "codenomad", ["--version"],
      { encoding: "utf8", timeout: 3000, env: process.env },
    );
    version = stdout.trim().split(/\s+/).at(-1) || stdout.trim() || null;
  } catch {}

  // Interface discovery is opt-in; do not assume a personal network layout.
  const displayInterface = process.env.CODENOMAD_INTERFACE || "";
  if (!address && displayInterface) {
    try {
      const { stdout } = await execFileAsync(
        "ip", ["-4", "addr", "show", displayInterface],
        { encoding: "utf8", timeout: 2500, env: process.env },
      );
      const match = stdout.match(/\binet\s+(\d+\.\d+\.\d+\.\d+)\//);
      if (match) address = `${match[1]}:${process.env.CODENOMAD_PORT || "9898"}`;
    } catch {}
  }

  cache.codenomad = { connected, version, address };
  sources.success("codenomad", { connected, version, address });
  broadcast("codenomad", cache.codenomad);
}

async function refreshModelLimits() {
  sources.attempting("providers");
  try {
    const raw = await ocJson("/api/provider");
    const { limits, stats } = buildContextLimitIndex(raw);

    modelLimits.clear();
    for (const [key, value] of limits) modelLimits.set(key, value);

    sources.success("providers", stats);
  } catch (error) {
    // Context percentages are optional; preserve the last known catalog.
    sources.failure("providers", error, {
      metadata: sources.get("providers").metadata,
    });
  }
}
async function readCpu() {
  const line = (await readFile("/proc/stat", "utf8")).split("\n")[0];
  const nums = line.trim().split(/\s+/).slice(1).map(Number);
  const idle = (nums[3] || 0) + (nums[4] || 0);
  const total = nums.reduce((a, b) => a + b, 0);
  const current = { idle, total };

  if (!cpuPrev) {
    cpuPrev = current;
    return 0;
  }
  const totalDelta = current.total - cpuPrev.total;
  const idleDelta = current.idle - cpuPrev.idle;
  cpuPrev = current;
  if (totalDelta <= 0) return 0;
  return Math.max(0, Math.min(100, ((totalDelta - idleDelta) / totalDelta) * 100));
}

async function readMemory() {
  const text = await readFile("/proc/meminfo", "utf8");
  const values = {};
  for (const line of text.split("\n")) {
    const m = line.match(/^([^:]+):\s+(\d+)/);
    if (m) values[m[1]] = Number(m[2]) * 1024;
  }
  const total = values.MemTotal || 0;
  const available = values.MemAvailable || 0;
  const used = Math.max(0, total - available);
  return { used, total, percent: pct(used, total) };
}

async function readStorage() {
  const fs = await statfs("/");
  const total = Number(fs.blocks) * Number(fs.bsize);
  const free = Number(fs.bavail) * Number(fs.bsize);
  const used = Math.max(0, total - free);
  return { used, total, percent: pct(used, total) };
}

async function readBattery() {
  const base = "/sys/class/power_supply";
  let names = [];
  try { names = await readdir(base); } catch { return null; }

  for (const name of names) {
    const dir = path.join(base, name);
    const capacityPath = path.join(dir, "capacity");
    if (!existsSync(capacityPath)) continue;
    try {
      const capacity = Number((await readFile(capacityPath, "utf8")).trim());
      const statusPath = path.join(dir, "status");
      const status = existsSync(statusPath) ? (await readFile(statusPath, "utf8")).trim() : "Unknown";
      if (Number.isFinite(capacity)) return { capacity, status, source: name };
    } catch {}
  }
  return null;
}

async function refreshSystem() {
  try {
    const [cpu, memory, storage, battery] = await Promise.all([
      readCpu(), readMemory(), readStorage(), readBattery(),
    ]);
    cache.system = {
      cpu: { percent: cpu },
      memory,
      storage,
      battery,
      uptimeSeconds: os.uptime(),
      loadavg: os.loadavg(),
      hostname: os.hostname(),
    };
    sources.success("system", {
      hostname: cache.system.hostname,
      batterySource: battery?.source || null,
    });
    broadcast("system", cache.system);
  } catch (error) {
    sources.failure("system", error);
    cache.system = {
      ...(cache.system && !cache.system.error ? cache.system : {}),
      error: String(error?.message || error),
    };
  }
}

function numberFrom(obj, keys) {
  for (const key of keys) {
    const value = obj?.[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return null;
}

function tokenObject(value) {
  if (!value || typeof value !== "object") return { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
  const input = numberFrom(value, ["input", "prompt", "inputTokens"]) || 0;
  const output = numberFrom(value, ["output", "completion", "outputTokens"]) || 0;
  const reasoning = numberFrom(value, ["reasoning", "reasoningTokens"]) || 0;
  const cache = value.cache && typeof value.cache === "object" ? value.cache : {};
  const cacheRead = numberFrom(value, ["cacheRead", "cache_read", "cached"]) ?? numberFrom(cache, ["read"]) ?? 0;
  const cacheWrite = numberFrom(value, ["cacheWrite", "cache_write"]) ?? numberFrom(cache, ["write"]) ?? 0;
  const total = numberFrom(value, ["total", "totalTokens"]) ?? input + output + reasoning + cacheRead + cacheWrite;
  return { input, output, reasoning, cacheRead, cacheWrite, total };
}

function addTokens(a, b) {
  const x = tokenObject(a), y = tokenObject(b);
  return {
    input: x.input + y.input,
    output: x.output + y.output,
    reasoning: x.reasoning + y.reasoning,
    cacheRead: x.cacheRead + y.cacheRead,
    cacheWrite: x.cacheWrite + y.cacheWrite,
    total: x.total + y.total,
  };
}

function assistantInfos(messages) {
  const list = Array.isArray(messages) ? messages : [];
  return list.flatMap((m) => {
    const info = m?.info || m?.message || m;
    if (info?.role !== "assistant") return [];
    return [{
      providerID: info.providerID || info.providerId || "unknown",
      modelID: info.modelID || info.modelId || "unknown",
      agent: info.agent || info.mode || null,
      cost: numberFrom(info, ["cost", "totalCost"]) || 0,
      tokens: tokenObject(info.tokens),
      time: info.time || {},
    }];
  });
}

function sessionUsageFromMessages(messages) {
  const infos = assistantInfos(messages);
  let cost = 0;
  let tokens = tokenObject(null);
  let last = null;
  for (const info of infos) {
    cost += info.cost;
    tokens = addTokens(tokens, info.tokens);
    last = info;
  }
  return {
    cost,
    tokens,
    providerID: last?.providerID || null,
    modelID: last?.modelID || null,
    agent: last?.agent || null,
    latestTokens: last?.tokens || tokenObject(null),
  };
}

function extractDataImage(node, depth = 0) {
  if (depth > 12 || node == null) return null;
  if (Array.isArray(node)) {
    for (let i = node.length - 1; i >= 0; i--) {
      const found = extractDataImage(node[i], depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (typeof node !== "object") return null;

  const mime = typeof node.mime === "string" ? node.mime : typeof node.mimeType === "string" ? node.mimeType : "";
  const url = typeof node.url === "string" ? node.url : "";
  if (mime.startsWith("image/") && url.startsWith("data:image/") && url.length <= MAX_THUMBNAIL_BYTES * 1.4) {
    return url;
  }

  if (Array.isArray(node.attachments)) {
    const found = extractDataImage(node.attachments, depth + 1);
    if (found) return found;
  }
  for (const [key, value] of Object.entries(node)) {
    if (key === "input" || key === "output" || key === "metadata" || key === "state" || key === "parts" || key === "content") {
      const found = extractDataImage(value, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

function collectToolCandidates(node, out = [], depth = 0) {
  if (depth > 12 || node == null) return out;
  if (Array.isArray(node)) {
    for (const item of node) collectToolCandidates(item, out, depth + 1);
    return out;
  }
  if (typeof node !== "object") return out;

  const type = node.type;
  if (type === "tool" || (node.tool && node.state)) {
    const state = node.state && typeof node.state === "object" ? node.state : {};
    const tool = node.tool || node.name || node.toolName || state.tool || "tool";
    const input = state.input || node.input || {};
    const title =
      state.title ||
      state.label ||
      node.title ||
      summarizeToolInput(tool, input) ||
      state.status ||
      "";
    out.push({
      tool: String(tool),
      title: String(title || ""),
      status: String(state.status || node.status || ""),
      time: node.time?.completed || node.time?.ran || node.time?.created || node.created || 0,
      thumbnail: extractDataImage(node),
    });
  }

  for (const value of Object.values(node)) {
    if (value && typeof value === "object") collectToolCandidates(value, out, depth + 1);
  }
  return out;
}

function summarizeToolInput(tool, input) {
  if (!input || typeof input !== "object") return "";
  const candidates = [
    input.command, input.cmd, input.path, input.filePath, input.filepath, input.query,
    input.url, input.pattern, input.description, input.prompt, input.task,
  ].filter(v => typeof v === "string" && v.trim());
  const value = candidates[0] || "";
  return value.length > 90 ? value.slice(0, 87) + "…" : value;
}

function actionIcon(tool = "") {
  const t = tool.toLowerCase();
  if (/(bash|shell|terminal|exec|command)/.test(t)) return "⌁";
  if (/(read|file|cat)/.test(t)) return "▤";
  if (/(write|edit|patch)/.test(t)) return "✎";
  if (/(browser|web|http|fetch)/.test(t)) return "◎";
  if (/(screenshot|image|vision)/.test(t)) return "▣";
  if (/(grep|search|find)/.test(t)) return "⌕";
  if (/(task|agent|subagent)/.test(t)) return "◇";
  if (/(git|commit|diff)/.test(t)) return "⑂";
  return "·";
}

function lastActionFromMessages(messages) {
  const tools = collectToolCandidates(messages);
  const last = tools.at(-1);
  if (!last) return null;
  return { ...last, icon: actionIcon(last.tool) };
}

async function fetchSessionMessages(sessionID, limit = 40) {
  const raw = await ocJson(`/api/session/${encodeURIComponent(sessionID)}/message?limit=${limit}`);
  const messages = unwrap(raw) || [];
  messageCache.set(sessionID, messages);
  return messages;
}

async function refreshSessionDetails(sessionID) {
  try {
    const messages = await fetchSessionMessages(sessionID);
    const session = sessionMap.get(sessionID);
    if (!session) return;
    session._usage = sessionUsageFromMessages(messages);
    session._action = lastActionFromMessages(messages);
    rebuildPublicSessions();
  } catch {}
}

function normalizeSession(s) {
  const usage = s._usage || {};
  const activeState = activeMap.get(s.id) || null;
  const isActive = activeMap.has(s.id);
  const model = usage.providerID && usage.modelID
    ? `${usage.providerID}/${usage.modelID}`
    : s.model?.providerID && (s.model?.id || s.model?.modelID)
      ? `${s.model.providerID}/${s.model.id || s.model.modelID}`
      : s.modelID && s.providerID
        ? `${s.providerID}/${s.modelID}`
        : null;

  return {
    id: s.id,
    title: s.title || s.name || s.id,
    parentID: s.parentID || s.parentId || null,
    projectID: s.projectID || s.projectId || null,
    directory: s.location?.directory || s.directory || null,
    subpath: s.subpath || null,
    status: isActive ? (activeState?.type || activeState?.status || "working") : "idle",
    active: isActive,
    agent: usage.agent || s.agent || null,
    model,
    cost: Number.isFinite(usage.cost) ? usage.cost : numberFrom(s, ["cost", "totalCost"]),
    tokens: usage.tokens || tokenObject(s.tokens),
    updated: s.time?.updated || s.time?.created || s.updatedAt || s.createdAt || 0,
    action: s._action || null,
  };
}

function rebuildProviderUsage() {
  const groups = new Map();

  for (const session of sessionMap.values()) {
    const usage = session._usage;
    if (!usage?.providerID || !usage?.modelID) continue;

    const key = `${usage.providerID}\0${usage.modelID}`;
    const contextLimit = modelLimits.get(key) || null;
    const currentContextTokens = usage.latestTokens?.total || 0;
    const currentContextPercent = contextLimit
      ? Math.max(0, Math.min(100, currentContextTokens / contextLimit * 100))
      : null;

    const existing = groups.get(key) || {
      providerID: usage.providerID,
      modelID: usage.modelID,
      cost: 0,
      tokens: tokenObject(null),
      sessions: 0,
      activeSessions: 0,
      contextLimit,
      contextPercent: null,
      contextTokens: 0,
    };

    existing.cost += usage.cost || 0;
    existing.tokens = addTokens(existing.tokens, usage.tokens);
    existing.sessions++;
    if (activeMap.has(session.id)) existing.activeSessions++;

    if (Number.isFinite(currentContextPercent)) {
      existing.contextPercent = existing.contextPercent == null
        ? currentContextPercent
        : Math.max(existing.contextPercent, currentContextPercent);
      if (currentContextPercent >= (existing.contextPercent || 0)) {
        existing.contextTokens = currentContextTokens;
      }
    }

    groups.set(key, existing);
  }

  const rows = [...groups.values()];
  const grandTotal = rows.reduce((sum, row) => sum + (row.tokens?.total || 0), 0);
  for (const row of rows) {
    row.tokenSharePercent = grandTotal > 0
      ? Math.max(0, Math.min(100, (row.tokens.total / grandTotal) * 100))
      : 0;
  }

  cache.providerUsage = rows
    .sort((a, b) => b.tokens.total - a.tokens.total)
    .slice(0, 12);
}

function rebuildPublicSessions() {
  cache.sessions = [...sessionMap.values()]
    .filter((session) => !session?.time?.archived)
    .map(normalizeSession)
    .sort((a, b) => Number(b.active) - Number(a.active) || Number(b.updated || 0) - Number(a.updated || 0))
    .slice(0, MAX_SESSIONS);
  rebuildProviderUsage();
  cache.updatedAt = Date.now();
  scheduleBroadcast();
}

async function refreshSessions({ details = false } = {}) {
  try {
    const [sessionsRaw, activeRaw] = await Promise.all([
      ocJson("/api/session?limit=100&order=desc"),
      ocJson("/api/session/active"),
    ]);
    const sessions = unwrap(sessionsRaw) || [];
    const active = unwrap(activeRaw) || {};
    const reconciliation = sessionStore.reconcile(sessions, active);

    for (const id of reconciliation.removed) {
      messageCache.delete(id);
    }

    cache.sessionError = null;
    cache.opencodeConnected = true;
    sources.success("sessions", {
      received: reconciliation.totalReceived,
      kept: reconciliation.kept,
      active: reconciliation.active,
      removed: reconciliation.removedCount,
      archivedFiltered: reconciliation.archivedFiltered,
    });
    rebuildPublicSessions();

    if (details) {
      const ids = [...sessionMap.values()]
        .sort((a, b) => Number(activeMap.has(b.id)) - Number(activeMap.has(a.id)) || Number(b.time?.updated || 0) - Number(a.time?.updated || 0))
        .slice(0, MAX_USAGE_SESSIONS)
        .map(s => s.id);
      await Promise.all(ids.map(id => refreshSessionDetails(id)));
      rebuildPublicSessions();
    }
  } catch (error) {
    cache.sessionError = String(error?.message || error);
    sources.failure("sessions", error);
    console.warn("OpenCode session refresh failed:", cache.sessionError);
    scheduleBroadcast();
  }
}

function actionFromEvent(evt) {
  const data = eventData(evt);
  const tool = data.tool || data.name || data.toolName || data.part?.tool || "tool";
  const input = data.input || data.args || data.part?.state?.input || {};
  const state = data.status || data.part?.state?.status || "";
  const thumbnail = extractDataImage(data);
  return {
    tool: String(tool),
    title: summarizeToolInput(tool, input) || data.title || data.part?.state?.title || state || "",
    status: String(state),
    time: evt.created || Date.now(),
    thumbnail,
    icon: actionIcon(tool),
  };
}

const handleOpenCodeEvent = createSessionEventHandler({
  store: sessionStore,
  messageCache,
  onChanged: rebuildPublicSessions,
  refreshDetails: refreshSessionDetails,
  makeAction: actionFromEvent,
});

const eventStream = new ReconnectingEventStream({
  retryMs: 2_000,
  logger: console,
  connect: (signal) =>
    ocFetch("/api/event", {
      accept: "text/event-stream",
      timeout: 0,
      signal,
    }),
  onEvent: async (event) => {
    sources.success("events", {
      connected: true,
      lastEventType: event?.type || null,
    });
    await handleOpenCodeEvent(event);
  },
  onMalformed: (error) => {
    console.warn("OpenCode event payload ignored:", String(error?.message || error));
  },
  onStatus: (status) => {
    cache.opencodeEventConnected = status.connected;
    cache.opencodeConnected = openCodeClient.connected;

    if (status.state === "connected") {
      sources.success("events", {
        connected: true,
        reconnectCount: status.reconnectCount,
      });
    } else if (status.state === "disconnected") {
      sources.failure("events", status.error || "event stream disconnected", {
        metadata: {
          connected: false,
          reconnectCount: status.reconnectCount,
          lastEventAt: status.lastEventAt,
        },
      });
    } else if (status.state === "stopped") {
      sources.metadata("events", {
        connected: false,
        reconnectCount: status.reconnectCount,
        lastEventAt: status.lastEventAt,
      });
    }

    scheduleBroadcast();
  },
});

async function readQuotaFromFile() {
  try {
    const text = await readFile(QUOTA_EXPORT_PATH, "utf8");
    const parsed = JSON.parse(text);
    const info = await stat(QUOTA_EXPORT_PATH);
    return { data: parsed, file: QUOTA_EXPORT_PATH, modifiedAt: info.mtimeMs };
  } catch {
    return null;
  }
}

async function readQuotaFromCli() {
  try {
    const { stdout } = await execFileAsync(
      "opencode-quota",
      ["show", "--json"],
      { encoding: "utf8", timeout: 12_000, maxBuffer: 4 * 1024 * 1024, env: process.env },
    );
    return { data: JSON.parse(stdout), file: null, modifiedAt: Date.now() };
  } catch {
    return null;
  }
}

async function refreshQuota() {
  const result = (await readQuotaFromFile()) || (await readQuotaFromCli());
  if (result) {
    cache.quota = result;
    cache.quotaError = null;
    sources.success("quota", {
      source: result.file ? "file" : "cli",
      modifiedAt: result.modifiedAt || null,
    });
  } else {
    cache.quotaError = `OpenCode Quota not found: ${QUOTA_EXPORT_PATH}`;
    sources.failure("quota", cache.quotaError);
  }
  broadcast("quota", { quota: cache.quota, error: cache.quotaError });
}

function safeJson(res, value, code = 200) {
  const body = JSON.stringify(value);
  res.writeHead(code, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(body),
  });
  res.end(body);
}

const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json; charset=utf-8",
};

async function serveStatic(req, res) {
  let pathname = new URL(req.url, "http://localhost").pathname;
  if (pathname === "/") pathname = "/index.html";
  const target = path.normalize(path.join(publicDir, pathname));
  if (!target.startsWith(publicDir)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }
  try {
    const body = await readFile(target);
    res.writeHead(200, {
      "content-type": mime[path.extname(target)] || "application/octet-stream",
      "cache-control": pathname === "/index.html" ? "no-cache" : "public, max-age=300",
    });
    res.end(body);
  } catch {
    try {
      const body = await readFile(path.join(publicDir, "index.html"));
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" });
      res.end(body);
    } catch {
      res.writeHead(404);
      res.end("Not found");
    }
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");

  if (url.pathname === "/api/events") {
    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      "connection": "keep-alive",
      "x-accel-buffering": "no",
    });
    res.write(": connected\n\n");
    clients.add(res);
    sendEvent(res, "state", publicState());
    const ping = setInterval(() => {
      try { res.write(`: ping ${Date.now()}\n\n`); } catch {}
    }, 15_000);
    req.on("close", () => {
      clearInterval(ping);
      clients.delete(res);
    });
    return;
  }

  if (url.pathname === "/api/state") return safeJson(res, publicState());
  if (url.pathname === "/api/health") {
    return safeJson(res, {
      ok: true,
      version: "0.9.0-dev.3",
      pid: process.pid,
      opencode: cache.opencodeConnected,
      events: cache.opencodeEventConnected,
      degraded: sources.summary().degraded,
    });
  }
  if (url.pathname === "/api/sources") {
    return safeJson(res, {
      summary: sources.summary(),
      items: sources.snapshot(),
      events: eventStream.snapshot(),
    });
  }
  if (url.pathname === "/api/debug") {
    return safeJson(res, {
      version: "0.9.0-dev.3",
      process: {
        pid: process.pid,
        uptimeSeconds: Math.round(process.uptime()),
      },
      opencode: openCodeClient.debugState(),
      events: eventStream.snapshot(),
      sources: {
        summary: sources.summary(),
        items: sources.snapshot(),
      },
      sessions: {
        ...sessionStore.debugState(),
        visible: cache.sessions.length,
        lastError: cache.sessionError,
      },
      providers: {
        contextLimits: modelLimits.size,
        source: sources.get("providers"),
      },
      quota: {
        available: Boolean(cache.quota),
        lastError: cache.quotaError,
      },
      stateUpdatedAt: cache.updatedAt || null,
    });
  }
  await serveStatic(req, res);
});

server.listen(PORT, HOST, () => {
  console.log(`OpenCodeMonitor v0.9.0-dev.3 listening on ${HOST}:${PORT} (client URL: ${config.dashboardUrl})`);
  console.log(`OpenCode binary: ${OPENCODE_BIN}`);
  console.log(`Quota export: ${QUOTA_EXPORT_PATH}`);
});

await refreshSystem();
await readCodeNomadState();

try {
  const info = await openCodeClient.health();
  cache.opencodeConnected = true;
  cache.opencodeError = null;
  sources.success("opencode", {
    baseUrl: openCodeClient.connection?.baseUrl || null,
    pid: Number(info?.pid) || openCodeClient.connection?.pid || null,
    version: info?.version || openCodeClient.connection?.version || null,
    lastPath: "/api/info",
  });
} catch (error) {
  cache.opencodeConnected = false;
  cache.opencodeError = `OpenCode startup: ${String(error?.message || error)}`;
  sources.failure("opencode", error);
  console.warn(cache.opencodeError);
}

await refreshModelLimits();
await refreshSessions({ details: true });
await refreshQuota();

void eventStream.start();

// System metrics are naturally sampled; session state is event-driven.
// Slow reconciliation protects against a dropped SSE event/restart without returning to 4s polling.
setInterval(refreshSystem, 1500).unref();
setInterval(readCodeNomadState, 5000).unref();
setInterval(() => refreshSessions({ details: true }), 60_000).unref();
setInterval(refreshQuota, 30_000).unref();
setInterval(refreshModelLimits, 300_000).unref();


let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`OpenCodeMonitor stopping (${signal})`);
  eventStream.stop();
  clearTimeout(refreshTimer);
  for (const res of clients) {
    try { res.end(); } catch {}
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3_000).unref();
}

process.once("SIGTERM", () => shutdown("SIGTERM"));
process.once("SIGINT", () => shutdown("SIGINT"));
