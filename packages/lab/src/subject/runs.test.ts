import type { AddressInfo } from "node:net";
import { fakeProcess } from "@mark1russell7/service/testing";
import { describe, expect, it } from "vitest";
import { EMPTY, pathOf } from "./class.ts";
import { nodeHttpService } from "./node-http-service.ts";
import { NO_RUNS, addRuns, type RunAmounts, type RunCounts } from "./runs.ts";

/** This function runs the service subject with a workflow runner, sends `requests` requests, waits, and gives the counts and the open runs. */
const workOf = async (amounts: Partial<RunAmounts>, requests: number, enough: (counts: RunCounts) => boolean): Promise<{ readonly counts: RunCounts; readonly open: readonly string[] }> => {
  const subject = nodeHttpService({ port: 0 });
  const runs = await addRuns(subject, { ...NO_RUNS, ...amounts });
  const life = await subject.service.run({ process: fakeProcess() });
  try {
    expect(life.errors).toEqual([]);
    runs.start();
    const { port } = subject.server.address() as AddressInfo;
    for (let sent = 0; sent < requests; sent += 1) {
      const reply = await fetch(`http://127.0.0.1:${port}${pathOf({ ...EMPTY, reply: 3 })}`);
      expect([reply.status, await reply.text()]).toEqual([200, "xxx"]);
    }
    await expect.poll(() => enough(runs.counts), { timeout: 5000, interval: 5 }).toBe(true);
    await runs.stop();
    return { counts: { ...runs.counts }, open: (await runs.store.open?.()) ?? [] };
  } finally {
    await runs.stop();
    await life.shutdown("the end of the test");
  }
};

describe("the runs of the service subject", () => {
  it("do no work when the subject has none, and the replies stay the replies of the service subject", async () => {
    expect(await workOf({}, 3, () => true)).toEqual({ counts: { sweeps: 0, held: 0, taken: 0, started: 0, succeeded: 0, failed: 0, calls: 0 }, open: [] });
  });

  it("read each open run of the other runner in each sweep, and take none", async () => {
    const { counts, open } = await workOf({ open: 7, period: 10, steps: 2 }, 0, (each) => each.sweeps >= 5);
    expect(counts).toMatchObject({ held: 7 * counts.sweeps, taken: 0, calls: 0, started: 0 });
    expect(open).toHaveLength(7);
  });

  it("start each run of a request one time, call the procedure of each step, and keep no record of a run that ended", async () => {
    // more runs than the default budget of the runner permits in one window
    const requests = 50;
    const { counts, open } = await workOf({ starts: 3, steps: 4 }, requests, (each) => each.succeeded + each.failed >= 3 * requests);
    expect(counts).toEqual({ sweeps: 0, held: 0, taken: 0, started: 3 * requests, succeeded: 3 * requests, failed: 0, calls: 12 * requests });
    expect(open).toEqual([]);
  });

  it("need a period for an open run, and a step for each run", async () => {
    for (const amounts of [{ open: 1, steps: 1 }, { open: 1, period: 10 }, { starts: 1 }]) await expect(addRuns(nodeHttpService({ port: 0 }), { ...NO_RUNS, ...amounts })).rejects.toThrow(RangeError);
  });
});
