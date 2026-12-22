import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { openLoop } from "@capacity/documents/open-loop";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Case } from "./case.ts";
import { MAX_JOB_MINUTES, planMinutes, readPlans, type Plan } from "./plan.ts";
import { protocolWay, main } from "./protocol-driver.ts";
import { PROTOCOLS, openProtocolLink, type Protocol } from "./protocol-links.ts";
import { EMPTY, type RequestClass } from "./subject/class.ts";
import { nodeHttp2 } from "./subject/node-http2.ts";
import { nodeTls } from "./subject/node-tls.ts";
import { nodeWebSocket } from "./subject/node-websocket.ts";
import { processCpu } from "./subject/perform.ts";

const HOST = "127.0.0.1";
/** This time is the added CPU time of each request of the slow servers, in us. */
const COST = 20_000;

interface Running {
  readonly port: number;
  readonly stop: () => void;
  /** This function gives the count of the connections that the server accepted. */
  readonly opened: () => number;
}

/** This function starts the server of a protocol on a free port. */
const serve = async (protocol: Protocol, cost = 0): Promise<Running> => {
  const server = protocol === "websocket" ? nodeWebSocket(0, { cost }) : protocol === "tls" ? nodeTls({ cost }) : nodeHttp2({ cost });
  let opened = 0;
  server.on(protocol === "tls" ? "secureConnection" : protocol === "http2" ? "session" : "connection", () => {
    opened += 1;
  });
  if ("listen" in server) server.listen(0, HOST);
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  return { port: (server.address() as AddressInfo).port, stop: () => void server.close(), opened: () => opened };
};

const servers = {} as Record<Protocol, Running>;

beforeAll(async () => {
  for (const protocol of PROTOCOLS) servers[protocol] = await serve(protocol);
});

afterAll(() => {
  for (const { stop } of Object.values(servers)) stop();
});

describe.each(PROTOCOLS)("the subject of %s", (protocol) => {
  it("answers each class on one connection with the reply of the class", async () => {
    const { port, opened } = servers[protocol];
    const before = opened();
    const link = await openProtocolLink(protocol, { host: HOST, port });
    const classes: readonly RequestClass[] = [EMPTY, { ...EMPTY, reply: 5000 }, { ...EMPTY, body: 100_000, reply: 3 }, { body: 10, alloc: 50_000, work: 1000, wait: 30, reply: 20 }, { ...EMPTY, body: 1_048_576, reply: 1_048_576 }];
    for (const asked of classes) {
      const start = process.hrtime.bigint();
      const { status, t } = await link.call(asked);
      expect(status).toBe(200);
      expect(Number(t - start) / 1e6).toBeGreaterThanOrEqual(asked.wait - 5);
    }
    link.close();
    expect(opened() - before).toBe(1);
  });

  it("adds the CPU time of the option cost to each request", async () => {
    const slow = await serve(protocol, COST);
    const link = await openProtocolLink(protocol, { host: HOST, port: slow.port });
    const before = processCpu();
    expect((await link.call(EMPTY)).status).toBe(200);
    expect(processCpu() - before).toBeGreaterThanOrEqual(COST);
    link.close();
    slow.stop();
  });

  it("carries each arrival of a pool, and opens a new connection for each arrival of a fresh stream", async () => {
    const { port, opened } = servers[protocol];
    const events: { readonly ev: string; readonly status: unknown }[] = [];
    let ready = 0;
    const go = async (): Promise<void> => void (ready = opened());
    const run = (size: number | "fresh"): Promise<void> =>
      openLoop({ address: { host: HOST, port }, way: protocolWay(protocol), streams: [{ key: "a", times: [0, 2, 4, 6, 8, 10], calls: [{ ...EMPTY, body: 9, reply: 7 }], size }], go, emit: (ev, _t, fields) => events.push({ ev, status: fields?.["status"] }) });
    for (const [size, connections] of [[2, 0], ["fresh", 6]] as const) {
      events.length = 0;
      await run(size);
      expect(events.filter((line) => line.ev === "replied").map((line) => line.status)).toEqual(Array.from({ length: 6 }, () => 200));
      expect(events.map((line) => line.ev)).not.toContain("error");
      expect(opened() - ready).toBe(connections);
    }
  });

  it("rejects a call when no server listens", async () => {
    const gone = await serve(protocol);
    gone.stop();
    const call = async (): Promise<unknown> => (await openProtocolLink(protocol, { host: HOST, port: gone.port })).call(EMPTY);
    await expect(call()).rejects.toThrow();
  });
});

