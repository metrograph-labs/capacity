import { X509Certificate, createPrivateKey } from "node:crypto";
import { environmentProblems, imageProblems, loadPlanOf, type Cell, type ClientImage } from "@mark1russell7/harness";
import { constant } from "@mark1russell7/rigor-chaos";
import { describe, expect, it } from "vitest";
import { CASE_FORMAT, type Case } from "./case.ts";
import { DRAIN, DRIVER_PROCESSES, READING_PERIOD, SUBJECT_PORT, cellOf, commandOf, cpuSetsOf, streamArrivals, streamsOf, windowOf, withNoKey } from "./cell.ts";
import { TLS_NAME } from "./protocol-links.ts";
import { DOCUMENTS_BARE, DOCUMENTS_MCP, KEY_PATH, NODE_HTTP, NODE_HTTP2, NODE_IMAGE, NODE_TLS, SUBJECT_FOLDER, driverProgram, subjectFiles } from "./subjects.ts";

const MEMORY = { value: 268_435_456, unit: "B" };

const CASE: Case = {
  format: CASE_FORMAT,
  id: "node-http/work-500us",
  title: "500 us of work at 200 requests each second",
  subject: "node-http",
  instance: { resources: { cpu: { value: 1, unit: "{core}" }, memory: MEMORY } },
  demand: {
    classes: [{ id: "work", rate: { value: 200, unit: "{request}/s" }, request: { work: { value: 0.5, unit: "ms" }, reply: { value: 1024, unit: "B" } } }],
    levels: { heap: { value: 67_108_864, unit: "B" } },
  },
  duration: { value: 30, unit: "s" },
  arrivals: { arrivals: "poisson", seed: "work-500us" },
  runs: 5,
};

describe("the prober of a cell", () => {
  it("is off for a case of load and for an idle case, and the harness takes the two cells", () => {
    const [work] = CASE.demand.classes;
    const idle: Case = { ...CASE, id: "node-http/idle", idle: true, demand: { ...CASE.demand, classes: [{ ...work!, rate: { value: 0, unit: "{request}/s" } }] } };
    for (const value of [CASE, idle]) {
      const cell = cellOf(value, { cpus: 4 });
      expect(cell.prober).toBe(false);
      expect(environmentProblems(cell)).toEqual([]);
    }
  });
});

describe("the CPU sets of a cell", () => {
  it("gives the subject one CPU for each started core, and the other CPUs to the driver", () => {
    expect(cpuSetsOf(1, 4)).toEqual({ subject: "0", others: "1-3" });
    expect(cpuSetsOf(2, 4)).toEqual({ subject: "0-1", others: "2-3" });
    expect(cpuSetsOf(3, 4)).toEqual({ subject: "0-2", others: "3" });
    expect(cpuSetsOf(0.5, 2)).toEqual({ subject: "0", others: "1" });
    expect(cpuSetsOf(1.5, 4)).toEqual({ subject: "0-1", others: "2-3" });
    // a conversion factor is a binary float: it does not start one more core
    expect(cpuSetsOf(2.0000000001, 4)).toEqual({ subject: "0-1", others: "2-3" });
  });

  it("refuses a host with no CPU for the driver", () => {
    expect(() => cpuSetsOf(1, 1)).toThrow(/needs 2 CPUs/);
    expect(() => cpuSetsOf(4, 4)).toThrow(RangeError);
    expect(() => cpuSetsOf(1, 2.5)).toThrow(RangeError);
  });
});

