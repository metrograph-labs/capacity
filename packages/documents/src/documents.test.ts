import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bareDocuments } from "./bare.ts";
import { TOKEN, WIRES, callOf, seedsOf, type DocumentCall, type Wire } from "./calls.ts";
import { drive, main, streamsOf, type DriverStream } from "./driver.ts";
import { documentHost } from "./host.ts";
import { openLink } from "./links.ts";
import { memoryStore, type DocumentStore } from "./store.ts";

type Line = { readonly ev: string; readonly t: number } & Readonly<Record<string, unknown>>;

const HOST = "127.0.0.1";
const folder = mkdtempSync(join(tmpdir(), "capacity-documents-"));
const stops: (() => Promise<unknown>)[] = [];
const ports = {} as Record<Wire, number>;
/** The calls of the store of each server, by the operation. */
const seen: Record<"bare" | "host", string[]> = { bare: [], host: [] };

/** This function gives a store that writes each operation to a list. */
const watched = (list: string[]): DocumentStore => {
  const store = memoryStore();
  return {
    put: (tenant, id, body) => (list.push(`put ${tenant}`), store.put(tenant, id, body)),
    get: (tenant, id) => (list.push(`get ${tenant}`), store.get(tenant, id)),
    list: (tenant, page) => (list.push(`list ${tenant}`), store.list(tenant, page)),
  };
};

beforeAll(async () => {
  const bare = bareDocuments(watched(seen.bare));
  await new Promise<void>((resolve) => bare.listen(0, HOST, resolve));
  stops.push(() => new Promise((resolve) => (bare.close(resolve), bare.closeAllConnections())));
  const { host, service } = documentHost(watched(seen.host), { port: 0, keepAliveTimeout: 0 });
  const process = { on: () => () => undefined, exit: () => undefined };
  const life = await service.run({ process, telemetry: false });
  stops.push(() => life.shutdown("the end of the tests"));
  const address = host.info.endpoints().find((each) => each.address.startsWith("http"))?.address as string;
  ports.bare = (bare.address() as AddressInfo).port;
  for (const wire of ["http", "websocket", "mcp"] as const) ports[wire] = Number(new URL(address).port);
}, 60_000);

afterAll(async () => {
  for (const stop of stops) await stop();
  rmSync(folder, { recursive: true, force: true });
}, 60_000);

describe("the calls", () => {
  it("are a put for a body, a get of a document of the size for a reply, and a get of no document for neither", () => {
    expect(callOf({ body: 3, reply: 0 })).toEqual({ operation: "put", input: { id: "body", body: "xxx" } });
    expect(callOf({ body: 0, reply: 1024 })).toEqual({ operation: "get", input: { id: "reply-1024" } });
    expect(callOf({ body: 0, reply: 0 })).toEqual({ operation: "get", input: { id: "absent" } });
    expect(() => callOf({ body: 1, reply: 1 })).toThrow(RangeError);
  });

  it("need one document for each size of a reply", () => {
    const calls = [callOf({ body: 0, reply: 2 }), callOf({ body: 0, reply: 2 }), callOf({ body: 5, reply: 0 }), callOf({ body: 0, reply: 0 })];
    expect(seedsOf(calls)).toEqual([{ operation: "put", input: { id: "reply-2", body: "xx" } }]);
  });
});

describe("the store", () => {
  it("counts the versions, keeps copies and gives a page after an id, and runs the work of each call", async () => {
    let work = 0;
    const store = memoryStore(() => void (work += 1));
    const body = { n: [1] };
    expect(await store.put("a", "one", body)).toEqual({ version: 1 });
    body.n.push(2);
    expect(await store.get("a", "one")).toEqual({ id: "one", body: { n: [1] }, version: 1 });
    expect(await store.put("a", "two", 2)).toEqual({ version: 1 });
    expect(await store.put("a", "one", 1)).toEqual({ version: 2 });
    expect((await store.list("a", { after: "one", limit: 5 })).map((each) => each.id)).toEqual(["two"]);
    expect((await store.list("a", { limit: 1 })).map((each) => each.id)).toEqual(["one"]);
    expect([await store.get("b", "one"), await store.list("b", { limit: 5 })]).toEqual([undefined, []]);
    expect(work).toBe(8);
  });
});

