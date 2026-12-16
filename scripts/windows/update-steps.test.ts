// What the Windows start shortcut does with an update it fetched on an earlier start:
// reinstall packages only when the lockfile changed, rebuild only when something that
// goes into the build changed. The PowerShell scripts can't run here; this part can.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { updateSteps } from "./update-steps.mjs";

describe("updateSteps", () => {
  it("reinstalls and rebuilds when the lockfile changed", () => {
    expect(updateSteps(["package-lock.json"])).toEqual({ install: true, build: true });
  });

  it("rebuilds without reinstalling when only sources changed", () => {
    expect(updateSteps(["packages/app/src/TitlePage.tsx", "packages/domain/src/chapter-list.ts"])).toEqual({
      install: false,
      build: true,
    });
    expect(updateSteps(["packages/server/build.mjs"])).toEqual({ install: false, build: true });
    expect(updateSteps(["packages/app/public/icon.svg"])).toEqual({ install: false, build: true });
  });

  it("rebuilds when a package manifest or TypeScript setting changed", () => {
    for (const file of ["package.json", "packages/server/package.json", "tsconfig.base.json", "packages/app/tsconfig.json"]) {
      expect(updateSteps([file]), file).toEqual({ install: false, build: true });
    }
  });

  it("neither reinstalls nor rebuilds when only docs, tests or scripts changed", () => {
    expect(
      updateSteps([
        "README.md",
        "docs/adr/0008-example.md",
        "GLOSSARY.md",
        "e2e/reader.spec.ts",
        "packages/server/test/title.test.ts",
        "packages/domain/test/chapter-list.test.ts",
        "scripts/windows/start.ps1",
        ".github/workflows/ci.yml",
      ]),
    ).toEqual({ install: false, build: false });
  });

  it("does nothing for an update that changed no files", () => {
    expect(updateSteps([])).toEqual({ install: false, build: false });
  });

  it("reads paths git quotes because of unusual characters", () => {
    expect(updateSteps(['"packages/app/src/caf\\303\\251.ts"'])).toEqual({ install: false, build: true });
  });
});

describe("update-steps.mjs run by start.ps1", () => {
  it("prints the steps for the changed paths it is given, one per line", () => {
    const script = fileURLToPath(new URL("./update-steps.mjs", import.meta.url));
    const steps = (input: string) => execFileSync(process.execPath, [script], { input, encoding: "utf8" });
    expect(steps("README.md\r\npackage-lock.json\r\n")).toBe("install\nbuild\n");
    expect(steps("packages/server/src/main.ts\n")).toBe("build\n");
    expect(steps("README.md\n")).toBe("");
  });
});