describe("the parts of a cell", () => {
  it("gives the command of the subject, with the heap of the demand as its ballast", () => {
    // test-ports: this argv is data, no program starts and no port is open.
    expect(commandOf(CASE)).toEqual(["node", `/opt/subject/${NODE_HTTP.program}`, "--port", "8080", "--keep-alive-timeout", "0", "--ballast", "67108864"]);
    // test-ports: this argv is data, no program starts and no port is open.
    expect(commandOf({ ...CASE, demand: { ...CASE.demand, levels: {} } })).toEqual(["node", "/opt/subject/node-http.main.ts", "--port", "8080", "--keep-alive-timeout", "0"]);
  });

  it("gives the flag --cost for a case with a cost above 0", () => {
    const plain = { ...CASE, demand: { ...CASE.demand, levels: {} } };
    // test-ports: this argv is data, no program starts and no port is open.
    expect(commandOf({ ...plain, cost: { value: 10, unit: "us" } })).toEqual(["node", "/opt/subject/node-http.main.ts", "--port", "8080", "--keep-alive-timeout", "0", "--cost", "10"]);
    expect(commandOf({ ...plain, cost: { value: 0, unit: "us" } })).toEqual(commandOf(plain));
  });

  it("gives a flag for each part of the runner above 0, for the subject that takes the parts", () => {
    const levels = { period: { value: 0.1, unit: "s" }, loops: { value: 20, unit: "{loop}" }, checks: { value: 0, unit: "{check}" }, retries: { value: 2, unit: "{retry}/{request}" } };
    expect(commandOf({ ...CASE, subject: "node-http-parts", demand: { ...CASE.demand, levels } }).slice(6)).toEqual(["--loops", "20", "--period", "100", "--retries", "2"]);
  });

  it("gives each stream its own Poisson seed, and keeps uniform arrivals", () => {
    expect(streamArrivals({ arrivals: "poisson", seed: "case" }, "work")).toEqual({ arrivals: "poisson", seed: "case/work" });
    expect(streamArrivals({ arrivals: "poisson", seed: 7 }, "work")).toEqual({ arrivals: "poisson", seed: "7/work" });
    expect(streamArrivals({ arrivals: "uniform" }, "work")).toEqual({ arrivals: "uniform" });
  });

  it("gives one stream for each class, at the rate of the class for the duration of the case", () => {
    expect(streamsOf(CASE)).toEqual([
      {
        key: "work",
        plan: { profile: constant(200, 30_000), options: { arrivals: "poisson", seed: "work-500us/work" } },
        requests: [`GET /?work=500&reply=1024 HTTP/1.1\r\nhost: node-http:${SUBJECT_PORT}\r\n\r\n`],
      },
    ]);
    const two: Case = {
      ...CASE,
      demand: {
        ...CASE.demand,
        classes: [...CASE.demand.classes, { id: "post", rate: { value: 600, unit: "{request}/min" }, request: { body: { value: 2, unit: "KiB" } } }],
      },
    };
    const [, post] = streamsOf(two);
    expect(post?.plan.profile).toEqual(constant(10, 30_000));
    expect(post?.requests).toEqual([`POST /?body=2048 HTTP/1.1\r\nhost: node-http:8080\r\ncontent-length: 2048\r\n\r\n${"x".repeat(2048)}`]);
    // the plan of the driver takes the streams, and each schedule has the arrivals of its rate: all of them when they are uniform
    const counts = (value: Case): (string | number)[][] => loadPlanOf(streamsOf(value)).streams.map((stream) => [stream.key, stream.schedule.times.length]);
    expect(counts({ ...two, arrivals: { arrivals: "uniform" } })).toEqual([
      ["work", 6000],
      ["post", 300],
    ]);
    // a Poisson count has its mean as its variance: each count is inside 4 standard deviations
    const [[, work], [, posts]] = counts(two) as [[string, number], [string, number]];
    expect(Math.abs(work - 6000)).toBeLessThanOrEqual(4 * Math.sqrt(6000));
    expect(Math.abs(posts - 300)).toBeLessThanOrEqual(4 * Math.sqrt(300));
  });

  it("gives each stream the connections of the case, and no field of connections for a case with none", () => {
    expect(streamsOf(CASE).map((stream) => "connections" in stream)).toEqual([false]);
    const pool: Case = { ...CASE, connections: { mode: "pool", size: 64 } };
    expect(streamsOf(pool).map((stream) => stream.connections)).toEqual([{ mode: "pool", size: 64 }]);
    expect(streamsOf({ ...CASE, connections: { mode: "fresh" } }).map((stream) => stream.connections)).toEqual([{ mode: "fresh" }]);
    // the plan of the driver takes the pool, and the harness finds no problem in the cell
    expect(loadPlanOf(streamsOf(pool)).content).toContain('"connections":{"mode":"pool","size":64}');
    const cell = cellOf(pool, { cpus: 4 });
    expect(cell.probe.streams?.map((stream) => stream.connections)).toEqual([{ mode: "pool", size: 64 }]);
    expect(environmentProblems(cell)).toEqual([]);
  });

  it("gives a window of two durations and the drain", () => {
    expect(windowOf(CASE)).toEqual({ value: 60 + 30, unit: "s" });
    expect(DRAIN).toEqual({ value: 30, unit: "s" });
  });
});

