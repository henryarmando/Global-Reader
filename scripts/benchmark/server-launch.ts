// How the benchmark starts the server (node arguments, run from the repository root).
export type ServerMode = "bundle" | "tsx";

export interface ServerLaunch {
  args: string[];
  /** Says in the table's environment notes how the server ran. */
  description: string;
}

export function serverLaunch(mode: ServerMode): ServerLaunch {
  return mode === "tsx"
    ? { args: ["--import", "tsx", "packages/server/src/main.ts"], description: "Real server (`packages/server/src/main.ts` via tsx)" }
    : {
        args: ["--enable-source-maps", "packages/server/dist/main.mjs"],
        description: "Real server (prebuilt bundle `packages/server/dist/main.mjs`, as `npm start`)",
      };
}
