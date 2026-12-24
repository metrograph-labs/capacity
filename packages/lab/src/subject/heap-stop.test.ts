import { describe, expect, it } from "vitest";
import { PHASE_LINES, heapStopIn, heapStopOf, heapStopText, openLine, openedOf } from "./heap-stop.ts";

const MIB = 2 ** 20;

/** This text is the output of V8 of Node 24 at the heap limit, with the times of a real stop. */
const STOPPED = [
  "<--- Last few GCs --->",
  "",
  "[4242:0x3c5e0000]      150 ms: Scavenge 45.1 (47.0) -> 44.9 (48.0) MB, pooled: 0 MB, 0.50 / 0.00 ms  (average mu = 0.4, current mu = 0.3) allocation failure; ",
  "[4242:0x3c5e0000]      158 ms: Mark-Compact (reduce) 46.3 (48.1) -> 46.2 (48.1) MB, pooled: 0 MB, 5.12 / 0.00 ms  (average mu = 0.3, current mu = 0.1) last resort; ",
  "",
].join("\n");
const FATAL = "FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory\n";

describe("the heap stop of a child", () => {
  it("reads the used heap before the last garbage collection, less the half of its last decimal, from each stream", () => {
    const used = Math.floor(46.25 * MIB);
    expect(heapStopOf({ stdout: STOPPED, stderr: FATAL })).toEqual({ phase: "start", used });
    expect(heapStopOf({ stdout: "", stderr: STOPPED + FATAL })).toEqual({ phase: "start", used });
  });

  it("reads the phase from the last line of the program", () => {
    const lines = [PHASE_LINES.ready, PHASE_LINES.watch, PHASE_LINES.close];
    const phases = lines.map((_, index) => heapStopOf({ stdout: `${lines.slice(0, index + 1).join("\n")}\n${STOPPED}`, stderr: FATAL })?.phase);
    expect(phases).toEqual(["ready", "watch", "close"]);
  });

  it("gives no heap stop for an output with no garbage collection, thus no bound that nobody measured", () => {
    expect(heapStopOf({ stdout: `${PHASE_LINES.watch}\n`, stderr: FATAL })).toBeUndefined();
  });

  it("gives the start of the app of a child that was not ready, and no start for a child that was ready or did not start its app", () => {
    expect(openedOf(`a line of the app\n${openLine(1234.2)}\nmore\n`)).toBe(1235);
    for (const line of Object.values(PHASE_LINES)) expect(openedOf(`${openLine(1234.2)}\n${line}\n`)).toBeUndefined();
    expect(openedOf("a line of the app\n")).toBeUndefined();
  });

  it("reads its own text at the end of a reason, and nothing from another reason", () => {
    const stop = { phase: "watch", used: 48_496_640 } as const;
    expect(heapStopIn(`reached the heap limit of V8: ${FATAL.trim()} ${heapStopText(stop)}`)).toEqual(stop);
    expect(heapStopIn(`reached the heap limit of V8: ${FATAL.trim()}`)).toBeUndefined();
  });
});
