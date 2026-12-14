import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { isIP } from "node:net";
import { homedir } from "node:os";
import { join, delimiter } from "node:path";
import { parseEnv } from "node:util";

export const DEFAULT_PORT = 8765;
export const DEFAULT_ENV_FILE = fileURLToPath(new URL("../.env", import.meta.url));

export function readConfig({ env = process.env, envFile = env.OCM_ENV_FILE || DEFAULT_ENV_FILE } = {}) {
  let fileEnv = {};
  try {
    fileEnv = parseEnv(readFileSync(envFile, "utf8"));
  } catch (error) {
    // An explicitly selected file must exist. The default .env is optional.
    if (error.code !== "ENOENT" || env.OCM_ENV_FILE || envFile !== DEFAULT_ENV_FILE) throw error;
  }

  // Explicit process environment wins over the single local configuration file.
  const effective = { ...fileEnv, ...env };
  const host = effective.HOST || "127.0.0.1";
  const rawPort = effective.PORT ?? String(DEFAULT_PORT);
  if (!/^\d+$/.test(rawPort) || Number(rawPort) < 1 || Number(rawPort) > 65535) {
    throw new Error("PORT must be an integer between 1 and 65535");
  }
  if (!isIP(host) && !/^[a-zA-Z0-9._-]+$/.test(host)) {
    throw new Error("HOST must be an IP address or hostname (without a scheme or port)");
  }
  const port = Number(rawPort);
  const clientHost = host === "0.0.0.0" ? "127.0.0.1" : host === "::" ? "::1" : host;
  const urlHost = isIP(clientHost) === 6 ? `[${clientHost}]` : clientHost;
  const dashboardUrl = `http://${urlHost}:${port}`;
  const wallpaperUrl = effective.MOTO_WALLPAPER_URL || dashboardUrl + "/";
  const wallpaperLayer = effective.MOTO_WALLPAPER_LAYER || "bottom";
  if (!["bottom", "background"].includes(wallpaperLayer)) {
    throw new Error("MOTO_WALLPAPER_LAYER must be bottom or background");
  }
  const parsedUrl = new URL(wallpaperUrl);
  if (!["http:", "https:"].includes(parsedUrl.protocol) || parsedUrl.username || parsedUrl.password) {
    throw new Error("MOTO_WALLPAPER_URL must be an HTTP(S) URL without credentials");
  }

  // Keep daemon discovery consistent for manual runs, services and probes.
  const home = effective.HOME || homedir();
  effective.PATH = [...new Set([join(home, ".opencode/bin"), join(home, ".local/bin"), ...(effective.PATH || "/usr/local/bin:/usr/bin:/bin").split(delimiter)])].join(delimiter);
  Object.assign(effective, {
    HOST: host,
    PORT: String(port),
    OPENCODE_BIN: effective.OPENCODE_BIN || "opencode2",
    OPENCODE_USERNAME: effective.OPENCODE_USERNAME || "opencode",
    CODENOMAD_PORT: effective.CODENOMAD_PORT || "9898",
  });
  return { env: effective, host, port, dashboardUrl, wallpaperUrl, wallpaperLayer };
}
