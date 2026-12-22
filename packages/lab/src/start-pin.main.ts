/**
 * The command of the pins of the start gate in an app. It moves them when the start limits of the app change.
 *
 * ```text
 * node src/start-pin.main.ts commit <workflow file> [<workflow file>]
 * node src/start-pin.main.ts move --app <URL> --to <commit> --earlier <folder> --limits <folder> [--body <file>] <workflow file> [<workflow file>]
 * ```
 *
 * - `commit` writes the commit of the pins of the workflow files (`pinnedCommitOf`) to the standard output.
 * - `move` compares the limits files of the folder `--earlier`, at the pinned commit, with those of the folder `--limits`, at
 *   the commit `--to`. When a file of the app differs, it writes the new commit into each workflow file (`pinMoveOf`).
 * - `move` writes `changed=<JSON list of the limits files>` into `GITHUB_OUTPUT`, and its summary into `GITHUB_STEP_SUMMARY`.
 *   It writes the text of the pull request into the file `--body`.
 * - A problem gives the exit code 1 and writes no workflow file.
 */
import { appendFileSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { errorMessage } from "@mark1russell7/text";
import { pinMoveOf, pinMoveSummaryOf, pinnedCommitOf, type LimitsTexts, type PinFile } from "./start-pin.ts";

const USAGE = [
  "node src/start-pin.main.ts commit <workflow file> [<workflow file>]",
  "node src/start-pin.main.ts move --app <URL> --to <commit> --earlier <folder> --limits <folder> [--body <file>] <workflow file> [<workflow file>]",
].join("\n");

const filesOf = (paths: readonly string[]): readonly PinFile[] => {
  if (paths.length === 0) throw new Error(`The command needs one workflow file or more.\n${USAGE}`);
  return paths.map((path) => ({ path, text: readFileSync(path, "utf8") }));
};

const textsOf = (folder: string): LimitsTexts =>
  Object.fromEntries(
    readdirSync(folder)
      .filter((name) => name.endsWith(".limits.json"))
      .map((name) => [name, readFileSync(join(folder, name), "utf8")]),
  );

const move = (args: readonly string[]): void => {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: { app: { type: "string" }, to: { type: "string" }, earlier: { type: "string" }, limits: { type: "string" }, body: { type: "string" } },
  });
  const { app, to, earlier, limits, body } = values;
  if (app === undefined || to === undefined || earlier === undefined || limits === undefined) throw new Error(`The command move needs --app, --to, --earlier and --limits.\n${USAGE}`);
  const result = pinMoveOf(filesOf(positionals), { app, to, earlier: textsOf(earlier), now: textsOf(limits) });
  for (const file of result.files) writeFileSync(file.path, file.text);
  const summary = pinMoveSummaryOf(result);
  if (body !== undefined) writeFileSync(body, summary);
  process.stdout.write(summary);
  const { GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: page } = process.env;
  if (output) appendFileSync(output, `changed=${JSON.stringify(result.changed)}\n`);
  if (page) appendFileSync(page, summary);
};

const main = (): void => {
  const [command, ...rest] = process.argv.slice(2);
  if (command === "commit") return void process.stdout.write(`${pinnedCommitOf(filesOf(rest))}\n`);
  if (command === "move") return move(rest);
  throw new Error(`The command "${command ?? ""}" is not commit or move.\n${USAGE}`);
};

try {
  main();
} catch (error: unknown) {
  process.stderr.write(`${errorMessage(error)}\n`);
  process.exitCode = 1;
}
