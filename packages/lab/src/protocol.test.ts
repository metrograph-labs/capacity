import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { openLoop } from "@capacity/documents/open-loop";
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from "vitest";
import type { TLSSocket } from "node:tls";
import type { Case } from "./case.ts";
import { FRESH_PORTS } from "./cell.ts";
import { selfSigned } from "./certificate.ts";
import { MAX_JOB_MINUTES, planMinutes, readPlans, type Plan } from "./plan.ts";
import { protocolWay, main } from "./protocol-driver.ts";
import { PROTOCOLS, TLS_NAME, openProtocolLink, trustOf, type Protocol } from "./protocol-links.ts";
import { driverProgram } from "./subjects.ts";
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

/** This identity is the key and the certificate of each TLS server of the tests. */
const IDENTITY = selfSigned(TLS_NAME);
const TRUST = trustOf(IDENTITY.cert);

/** This function starts the server of a protocol on a free port. */
const serve = async (protocol: Protocol, cost = 0, identity = IDENTITY): Promise<Running> => {
  const server = protocol === "websocket" ? nodeWebSocket(0, { cost }) : protocol === "tls" ? nodeTls(identity, { cost }) : nodeHttp2({ cost });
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
    const link = await openProtocolLink(protocol, { host: HOST, port }, TRUST);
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
    const link = await openProtocolLink(protocol, { host: HOST, port: slow.port }, TRUST);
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
      openLoop({ address: { host: HOST, port }, way: protocolWay(protocol, IDENTITY.cert), streams: [{ key: "a", times: [0, 2, 4, 6, 8, 10], calls: [{ ...EMPTY, body: 9, reply: 7 }], size }], go, emit: (ev, _t, fields) => events.push({ ev, status: fields?.["status"] }) });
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
    const call = async (): Promise<unknown> => (await openProtocolLink(protocol, { host: HOST, port: gone.port }, TRUST)).call(EMPTY);
    await expect(call()).rejects.toThrow(protocol === "websocket" ? /did not open/ : /ECONNREFUSED/);
  });
});

describe("a driver with some processes", () => {
  interface DriverLine {
    readonly ev: string;
    readonly t: number;
    readonly k?: string;
    readonly i?: number;
    readonly status?: number;
    readonly why?: string;
    readonly processes?: number;
  }

  /** This function starts the program of the driver as its container does, and gives its lines and its exit code. */
  const drive = async (port: number, streams: readonly unknown[], options: readonly string[], wire: Protocol = "http2"): Promise<{ readonly lines: readonly DriverLine[]; readonly code: unknown }> => {
    const folder = mkdtempSync(join(tmpdir(), "capacity-processes-"));
    onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
    const [plan, go] = [join(folder, "load.json"), join(folder, "go")];
    writeFileSync(plan, JSON.stringify({ format: "systems-load/1", streams }));
    const child = spawn(process.execPath, ["--input-type=module", "-e", driverProgram("protocols"), "--", "--wire", wire, ...options, HOST, String(port), "--plan", plan, "--go", go], { stdio: ["ignore", "pipe", "inherit"] });
    onTestFinished(() => void child.kill());
    const ended = new Promise((resolve) => child.once("exit", resolve));
    const lines: DriverLine[] = [];
    for await (const text of createInterface({ input: child.stdout })) {
      lines.push(JSON.parse(text) as DriverLine);
      if (lines.at(-1)?.ev === "ready") {
        expect(existsSync(go)).toBe(false);
        writeFileSync(go, "");
      }
    }
    return { lines, code: await ended };
  };
  const times = (count: number, step: number): readonly number[] => Array.from({ length: count }, (_, i) => i * step);

  it("sends each arrival one time from one start, with the pool of the plan and the lines of one driver", async () => {
    const { port, opened } = servers.http2;
    const before = opened();
    const streams = [
      { key: "a", schedule: { times: times(40, 5) }, requests: ["/?reply=9"], connections: { mode: "pool", size: 7 } },
      { key: "b", schedule: { times: times(10, 20) }, requests: ["/"], connections: { mode: "pool", size: 1 } },
    ];
    const { lines, code } = await drive(port, streams, ["--processes", "3", "--max-s", "20"]);
    expect(code).toBe(0);
    expect(lines.filter(({ i }) => i === undefined).map(({ ev, processes }) => [ev, processes])).toEqual([["ready", 3], ["scheduled", undefined], ["done", undefined]]);
    expect(lines.at(-1)?.ev).toBe("done");
    const start = lines.find(({ ev }) => ev === "scheduled")?.t ?? 0;
    for (const { key, schedule } of streams) {
      for (const ev of ["sent", "replied"]) {
        const each = lines.filter((line) => line.ev === ev && line.k === key);
        expect(each.map(({ i }) => i).sort((a = 0, b = 0) => a - b)).toEqual(schedule.times.map((_, i) => i));
        // no arrival leaves before its time on the clock that all processes share
        for (const { i = 0, t } of each) expect((t - start) / 1e6).toBeGreaterThanOrEqual((schedule.times[i] as number) - 0.001);
      }
    }
    expect(new Set(lines.filter(({ ev }) => ev === "replied").map(({ status }) => status))).toEqual(new Set([200]));
    expect(opened() - before).toBe(8);
  }, 20_000);

  it("writes the line fail of the copy when no server listens, and ends a run at its deadline", async () => {
    const gone = await serve("http2");
    gone.stop();
    const stream = { key: "a", schedule: { times: [0, 60_000] }, requests: ["/"], connections: { mode: "pool", size: 4 } };
    const failed = await drive(gone.port, [stream], ["--processes", "2"]);
    expect(failed.code).toBe(1);
    expect(failed.lines.map(({ ev }) => ev)).toEqual(["fail"]);
    expect(failed.lines[0]?.why).toMatch(/The driver process \d of 2: .*ECONNREFUSED/);
    const late = await drive(servers.http2.port, [stream], ["--processes", "2", "--max-s", "2"]);
    expect(late.code).toBe(0);
    expect(late.lines.map(({ ev }) => ev)).toEqual(["ready", "scheduled", "sent", "replied", "deadline"]);
  }, 20_000);

  it("gives each copy the certificate of the TLS subject, and ends with the line fail for another certificate or for none", async () => {
    const stream = { key: "a", schedule: { times: times(10, 5) }, requests: ["/?reply=9"], connections: { mode: "pool", size: 4 } };
    const run = (...ca: readonly string[]): ReturnType<typeof drive> => drive(servers.tls.port, [stream], ["--processes", "2", "--max-s", "10", ...ca], "tls");
    const right = await run(`--ca=${IDENTITY.cert}`);
    expect(right.code).toBe(0);
    expect(right.lines.filter(({ ev }) => ev === "replied").map(({ status }) => status)).toEqual(Array.from({ length: 10 }, () => 200));
    for (const [ca, why] of [[[`--ca=${selfSigned(TLS_NAME).cert}`], /self-signed certificate/], [[], /needs the certificate of its server/]] as const) {
      const refused = await run(...ca);
      expect(refused.code).toBe(1);
      expect(refused.lines.map(({ ev }) => ev)).toEqual(["fail"]);
      expect(refused.lines[0]?.why).toMatch(why);
    }
  }, 20_000);
});

