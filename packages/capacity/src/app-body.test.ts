import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { BODY_TOKENS, bodyMaker, contentFaults, smallestBody } from "./app-body.ts";
import type { BodyContent } from "./app.ts";

/** A body of JSON with a list of items, as an export of spans has */
const CONTENT: BodyContent = {
  type: "application/json",
  open: '{"send":"{time.ns}","trace":"{request.id}","rows":[',
  item: '{"id":"{item.id}","trace":"{request.id}"}',
  between: ",",
  close: "]}",
};
interface Body {
  readonly send: string;
  readonly trace: string;
  readonly rows: readonly { readonly id: string; readonly trace: string }[];
}
const LEAST = smallestBody(CONTENT);
const MS = Date.UTC(2026, 11, 22);

describe("the body maker", () => {
  it("gives correct JSON with the exact bytes, as many items as fit, and the time and the ids of the request", async () => {
    await fc.assert(
      fc.property(fc.integer({ min: LEAST, max: 20_000 }), fc.nat(1_000_000), (bytes, index) => {
        const maker = bodyMaker(CONTENT, bytes)!;
        const text = maker.bodyOf({ index, ms: MS });
        expect(Buffer.byteLength(text)).toBe(bytes);
        const body = JSON.parse(text) as Body;
        expect(body.rows).toHaveLength(maker.items);
        expect(body.send).toBe(`${MS}000000`);
        expect(BigInt(`0x${body.trace}`)).toBe(BigInt(index + 1));
        for (const row of body.rows) expect([row.id.length, row.trace]).toEqual([BODY_TOKENS["item.id"], body.trace]);
        // One more item does not fit: the spaces before the end are shorter than an item and its comma.
        expect(/ *(?=\]\}$)/.exec(text)![0].length).toBeLessThan(LEAST - smallestBody({ ...CONTENT, item: "" }) + 1);
      }),
    );
  });

  it("gives no two items of a load the same id", () => {
    const maker = bodyMaker(CONTENT, 2000)!;
    const ids = Array.from({ length: 50 }, (_, index) => (JSON.parse(maker.bodyOf({ index, ms: MS })) as Body).rows.map((row) => row.id)).flat();
    expect(maker.items).toBeGreaterThan(10);
    expect(new Set(ids).size).toBe(50 * maker.items);
    expect(ids).not.toContain("0".repeat(16));
  });

  it("gives no maker for bytes that do not hold one item, or that are not a whole count", () => {
    expect(bodyMaker(CONTENT, LEAST)?.items).toBe(1);
    expect(bodyMaker(CONTENT, LEAST - 1)).toBeUndefined();
    expect(bodyMaker(CONTENT, LEAST + 0.5)).toBeUndefined();
    expect(bodyMaker(CONTENT, Number.NaN)).toBeUndefined();
  });
});

describe("the faults of a content", () => {
  const fieldsOf = (more: Partial<BodyContent>): readonly string[] => contentFaults({ ...CONTENT, ...more }).map((fault) => fault.field);
  it("accepts the tokens in their places, and the braces of JSON", () => {
    expect(fieldsOf({})).toEqual([]);
    expect(fieldsOf({ type: "text/plain; charset=utf-8", item: "{}{item.id}{time.ns}" })).toEqual([]);
  });

  it("names the field of a wrong type, an empty item, a character past ASCII, an unknown token and an item id out of an item", () => {
    expect(fieldsOf({ type: "json" })).toEqual(["type"]);
    expect(fieldsOf({ item: "" })).toEqual(["item"]);
    expect(fieldsOf({ open: '{"é":[' })).toEqual(["open"]);
    expect(fieldsOf({ item: "{\n}" })).toEqual(["item"]);
    expect(fieldsOf({ between: "{request}" })).toEqual(["between"]);
    expect(fieldsOf({ close: "{item.id}" })).toEqual(["close"]);
  });
});
