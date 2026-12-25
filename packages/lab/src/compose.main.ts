/**
 * The command of the compositions of the apps (`APP_COMPOSITIONS`). It writes them again from the laws of the package `capacity`.
 *
 * ```text
 * node src/compose.main.ts [--laws <folder>] [--out <folder>]
 * ```
 *
 * - It reads each law of the folder `--laws`, and it writes each composition into `<out>/<id>.composition.json` (`composedOf`).
 *   The defaults are the folders `laws` and `compositions` of the package `capacity`.
 * - An app with no CPU model that has a law of each part gets no file. The command tells it, because its Lab runs are not done.
 * - Start it after new laws are in the catalog, before `start-line.main.ts line`, `policy` and `reach`.
 * - A problem, or no composition of any app, gives the exit code 1 and writes no file.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { errorMessage } from "@mark1russell7/text";
import { APP_COMPOSITIONS, composedOf } from "./compose.ts";
import { COMPOSITION_SUFFIX, readLaws } from "./jobs.ts";

/** This folder is the folder of the package `capacity`. */
const CAPACITY = fileURLToPath(new URL("../../capacity/", import.meta.url));

const main = (): void => {
  const { values } = parseArgs({ options: { laws: { type: "string", default: join(CAPACITY, "laws") }, out: { type: "string", default: join(CAPACITY, "compositions") } } });
  const laws = readLaws(values.laws);
  const apps = APP_COMPOSITIONS.map((spec) => ({ subject: spec.subject, compositions: composedOf(spec, laws) }));
  const compositions = apps.flatMap((app) => app.compositions);
  if (compositions.length === 0) throw new Error(`The folder ${values.laws} has no CPU model with a law of each part.`);
  for (const app of apps) if (app.compositions.length === 0) process.stdout.write(`${app.subject}: no CPU model with a law of each part\n`);
  for (const composition of compositions) {
    const file = join(values.out, `${composition.id}${COMPOSITION_SUFFIX}`);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify(composition, null, 2)}\n`);
    process.stdout.write(`${composition.id}: ${composition.terms.length} terms\n`);
  }
};

try {
  main();
} catch (error: unknown) {
  process.stderr.write(`${errorMessage(error)}\n`);
  process.exitCode = 1;
}
