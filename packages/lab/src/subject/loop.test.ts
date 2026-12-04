import { watchEventLoop } from "@mark1russell7/lag/node";
import { describe, expect, it } from "vitest";
import { SUBJECT_WATCH_DEPS } from "./loop.ts";

describe("the watch of a subject (CAP-140)", () => {
  it("reads no CPU time, no page faults and no pauses of the garbage collector", () => {
    // The default deps of lag read these three. They raised cpu.request above its law in the plan gate-rate.
    expect(Object.keys(SUBJECT_WATCH_DEPS).sort()).toEqual(["activity", "clearTimeout", "clock", "histogram", "setTimeout"]);
    for (const read of ["cpu", "faults", "gc"]) expect(SUBJECT_WATCH_DEPS).not.toHaveProperty(read);
  });

  it("gives the delay and the busy part of each span, as the lines loop use them", async () => {
    const watch = watchEventLoop({}, SUBJECT_WATCH_DEPS);
    try {
      await new Promise((resolve) => setTimeout(resolve, 60));
      const span = watch.span();
      expect(span.delay?.count).toBeGreaterThan(0);
      expect(span.busy?.activeMs).toBeGreaterThanOrEqual(0);
      expect(span.busy?.idleMs).toBeGreaterThan(0);
    } finally {
      watch.stop();
    }
  });
});
