import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, "..");
export const TAURI_DIR = path.join(REPO_ROOT, "src-tauri");
export const MANIFEST_PATH = path.join(TAURI_DIR, "Cargo.toml");

export function getTargetDir() {
  const envTargetDir = process.env.CARGO_TARGET_DIR?.trim();
  if (envTargetDir) {
    return path.resolve(REPO_ROOT, envTargetDir);
  }
  return path.join(TAURI_DIR, "target");
}

/**
 * Parse `[package]` name and version from `src-tauri/Cargo.toml`.
 */
export function readRustPackageMeta(manifestPath = MANIFEST_PATH) {
  const content = fs.readFileSync(manifestPath, "utf8");
  let inPackageSection = false;
  let name = "";
  let version = "";

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.startsWith("[")) {
      inPackageSection = line === "[package]";
      continue;
    }
    if (!inPackageSection) continue;

    if (!name) {
      const m = line.match(/^name\s*=\s*"([^"]+)"/);
      if (m) name = m[1];
    }
    if (!version) {
      const m = line.match(/^version\s*=\s*"([^"]+)"/);
      if (m) version = m[1];
    }
    if (name && version) break;
  }

  if (!name || !version) {
    throw new Error(`无法从 ${manifestPath} 解析 [package] name/version`);
  }
  return { name, version };
}

/**
 * Expand Tauri's pseudo-target `universal-apple-darwin` into Cargo's real target triples.
 */
export function expandCargoTargets(tauriTarget) {
  if (!tauriTarget) return [null];
  if (tauriTarget === "universal-apple-darwin") {
    return ["aarch64-apple-darwin", "x86_64-apple-darwin"];
  }
  return [tauriTarget];
}

function runCargoClean(cleanArgs) {
  const res = spawnSync("cargo", ["clean", "--manifest-path", MANIFEST_PATH, ...cleanArgs], {
    cwd: REPO_ROOT,
    stdio: "inherit",
  });
  return res;
}

function formatRelative(targetPath) {
  return path.relative(REPO_ROOT, targetPath) || targetPath;
}

/**
 * Remove stale `bundle/` directory for a given Tauri target & profile so each build
 * keeps only the latest installers instead of accumulating older versions.
 */
export function removeBundleDir(targetDir, profileDirName, tauriTarget = null) {
  const bundleDir = tauriTarget
    ? path.join(targetDir, tauriTarget, profileDirName, "bundle")
    : path.join(targetDir, profileDirName, "bundle");

  if (fs.existsSync(bundleDir)) {
    fs.rmSync(bundleDir, { recursive: true, force: true });
    console.log(`[tauri-cache] 已清空旧安装包目录: ${formatRelative(bundleDir)}`);
    return true;
  }
  return false;
}

/**
 * Find and remove all `bundle/` directories under `src-tauri/target/` (both default
 * host targets and cross-compilation target triples).
 */
