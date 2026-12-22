import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { expectedScalePolicy, POLICY_SUFFIX } from "./policy-file.ts";
import { LIMITS_FOLDER } from "./start-line.ts";

/** One rule of alerts takes approximately 14 s, and a policy has two rules. */
const POLICY_TIME = 180_000;

describe("the scale policy files of the package capacity", () => {
  const files = readdirSync(LIMITS_FOLDER).filter((name) => name.endsWith(POLICY_SUFFIX));

  it("has the policy of alerts", () => {
    expect(files).toContain(`alerts${POLICY_SUFFIX}`);
  });

  it.each(files)("%s is the policy of its loads, its laws and its limits", (name) => {
    const { read, expected } = expectedScalePolicy(join(LIMITS_FOLDER, name));
    expect(`${read.id}${POLICY_SUFFIX}`, "The name of a policy file is its id.").toBe(name);
    // A difference tells that a law, a composition, an instance or a limit changed. Write the file again with `node src/start-line.main.ts policy`.
    expect(read).toEqual(expected);
  }, POLICY_TIME);

  it("refuses a file that is not a policy", () => {
    const folder = mkdtempSync(join(tmpdir(), "capacity-policy-"));
    try {
      const file = join(folder, `bad${POLICY_SUFFIX}`);
      writeFileSync(file, "{}");
      expect(() => expectedScalePolicy(file)).toThrow("is not a correct policy:");
    } finally {
      rmSync(folder, { recursive: true });
    }
  });
});
