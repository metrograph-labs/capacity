import { isRecord } from "@mark1russell7/optional/read";
import { canonicalJson } from "@mark1russell7/rigor-generators";
import { escapeRegExp } from "@mark1russell7/text";
import { START_LIMITS_FORMAT } from "./start-limits.ts";

/** This name is the repository of the start gate, as a workflow of an app names it. */
export const PIN_REPOSITORY = "metrograph-labs/capacity";

/** A pin file is one workflow file of an app, with its path and its text. */
export interface PinFile {
  readonly path: string;
  readonly text: string;
}

/** A pin is one place in a workflow of an app that names a commit of this repository. */
export interface Pin {
  readonly path: string;
  /** This number is the line of the pin, from 1. */
  readonly line: number;
  /** A pin of the kind `uses` calls a reusable workflow at the commit. A pin of the kind `input` gives the commit to that workflow. */
  readonly kind: "uses" | "input";
  readonly commit: string;
}

/** A limits text is the text of one limits file by its name, for example `alerts-tail-gate.limits.json`. */
export type LimitsTexts = Readonly<Record<string, string>>;

/** A pin move tells if the pins of an app move to a new commit, and the text of each workflow after the move. */
export interface PinMove {
  readonly from: string;
  readonly to: string;
  /** These names are the limits files of the app that differ between the two commits. With no name, the pins stay. */
  readonly changed: readonly string[];
  readonly pins: readonly Pin[];
  /** These files are the workflow files with a new text. The list is empty when the pins stay. */
  readonly files: readonly PinFile[];
}

/** This pattern accepts the full id of a commit. */
const COMMIT = /^[0-9a-f]{40}$/;

/** This pattern reads a line that calls a workflow of this repository at a commit. */
const USES = new RegExp(String.raw`^(\s*(?:-\s+)?uses:\s*["']?${escapeRegExp(PIN_REPOSITORY)}/\.github/workflows/[\w.-]+@)([0-9a-f]{40})\b`);

/** This pattern reads a line that gives a commit to the input `capacity` of such a workflow. */
const INPUT = /^(\s*capacity:\s*["']?)([0-9a-f]{40})\b/;

/** This function gives the pin of one line, or undefined for a line with no pin. */
const pinOf = (path: string, text: string, index: number): Pin | undefined => {
  const uses = USES.exec(text);
  if (uses !== null) return { path, line: index + 1, kind: "uses", commit: uses[2]! };
  const input = INPUT.exec(text);
  return input === null ? undefined : { path, line: index + 1, kind: "input", commit: input[2]! };
};

/** This function gives each pin of the workflow files of an app, in the order of the files and of their lines. */
export const pinsOf = (files: readonly PinFile[]): readonly Pin[] => files.flatMap(({ path, text }) => text.split("\n").flatMap((line, index) => pinOf(path, line, index) ?? []));

/**
 * This function gives the one commit of the pins of an app. It throws an `Error` for no pin, and for pins at two commits.
 * The code of the workflow and its input `capacity` are one build, thus two commits are a fault of the app.
 */
export const pinnedCommitOf = (files: readonly PinFile[]): string => {
  const commits = [...new Set(pinsOf(files).map((pin) => pin.commit))];
  if (commits.length === 0) throw new Error(`The workflow files have no pin of ${PIN_REPOSITORY}: ${files.map((file) => file.path).join(", ")}.`);
  if (commits.length > 1) throw new Error(`The pins of ${PIN_REPOSITORY} name ${commits.length} commits: ${commits.join(", ")}. One start gate needs one commit.`);
  return commits[0]!;
};

/** This function gives the value of a limits file of an app, or undefined for a file of another format or of another app. */
const limitsOf = (name: string, text: string, app: string): unknown => {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (cause) {
    throw new Error(`The limits file ${name} is not JSON.`, { cause });
  }
  return isRecord(value) && value["format"] === START_LIMITS_FORMAT && value["app"] === app ? value : undefined;
};

/**
 * This function gives the names of the start limits files of an app that differ between two commits, in the order of the names.
 *
 * A change of only the layout of a file is no difference. A file that went away is a difference, because its gate then has
 * no limits. A new file is no difference, because no workflow of the app names it yet.
 */
export const changedLimits = (earlier: LimitsTexts, now: LimitsTexts, app: string): readonly string[] =>
  Object.keys(earlier)
    .sort()
    .filter((name) => {
      const before = limitsOf(name, earlier[name]!, app);
      if (before === undefined) return false;
      const after = Object.hasOwn(now, name) ? limitsOf(name, now[name]!, app) : undefined;
      return after === undefined || canonicalJson(before) !== canonicalJson(after);
    });

/**
 * This function gives the move of the pins of an app to the commit `to`. The pins move only when a limits file of the app
 * differs between the two commits. Thus a merge that changes no limits opens no pull request in the app.
 *
 * It throws an `Error` for a commit that is not 40 hexadecimal digits, and for each problem of `pinnedCommitOf`.
 */
export const pinMoveOf = (files: readonly PinFile[], options: { readonly to: string; readonly app: string; readonly earlier: LimitsTexts; readonly now: LimitsTexts }): PinMove => {
  const { to, app, earlier, now } = options;
  if (!COMMIT.test(to)) throw new Error(`The commit is not 40 hexadecimal digits: ${to}.`);
  const from = pinnedCommitOf(files);
  const pins = pinsOf(files);
  const changed = from === to ? [] : changedLimits(earlier, now, app);
  if (changed.length === 0) return { from, to, changed, pins, files: [] };
  const moved = files
    .filter((file) => pins.some((pin) => pin.path === file.path))
    .map(({ path, text }) => ({
      path,
      text: text
        .split("\n")
        .map((line) => [USES, INPUT].reduce((moving, pin) => moving.replace(pin, (_match, before: string) => before + to), line))
        .join("\n"),
    }));
  return { from, to, changed, pins, files: moved };
};

/** This function gives the text of the pull request of a move, in Markdown: the two commits and the limits files that changed. */
export const pinMoveSummaryOf = (move: PinMove): string => {
  const { from, to, changed, pins } = move;
  if (changed.length === 0) return `The limits at \`${from.slice(0, 7)}\` and \`${to.slice(0, 7)}\` are the same. Thus the pins stay.\n`;
  return [
    `This change moves ${pins.length} pins of the start gate from \`${from.slice(0, 7)}\` to \`${to.slice(0, 7)}\` of https://github.com/${PIN_REPOSITORY}.`,
    "",
    "These limits files changed between the two commits:",
    "",
    ...changed.map((name) => `- [\`${name}\`](https://github.com/${PIN_REPOSITORY}/blob/${to}/packages/capacity/limits/${name})`),
    "",
    `The full difference is https://github.com/${PIN_REPOSITORY}/compare/${from}...${to}.`,
    "",
  ].join("\n");
};
