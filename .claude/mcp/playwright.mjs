// Starts Playwright MCP. In Claude cloud sessions it uses the preinstalled browser.
import { existsSync } from "node:fs";
import { spawn } from "node:child_process";
const cloud = "/opt/pw-browsers/chromium";
const args = ["-y", "@playwright/mcp@0.0.88", "--headless", "--isolated"];
if (existsSync(cloud)) args.push("--no-sandbox", "--executable-path", cloud);
spawn("npx", args, { stdio: "inherit", shell: process.platform === "win32" })
  .on("exit", (code) => process.exit(code ?? 1));
