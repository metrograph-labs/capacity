import { createServer, type Server } from "node:http";
import { connect, type AddressInfo, type Server as NetServer } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import type { HttpLoad } from "../start-app.ts";
import { CLASS_HEADER, drive, serveDriver, type LoadRead } from "./drive.ts";

const servers: (Server | NetServer)[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) {
    if ("closeAllConnections" in server) server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

/** This function starts an app of the tests on a free port of the loopback, and gives its port. */
const appOf = async (server: Server): Promise<number> => {
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return (server.address() as AddressInfo).port;
};

const classOf = (more: Partial<HttpLoad> = {}): HttpLoad => ({ id: "hit", rate: 100, method: "GET", path: "/", bytes: 0, ...more });

/** This function sends one text to the control port, and gives the answer of the driver. */
const ask = (port: number, text: string): Promise<Record<string, unknown>> =>
  new Promise((resolve, reject) => {
    let answer = "";
    const socket = connect(port, "127.0.0.1", () => socket.write(text));
    socket.on("data", (chunk) => (answer += chunk.toString("utf8")));
    socket.on("end", () => resolve(JSON.parse(answer) as Record<string, unknown>));
    socket.on("error", reject);
  });

describe("drive", () => {
  it("sends each class at its rate, with its method, its path, its body and its name", async () => {
    const seen: string[] = [];
    const port = await appOf(
      createServer((request, response) => {
        let bytes = 0;
        request.on("data", (chunk: Buffer) => (bytes += chunk.length));
        request.on("end", () => {
          seen.push(`${String(request.headers[CLASS_HEADER])} ${request.method} ${request.url} ${bytes}`);
          response.end("four");
        });
      }),
    );
    const reads = await drive([classOf(), classOf({ id: "save", rate: 20, method: "PUT", path: "/rows/1", bytes: 2048 })], port, 500);
    expect(reads["hit"]).toMatchObject({ planned: 50, unsent: 0, unanswered: 0, failed: 0, failure: null, replyBytes: 200 });
    expect(reads["save"]).toMatchObject({ planned: 10, unsent: 0, unanswered: 0, failed: 0, replyBytes: 40 });
    expect(seen.filter((each) => each === "hit GET / 0")).toHaveLength(50);
    expect(seen.filter((each) => each === "save PUT /rows/1 2048")).toHaveLength(10);
    const { p50Ms, p99Ms, lagMs } = reads["hit"]!;
    expect(p50Ms).toBeGreaterThan(0);
    expect(p99Ms).toBeGreaterThanOrEqual(p50Ms!);
    expect(lagMs).toBeGreaterThanOrEqual(0);
  });

  it("sends a new body of the content of its class with each request: the content type, the exact bytes and new ids", async () => {
    const content = { type: "application/json", open: '{"trace":"{request.id}","ids":[', item: '"{item.id}"', between: ",", close: "]}" };
    const seen: { trace: string; ids: string[] }[] = [];
    const port = await appOf(
      createServer((request, response) => {
        let text = "";
        request.on("data", (chunk: Buffer) => (text += chunk.toString("utf8")));
        request.on("end", () => {
          seen.push(JSON.parse(text) as (typeof seen)[number]);
          response.writeHead(request.headers["content-type"] === content.type && text.length === 500 ? 200 : 415).end();
        });
      }),
    );
    const reads = await drive([classOf({ method: "POST", rate: 50, bytes: 500, content })], port, 200);
    expect(reads["hit"]).toMatchObject({ planned: 10, unsent: 0, unanswered: 0, failed: 0 });
    expect(new Set(seen.map((each) => each.trace)).size).toBe(10);
    const ids = seen.flatMap((each) => each.ids);
    expect(ids.length).toBeGreaterThan(100);
    expect(new Set(ids).size).toBe(ids.length);
    await expect(drive([classOf({ method: "POST", bytes: 10, content })], port, 200)).rejects.toThrow(/do not hold one item of its content/);
  });

  it("keeps its rate for an app that does not answer, and counts each request with no reply", async () => {
    let requests = 0;
    const port = await appOf(createServer(() => (requests += 1)));
    const reads = await drive([classOf({ rate: 50 })], port, 200, 50);
    // A closed loop would send one request and wait. The open loop sends all of them.
    expect(requests).toBe(10);
    expect(reads["hit"]).toMatchObject({ planned: 10, unsent: 0, unanswered: 10, failed: 0, replyBytes: 0 });
    // The latency of a request with no reply is its age at the end: a lower bound.
    expect(reads["hit"]!.p50Ms).toBeGreaterThan(50);
  });

  it("counts each status that is not 200 to 299, and each error of the connection, with the first failure", async () => {
    const port = await appOf(
      createServer((request, response) => {
        if (request.url === "/cut") request.socket.destroy();
        else response.writeHead(503).end();
      }),
    );
    const reads = await drive([classOf({ rate: 20 }), classOf({ id: "cut", rate: 20, path: "/cut" })], port, 200);
    expect(reads["hit"]).toMatchObject({ planned: 4, failed: 4, failure: "the status 503", unanswered: 0 });
    expect(reads["cut"]).toMatchObject({ planned: 4, failed: 4, failure: expect.stringContaining("socket hang up") });
  });

  it("gives a read with no latency when the time has no request", async () => {
    const port = await appOf(createServer((_request, response) => response.end()));
    const read = (await drive([classOf({ rate: 0.001 })], port, 20))["hit"]!;
    expect(read).toEqual({ planned: 0, unsent: 0, unanswered: 0, failed: 0, failure: null, lagMs: null, p50Ms: null, p99Ms: null, replyBytes: 0 } satisfies LoadRead);
  });
});

describe("serveDriver", () => {
  it("answers one load for each connection with its reads, and an error for a time that is not above 0", async () => {
    const port = await appOf(createServer((_request, response) => response.end()));
    const control = await appOf(createServer());
    await new Promise((resolve) => servers.pop()!.close(resolve));
    servers.push(await serveDriver({ port, control, classes: [classOf()] }));
    expect(await ask(control, "100\n")).toMatchObject({ load: { hit: { planned: 10, failed: 0 } } });
    expect(await ask(control, "0\n")).toEqual({ error: "The time of the load is not above 0." });
    expect(await ask(control, "soon\n")).toEqual({ error: "The time of the load is not above 0." });
  });
});
