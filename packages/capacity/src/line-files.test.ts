import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LINE_FORMAT } from "./line.ts";
import { expectedLineFile, filesOf, LIMITS_FOLDER, LINE_SUFFIX, readLineCatalog } from "./line-files.ts";

const catalog = readLineCatalog();
const files = filesOf(LIMITS_FOLDER, LINE_SUFFIX);

describe("the line files", () => {
  it("are the line of their spec, from the law files and the limit sets", () => {
    for (const name of files) {
      const { read, expected } = expectedLineFile(join(LIMITS_FOLDER, name), catalog);
      expect(read.format, name).toBe(LINE_FORMAT);
      expect(name, "The name of a line file is its id.").toBe(`${read.id}${LINE_SUFFIX}`);
      // A difference tells that a law file or a limit changed after the line file. Write it again with `node src/line.main.ts write`.
      expect(read, name).toEqual(expected);
    }
  });
});
