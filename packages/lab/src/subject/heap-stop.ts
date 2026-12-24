// The heap stop of a child of an app case: the phase of the child when V8 stopped it, and the used heap at the stop. A child
// that V8 stops prints no JSON line, thus its output is the only read of its heap. The program `app-start` prints a line at
// the start of each phase, and V8 prints its last garbage collections before it stops the process.
//
// The used heap at the stop is not the heap size limit. That limit also holds the space of the new objects, and V8 stops
// a process when its old objects fill their own part. For example, V8 with the limit 144 MiB stopped a process at 46 MiB.
//
// This module imports no module of Node. The program `app-start` imports it in the process of the app.

/**
 * A heap phase is a part of the life of a child. The phase `start` ends at the ready signal, and the phase `watch` is the watch.
 * The phase `ready` is the work of the program between the two, and the phase `close` is all the work after the watch.
 */
export type HeapPhase = "start" | "ready" | "watch" | "close";

/** A heap stop is the phase of a child when V8 stopped it. The field `used` is the used heap in bytes before the last garbage collection. */
export interface HeapStop {
  readonly phase: HeapPhase;
  readonly used: number;
}

/** The output of a child that `heapStopOf` reads. */
export interface ChildOutput {
  readonly stdout: string;
  readonly stderr: string;
}

/** These lines are the lines of the program `app-start` at the start of each phase after the first one. */
export const PHASE_LINES: Readonly<Record<Exclude<HeapPhase, "start">, string>> = {
  ready: "app-start: the start is at its end",
  watch: "app-start: the watch starts",
  close: "app-start: the close starts",
};

/** This expression finds a garbage collection in the output of V8, for example `150 ms: Mark-Compact (reduce) 46.3 (48.1) -> 46.2 (48.1) MB`. */
const COLLECTION = / ms: (?:Mark-Compact|Scavenge)[^\n]*? (\d+\.\d) \(\d+\.\d\) -> \d+\.\d \(\d+\.\d\) MB/g;

const MIB = 2 ** 20;

/** This function gives the last phase that a child started, from its `stdout`. An output with no line of a phase is in the phase `start`. */
const phaseOf = (stdout: string): HeapPhase => (["close", "watch", "ready"] as const).find((each) => stdout.includes(PHASE_LINES[each])) ?? "start";

/**
 * This function gives the heap stop of a child from its output, or undefined for an output with no garbage collection of V8.
 *
 * The used heap is the heap before the last garbage collection. V8 prints it with one decimal of a MiB. The function takes
 * the half of that decimal off, thus the used heap of the child was at the value or above it.
 */
export const heapStopOf = ({ stdout, stderr }: ChildOutput): HeapStop | undefined => {
  const last = [...`${stdout}\n${stderr}`.matchAll(COLLECTION)].at(-1);
  if (last === undefined) return undefined;
  return { phase: phaseOf(stdout), used: Math.floor((Number(last[1]) - 0.05) * MIB) };
};

const OPEN_LINE = /^app-start: the app starts at (\d+) ms$/m;

/**
 * This function gives the line that the program `app-start` prints immediately before the import of the app. The time is the time of the
 * process in milliseconds. It holds the copy of the store and the ballasts, and the time to ready starts at it.
 */
export const openLine = (ms: number): string => `app-start: the app starts at ${Math.ceil(ms)} ms`;

/** This function gives the time of `openLine` for a child that was not ready, or undefined. A child with no such line did not start its app. */
export const openedOf = (stdout: string): number | undefined => {
  const found = OPEN_LINE.exec(stdout);
  return found === null || phaseOf(stdout) !== "start" ? undefined : Number(found[1]);
};

const STOP_TEXT = /The heap stop was in the phase (start|ready|watch|close), at (\d+) B of used heap\.$/;

/** This function gives the text of a heap stop. A failure of `freshRun` keeps only the end of `stderr`, thus the lab puts this text there. */
export const heapStopText = ({ phase, used }: HeapStop): string => `The heap stop was in the phase ${phase}, at ${used} B of used heap.`;

/** This function gives the heap stop of a text that ends with `heapStopText`, or undefined. */
export const heapStopIn = (text: string): HeapStop | undefined => {
  const found = STOP_TEXT.exec(text);
  return found === null ? undefined : { phase: found[1] as HeapPhase, used: Number(found[2]) };
};
