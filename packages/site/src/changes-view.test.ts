import { describe, expect, it } from "vitest";
import { changesView, type ChangeEntry, type ChangesFile } from "./changes-view.ts";
import { CHANGES_FILES, LAWS } from "./data.ts";

const CPU = "Intel(R) Xeon(R) 6975P-C";

const pointOf = (rate: number, share: number | null, low = 0.1, high = 0.3): ChangeEntry["points"][number] => ({
  load: { rate },
  before: 10,
  after: 12,
  change: { value: 2, interval: { low: 1, high: 3 } },
  share: share === null ? null : { value: share, interval: { low, high } },
});

const entryOf = (law: string, more: Partial<ChangeEntry> = {}): ChangeEntry => ({
  law,
  title: `The cost of ${law}`,
  state: "larger",
  unit: "ms",
  packages: [{ name: "service", before: "0.11.8", after: "0.15.8" }],
  conditions: [],
  points: [pointOf(100, 0.2), pointOf(900, 0.2), pointOf(8000, null)],
  ...more,
});

const fileOf = (...laws: ChangeEntry[]): ChangesFile => ({ cpu: CPU, laws });

describe("the changes of the laws", () => {
  it("show each change with its interval, as a share or in the unit of the law", () => {
    const { rows } = changesView([fileOf(entryOf("a", { cause: "One more loop." }))], CPU);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.points).toEqual(["+20.0 % (+10.0 % to +30.0 %)", "+20.0 % (+10.0 % to +30.0 %)", "+2 ms (+1 ms to +3 ms)"]);
    expect(rows[0]).toMatchObject({ word: "Larger", packages: "service 0.11.8 to 0.15.8", note: "One more loop." });
  });

  it("put a larger cost first, and count each state", () => {
    const view = changesView([fileOf(entryOf("a", { state: "same" }), entryOf("b", { state: "smaller" }), entryOf("c"), entryOf("d", { state: "waits", points: [] }), entryOf("e", { state: "new", points: [] }))], CPU);
    expect(view.rows.map((each) => each.law)).toEqual(["c", "b", "a"]);
    expect(view.sentences).toEqual(["3 laws of 5 have a comparison: 1 larger, 1 smaller and 1 with no change that the runs show.", "1 law had no older law.", "1 law still comes from the older packages and waits for a new run."]);
  });

  it("name a law with no comparison and a law that is gone, before each smaller cost", () => {
    const gone = entryOf("d", { state: "gone", points: [], packages: [], why: "The new runs gave no law of this cost." });
    const view = changesView([fileOf(entryOf("a", { state: "smaller" }), entryOf("b"), entryOf("c", { state: "apart", points: [], why: "The two laws have no load in common." }), gone)], CPU);
    expect(view.rows.map((each) => [each.law, each.word])).toEqual([["b", "Larger"], ["c", "No comparison"], ["d", "No new law"], ["a", "Smaller"]]);
    expect(view.rows[2]!.note).toBe("The new runs gave no law of this cost.");
    expect(view.sentences).toEqual(["2 laws of 4 have a comparison: 1 larger, 1 smaller and 0 with no change that the runs show.", "1 law has no comparison.", "1 law from before the raise has no new law."]);
  });

  it("tell each other difference of the two runs, and a program that loads no service", () => {
    const [row] = changesView([fileOf(entryOf("a", { conditions: ["duration", "prober"], packages: [{ name: "lag", before: null, after: "0.6.3" }] }))], CPU).rows;
    expect(row!.note).toBe("The two runs also differ in duration, prober. This program does not load a new service.");
    expect(row!.packages).toBe("lag with no version to 0.6.3");
  });

  it("tell that a CPU model has no older law", () => {
    expect(changesView([], CPU)).toEqual({ sentences: ["This CPU model has no older law to compare with."], rows: [] });
  });

  it("of the repository have each law of the page", () => {
    expect(CHANGES_FILES.length).toBeGreaterThan(0);
    expect(CHANGES_FILES.flatMap((file) => file.laws.filter((each) => each.state !== "gone").map((each) => each.law)).sort()).toEqual(LAWS.map((law) => law.id).sort());
    for (const file of CHANGES_FILES) expect(changesView(CHANGES_FILES, file.cpu).sentences.length).toBeGreaterThan(0);
  });
});
