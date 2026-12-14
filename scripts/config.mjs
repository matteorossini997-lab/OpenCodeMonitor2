#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { readConfig } from "../lib/config.mjs";

try {
  const config = readConfig();
  const [command, ...args] = process.argv.slice(2);
  switch (command) {
    case "url":
      console.log(config.dashboardUrl);
      break;
    case "wallpaper-url":
      console.log(config.wallpaperUrl);
      break;
    case "wallpaper-layer":
      console.log(config.wallpaperLayer);
      break;
    case "client-json":
      // Deliberately expose only the values needed by the diagnostic scripts.
      console.log(JSON.stringify({ dashboardUrl: config.dashboardUrl, opencodeBin: config.env.OPENCODE_BIN }));
      break;
    case "opencode": {
      const result = spawnSync(config.env.OPENCODE_BIN, args, { env: config.env, stdio: "inherit" });
      if (result.error) throw result.error;
      process.exitCode = result.status ?? 1;
      break;
    }
    default:
      console.error("Usage: node scripts/config.mjs url|wallpaper-url|wallpaper-layer|client-json|opencode [args...]");
      process.exitCode = 2;
  }
} catch (error) {
  console.error(`Configuration error: ${error.message}`);
  process.exitCode = 1;
}