describe("the cell of a case", () => {
  it("gives a cell that the harness can operate", () => {
    const cell = cellOf(CASE, { cpus: 4 });
    expect(cell.target).toEqual({
      image: NODE_HTTP.image,
      subject: { kind: "pinned", image: NODE_HTTP.image },
      port: 8080,
      ready: NODE_HTTP.ready,
      files: subjectFiles(NODE_HTTP),
      command: commandOf(CASE),
      lines: true,
      limits: { cpus: 1, cpuset: "0", memory: MEMORY },
    });
    expect(cell).toMatchObject({
      name: "node-http/work-500us: 500 us of work at 200 requests each second",
      client: "load",
      fault: "none",
      probe: { mode: "schedule", keepalive: false, streams: streamsOf(CASE) },
      prediction: { detects: null, window: windowOf(CASE) },
      runs: 5,
      environments: 1,
      concurrency: 1,
      prober: false,
      clientLimits: { cpuset: "1-3" },
      resources: { period: READING_PERIOD, cpuset: "1-3" },
    });
    // the checks of the harness: the limits of the two containers and the image of the subject
    expect(environmentProblems(cell)).toEqual([]);
    expect(imageProblems({ kind: "pinned", image: NODE_HTTP.image })).toEqual([]);
  });

  it("gives a subject with a wire the driver of the document service, and the same calls for each wire", () => {
    const call: Case = {
      ...CASE,
      subject: DOCUMENTS_MCP.name,
      connections: { mode: "pool", size: 64 },
      demand: { classes: [{ id: "rate", rate: { value: 200, unit: "{request}/s" }, request: { reply: { value: 1024, unit: "B" } } }], levels: {} },
    };
    const cell = cellOf(call, { cpus: 4 });
    expect(cell.client).toEqual({ image: NODE_IMAGE, command: ["node", "--input-type=module", "-e", driverProgram(), "--", "--wire", "mcp"] });
    expect(cell.probe.streams?.map((stream) => stream.requests)).toEqual([['{"operation":"get","input":{"id":"reply-1024"}}']]);
    expect(streamsOf({ ...call, subject: DOCUMENTS_BARE.name })).toEqual(streamsOf(call));
    expect(environmentProblems(cell)).toEqual([]);
    // Linux takes at most 128 KiB in one argument of a command
    expect(Buffer.byteLength(driverProgram())).toBeLessThan(64 * 1024);
    expect([...driverProgram().matchAll(/ from "([^"]+)"/g)].every((match) => match[1]?.startsWith("node:"))).toBe(true);
  });

  it("gives a cell on TLS a new identity: the key goes only to the subject, and the driver trusts the certificate of the subject", () => {
    const call: Case = { ...CASE, subject: "node-tls", connections: { mode: "pool", size: 2 } };
    const partsOf = (cell: Cell): { readonly key: string; readonly cert: string; readonly command: readonly string[] } => {
      const { [KEY_PATH]: key = "", [`${SUBJECT_FOLDER}/cert.pem`]: cert = "", ...files } = cell.target.files ?? {};
      expect(files).toEqual(subjectFiles(NODE_TLS));
      return { key, cert, command: (cell.client as ClientImage).command };
    };
    const cell = cellOf(call, { cpus: 4 });
    const { key, cert, command } = partsOf(cell);
    expect(new X509Certificate(cert).checkPrivateKey(createPrivateKey(key))).toBe(true);
    expect(new X509Certificate(cert).checkHost(TLS_NAME)).toBe(TLS_NAME);
    expect(command.at(-1)).toBe(`--ca=${cert}`);
    expect(command.join("\n")).not.toContain("PRIVATE KEY");
    expect(partsOf(cellOf(call, { cpus: 4 })).key).not.toBe(key);
    expect(environmentProblems(cell)).toEqual([]);
    // the cell with no key keeps each other part, and a cell with no key to remove stays as it is
    expect(JSON.stringify(withNoKey(cell))).not.toContain("PRIVATE KEY");
    expect(withNoKey(cell)).toEqual({ ...cell, target: { ...cell.target, files: { ...subjectFiles(NODE_TLS), [`${SUBJECT_FOLDER}/cert.pem`]: cert } } });
    const bare = cellOf(CASE, { cpus: 4 });
    expect(withNoKey(bare)).toBe(bare);
  });

  it("gives a protocol subject the driver of the protocols, and the path of each class", () => {
    const call: Case = {
      ...CASE,
      subject: "node-tls",
      connections: { mode: "fresh" },
      demand: { classes: [{ id: "rate", rate: { value: 200, unit: "{request}/s" }, request: { reply: { value: 1024, unit: "B" } } }], levels: {} },
    };
    const cell = cellOf(call, { cpus: 4 });
    expect(cell.client).toEqual({ image: NODE_IMAGE, command: ["node", "--input-type=module", "-e", driverProgram("protocols"), "--", "--wire", "tls", "--processes", String(DRIVER_PROCESSES), expect.stringMatching(/^--ca=-----BEGIN CERTIFICATE-----/)] });
    // the driver has no more processes than CPUs
    expect(cellOf(call, { cpus: 3 }).client).toMatchObject({ command: expect.arrayContaining(["--processes", "2"]) });
    // fresh connections keep their ports for one minute, thus they get more ports than the default of Linux
    expect(cell.sysctls).toEqual({ "net.ipv4.ip_local_port_range": "1024 65535" });
    expect(cellOf({ ...call, connections: { mode: "pool", size: 64 } }, { cpus: 4 }).sysctls).toEqual({});
    expect(cell.probe.streams?.map((stream) => [stream.requests, stream.connections])).toEqual([[["/?reply=1024"], { mode: "fresh" }]]);
    expect(environmentProblems(cell)).toEqual([]);
    expect(Buffer.byteLength(driverProgram("protocols"))).toBeLessThan(64 * 1024);
    expect([...driverProgram("protocols").matchAll(/ from "([^"]+)"/g)].every((match) => match[1]?.startsWith("node:"))).toBe(true);
    const http2 = cellOf({ ...call, subject: "node-http2" }, { cpus: 4 });
    expect(http2.client).toMatchObject({ command: ["node", "--input-type=module", "-e", driverProgram("protocols"), "--", "--wire", "http2", "--processes", String(DRIVER_PROCESSES)] });
    expect(http2.target.files).toEqual(subjectFiles(NODE_HTTP2));
    const pipeline = { ...call, connections: { mode: "pipeline" } } as const;
    expect(() => cellOf(pipeline, { cpus: 4 })).toThrow(/needs a pool of connections or fresh connections/);
  });

  it("gives the quota of a part of a core, on one CPU", () => {
    const half = cellOf({ ...CASE, instance: { resources: { cpu: { value: 0.5, unit: "{core}" }, memory: MEMORY } } }, { cpus: 2 });
    expect(half.target.limits).toEqual({ cpus: 0.5, cpuset: "0", memory: MEMORY });
    expect(half.clientLimits).toEqual({ cpuset: "1" });
    expect(environmentProblems(half)).toEqual([]);
  });

  it("gives an idle case streams at the rate 0 with their requests, and a hold between the two readings of each run", () => {
    const idle: Case = {
      ...CASE,
      idle: true,
      duration: { value: 60, unit: "s" },
      demand: { ...CASE.demand, classes: [{ ...CASE.demand.classes[0]!, rate: { value: 0, unit: "{request}/s" } }] },
      connections: { mode: "pool", size: 64 },
    };
    const cell = cellOf(idle, { cpus: 4 });
    expect(cell.idleBefore).toEqual({ value: 60, unit: "s" });
    expect(cell.probe.streams).toEqual([
      {
        key: "work",
        plan: { profile: constant(0, 60_000), options: { arrivals: "poisson", seed: "work-500us/work" } },
        requests: [`GET /?work=500&reply=1024 HTTP/1.1\r\nhost: node-http:${SUBJECT_PORT}\r\n\r\n`],
        connections: { mode: "pool", size: 64 },
      },
    ]);
    // the driver takes a stream with no arrival, and it has its request text
    expect(loadPlanOf(cell.probe.streams ?? []).streams.map((stream) => stream.schedule.times.length)).toEqual([0]);
    // the harness waits the hold, then the drain for the driver: the window of the run is the hold and the drain
    expect(cell.prediction).toMatchObject({ detects: null, window: DRAIN });
    expect(windowOf(idle)).toEqual({ value: 60 + 30, unit: "s" });
    expect(environmentProblems(cell)).toEqual([]);
    // a case of load has no hold
    expect(cellOf(CASE, { cpus: 4 }).idleBefore).toBeUndefined();
  });

  it("refuses a case with a problem, and a host with too few CPUs", () => {
    expect(() => cellOf({ ...CASE, runs: 0 }, { cpus: 4 })).toThrow(/runs: The count of runs/);
    expect(() => cellOf(CASE, { cpus: 1 })).toThrow(/needs 2 CPUs/);
  });
});
