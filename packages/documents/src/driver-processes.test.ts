import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { partOf, processesOf, readPart, readProcesses, readStart } from "./driver-processes.ts";
import type { StreamOf } from "./stream.ts";

const streamOf = (arrivals: number, size: StreamOf<string>["size"]): StreamOf<string> => ({ key: `${arrivals}/${size}`, times: Array.from({ length: arrivals }, (_, i) => i * 1.5), calls: ["a", "b"], size });

describe("the parts of a stream", () => {
  it("have each arrival one time with its number and its time, and each connection of the pool one time", () => {
    for (const arrivals of [0, 1, 2, 7, 64]) {
      for (const size of [1, 2, 3, 5, 64, "fresh"] as const) {
        for (const count of [1, 2, 3, 8]) {
          const stream = streamOf(arrivals, size);
          const copies = processesOf([stream], count);
          const parts = Array.from({ length: copies }, (_, index) => partOf([stream], { index, count: copies })).flat();
          expect(parts).toHaveLength(copies);
          const sent = parts.flatMap(({ numbers, times }) => times.map((at, n) => [numbers?.[n], at] as const)).sort(([a = 0], [b = 0]) => a - b);
          expect(sent).toEqual(stream.times.map((at, i) => [i, at]));
          expect(parts.map((part) => part.times.length).every((length) => Math.abs(length - arrivals / copies) < 1)).toBe(true);
          if (size === "fresh") expect(new Set(parts.map((part) => part.size))).toEqual(new Set(["fresh"]));
          else expect(parts.reduce((sum, part) => sum + Number(part.size), 0)).toBe(size);
          expect(parts.every((part) => part.size === "fresh" || part.size >= 1)).toBe(true);
        }
      }
    }
  });

  it("leave a small pool in the first copies when a second stream has more connections", () => {
    const streams = [streamOf(4, 1), streamOf(4, 3)];
    expect(processesOf(streams, 8)).toBe(3);
    expect([0, 1, 2].map((index) => partOf(streams, { index, count: 3 }).map((part) => part.key))).toEqual([["4/1", "4/3"], ["4/3"], ["4/3"]]);
  });
});

describe("the texts of the options", () => {
  it("give a part and a count, and throw for another text", () => {
    expect(readPart("2/3")).toEqual({ index: 2, count: 3 });
    for (const text of ["3/3", "1", "-1/3", "a/b"]) expect(() => readPart(text)).toThrow(/not INDEX\/COUNT/);
    expect(readProcesses("3")).toBe(3);
    for (const text of ["0", "1.5", "65", "x"]) expect(() => readProcesses(text)).toThrow(/from 1 to 64/);
  });

  it("give the start of a copy, and an input that ends with no start throws", async () => {
    const input = (text: string): PassThrough => new PassThrough().end(text);
    expect(await readStart(input("9007199254740993"))).toBe(9_007_199_254_740_993n);
    await expect(readStart(input(""))).rejects.toThrow(/gave no start/);
  });
});
