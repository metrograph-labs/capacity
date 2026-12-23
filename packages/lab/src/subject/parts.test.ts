import type { AddressInfo } from "node:net";
import { fakeProcess } from "@mark1russell7/service/testing";
import { describe, expect, it } from "vitest";
import { EMPTY, pathOf } from "./class.ts";
import { nodeHttpService } from "./node-http-service.ts";
import { LIMITER_KEYS, NO_PARTS, addParts, partSchedule, type PartAmounts, type PartCounts } from "./parts.ts";

/** This function runs the service subject with parts, sends `requests` requests, waits, and gives the counts of the parts. */
const countsOf = async (amounts: Partial<PartAmounts>, requests: number, enough: (counts: PartCounts) => boolean): Promise<PartCounts> => {
  const subject = nodeHttpService({ port: 0 });
  const parts = addParts(subject, { ...NO_PARTS, ...amounts });
  const life = await subject.service.run({ process: fakeProcess() });
  try {
    expect(life.errors).toEqual([]);
    parts.start();
    const { port } = subject.server.address() as AddressInfo;
    for (let sent = 0; sent < requests; sent += 1) {
      const reply = await fetch(`http://127.0.0.1:${port}${pathOf({ ...EMPTY, reply: 3 })}`);
      expect([reply.status, await reply.text()]).toEqual([200, "xxx"]);
    }
    await expect.poll(() => enough(parts.counts), { timeout: 5000, interval: 5 }).toBe(true);
    return { ...parts.counts };
  } finally {
    await parts.stop();
    await life.shutdown("the end of the test");
  }
};

describe("the parts of the service subject", () => {
  it("do no work when the subject has none, and the replies stay the replies of the service subject", async () => {
    expect(await countsOf({}, 3, () => true)).toEqual({ rounds: 0, checks: 0, decisions: 0, refused: 0, retries: 0 });
  });

  it("start one round of each loop and one poll of each check in each period", async () => {
    const counts = await countsOf({ loops: 5, checks: 4, period: 20 }, 0, (each) => each.rounds >= 15 && each.checks >= 12);
    expect(counts).toMatchObject({ decisions: 0, retries: 0 });
  });

  it("take each decision and each retry of a request, and no decision is refused", async () => {
    const requests = LIMITER_KEYS + 6;
    const counts = await countsOf({ decisions: 7, retries: 3 }, requests, (each) => each.retries >= 3 * requests);
    expect(counts).toEqual({ rounds: 0, checks: 0, decisions: 7 * requests, refused: 0, retries: 3 * requests });
  });

  it("need a period for a loop or a check", () => {
    for (const amounts of [{ loops: 1 }, { checks: 1 }]) expect(() => addParts(nodeHttpService({ port: 0 }), { ...NO_PARTS, ...amounts })).toThrow(RangeError);
  });

  it("spread the first rounds of the loops over one period", () => {
    const firsts = Array.from({ length: 4 }, (_, index) => partSchedule(100, index, 4).first);
    expect(firsts).toEqual([0, 25, 50, 75].map((value) => ({ value, unit: "ms" })));
  });
});
