/**
 * This probe examines the tests of the packages lab and capacity. Each test that starts Node in a child process gives
 * its own time budget. The default budget of 5000 ms is too small for such a test on a busy CI runner.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/** These folders hold the test files that the probe reads. */
const FOLDERS = [fileURLToPath(new URL("./", import.meta.url)), fileURLToPath(new URL("../../capacity/src/", import.meta.url))];

/** This pattern finds a start of Node in a child process. */
const CHILD = /\b(?:spawnSync|execFileSync|spawn|execFile)\(process\.execPath/;

/** This pattern finds the first line of a test, with its indent and its name. */
const TEST = /^(\s*)(?:it|test)(?:\.\w+\([^)]*\))?\("([^"]+)"(.*)$/;

/** This function gives the name and the line of each test of a file that starts Node with no budget of its own. */
const unbudgetedTests = (text: string): readonly string[] => {
  const lines = text.split("\n");
  const found: string[] = [];
  lines.forEach((line, index) => {
    const match = TEST.exec(line);
    if (match === null) return;
    const [, indent, name, rest] = match as unknown as [string, string, string, string];
    let end = lines.findIndex((each, at) => at > index && each.startsWith(`${indent}}`));
    if (end === -1) end = lines.length - 1;
    const body = lines.slice(index, end + 1).join("\n");
    if (!CHILD.test(body)) return;
    const budget = /\{\s*timeout:/.test(rest) || /^\s*\},\s*[\w*\s]+\);/.test(lines[end] ?? "");
    if (!budget) found.push(`${index + 1}: ${name}`);
  });
  return found;
};

describe("the time budget of the tests that start Node", () => {
  it("finds a test with no budget, and accepts a budget at the end or in the options", () => {
    // The probe reads this file too, so the start of Node is built from two parts.
    const start = `spawnSync(process.${"execPath"}, [COMMAND]);`;
    expect(unbudgetedTests(`  it("a", () => {\n    ${start}\n  });\n`)).toEqual(["1: a"]);
    expect(unbudgetedTests(`  it("a", () => {\n    ${start}\n  }, COMMAND_TIME);\n`)).toEqual([]);
    expect(unbudgetedTests(`  it("a", () => {\n    ${start}\n  }, 2 * QUERY_TIME);\n`)).toEqual([]);
    expect(unbudgetedTests(`  it("a", { timeout: 60_000 }, () => {\n    ${start}\n  });\n`)).toEqual([]);
    expect(unbudgetedTests(`  it("a", () => {\n    expect(1).toBe(1);\n  });\n`)).toEqual([]);
  });

  it("gives a budget to each test of lab and capacity that starts Node", () => {
    const found = FOLDERS.flatMap((folder) =>
      readdirSync(folder)
        .filter((name) => name.endsWith(".test.ts"))
        .flatMap((name) => unbudgetedTests(readFileSync(join(folder, name), "utf8")).map((each) => `${name}:${each}`)),
    );
    expect(found).toEqual([]);
  });
});