describe.each(WIRES)("the wire %s", (wire) => {
  it("does the call in the store of its server, for the tenant of the token", async () => {
    const list = wire === "bare" ? seen.bare : seen.host;
    list.length = 0;
    const link = await openLink(wire, { host: HOST, port: ports[wire] });
    const calls: DocumentCall[] = [callOf({ body: 10, reply: 0 }), callOf({ body: 0, reply: 0 }), { operation: "list", input: { after: null, limit: 3 } }];
    for (const call of calls) expect((await link.call(call)).status).toBe(200);
    expect(list).toEqual(["put lab", "get lab", "list lab"]);
    // an input that is not correct is a failure on each wire, and it does not reach the store
    expect((await link.call({ operation: "get", input: { id: "" } })).status).toBeGreaterThanOrEqual(400);
    expect(list).toHaveLength(3);
    link.close();
  });

  it("carries each arrival of a plan, with the lines of the driver of the harness", async () => {
    const lines: Line[] = [];
    const times = Array.from({ length: 40 }, (_, index) => index * 2);
    const streams: DriverStream[] = [{ key: "rate", times, calls: [callOf({ body: 0, reply: 256 })], size: 4 }];
    let went = false;
    const go = async (): Promise<void> => {
      expect(lines.map((line) => line.ev)).toEqual(["ready"]);
      went = true;
    };
    await drive({ host: HOST, port: ports[wire], wire, streams, go, emit: (ev, t, fields) => lines.push({ ev, t: Number(t), ...fields }) });
    expect(went).toBe(true);
    expect(lines.slice(0, 2).map((line) => line.ev)).toEqual(["ready", "scheduled"]);
    expect(lines.at(-1)?.ev).toBe("done");
    const start = lines[1]?.t as number;
    const of = (ev: string): Line[] => lines.filter((line) => line.ev === ev);
    expect(of("sent").map((line) => line["i"])).toEqual(times.map((_, index) => index));
    expect(of("replied")).toHaveLength(times.length);
    expect(new Set(of("replied").map((line) => line["status"]))).toEqual(new Set([200]));
    for (const line of of("sent")) {
      expect(line["k"]).toBe("rate");
      // no arrival goes before its time
      expect((line.t - start) / 1e6).toBeGreaterThanOrEqual(times[line["i"] as number] as number);
    }
  });
});

describe("the bare handler", () => {
  it("refuses a call with no token, a path that is not an operation, and text that is not JSON", async () => {
    const at = `http://${HOST}:${ports.bare}`;
    const headers = { authorization: `Bearer ${TOKEN}` };
    const statusOf = async (path: string, init: RequestInit): Promise<number> => (await fetch(`${at}${path}`, { method: "POST", ...init })).status;
    expect(await statusOf("/doc/get", { body: '{"id":"a"}' })).toBe(401);
    for (const path of ["/doc/drop", "/constructor", "/__proto__", "/doc/get/"]) expect(await statusOf(path, { headers, body: "{}" })).toBe(404);
    expect(await statusOf("/doc/get", { method: "GET", headers })).toBe(404);
    expect(await statusOf("/doc/get", { headers, body: "{" })).toBe(400);
    const reply = await fetch(`${at}/doc/get`, { method: "POST", headers, body: '{"id":"absent"}' });
    expect(await reply.json()).toEqual({ doc: null });
  });
});