export function removeAllBundleDirs(targetDir = getTargetDir()) {
  if (!fs.existsSync(targetDir)) return 0;

  let removed = 0;
  for (const profile of ["release", "debug"]) {
    if (removeBundleDir(targetDir, profile, null)) {
      removed += 1;
    }
  }

  for (const entry of fs.readdirSync(targetDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (entry.name === "release" || entry.name === "debug" || entry.name === "doc") continue;
    for (const profile of ["release", "debug"]) {
      if (removeBundleDir(targetDir, profile, entry.name)) {
        removed += 1;
      }
    }
  }

  return removed;
}

function getVersionStampPath(targetDir, profileDirName, cargoTarget = null) {
  const suffix = cargoTarget ? `-${cargoTarget}` : "";
  return path.join(targetDir, `.last-tauri-${profileDirName}${suffix}-version`);
}

function readStamp(stampPath) {
  try {
    return fs.readFileSync(stampPath, "utf8").trim() || null;
  } catch {
    return null;
  }
}

export function writeVersionStamps(stamps, version) {
  for (const { targetDir, stampPath } of stamps) {
    if (!fs.existsSync(targetDir)) continue;
    try {
      fs.writeFileSync(stampPath, `${version}\n`, "utf8");
    } catch {
      // Ignore best-effort stamp write failures.
    }
  }
}

/**
 * Prune stale artifacts for this crate (keeping all third-party dependencies cached)
 * whenever the crate version changes, and clear old installer bundles before `tauri build`.
 */
export function prepareTauriBuildCache({
  subcommand,
  profileDirName,
  tauriTarget = null,
  noBundle = false,
}) {
  const targetDir = getTargetDir();
  const { name, version } = readRustPackageMeta();
  const cargoProfile = profileDirName === "release" ? "release" : "dev";

  if (subcommand === "build" && !noBundle) {
    removeBundleDir(targetDir, profileDirName, tauriTarget);
  }

  const cargoTargets = expandCargoTargets(tauriTarget);
  const stamps = [];

  for (const cargoTarget of cargoTargets) {
    const profileDir = cargoTarget
      ? path.join(targetDir, cargoTarget, profileDirName)
      : path.join(targetDir, profileDirName);
    const stampPath = getVersionStampPath(targetDir, profileDirName, cargoTarget);
    stamps.push({ targetDir, stampPath });

    if (!fs.existsSync(profileDir)) {
      continue;
    }

    const lastVersion = readStamp(stampPath);
    if (lastVersion !== version) {
      const label = cargoTarget ? `${profileDirName}/${cargoTarget}` : profileDirName;
      console.log(
        `[tauri-cache] 检测到版本变更 (${lastVersion ?? "首次记录"} → ${version})，清理 ${name} 旧缓存 (${label})，保留第三方依赖...`,
      );
      const cleanArgs = ["--profile", cargoProfile, "-p", name];
      if (cargoTarget) {
        cleanArgs.push("--target", cargoTarget);
      }
      const res = runCargoClean(cleanArgs);
      if (res.error) {
        console.warn(`[tauri-cache] 跳过自动清理 (${res.error.message})`);
      }
    }
  }

  // Record immediately if targetDir already exists (important for `tauri dev`,
  // which is normally terminated via Ctrl+C).
  writeVersionStamps(stamps, version);

  return { stamps, version };
}

/**
 * Manual cleanup command (`pnpm clean:rust` / `pnpm clean:rust:all`).
 */
export function runManualRustClean({ all = false } = {}) {
  const targetDir = getTargetDir();

  if (all) {
    console.log("[tauri-cache] 正在清空整个 src-tauri/target 目录...");
    const res = runCargoClean([]);
    if (res.error) {
      console.error(`[tauri-cache] 执行 cargo clean 失败: ${res.error.message}`);
      process.exit(1);
    }
    process.exit(res.status ?? 0);
  }

  const { name } = readRustPackageMeta();
  console.log(`[tauri-cache] 正在清理 ${name} 的所有历史编译产物与安装包（保留第三方依赖缓存）...`);

  const res = runCargoClean(["-p", name]);
  if (res.error) {
    console.error(`[tauri-cache] 执行 cargo clean 失败: ${res.error.message}`);
    process.exit(1);
  }
  if ((res.status ?? 0) !== 0) {
    process.exit(res.status ?? 1);
  }

  // Also clean per-target-triple artifacts (e.g. aarch64-apple-darwin, x86_64-apple-darwin)
  // if cross-compilation targets exist under src-tauri/target/.
  if (fs.existsSync(targetDir)) {
    for (const entry of fs.readdirSync(targetDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (
        entry.name === "release" ||
        entry.name === "debug" ||
        entry.name === "doc" ||
        entry.name === "universal-apple-darwin"
      ) {
        continue;
      }
      const tripleDir = path.join(targetDir, entry.name);
      if (
        fs.existsSync(path.join(tripleDir, "release")) ||
        fs.existsSync(path.join(tripleDir, "debug"))
      ) {
        runCargoClean(["--target", entry.name, "-p", name]);
      }
    }
  }

  removeAllBundleDirs(targetDir);

  if (fs.existsSync(targetDir)) {
    for (const entry of fs.readdirSync(targetDir)) {
      if (entry.startsWith(".last-tauri-") && entry.endsWith("-version")) {
        fs.rmSync(path.join(targetDir, entry), { force: true });
      }
    }
  }

  console.log("[tauri-cache] 清理完成（第三方依赖缓存已保留，下次编译仅需数秒）。");
}

// Allow direct CLI invocation: `node scripts/tauri-cache.mjs [--all]`
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const all = process.argv.includes("--all");
  runManualRustClean({ all });
}
