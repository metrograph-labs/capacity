import { PART_LADDERS, partsFilesOf, type PartsFile as LabPartsFile } from "@capacity/lab";
import { catalogForm, formOf, type Law } from "@mark1russell7/capacity";
import { describe, expect, it } from "vitest";
import type { LawEntry } from "./coverage.ts";
import { LAWS, PARTS_FILES } from "./data.ts";
import { NO_RUN, NO_SUM, partCards, retryCharts, type PartsFile } from "./parts-view.ts";

const CPU = "A CPU of a test";

/** This function gives a line in core-milliseconds as a law, with a doubt of 5 %. */
const lineLaw = (id: string, variable: Law["variables"][number], base: number, slope: number): Law => ({
  format: "capacity-law/1",
  id,
  title: `The law ${id}`,
  subject: id.split("/")[0]!,
  measure: { id: id.split("/").at(-1)!, unit: "{core}·ms/{request}" },
  variables: [variable],
  conditions: { "cpu.model": CPU },
  form: formOf(catalogForm("linear")!, { variable: variable.id }),
  constants: [{ id: "base", value: base }, { id: "slope", value: slope }],
  replicates: Array.from({ length: 200 }, (_, row) => [base, slope * (0.95 + (0.1 * row) / 199)]),
  fit: { method: "a law of a test", residual: "relative", residuals: Array.from({ length: 40 }, (_, index) => 0.01 * Math.sin(index)), losers: [] },
  evidence: { runs: [{ url: "https://example.test/runs/1", commit: "0".repeat(40), date: "2026-01-01T00:00:00Z" }] },
  noise: { floor: 0.01, cpu: CPU, runs: [{ url: "https://example.test/runs/1", commit: "0".repeat(40), date: "2026-01-01T00:00:00Z" }] },
});

const LADDER_LAWS = PART_LADDERS.map(({ plan, variable, rungs }) => lineLaw(`node-http-parts/${plan}/a-cpu/cpu.request`, { id: variable, unit: "1", min: rungs[0]!, max: rungs.at(-1)!, scale: "linear" }, 0.3, variable === "period" ? -0.0001 : 0.002));
const OVERHEAD = lineLaw("node-http-service/overhead/a-cpu/cpu.request.overhead", { id: "rate", unit: "{request}/s", min: 100, max: 8000, scale: "log" }, 0.08, 0);

const entryOf = (law: Law): LawEntry => ({ path: law.id, id: law.id, title: law.title, subject: law.subject, variables: law.variables.map((each) => each.id), measure: law.measure.id, unit: law.measure.unit, cpu: CPU, lawClass: undefined });

/** The file that the lab writes, after its way through JSON. The assignment holds the type of the page equal to the type of the lab. */
const fileOf = (laws: readonly Law[]): PartsFile => {
  const [file] = [...partsFilesOf(laws).files.values()] as [LabPartsFile];
  return JSON.parse(JSON.stringify(file satisfies PartsFile)) as PartsFile;
};

describe("the cards of the parts of the runner", () => {
  it("tell that no run is there, and show no number, with no parts file", () => {
    const cards = partCards([], [], CPU);
    expect(cards.map((each) => each.id)).toEqual(["loop", "decision", "retry", "check", "sum"]);
    for (const { id, title, text, charts } of cards) {
      expect(charts).toEqual([]);
      expect(text).toContain(id === "sum" ? NO_SUM : NO_RUN);
      expect(`${title} ${text}`).not.toMatch(/\d/);
    }
    // a file of another CPU model does not give its numbers to this one
    expect(partCards([fileOf([...LADDER_LAWS, OVERHEAD])], LADDER_LAWS.map(entryOf), "Another CPU")).toEqual(cards);
  });

  it("show each law of a part with its cost and its interval, from the file of the lab", () => {
    const file = fileOf([...LADDER_LAWS, OVERHEAD]);
    const cards = partCards([file], LADDER_LAWS.map(entryOf), CPU);
    const charts = Object.fromEntries(cards.map((each) => [each.id, each.charts]));
    expect(cards.map((each) => each.charts.length)).toEqual([2, 1, 3, 2, 2]);
    // every ladder of the lab has its chart, thus a new ladder that the page does not know fails here
    expect(cards.flatMap((each) => each.charts.flatMap((chart) => (chart.kind === "law" ? [chart.law.id] : []))).sort()).toEqual(LADDER_LAWS.map((law) => law.id).sort());
    for (const { text } of cards) expect(text).not.toContain("No run");
    const [retry] = charts["retry"]!;
    const { cost } = file.parts.find((each) => each.part === "retry")!;
    // the slope is 0.002 core-milliseconds, thus one retry is 2 core-microseconds
    expect(cost.value).toBeCloseTo(2, 9);
    expect(retry).toMatchObject({ kind: "law", caption: expect.stringMatching(/^One retry uses 2 .+ \(1\.9\d* to 2\.\d+\)\. The prediction .+ refutes it\.$/) as string });
    // each curve of a cost has its interval as a band around its value
    for (const chart of [...charts["sum"]!, charts["retry"]![2]!]) {
      if (chart.kind !== "curve") throw new Error("The chart is not a curve.");
      for (const { value, low, high } of chart.curve.points.slice(1)) {
        expect(low).toBeLessThan(value);
        expect(high).toBeGreaterThan(value);
      }
    }
    expect(charts["sum"]).toMatchObject([{ curve: { noKnee: expect.stringContaining("The loop of the service gives this cost") as string } }, { curve: { noKnee: expect.stringContaining("does not agree") as string } }]);
  });

  it("do not tell that the loop gives the sum when the measured cost has no idle work in it", () => {
    const net = { ...OVERHEAD, conditions: { ...OVERHEAD.conditions, idle: "net" } };
    const sum = partCards([fileOf([...LADDER_LAWS, net])], LADDER_LAWS.map(entryOf), CPU).at(-1)!;
    expect(sum.charts[0]).toMatchObject({ curve: { noKnee: expect.stringContaining("the loop of the service adds nothing here") as string } });
  });

  it("leave a part with no law in the state of no run, and leave the sum out when the file has none", () => {
    const retries = LADDER_LAWS.filter((law) => law.id.includes("parts-retries"));
    const cards = partCards([fileOf(retries)], retries.map(entryOf), CPU);
    expect(cards.filter((each) => each.charts.length > 0).map((each) => each.id)).toEqual(["retry"]);
    expect(cards.at(-1)!.text).toContain(NO_SUM);
  });

  it("give the requests that arrive for one good answer, and the CPU time of their retries", () => {
    const [load, work] = retryCharts({ value: 20, interval: { low: 15, high: 25 } }, "{core}·us");
    if (load?.kind !== "curve" || work?.kind !== "curve") throw new Error("The charts are not curves.");
    for (const [index, { x, value }] of load.curve.points.entries()) {
      expect(value * (1 - x)).toBeCloseTo(1, 9);
      const at = work.curve.points[index]!;
      expect(at.value).toBeCloseTo(20 * (value - 1), 9);
      expect(at.low).toBeCloseTo(15 * (value - 1), 9);
      expect(at.high).toBeCloseTo(25 * (value - 1), 9);
    }
    expect(load.curve.points.at(-1)!.value).toBeCloseTo(10, 9);
    expect(load.curve.noKnee).toContain("When half of the tries fail, 2 requests arrive for one good answer");
  });

  it("read each parts file of the repository, and each of its laws is a law file", () => {
    for (const file of PARTS_FILES) for (const { law } of file.parts) expect(LAWS.map((each) => each.id)).toContain(law);
  });
});
