// This module writes each file of the repository that the process loads or reads into the file TRACE_OUT, when the process ends.
// It is the option `--import` of a child of plan-inputs.test.ts.
import fs from "node:fs";
import { registerHooks, syncBuiltinESMExports } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const seen = new Set<string>();
const add = (path: unknown): void => {
  if (path instanceof URL) seen.add(fileURLToPath(path));
  else if (typeof path === "string") seen.add(resolve(path));
};
registerHooks({
  load: (url, context, next) => {
    if (url.startsWith("file:")) add(new URL(url));
    return next(url, context);
  },
});
const { readFileSync, writeFileSync } = fs;
const traced = (...args: Parameters<typeof readFileSync>): ReturnType<typeof readFileSync> => {
  add(args[0]);
  return readFileSync(...args);
};
Object.assign(fs, { readFileSync: traced });
syncBuiltinESMExports();
process.on("exit", () => writeFileSync(process.env["TRACE_OUT"] as string, JSON.stringify([...seen])));
