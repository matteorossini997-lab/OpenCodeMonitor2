import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { lstat, readFile, readdir } from "node:fs/promises";
import path from "node:path";

const execFileAsync = promisify(execFile);

export function unwrapData(value) {
  if (value && typeof value === "object" && "data" in value) return value.data;
  return value;
}

export function normalizeLoopbackUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== "http:") return null;

    const host = url.hostname.toLowerCase();
    if (
      host !== "127.0.0.1" &&
      host !== "localhost" &&
      host !== "::1" &&
      host !== "[::1]"
    ) {
      return null;
    }

    return url.toString().replace(/\/+$/, "");
  } catch {
    return null;
  }
}

export function validateInfo(value) {
  const info = unwrapData(value);
  const pid = Number(info?.pid);
  const version = String(info?.version || "");
  const urls = Array.isArray(info?.urls) ? info.urls : [];
  const loopbackUrls = urls.map(normalizeLoopbackUrl).filter(Boolean);

  if (!Number.isInteger(pid) || pid <= 0) {
    throw new Error("OpenCode /api/info did not report a valid PID");
  }
  if (!version) {
    throw new Error("OpenCode /api/info did not report a version");
  }
  if (loopbackUrls.length === 0) {
    throw new Error("OpenCode /api/info did not report a loopback HTTP URL");
  }

  return { info, pid, version, loopbackUrls };
}

export class OpenCodeClient {
  constructor({
    binary = "opencode2",
    username = "opencode",
    env = process.env,
    logger = console,
    cliTimeoutMs = 12_000,
    requestTimeoutMs = 10_000,
  } = {}) {
    this.binary = binary;
    this.username = username;
    this.env = env;
    this.logger = logger;
    this.cliTimeoutMs = cliTimeoutMs;
    this.requestTimeoutMs = requestTimeoutMs;

    this.connection = null;
    this.lastError = null;
    this.lastDiscoveryAt = 0;
    this.lastSuccessAt = 0;
    this.lastHealthAt = 0;
    this.resetReason = null;
  }

  get connected() {
    return Boolean(this.connection && this.lastSuccessAt);
  }

  async cli(...args) {
    return execFileAsync(this.binary, args, {
      encoding: "utf8",
      timeout: this.cliTimeoutMs,
      maxBuffer: 4 * 1024 * 1024,
      env: this.env,
    });
  }

  reset(reason = null) {
    this.connection = null;
    this.lastSuccessAt = 0;
    this.resetReason = reason ? String(reason) : null;
  }

  async #readInfoFromCli() {
    const { stdout } = await this.cli("api", "get", "/api/info");

    let parsed;
    try {
      parsed = JSON.parse(stdout.trim());
    } catch {
      throw new Error("OpenCode /api/info returned invalid JSON");
    }

