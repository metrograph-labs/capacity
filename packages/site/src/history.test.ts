import { readFileSync } from "node:fs";
import type { Law, LawRunFit } from "@mark1russell7/capacity";
import { describe, expect, it } from "vitest";
import { LAWS } from "./data.ts";
import { changesOf, historyOf, historySentence, lineText, runLabels, type HistoryLine } from "./history.ts";

const lawFile = (path: string): Law => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8")) as Law;
const lawOf = (id: string): Law => lawFile(LAWS.find((each) => each.id === id)!.path);
const PEAK = lawOf("alerts-runtime/alerts-start-feeds/xeon-6975p-c/main/first/peak");
const linesOf = (law: Law): readonly HistoryLine[] => {
  const lines = historyOf(law);
  if (typeof lines === "string") throw new Error(lines);
  return lines;
};

describe("the history of a law on the page", () => {
  it("gives the value at the middle of the range, then each constant, with one point for each run", () => {
    const lines = linesOf(PEAK);
    expect(lines.map((line) => line.id)).toEqual(["value", "base", "slope"]);
    for (const line of lines) expect(line.points.map((point) => point.date)).toEqual(PEAK.history!.map((entry) => entry.run.date));
    const [value, base, slope] = lines;
    const { min, max, scale } = PEAK.variables[0]!;
    const middle = scale === "log" ? Math.sqrt(min * max) : (min + max) / 2;
    value!.points.forEach((point, index) => expect(point.value).toBeCloseTo(base!.points[index]!.value + slope!.points[index]!.value * middle, 3));
    expect(value!.unit).toBe("B");
    expect(base!.unit).toBeUndefined();
  });

  it("gives a line of each law file with two runs or more, and a reason for each other file", () => {
    let count = 0;
    for (const each of LAWS) {
      const law = lawFile(each.path);
      const lines = historyOf(law);
      if ((law.history?.length ?? 0) < 2) expect(lines).toMatch(/^(The history of this law has one run|This law file has no history yet)/);
      else {
        expect(lines, each.id).toHaveLength(law.constants.length + 1);
        count += 1;
      }
    }
    expect(count).toBeGreaterThan(0);
  });

  it("leaves out an entry with another form", () => {
    const other: LawRunFit = { ...PEAK.history![0]!, run: { ...PEAK.history![0]!.run, url: "https://github.com/a/b/actions/runs/1" }, form: "constant", constants: [{ id: "base", value: 1 }] };
    expect(linesOf({ ...PEAK, history: [other, ...PEAK.history!] })[0]!.points).toHaveLength(2);
    expect(historyOf({ ...PEAK, history: [other, PEAK.history![0]!] })).toBe("The history of this law has one run. A line needs two runs.");
  });

  it("names a change of Node at the run after it, and names a digest with no value", () => {
    const [first, second] = PEAK.history!;
    const law: Law = { ...PEAK, history: [{ ...first!, conditions: { node: "v24.0.0", target: "a".repeat(64) } }, second!] };
    expect(changesOf(law, law.history![0]!, law.history![1]!)).toEqual(["node from v24.0.0 to v24.21.0", "target changed"]);
    const [line] = linesOf(law);
    expect(line!.points.map((point) => point.changes.length)).toEqual([0, 2]);
    expect(historySentence(line!)).toContain("node from v24.0.0 to v24.21.0, target changed.");
    expect(historySentence(linesOf(PEAK)[0]!)).toMatch(/^The last run gives .+, (inside|outside) the interval of the law, .+ to .+\.$/);
  });

  it("labels each run with its day, and with its time when two runs are on one day", () => {
    expect(runLabels(["2026-11-24T07:00:00Z", "2026-11-25T07:00:00Z"])).toEqual(["2026-11-24", "2026-11-25"]);
    expect(runLabels(["2026-11-26T07:46:19Z", "2026-11-26T14:12:16Z"])).toEqual(["2026-11-26 07:46", "2026-11-26 14:12"]);
    expect(lineText({ unit: undefined }, 0.00041)).toBe("4.10e-4");
  });
});
