// The Windows scripts run under Windows PowerShell 5.1, which reads a file with no
// byte order mark as the PC's legacy code page: any non-ASCII character can break a
// script there. They must also keep CRLF line endings (see .gitattributes). We can't
// run them here, so this checks what Windows will read.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const folder = new URL("./", import.meta.url);
const files = readdirSync(folder).filter((name) => !name.endsWith(".test.ts"));

describe("scripts/windows files", () => {
  it.each(files)("%s is ASCII only", (name) => {
    const bytes = readFileSync(new URL(name, folder));
    const offending = [...bytes.entries()].filter(([, byte]) => byte > 0x7e || (byte < 0x20 && byte !== 0x0a && byte !== 0x0d && byte !== 0x09));
    expect(offending.map(([at]) => at)).toEqual([]);
  });

  it.each(files.filter((name) => /\.(ps1|cmd)$/.test(name)))("%s has CRLF line endings", (name) => {
    const text = readFileSync(new URL(name, folder), "latin1");
    expect(text.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
  });
});