describe("a link of TLS", () => {
  const call = async (port: number, ca: string): Promise<unknown> => {
    const link = await openProtocolLink("tls", { host: HOST, port }, trustOf(ca));
    try {
      return (await link.call(EMPTY)).status;
    } finally {
      link.close();
    }
  };

  it("answers with the certificate of its server, and refuses another certificate of the same name", async () => {
    const { port } = servers.tls;
    expect(await call(port, IDENTITY.cert)).toBe(200);
    await expect(call(port, selfSigned(TLS_NAME).cert)).rejects.toMatchObject({ code: "DEPTH_ZERO_SELF_SIGNED_CERT" });
  });

  it("refuses a trusted certificate of another name, and a certificate out of its time", async () => {
    for (const [identity, code] of [[selfSigned("another-subject"), "ERR_TLS_CERT_ALTNAME_INVALID"], [selfSigned(TLS_NAME, new Date("2020-01-01T00:00:00.000Z")), "CERT_HAS_EXPIRED"]] as const) {
      const server = await serve("tls", 0, identity);
      await expect(call(server.port, identity.cert)).rejects.toMatchObject({ code });
      server.stop();
    }
  });

  it("does not open with no certificate to trust", async () => {
    await expect(openProtocolLink("tls", { host: HOST, port: servers.tls.port })).rejects.toThrow(/needs the certificate of its server/);
  });

  it("does one full handshake for each new link, also when the links share their trust", async () => {
    const server = nodeTls(IDENTITY);
    const reused: boolean[] = [];
    server.on("secureConnection", (socket: TLSSocket) => reused.push(socket.isSessionReused()));
    await new Promise<void>((resolve) => server.listen(0, HOST, () => resolve()));
    onTestFinished(() => void server.close());
    const way = protocolWay("tls", IDENTITY.cert);
    for (let count = 0; count < 3; count += 1) {
      const link = await way.open({ host: HOST, port: (server.address() as AddressInfo).port });
      for (let calls = 0; calls < 2; calls += 1) expect((await link.call(EMPTY)).status).toBe(200);
      link.close();
    }
    expect(reused).toEqual([false, false, false]);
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

  it("send the ladder of the bare subject on each protocol, thus it passes the knee of a subject with one core", () => {
    const rates = loads("rate");
    for (const protocol of PROTOCOLS) {
      expect(loads(`${protocol}-rate`)).toEqual(rates);
      for (const id of [`${protocol}-rate`, `${protocol}-body`]) for (const each of cases(id)) expect(each.subject).toBe(`node-${protocol}`);
    }
  });

  it("use fewer connections for each case of fresh connections than the local ports of the driver", () => {
    const ports = FRESH_PORTS.last - FRESH_PORTS.first + 1;
    for (const [id, subject] of [["fresh-rate", "node-http"], ["tls-fresh-rate", "node-tls"]] as const) {
      for (const each of cases(id)) {
        expect(each.subject).toBe(subject);
        expect(each.connections).toEqual({ mode: "fresh" });
        expect((each.demand.classes[0]?.rate.value ?? 0) * each.duration.value * (each.runs + 1)).toBeLessThan(ports);
      }
    }
  });
});
