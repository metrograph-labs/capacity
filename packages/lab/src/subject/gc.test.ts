import { afterEach, describe, expect, it, vi } from "vitest";
import { getHeapStatistics } from "node:v8";
import { gcSpanOf, observeGc, watchGc } from "./gc.ts";
import { allocate } from "./perform.ts";

afterEach(() => vi.restoreAllMocks());

/** This function waits until `done` is true, or fails after 5 s. */
const until = (done: () => boolean): Promise<void> => vi.waitFor(() => expect(done()).toBe(true), { timeout: 5_000, interval: 5 });

describe("the watch of the garbage collector", () => {
  it("gives the count, the time and the longest pause of a span, and 0 for a span with no pause", () => {
    expect(gcSpanOf([{ startTime: 1, duration: 2 }, { startTime: 5, duration: 4 }, { startTime: 12, duration: 1 }])).toEqual({ count: 3, total: 7, max: 4 });
    expect(gcSpanOf([])).toEqual({ count: 0, total: 0, max: 0 });
  });

  it("reads each pause of V8 one time", async () => {
    const pauses = observeGc();
    try {
      let count = 0;
      // each turn drops 64 MiB: more than the young generation of V8 holds
      await until(() => {
        allocate(64 * 1024 * 1024);
        const taken = pauses.take();
        expect(taken.every((pause) => pause.duration >= 0)).toBe(true);
        count += taken.length;
        return count > 0;
      });
      pauses.take();
      expect(pauses.take()).toEqual([]);
    } finally {
      pauses.stop();
    }
  });

  it("writes a line for each span, and its stop ends the lines and the source", async () => {
    const lines: Record<string, unknown>[] = [];
    vi.spyOn(process.stdout, "write").mockImplementation((text) => {
      lines.push(JSON.parse(String(text)) as Record<string, unknown>);
      return true;
    });
    const spans = [[{ startTime: 0, duration: 3 }, { startTime: 4, duration: 5 }], []];
    const stopped = vi.fn();
    const stop = watchGc(5, () => ({ take: () => spans.shift() ?? [], stop: stopped }));
    await until(() => lines.length >= 2);
    stop();
    const seen = lines.length;
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(lines).toHaveLength(seen);
    expect(stopped).toHaveBeenCalledOnce();
    expect(lines[0]).toMatchObject({ ev: "gc", count: 2, total: 8, max: 5 });
    expect(lines[1]).toMatchObject({ ev: "gc", count: 0, total: 0, max: 0 });
    for (const line of lines) {
      expect(line["ms"]).toBeGreaterThan(0);
      expect(line["limit"]).toBe(getHeapStatistics().heap_size_limit);
    }
  });
});