    return validateInfo(parsed);
  }

  async #stateDirectory() {
    const { stdout } = await this.cli("debug", "paths");
    const stateLine = stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => /^state\s+/i.test(line));

    if (!stateLine) {
      throw new Error("OpenCode debug paths did not report state directory");
    }

    const stateDir = stateLine.replace(/^state\s+/i, "").trim();
    if (!path.isAbsolute(stateDir)) {
      throw new Error(`Invalid OpenCode state directory: ${stateDir}`);
    }
    return stateDir;
  }

  async #serviceRegistration({ pid, version, loopbackUrls }) {
    const stateDir = await this.#stateDirectory();
    const names = await readdir(stateDir);
    let found = null;

    for (const name of names.slice(0, 512)) {
      if (!name.startsWith("service") || !name.endsWith(".json")) continue;

      const file = path.join(stateDir, name);
      try {
        const fileStat = await lstat(file);

        // lstat deliberately rejects symlinks.
        if (!fileStat.isFile() || fileStat.size > 64 * 1024) continue;
        if ((fileStat.mode & 0o077) !== 0) continue;

        if (
          typeof process.getuid === "function" &&
          Number.isInteger(fileStat.uid) &&
          fileStat.uid !== process.getuid()
        ) {
          continue;
        }

        const registration = JSON.parse(await readFile(file, "utf8"));
        if (Number(registration?.pid) !== pid) continue;
        if (String(registration?.version || "") !== version) continue;

        const password = registration?.password;
        const registrationUrl = normalizeLoopbackUrl(registration?.url);

        if (typeof password !== "string" || password.length === 0) continue;
        if (!registrationUrl || !loopbackUrls.includes(registrationUrl)) continue;

        const candidate = { baseUrl: registrationUrl, password };
        if (
          found &&
          (found.baseUrl !== candidate.baseUrl || found.password !== candidate.password)
        ) {
          throw new Error("Conflicting OpenCode service registrations");
        }

        found = candidate;
      } catch (error) {
        if (String(error?.message || error).includes("Conflicting OpenCode")) {
          throw error;
        }
      }
    }

    if (!found) {
      throw new Error(
        `OpenCode registration not found for PID ${pid}, version ${version}`,
      );
    }

    return found;
  }

  async discover({ force = false } = {}) {
    if (this.connection && !force) return this.connection;

    try {
      const { info, pid, version, loopbackUrls } = await this.#readInfoFromCli();
      const registration = await this.#serviceRegistration({
        pid,
        version,
        loopbackUrls,
      });

      const authorization = `Basic ${Buffer.from(
        `${this.username}:${registration.password}`,
      ).toString("base64")}`;

      this.connection = {
        baseUrl: registration.baseUrl,
        authorization,
        info,
        pid,
        version,
      };
      this.lastDiscoveryAt = Date.now();
      this.lastError = null;
      this.resetReason = null;

      this.logger?.log?.(
        `OpenCode discovered: ${registration.baseUrl} (pid=${pid}, version=${version})`,
      );

      return this.connection;
    } catch (error) {
      this.lastError = String(error?.message || error);
      this.reset(this.lastError);
      throw error;
    }
  }

  async request(apiPath, options = {}) {
    const conn = await this.discover();
    const headers = new Headers(options.headers || {});
    headers.set("Authorization", conn.authorization);
    headers.set("Accept", options.accept || "application/json");

    const controller = new AbortController();
    const timeoutMs = options.timeout ?? this.requestTimeoutMs;
    const timer = Number.isFinite(timeoutMs) && timeoutMs > 0
      ? setTimeout(() => controller.abort(), timeoutMs)
      : null;

    try {
      const response = await fetch(new URL(apiPath, conn.baseUrl), {
        method: options.method || "GET",
        headers,
        body: options.body,
        signal: options.signal || controller.signal,
      });

      if (response.status === 401 || response.status === 403) {
        this.reset(`authentication failed (${response.status})`);
        throw new Error(`OpenCode authentication failed (${response.status})`);
      }

      if (!response.ok) {
        throw new Error(`OpenCode ${apiPath}: HTTP ${response.status}`);
      }

      this.lastSuccessAt = Date.now();
      this.lastError = null;
      return response;
    } catch (error) {
      this.lastError = String(error?.message || error);

      // Authentication resets above. Connection-level failures should also
      // force rediscovery, while ordinary HTTP failures (404/500) should not.
      if (
        error?.name === "TypeError" ||
        error?.name === "AbortError" ||
        /ECONNREFUSED|ECONNRESET|fetch failed/i.test(this.lastError)
      ) {
        this.reset(this.lastError);
      }

      throw error;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async json(apiPath, options = {}) {
    const response = await this.request(apiPath, options);
    return response.json();
  }

  async health() {
    const response = await this.request("/api/info", {
      accept: "application/json",
      timeout: 5_000,
    });

    const contentType = response.headers.get("content-type") || "";
    if (!contentType.includes("application/json")) {
      throw new Error(
        `OpenCode /api/info returned non-JSON content: ${contentType}`,
      );
    }

    const validated = validateInfo(await response.json());
    const conn = this.connection;

    if (
      conn &&
      (validated.pid !== conn.pid || validated.version !== conn.version)
    ) {
      this.reset("daemon identity changed");
      return this.health();
    }

    this.lastHealthAt = Date.now();
    return validated.info;
  }

  debugState() {
    return {
      connected: this.connected,
      binary: this.binary,
      baseUrl: this.connection?.baseUrl || null,
      pid: this.connection?.pid || null,
      version: this.connection?.version || null,
      lastDiscoveryAt: this.lastDiscoveryAt || null,
      lastSuccessAt: this.lastSuccessAt || null,
      lastHealthAt: this.lastHealthAt || null,
      lastError: this.lastError,
      resetReason: this.resetReason,
    };
  }
}
