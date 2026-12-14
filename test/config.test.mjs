import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync, mkdirSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { DEFAULT_PORT, readConfig } from "../lib/config.mjs";

function fixture(t, content) {
  const dir = mkdtempSync(join(tmpdir(), "ocm-config-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, ".env");
  writeFileSync(file, content);
  return file;
}

test("all clients resolve the backend port from the same env file", t => {
  const envFile = fixture(t, 'PORT=18765\nHOST=0.0.0.0\nOPENCODE_BIN="/opt/opencode cli"\nCODENOMAD_PORT=1234\n');
  const config = readConfig({ env: {}, envFile });
  assert.equal(config.port, 18765);
  assert.equal(config.host, "0.0.0.0");
  assert.equal(config.dashboardUrl, "http://127.0.0.1:18765");
  assert.equal(config.wallpaperUrl, config.dashboardUrl + "/");
  assert.equal(config.env.OPENCODE_BIN, "/opt/opencode cli");
  assert.equal(config.env.CODENOMAD_PORT, "1234");
  const helper = fileURLToPath(new URL("../scripts/config.mjs", import.meta.url));
  const env = { OCM_ENV_FILE: envFile };
  for (const [command, expected] of [["url", config.dashboardUrl], ["wallpaper-url", config.wallpaperUrl]]) {
    const result = spawnSync(process.execPath, [helper, command], { env, encoding: "utf8", cwd: tmpdir() });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), expected);
  }
  const result = spawnSync(process.execPath, [helper, "client-json"], { env, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { dashboardUrl: config.dashboardUrl, opencodeBin: "/opt/opencode cli" });
});

test("environment overrides the file, with a single default port", t => {
  const envFile = fixture(t, "PORT=12345\n");
  assert.equal(readConfig({ env: { PORT: "23456" }, envFile }).port, 23456);
  assert.equal(readConfig({ env: {}, envFile: fixture(t, "") }).port, DEFAULT_PORT);
});

test("IPv6 bind addresses yield valid client URLs", t => {
  const envFile = fixture(t, "HOST=::\nPORT=19000\n");
  assert.equal(readConfig({ env: {}, envFile }).dashboardUrl, "http://[::1]:19000");
});

test("invalid port or missing explicit configuration fails", t => {
  const envFile = fixture(t, "");
  for (const PORT of ["0", "65536", "abc", "1.5", ""]) {
    assert.throws(() => readConfig({ env: { PORT }, envFile }), /PORT/);
  }
  assert.throws(() => readConfig({ env: { OCM_ENV_FILE: envFile + ".missing" } }), /ENOENT/);
});

test("explicit wallpaper URL and layer are optional overrides", t => {
  const envFile = fixture(t, "PORT=19000\nMOTO_WALLPAPER_URL=https://example.invalid/monitor/\nMOTO_WALLPAPER_LAYER=background\n");
  const config = readConfig({ env: {}, envFile });
  assert.equal(config.wallpaperUrl, "https://example.invalid/monitor/");
  assert.equal(config.wallpaperLayer, "background");
});

test("wallpaper and kiosk launchers follow a port change without reinstall", { skip: process.platform !== "linux" }, t => {
  const envFile = fixture(t, "PORT=18765\n");
  const home = dirname(envFile);
  const localBin = join(home, ".local/bin");
  const nativeDir = join(home, ".local/lib/opencodemonitor");
  mkdirSync(localBin, { recursive: true });
  mkdirSync(nativeDir, { recursive: true });
  const launcher = fileURLToPath(new URL("../wallpaper/launch.sh", import.meta.url));
  const kiosk = fileURLToPath(new URL("../autostart/launch-kiosk.sh", import.meta.url));
  const linked = join(localBin, "moto-dashboard-wallpaper");
  symlinkSync(launcher, linked);
  const mock = '#!/bin/sh\nprintf "%s\\n" "$@"\n';
  writeFileSync(join(nativeDir, "ocm-wallpaper"), mock, { mode: 0o755 });
  writeFileSync(join(localBin, "firefox"), mock, { mode: 0o755 });
  const env = { HOME: home, OCM_ENV_FILE: envFile, PATH: [localBin, dirname(process.execPath), "/usr/bin", "/bin"].join(":") };
  for (const port of [18765, 18766]) {
    writeFileSync(envFile, `PORT=${port}\n`);
    for (const [command, expected] of [[linked, ["--url", `http://127.0.0.1:${port}/`, "--layer", "bottom"]], [kiosk, ["--kiosk", `http://127.0.0.1:${port}/`]]]) {
      const result = spawnSync(command, [], { env, encoding: "utf8", cwd: tmpdir() });
      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(result.stdout.trim().split("\n"), expected);
    }
    const script = fileURLToPath(new URL("../scripts", import.meta.url));
    const python = spawnSync("python3", ["-c", "from config_env import read_config; print(read_config()['dashboardUrl'])"], { env: { ...env, PYTHONPATH: script, PYTHONDONTWRITEBYTECODE: "1" }, encoding: "utf8" });
    assert.equal(python.status, 0, python.stderr);
    assert.equal(python.stdout.trim(), `http://127.0.0.1:${port}`);
  }
});
