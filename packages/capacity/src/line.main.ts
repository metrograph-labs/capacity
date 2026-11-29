/**
 * The command of the line files.
 *
 * ```text
 * node src/line.main.ts write <file> [<file>]
 * ```
 *
 * - `write` reads the spec of each line file, and it writes the file again with the line of the spec (`lineFileOf`).
 *   The laws come from the law files of the package, and the headroom comes from its limit sets.
 * - A problem throws before the command writes a file. Node then gives the exit code 1.
 */
import { writeFileSync } from "node:fs";
import { expectedLineFile, readLineCatalog } from "./line-files.ts";

const USAGE = "node src/line.main.ts write <file> [<file>]";

const main = (): void => {
  const [command, ...files] = process.argv.slice(2);
  if (command !== "write" || files.length === 0) throw new Error(`The command needs write and one file or more.\n${USAGE}`);
  const catalog = readLineCatalog();
  const lines = files.map((file) => ({ file, line: expectedLineFile(file, catalog).expected }));
  for (const { file, line } of lines) {
    writeFileSync(file, `${JSON.stringify(line, null, 2)}\n`);
    process.stdout.write(`${file}: ${line.line.points.length} points\n`);
  }
};

main();
