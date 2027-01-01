import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const page = readFileSync(new URL("../index.html", import.meta.url), "utf8");

describe("the home page", () => {
  it("names the package and gives the install command", () => {
    expect(page).toContain("<title>capacity</title>");
    expect(page).toContain("git clone https://github.com/metrograph-labs/capacity.git");
  });

  it("has an icon link, so the browser does not ask for /favicon.ico", () => {
    expect(page).toMatch(/<link rel="icon" href="[^"]+">/);
  });

  it("links to the pages of site-pages and to the repository", () => {
    expect(page).toContain('href="./releases/"');
    expect(page).toContain('href="./status/"');
    expect(page).toContain('href="https://github.com/metrograph-labs/capacity"');
  });

  it("has the reach of the laws, and the state of an instance in the scale rule", () => {
    for (const id of ["reaches", "scale-log", "scale-log-box", "scale-incidents", "scale-incidents-box"]) expect(page).toContain(`id="${id}"`);
  });

  it("has the section of the changes, with no number before the page reads a changes file", () => {
    expect(page).toContain('<div id="changes"></div>');
    expect(page).toContain("What the newer packages changed");
  });

  it("has the section of the parts of the runner, with no number before the page reads a parts file", () => {
    const section = /<section aria-labelledby="parts-title">([\s\S]*?)<\/section>/.exec(page)?.[1] ?? "";
    expect(section).toContain('id="parts"');
    const texts = [...section.matchAll(/>([^<]*)/g)].map((match) => match[1] ?? "");
    expect(texts.length).toBeGreaterThan(0);
    for (const text of texts) expect(text).not.toMatch(/\d/);
  });

  it("has the parts of the coverage view: the percent, the CPU model, the bars, the legend and the matrices", () => {
    for (const id of ["percent", "done-text", "cpu", "bars", "matrices"]) expect(page).toContain(`id="${id}"`);
    expect(page).toContain("How much of the goal is done");
    expect(page).toContain("Measured in CI, no law yet");
    expect(page).toContain("Waits for its Lab runs, no law yet");
  });
});