describe("a request that is not correct", () => {
  it("gets 400 on HTTP/2 and on a WebSocket, and the connection stays open", async () => {
    // a class that lies about its body: the path tells 5 bytes, and the driver sends none
    const lie = (protocol: Protocol): Promise<number[]> =>
      new Promise((resolve, reject) => {
        const socket = new WebSocket(`ws://${HOST}:${servers[protocol].port}/`);
        const statuses: number[] = [];
        socket.addEventListener("error", () => reject(new Error("no socket")));
        socket.addEventListener("open", () => socket.send("/?body=5\n"));
        socket.addEventListener("message", ({ data }) => {
          statuses.push(Number(data));
          if (statuses.length === 1) return socket.send("no line feed");
          if (statuses.length === 2) return socket.send("/?size=1\n");
          socket.close();
          resolve(statuses);
        });
      });
    expect(await lie("websocket")).toEqual([400, 400, 400]);
    const { connect } = await import("node:http2");
    const session = connect(`http://${HOST}:${servers.http2.port}`);
    const statusOf = (path: string): Promise<unknown> =>
      new Promise((resolve, reject) => {
        const stream = session.request({ ":path": path });
        stream.on("response", (headers) => resolve(headers[":status"])).on("error", reject);
        stream.resume();
      });
    expect([await statusOf("/?body=5"), await statusOf("/health"), await statusOf("/?reply=4")]).toEqual([400, 400, 200]);
    session.close();
  });

  it("gives a line fail for a request of the plan that is not a class, and for a protocol that the driver does not have", async () => {
    const lines: string[] = [];
    const path = new URL("../package.json", import.meta.url).pathname;
    expect(await main([HOST, "1", "--wire", "quic", "--plan", path], (text) => void lines.push(text))).toBe(1);
    expect(lines.join("")).toMatch(/--wire tls\|http2\|websocket/);
    expect(await main([HOST, "1", "--wire", "tls", "--plan", path], (text) => void lines.push(text))).toBe(1);
    expect(lines.join("")).toMatch(/not systems-load\/1/);
  });
});

describe("the plans of the protocols", () => {
  const { plans, problems } = readPlans(fileURLToPath(new URL("../plans/", import.meta.url)));
  const read = (id: string): Plan => plans.find((each) => each.id === id)!;
  const cases = (id: string): readonly Case[] => read(id).cases as readonly Case[];
  const loads = (id: string): readonly unknown[] =>
    cases(id).map(({ demand, duration, connections, instance }) => ({ request: demand.classes[0]?.request, rate: demand.classes[0]?.rate, duration, connections, instance }));

  it("have no problem, and each plan starts by hand and ends inside one job", () => {
    expect(problems).toEqual([]);
    for (const id of [...PROTOCOLS.flatMap((protocol) => [`${protocol}-rate`, `${protocol}-body`, `${protocol}-reply`]), "fresh-rate", "tls-fresh-rate"]) {
      expect(read(id).triggers).toEqual([]);
      expect(planMinutes(read(id))).toBeLessThan(MAX_JOB_MINUTES);
    }
  });

  it("send the sizes of the bare subject on each protocol, thus one law of a size has one base", () => {
    for (const protocol of PROTOCOLS) {
      for (const side of ["body", "reply"]) {
        expect(loads(`${protocol}-${side}`)).toEqual(loads(`size-${side}`));
        expect(read(`${protocol}-${side}`).laws?.measures.map((each) => each.id)).toEqual(read(`size-${side}`).laws?.measures.map((each) => each.id));
      }
    }
  });

  it("send one ladder of rates on each protocol, inside the reach of the driver", () => {
    const rates = loads("tls-rate");
    for (const protocol of PROTOCOLS) {
      expect(loads(`${protocol}-rate`)).toEqual(rates);
      for (const id of [`${protocol}-rate`, `${protocol}-body`]) for (const each of cases(id)) expect(each.subject).toBe(`node-${protocol}`);
    }
  });

  it("use fewer connections for each case of fresh connections than the local ports of the driver", () => {
    const [low, high] = [32_768, 60_999]; // net.ipv4.ip_local_port_range of Linux
    for (const [id, subject] of [["fresh-rate", "node-http"], ["tls-fresh-rate", "node-tls"]] as const) {
      for (const each of cases(id)) {
        expect(each.subject).toBe(subject);
        expect(each.connections).toEqual({ mode: "fresh" });
        expect((each.demand.classes[0]?.rate.value ?? 0) * each.duration.value * (each.runs + 1)).toBeLessThan(high - low);
      }
    }
  });
});
