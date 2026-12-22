// This module writes each file of the repository that the process loads or reads into the file TRACE_OUT, when the process ends.
// It is the option `--import` of a child of plan-inputs.test.ts.
import fs from "node:fs";
import { registerHooks, syncBuiltinESMExports } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const seen = new Set();
const add = (path) => {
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
fs.readFileSync = (path, ...rest) => {
  add(path);
  return readFileSync(path, ...rest);
};
syncBuiltinESMExports();
process.on("exit", () => writeFileSync(process.env.TRACE_OUT, JSON.stringify([...seen])));
