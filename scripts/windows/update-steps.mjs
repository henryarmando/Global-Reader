// Decides what the Windows start shortcut must do after moving to a newer version:
// reinstall packages (npm ci) only when the lockfile changed, and rebuild (npm run
// build) only when something that goes into the build changed. Most updates touch
// neither, so the next start stays quick.
//
// Get-UpdateSteps in common.ps1 (called by Install-FetchedUpdate when the start shortcut
// moves to a newer version) pipes
// `git diff --name-only <old> <new>` into this script, which prints
// "install" and/or "build", one per line. Kept in plain JavaScript so Node runs it
// with nothing to compile, and ASCII-only like the PowerShell scripts beside it.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Root files that go into the build besides the packages' own folders. */
const BUILD_ROOT_FILES = ["package.json", "package-lock.json", "tsconfig.json", "tsconfig.base.json"];

/**
 * The steps an update needs, given the repository paths it changed.
 * @param {readonly string[]} changedFiles paths as `git diff --name-only` prints them
 * @returns {{ install: boolean, build: boolean }}
 */
export function updateSteps(changedFiles) {
  const paths = changedFiles.map(unquote);
  const install = paths.includes("package-lock.json");
  const build = install || paths.some(goesIntoBuild);
  return { install, build };
}

/** Everything under packages/ except each package's tests, and the root build settings. */
function goesIntoBuild(path) {
  if (BUILD_ROOT_FILES.includes(path)) return true;
  const parts = path.split("/");
  return parts[0] === "packages" && parts.length > 2 && parts[2] !== "test";
}

/** git wraps a path in double quotes when it holds unusual characters. */
function unquote(path) {
  const trimmed = path.trim();
  return trimmed.startsWith('"') && trimmed.endsWith('"') ? trimmed.slice(1, -1) : trimmed;
}

// Run by start.ps1: changed paths on standard input, the steps on standard output.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const changed = readFileSync(0, "utf8").split(/\r?\n/).filter((line) => line.trim() !== "");
  const { install, build } = updateSteps(changed);
  if (install) console.log("install");
  if (build) console.log("build");
}
