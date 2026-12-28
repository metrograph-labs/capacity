import { describe, expect, it } from "vitest";
import { REACHES } from "./data.ts";
import { reachRows, type ReachAnswer, type ReachFile } from "./reach.ts";

const CPU = "Intel(R) Xeon(R) 6975P-C";

const FILE: ReachFile = {
  id: "fold",
  title: "The events where a fold passes a limit",
  plan: "shop/fold",
  variable: { id: "events", unit: "{event}" },
  to: 10_000_000,
  questions: [
    { id: "hour", title: "The fold passes 60 minutes", amount: { value: 60, unit: "min" } },
    { id: "memory", title: "The peak passes the memory", amount: { value: 1024 ** 3, unit: "B" } },
  ],
  answers: [],
};

const answerOf = (question: string, more: Partial<ReachAnswer> = {}): ReachAnswer => ({
  question,
  law: `shop/fold/a/main/first/${question}`,
  cpu: CPU,
  reach: 500_000,
  low: 450_000,
  high: 550_000,
  end: 900_000,
  extrapolated: false,
  ...more,
});

describe("the rows of a reach file", () => {
  it("give the amount, the interval and the end of the runs of an answer in the range of the runs", () => {
    const rows = reachRows({ ...FILE, answers: [answerOf("hour"), answerOf("memory")] }, CPU);
    expect(rows.map((each) => each.question)).toEqual(["hour", "memory"]);
    expect(rows[0]).toMatchObject({ limit: "60 min", state: "measured" });
    expect(rows[0]!.reach).toMatch(/^500.?000 events$/);
    expect(rows[0]!.note).toMatch(/^The interval is 450.?000 events to 550.?000 events\. The runs go up to 900.?000 events\.$/);
    expect(rows[1]!.limit).toBe("1 GiB");
  });

  it("tell that the high end of an interval past the runs is a forecast, also when the amount is in the range of the runs", () => {
    const noteOf = (high: number | null): string => reachRows({ ...FILE, answers: [answerOf("hour", { reach: 880_000, low: 850_000, high })] }, CPU)[0]!.note;
    const mark = "The high end of the interval is past the runs, thus that end is a forecast.";
    // The runs end at 900,000 events. The case "null" has no end in the search.
    for (const high of [900_001, 1_200_000, null]) expect(noteOf(high), String(high)).toContain(mark);
    for (const high of [890_000, 900_000]) expect(noteOf(high), String(high)).not.toContain("forecast");
    // A row that is a forecast has the mark of the row, and no second mark.
    const [row] = reachRows({ ...FILE, answers: [answerOf("hour", { reach: 3_590_000, high: null, extrapolated: true })] }, CPU);
    expect(row!.note).not.toContain(mark);
  });

  it("tell that an answer past the runs is a forecast", () => {
    const [row] = reachRows({ ...FILE, answers: [answerOf("hour", { reach: 3_590_000, high: null, extrapolated: true })] }, CPU);
    expect(row).toMatchObject({ state: "forecast", reach: "3.59 million events" });
    expect(row!.note).toContain("to more than 10 million events.");
    expect(row!.note).toContain("thus this is a forecast.");
  });

  it("give a limit past the end of the search as more than that end", () => {
    const [row] = reachRows({ ...FILE, answers: [answerOf("hour", { reach: null, low: null, high: null, extrapolated: true })] }, CPU);
    expect(row).toMatchObject({ state: "forecast", reach: "more than 10 million events" });
  });

  it("give the value of a law at the amount of a need, after the questions", () => {
    const needs = [{ id: "live", title: "The memory at the live log", at: { value: 400_000, unit: "{event}" } }];
    const amount = { need: "live", cpu: CPU, value: 512 * 1024 ** 2, low: 500 * 1024 ** 2, high: 520 * 1024 ** 2, unit: "B", extrapolated: false };
    const rowOf = (more: Partial<typeof amount>) => reachRows({ ...FILE, needs, amounts: [{ ...amount, ...more }], answers: [answerOf("hour"), answerOf("memory")] }, CPU).at(-1);
    expect(rowOf({})).toMatchObject({ question: "live", state: "measured", reach: "512 MiB", note: "The interval is 500 MiB to 520 MiB." });
    expect(rowOf({})!.limit).toMatch(/^At 400.?000 events$/);
    expect(rowOf({ extrapolated: true })).toMatchObject({ state: "forecast" });
    expect(rowOf({ extrapolated: true })!.note).toContain("thus this is a forecast.");
    expect(reachRows({ ...FILE, needs, amounts: [] }, CPU).at(-1)).toMatchObject({ question: "live", state: "none", reach: "No law yet. The plan fold of the lab has no runs." });
  });

  it("tell that a question has no law, on each CPU model or on this one, and give no number", () => {
    for (const row of reachRows(FILE, CPU)) expect(row).toMatchObject({ state: "none", reach: "No law yet. The plan fold of the lab has no runs.", note: "" });
    const rows = reachRows({ ...FILE, answers: [answerOf("hour"), answerOf("memory")] }, "AMD EPYC 7763");
    expect(rows.map((each) => each.reach)).toEqual(["No law on this CPU model yet.", "No law on this CPU model yet."]);
  });
});

describe("the reach files of the package capacity", () => {
  it("have the count of events where a full fold of alerts passes 60 minutes, with a row for each question", () => {
    const fold = REACHES.find((each) => each.id === "alerts-fold")!;
    expect(fold.questions.map((each) => each.id)).toContain("hour");
    expect(REACHES.find((each) => each.id === "alerts-burst")!.needs!.map((each) => each.at.value)).toEqual([34.7, 34.7]);
    for (const file of REACHES) {
      for (const cpu of [CPU, ...new Set(file.answers.map((each) => each.cpu))]) {
        const rows = reachRows(file, cpu);
        expect(new Set(rows.map((each) => each.question))).toEqual(new Set([...file.questions, ...(file.needs ?? [])].map((each) => each.id)));
        for (const row of rows) expect(row.reach).not.toBe("");
      }
    }
  });
});
