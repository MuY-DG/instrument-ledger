import { createRequire } from "node:module";
import { prepareTauriBuildCache, writeVersionStamps } from "./tauri-cache.mjs";

const require = createRequire(import.meta.url);
const cli = require("@tauri-apps/cli");

const args = process.argv.slice(2);

function parseTauriInvocation(argv) {
  const wantsHelpOrVersion = argv.some(
    (arg) => arg === "-h" || arg === "--help" || arg === "-V" || arg === "--version",
  );
  if (wantsHelpOrVersion) {
    return null;
  }

  // First non-flag token is the Tauri CLI subcommand (`dev`, `build`, `icon`, etc.).
  const subcommand = argv.find((arg) => !arg.startsWith("-")) ?? null;
  if (subcommand !== "dev" && subcommand !== "build") {
    return null;
  }

  // Ignore flags passed after `--` (forwarded to Cargo).
  const doubleDashIdx = argv.indexOf("--");
  const tauriArgs = doubleDashIdx === -1 ? argv : argv.slice(0, doubleDashIdx);

  let tauriTarget = null;
  for (let i = 0; i < tauriArgs.length; i += 1) {
    const arg = tauriArgs[i];
    if (arg === "-t" || arg === "--target") {
      tauriTarget = tauriArgs[i + 1] ?? null;
      i += 1;
    } else if (arg.startsWith("--target=")) {
      tauriTarget = arg.slice("--target=".length) || null;
    }
  }

  const hasDebug = tauriArgs.includes("-d") || tauriArgs.includes("--debug");
  const hasRelease = tauriArgs.includes("-r") || tauriArgs.includes("--release");
  const noBundle = tauriArgs.includes("--no-bundle");

  const profileDirName =
    subcommand === "build"
      ? hasDebug
        ? "debug"
        : "release"
      : hasRelease
        ? "release"
        : "debug";

  return {
    subcommand,
    profileDirName,
    tauriTarget,
    noBundle,
  };
}

let stampInfo = null;
if (process.env.TAURI_SKIP_AUTO_CLEAN !== "1") {
  const invocation = parseTauriInvocation(args);
  if (invocation) {
    try {
      stampInfo = prepareTauriBuildCache(invocation);
    } catch (err) {
      console.warn(`[tauri-cache] 预处理跳过: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

cli
  .run(args, "pnpm tauri")
  .then(() => {
    if (stampInfo) {
      writeVersionStamps(stampInfo.stamps, stampInfo.version);
    }
  })
  .catch((err) => {
    cli.logError(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