describe("the driver", () => {
  const plan = (connections: unknown, format = "systems-load/1"): string =>
    JSON.stringify({ format, streams: [{ key: "rate", schedule: { times: [0, 1, 2] }, requests: [JSON.stringify(callOf({ body: 0, reply: 0 }))], connections }] });

  it("refuses another format, and a stream with a pipeline", () => {
    expect(() => streamsOf(plan({ mode: "pool", size: 1 }, "other/1"))).toThrow(/format other\/1/);
    expect(() => streamsOf(plan({ mode: "pipeline" }))).toThrow(/no pool/);
    expect(streamsOf(plan({ mode: "fresh" }))[0]?.size).toBe("fresh");
    expect(streamsOf(plan({ mode: "pool", size: 2 }))).toEqual([{ key: "rate", times: [0, 1, 2], calls: [callOf({ body: 0, reply: 0 })], size: 2 }]);
  });

  it("starts from a command line, waits for the file and ends with 0", async () => {
    const path = join(folder, "plan.json");
    const go = join(folder, "go");
    writeFileSync(path, plan({ mode: "pool", size: 2 }));
    let text = "";
    const argv = [HOST, String(ports.bare), "--mode", "schedule", "--wire", "bare", "--plan", path, "--go", go, "--max-s", "30"];
    const code = await main(argv, (part) => {
      text += part;
      if (part.includes('"ready"')) writeFileSync(go, "");
    });
    expect(code).toBe(0);
    const events = text.trim().split("\n").map((line) => (JSON.parse(line) as Line).ev);
    expect([events[0], events[1], events.at(-1)]).toEqual(["ready", "scheduled", "done"]);
  });

  it("writes a line fail for a command line that is not correct, and deadline for a run that does not end", async () => {
    let text = "";
    expect(await main([HOST], (part) => void (text += part))).toBe(1);
    expect(text).toMatch(/"ev":"fail".*The usage is/);
    const path = join(folder, "late.json");
    writeFileSync(path, plan({ mode: "pool", size: 1 }));
    text = "";
    // the file --go never comes
    expect(await main([HOST, String(ports.bare), "--wire", "bare", "--plan", path, "--go", join(folder, "none"), "--max-s", "0.2"], (part) => void (text += part))).toBe(0);
    expect(text).toMatch(/"ev":"deadline"/);
  });

  it("makes an arrival wait for an idle connection, and counts that wait", async () => {
    // a server that holds each reply for 30 ms: one connection carries one call at a time
    const slow = createServer((request, response) => {
      request.resume().on("end", () => setTimeout(() => response.writeHead(200, { "content-length": 2 }).end("{}"), 30));
    });
    await new Promise<void>((resolve) => slow.listen(0, HOST, resolve));
    const lines: Line[] = [];
    const streams: DriverStream[] = [{ key: "rate", times: [0, 1, 2], calls: [callOf({ body: 0, reply: 0 })], size: 1 }];
    await drive({ host: HOST, port: (slow.address() as AddressInfo).port, wire: "bare", streams, go: async () => undefined, emit: (ev, t, fields) => lines.push({ ev, t: Number(t), ...fields }) });
    slow.close();
    const waits = lines.filter((line) => line.ev === "sent").map((line) => Number(line["wait"]) / 1e6);
    expect(waits[0]).toBe(0);
    expect(waits[1]).toBeGreaterThan(20);
    expect(waits[2]).toBeGreaterThan(50);
  });

  it("opens a new connection for each arrival of a fresh stream, and a failed connection stops only its arrival", async () => {
    let opened = 0;
    let warm = true;
    const server = createServer((request, response) => {
      request.resume().on("end", () => response.writeHead(200, { "content-length": 2 }).end("{}"));
    });
    server.on("connection", (socket) => {
      if (warm) return;
      opened += 1;
      if (opened === 2) socket.destroy();
    });
    await new Promise<void>((resolve) => server.listen(0, HOST, resolve));
    const lines: Line[] = [];
    const streams: DriverStream[] = [{ key: "rate", times: [0, 20, 40, 60], calls: [callOf({ body: 0, reply: 0 })], size: "fresh" }];
    const go = async (): Promise<void> => void (warm = false);
    await drive({ host: HOST, port: (server.address() as AddressInfo).port, wire: "bare", streams, go, emit: (ev, t, fields) => lines.push({ ev, t: Number(t), ...fields }) });
    server.close();
    expect(opened).toBe(4);
    expect(lines.filter((line) => line.ev === "sent").map((line) => line["wait"])).toEqual([0, 0, 0, 0]);
    expect(lines.filter((line) => line.ev === "replied")).toHaveLength(3);
    expect(lines.filter((line) => line.ev === "error")).toHaveLength(1);
    expect(lines.at(-1)?.ev).toBe("done");
  });
});
