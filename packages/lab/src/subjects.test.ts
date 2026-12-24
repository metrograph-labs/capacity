import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { callOf } from "@capacity/documents";
import { selfSigned } from "./certificate.ts";
import { TLS_NAME } from "./protocol-links.ts";
import { APP_START_PROGRAM, FAKES_PROGRAM } from "./start-app.ts";
import { DOCUMENTS_BARE, DOCUMENTS_HTTP, DOCUMENTS_MCP, DOCUMENTS_WEBSOCKET, NODE_HTTP, NODE_HTTP2, NODE_HTTP_GC, NODE_HTTP_PARTS, NODE_HTTP_RUNS, NODE_HTTP_SERVICE, NODE_TLS, NODE_WEBSOCKET, SUBJECT_FOLDER, driverProgram, digestFiles, identityFiles, packageFiles, subjectDigest, subjectFiles, type LabSubject } from "./subjects.ts";

type Line = { readonly ev: string; readonly t: number } & Readonly<Record<string, unknown>>;

const folders: string[] = [];
const children: ChildProcess[] = [];

afterAll(() => {
  for (const child of children) child.kill("SIGKILL");
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

/** This identity is the key and the certificate of the TLS subject. The subject gets it with its files, as its container does. */
const IDENTITY = selfSigned(TLS_NAME);

/** This function writes the files of a subject to a new folder, as a container gets them, and gives the folder. */
const copyOf = (subject: LabSubject): string => {
  const folder = mkdtempSync(join(tmpdir(), "capacity-subject-"));
  folders.push(folder);
  for (const [path, content] of Object.entries({ ...subjectFiles(subject), ...(subject.protocol === "tls" ? identityFiles(IDENTITY) : {}) })) {
    const file = join(folder, path.slice(SUBJECT_FOLDER.length + 1));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
  return folder;
};

type Kind = "loop" | "other";

/**
 * This function starts the program of a subject from a copy of its files. It gives the process, its next line and its end.
 * The lines `loop` of the watch of the event loop go to `loop`, not to `next`.
 */
const start = (
  args: readonly string[],
  subject: LabSubject = NODE_HTTP,
): { child: ChildProcess; next: () => Promise<Line>; loop: () => Promise<Line>; ended: Promise<number | null> } => {
  const child = spawn(process.execPath, [join(copyOf(subject), subject.program), ...args], { stdio: ["ignore", "pipe", "inherit"] });
  children.push(child);
  const queues: Record<Kind, Line[]> = { loop: [], other: [] };
  const waiters: Record<Kind, ((line: Line | undefined) => void)[]> = { loop: [], other: [] };
  let closed = false;
  const lines = createInterface({ input: child.stdout as NodeJS.ReadableStream });
  lines.on("line", (text) => {
    // a package can write a line that is not JSON, and the harness reads only the JSON lines
    if (!text.startsWith("{")) return;
    const line = JSON.parse(text) as Line;
    const kind: Kind = line.ev === "loop" ? "loop" : "other";
    const waiter = waiters[kind].shift();
    if (waiter === undefined) queues[kind].push(line);
    else waiter(line);
  });
  lines.on("close", () => {
    closed = true;
    for (const waiter of [...waiters.loop.splice(0), ...waiters.other.splice(0)]) waiter(undefined);
  });
  const take = async (kind: Kind): Promise<Line> => {
    const queued = queues[kind].shift();
    if (queued !== undefined) return queued;
    const line = closed ? undefined : await new Promise<Line | undefined>((resolve) => waiters[kind].push(resolve));
    if (line === undefined) throw new Error(`the program ended before its next line (${kind})`);
    return line;
  };
  return { child, next: () => take("other"), loop: () => take("loop"), ended: new Promise((resolve) => child.once("exit", resolve)) };
};

/** This function checks a line `loop` of the watch of the event loop of a subject (`subject/loop.ts`). */
const expectLoop = (line: Line): void => {
  expect(line).toMatchObject({ ev: "loop", resolution: 10 });
  expect(line["ms"]).toBeGreaterThan(0);
  expect(Number.isSafeInteger(line["count"])).toBe(true);
  for (const name of ["active", "idle"]) expect(typeof line[name]).toBe("number");
  if (Number(line["count"]) > 0) expect(Number(line["max"])).toBeGreaterThanOrEqual(Number(line["mean"]));
};

describe("NODE_HTTP", () => {
  it("names each file of the folder of the subjects in one subject or as the start program of an app, and its program is one of them", () => {
    const folder = fileURLToPath(new URL("./subject/", import.meta.url));
    const programs = readdirSync(folder).filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"));
    // The folder holds the subjects and the programs of the app cases. The service subject has its program and its
    // server, and the files of the bare subject that it uses. The app cases have the start program, the program of
    // the sidecar of the fakes with the driver of the HTTP classes, and their ready checks.
    const service = NODE_HTTP_SERVICE.files.filter((name) => !NODE_HTTP.files.includes(name));
    expect(service).toEqual(["node-http-service.main.ts", "node-http-service.ts"]);
    const documents = ["documents-bare.main.ts", "documents-host.main.ts", "documents.ts"];
    expect([...new Set([DOCUMENTS_BARE, DOCUMENTS_HTTP].flatMap((subject) => subject.files))].filter((name) => !NODE_HTTP.files.includes(name)).sort()).toEqual(documents);
    const gc = NODE_HTTP_GC.files.filter((name) => !NODE_HTTP.files.includes(name));
    expect(gc).toEqual(["gc.ts", "node-http-gc.main.ts"]);
    const parts = NODE_HTTP_PARTS.files.filter((name) => !NODE_HTTP_SERVICE.files.includes(name));
    expect(parts).toEqual(["node-http-parts.main.ts", "parts.ts"]);
    const runs = NODE_HTTP_RUNS.files.filter((name) => ![...NODE_HTTP_SERVICE.files, ...parts].includes(name));
    expect(runs).toEqual(["node-http-runs.main.ts", "runs.ts"]);
    const protocols = [...new Set([NODE_TLS, NODE_HTTP2, NODE_WEBSOCKET].flatMap((subject) => subject.files))].filter((name) => !NODE_HTTP.files.includes(name));
    expect([...protocols].sort()).toEqual(["node-http2.main.ts", "node-http2.ts", "node-tls.main.ts", "node-tls.ts", "node-websocket.main.ts", "node-websocket.ts", "protocol.ts"]);
    expect([...NODE_HTTP.files, ...gc, ...service, ...parts, ...runs, ...protocols, ...documents, APP_START_PROGRAM, FAKES_PROGRAM, "drive.ts", "heap-stop.ts", "ready.ts"].sort()).toEqual(programs.sort());
    expect(NODE_HTTP.files).toContain(NODE_HTTP.program);
    expect(NODE_HTTP.image).toMatch(/^node:\d+\.\d+\.\d+-alpine@sha256:[0-9a-f]{64}$/);
  });

  it("has files that import only Node, the watch of the event loop and each other", () => {
    const files = subjectFiles(NODE_HTTP);
    const modules = `${SUBJECT_FOLDER}/node_modules/`;
    expect(Object.keys(files).filter((path) => !path.startsWith(modules))).toEqual(NODE_HTTP.files.map((name) => `${SUBJECT_FOLDER}/${name}`));
    expect(NODE_HTTP.packages).toEqual(["@mark1russell7/lag/node"]);
    const packages = new Set(NODE_HTTP.packages);
    for (const name of NODE_HTTP.files) {
      const content = files[`${SUBJECT_FOLDER}/${name}`] as string;
      const imports = [...content.matchAll(/^import .* from "([^"]+)";$/gm)].map((match) => match[1] as string);
      for (const each of imports) {
        expect(each.startsWith("node:") || packages.has(each) || (NODE_HTTP.files as readonly string[]).includes(each.replace(/^\.\//, ""))).toBe(true);
      }
    }
  });

  it("starts from a copy of its files, serves a class and stops at a signal", async () => {
    const { child, next, loop, ended } = start(["--port", "0", "--ballast", "1048576", "--keep-alive-timeout", "0"]);
    const listening = await next();
    expect(JSON.stringify(listening)).toContain(NODE_HTTP.ready);
    expect(listening).toMatchObject({ ev: "listening", node: process.version, keepAliveTimeout: 0, ballast: 1_048_576 });
    expect(Number(listening["objects"]) % 1024).toBe(0);
    expect(listening["objects"]).toBeGreaterThanOrEqual(1_048_576 / 256);
    expect(listening["heap"]).toBeGreaterThan(1_048_576);

    const response = await fetch(`http://127.0.0.1:${String(listening["port"])}/?reply=10`);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("xxxxxxxxxx");
    expectLoop(await loop());

    if (process.platform === "win32") {
      // Windows has no signals: a kill ends the process at once, and the program writes no line.
      child.kill();
      await ended;
      return;
    }
    child.kill("SIGTERM");
    expect(await next()).toMatchObject({ ev: "stopping", signal: "SIGTERM" });
    expect(await ended).toBe(0);
  });

  it("fails with a line when the command line has no port", async () => {
    const { next, ended } = start([]);
    expect(await next()).toMatchObject({ ev: "fail" });
    expect(await ended).toBe(1);
  });

  it("fails with a line for a flag that is not a whole number", async () => {
    const { next, ended } = start(["--port", "80a"]);
    const line = await next();
    expect(line).toMatchObject({ ev: "fail" });
    expect(String(line["why"])).toContain("--port");
    expect(await ended).toBe(1);
  });
});

describe("NODE_HTTP_GC", () => {
  it("adds only the watch of the collector to the bare subject, and it writes the pauses of the garbage of its requests", async () => {
    // the files of the bare subject stay the same: its version and its laws do not change
    const bare = subjectFiles(NODE_HTTP);
    const files = subjectFiles(NODE_HTTP_GC);
    for (const [path, content] of Object.entries(bare)) expect(files[path]).toBe(content);
    expect(subjectDigest(NODE_HTTP_GC)).not.toBe(subjectDigest(NODE_HTTP));

    const { child, next, loop, ended } = start(["--port", "0"], NODE_HTTP_GC);
    let listening = await next();
    while (listening.ev === "gc") listening = await next();
    expect(listening.ev).toBe("listening");
    expectLoop(await loop());
    // 16 requests of 16 MiB: more garbage than the young generation holds
    for (let sent = 0; sent < 16; sent += 1) expect((await fetch(`http://127.0.0.1:${String(listening["port"])}/?alloc=16777216`)).status).toBe(200);
    let pauses = 0;
    while (pauses === 0) {
      const line = await next();
      expect(line).toMatchObject({ ev: "gc" });
      expect(line["ms"]).toBeGreaterThan(0);
      expect(Number(line["total"])).toBeGreaterThanOrEqual(Number(line["max"]));
      pauses += Number(line["count"]);
    }
    if (process.platform === "win32") {
      child.kill();
      await ended;
      return;
    }
    child.kill("SIGTERM");
    let last = await next();
    while (last.ev === "gc") last = await next();
    expect(last).toMatchObject({ ev: "stopping", signal: "SIGTERM" });
    expect(await ended).toBe(0);
  });
});

describe("NODE_HTTP_PARTS", () => {
  it("adds the parts of the runner to the service subject, and it tells the work of the parts at its end", async () => {
    const service = subjectFiles(NODE_HTTP_SERVICE);
    const files = subjectFiles(NODE_HTTP_PARTS);
    for (const name of NODE_HTTP_PARTS.files.filter((each) => NODE_HTTP_SERVICE.files.includes(each))) expect(files[`${SUBJECT_FOLDER}/${name}`]).toBe(service[`${SUBJECT_FOLDER}/${name}`]);

    const { child, next, ended } = start(["--port", "0", "--loops", "3", "--checks", "2", "--period", "20", "--decisions", "5", "--retries", "2"], NODE_HTTP_PARTS);
    const listening = await next();
    expect(listening).toMatchObject({ ev: "listening", state: "running", parts: { loops: 3, checks: 2, period: 20, decisions: 5, retries: 2 } });
    for (let sent = 0; sent < 4; sent += 1) expect((await fetch(`http://127.0.0.1:${String(listening["port"])}/?reply=3`)).status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 200));
    if (process.platform === "win32") {
      child.kill();
      await ended;
      return;
    }
    child.kill("SIGTERM");
    const parts = await next();
    expect(parts).toMatchObject({ ev: "parts", decisions: 20, refused: 0, retries: 8 });
    expect(Number(parts["rounds"])).toBeGreaterThan(3);
    expect(Number(parts["checks"])).toBeGreaterThan(2);
    expect(await next()).toMatchObject({ ev: "stopping", signal: "SIGTERM" });
    expect(await ended).toBe(0);
  });

  it("stops with a line for loops with no period", async () => {
    const { next, ended } = start(["--port", "0", "--loops", "3"], NODE_HTTP_PARTS);
    expect(await next()).toMatchObject({ ev: "fail", why: expect.stringContaining("--period") });
    expect(await ended).toBe(1);
  });
});

describe("NODE_HTTP_RUNS", () => {
  it("starts from a copy of its files with its packages, and it tells the work of the workflow runner at its end", async () => {
    const service = subjectFiles(NODE_HTTP_SERVICE);
    const files = subjectFiles(NODE_HTTP_RUNS);
    for (const name of NODE_HTTP_RUNS.files.filter((each) => NODE_HTTP_SERVICE.files.includes(each))) expect(files[`${SUBJECT_FOLDER}/${name}`]).toBe(service[`${SUBJECT_FOLDER}/${name}`]);

    const { child, next, ended } = start(["--port", "0", "--open", "4", "--period", "20", "--starts", "2", "--steps", "3"], NODE_HTTP_RUNS);
    const listening = await next();
    expect(listening).toMatchObject({ ev: "listening", state: "running", runs: { open: 4, period: 20, starts: 2, steps: 3 } });
    for (let sent = 0; sent < 3; sent += 1) expect((await fetch(`http://127.0.0.1:${String(listening["port"])}/?reply=3`)).status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 300));
    if (process.platform === "win32") {
      child.kill();
      await ended;
      return;
    }
    child.kill("SIGTERM");
    const runs = await next();
    expect(runs).toMatchObject({ ev: "runs", taken: 0, started: 6, succeeded: 6, failed: 0, calls: 18 });
    expect(Number(runs["sweeps"])).toBeGreaterThan(3);
    expect(runs["held"]).toBe(4 * Number(runs["sweeps"]));
    expect(await next()).toMatchObject({ ev: "stopping", signal: "SIGTERM" });
    expect(await ended).toBe(0);
  });

  it.each([
    [["--open", "3", "--steps", "1"], "--period"],
    [["--starts", "3"], "--steps"],
  ])("stops with a line for the flags %j", async (flags, name) => {
    const { next, ended } = start(["--port", "0", ...flags], NODE_HTTP_RUNS);
    expect(await next()).toMatchObject({ ev: "fail", why: expect.stringContaining(name) });
    expect(await ended).toBe(1);
  });
});

describe("NODE_HTTP_SERVICE", () => {
  it("goes into its container as its own TypeScript files and its packages as JavaScript, on the image of the bare subject", () => {
    const files = subjectFiles(NODE_HTTP_SERVICE);
    const modules = `${SUBJECT_FOLDER}/node_modules/`;
    expect(Object.keys(files).filter((path) => !path.startsWith(modules))).toEqual(NODE_HTTP_SERVICE.files.map((name) => `${SUBJECT_FOLDER}/${name}`));
    expect(NODE_HTTP_SERVICE.files).toContain(NODE_HTTP_SERVICE.program);
    // Node strips no types in node_modules, thus each module of a package is JavaScript
    const packed = Object.keys(files).filter((path) => path.startsWith(modules) && !path.endsWith("/package.json"));
    expect(packed.length).toBeGreaterThan(1);
    expect(packed.every((path) => path.endsWith(".mjs"))).toBe(true);
    expect(JSON.parse(files[`${modules}@mark1russell7/service/package.json`] as string)).toEqual({
      name: "@mark1russell7/service",
      type: "module",
      exports: { ".": "./index.mjs", "./http": "./http.mjs" },
    });
    // the lab makes the files of one list of exports one time
    expect(packageFiles([...(NODE_HTTP_SERVICE.packages ?? [])])).toBe(packageFiles(NODE_HTTP_SERVICE.packages ?? []));
    expect(NODE_HTTP_SERVICE.image).toBe(NODE_HTTP.image);
    expect(NODE_HTTP_SERVICE.ready).toBe(NODE_HTTP.ready);
  });

  it("has files that import only Node, its packages and each other", () => {
    const folder = fileURLToPath(new URL("./subject/", import.meta.url));
    const own = new Set(NODE_HTTP_SERVICE.files);
    const packages = new Set(NODE_HTTP_SERVICE.packages);
    for (const name of NODE_HTTP_SERVICE.files) {
      const content = readFileSync(join(folder, name), "utf8");
      const imports = [...content.matchAll(/^import .* from "([^"]+)";$/gm)].map((match) => match[1] as string);
      for (const each of imports) expect(each.startsWith("node:") || packages.has(each) || own.has(each.replace(/^\.\//, ""))).toBe(true);
    }
  });

  it("starts from its files and its packages, gives the reply of the bare subject to each class, answers its probes and stops at a signal", async () => {
    const { child, next, loop, ended } = start(["--port", "0", "--ballast", "1048576", "--keep-alive-timeout", "0"], NODE_HTTP_SERVICE);
    const listening = await next();
    expect(JSON.stringify(listening)).toContain(NODE_HTTP_SERVICE.ready);
    expect(listening).toMatchObject({ ev: "listening", node: process.version, keepAliveTimeout: 0, ballast: 1_048_576, state: "running" });
    const base = `http://127.0.0.1:${String(listening["port"])}`;

    const reply = await fetch(`${base}/?work=100&reply=10`);
    expect(reply.status).toBe(200);
    expect(await reply.text()).toBe("xxxxxxxxxx");
    const posted = await fetch(`${base}/?body=5&reply=3`, { method: "POST", body: "xxxxx" });
    expect([posted.status, await posted.text()]).toEqual([200, "xxx"]);
    const other = await fetch(`${base}/other`);
    expect(other.status).toBe(404);
    await other.text();
    const ready = await fetch(`${base}/health/readiness`);
    expect([ready.status, (await ready.json()) as unknown]).toMatchObject([200, { status: "pass", service: NODE_HTTP_SERVICE.name }]);
    expectLoop(await loop());

    if (process.platform === "win32") {
      child.kill();
      await ended;
      return;
    }
    child.kill("SIGTERM");
    expect(await next()).toMatchObject({ ev: "stopping", signal: "SIGTERM" });
    expect(await ended).toBe(0);
  }, 60_000);
});

describe("the subjects of the document service", () => {
  it("have the program of the bare handler with no host in it, and one program of the host for the three wires", () => {
    const filesText = (subject: LabSubject): string => Object.values(subjectFiles(subject)).join("\n");
    expect(filesText(DOCUMENTS_BARE)).not.toMatch(/createProcedureHost|@procedures\//);
    expect(filesText(DOCUMENTS_HTTP)).toContain("createProcedureHost");
    for (const subject of [DOCUMENTS_WEBSOCKET, DOCUMENTS_MCP]) expect(subjectDigest(subject)).toBe(subjectDigest(DOCUMENTS_HTTP));
    expect([DOCUMENTS_BARE, DOCUMENTS_HTTP, DOCUMENTS_WEBSOCKET, DOCUMENTS_MCP].map((subject) => subject.wire)).toEqual(["bare", "http", "websocket", "mcp"]);
  });

});

describe("each subject with a driver on Node", () => {
  it.each([DOCUMENTS_BARE, DOCUMENTS_HTTP, DOCUMENTS_WEBSOCKET, DOCUMENTS_MCP, NODE_TLS, NODE_HTTP2, NODE_WEBSOCKET])(
    "$name starts from its files, answers each call of the driver as its container starts it, and stops at a signal",
    async (subject) => {
      const { child, next, loop, ended } = start(["--port", "0", "--ballast", "1048576", "--keep-alive-timeout", "0", "--cost", "20"], subject);
      const listening = await next();
      expect(JSON.stringify(listening)).toContain(subject.ready);
      expect(listening).toMatchObject({ ev: "listening", ballast: 1_048_576, cost: 20 });
      const folder = mkdtempSync(join(tmpdir(), "capacity-driver-"));
      folders.push(folder);
      const plan = join(folder, "load.json");
      const times = Array.from({ length: 50 }, (_, index) => index * 4);
      const requests = subject.protocol === undefined ? [callOf({ body: 0, reply: 1024 }), callOf({ body: 512, reply: 0 })].map((call) => JSON.stringify(call)) : ["/?reply=1024", "/?body=512"];
      writeFileSync(plan, JSON.stringify({ format: "systems-load/1", streams: [{ key: "rate", schedule: { times }, requests, connections: { mode: "pool", size: 8 } }] }));
      const args = ["--wire", String(subject.wire ?? subject.protocol), "127.0.0.1", String(listening["port"]), "--mode", "schedule", "--plan", plan, "--go", join(folder, "go"), "--max-s", "20", ...(subject.protocol === "tls" ? [`--ca=${IDENTITY.cert}`] : [])];
      const driver = spawn(process.execPath, ["--input-type=module", "-e", driverProgram(subject.protocol === undefined ? "documents" : "protocols"), "--", ...args], { stdio: ["ignore", "pipe", "inherit"] });
      children.push(driver);
      const code = new Promise((resolve) => driver.once("exit", resolve));
      const seen: Line[] = [];
      for await (const text of createInterface({ input: driver.stdout })) {
        seen.push(JSON.parse(text) as Line);
        if (seen.at(-1)?.ev === "ready") writeFileSync(join(folder, "go"), "");
      }
      expect(await code).toBe(0);
      expect(seen.at(-1)?.ev).toBe("done");
      const replied = seen.filter((line) => line.ev === "replied");
      expect(replied).toHaveLength(times.length);
      expect(new Set(replied.map((line) => line["status"]))).toEqual(new Set([200]));
      expectLoop(await loop());
      if (process.platform === "win32") {
        child.kill();
        await ended;
        return;
      }
      child.kill("SIGTERM");
      expect(await next()).toMatchObject({ ev: "stopping", signal: "SIGTERM" });
      expect(await ended).toBe(0);
    },
    60_000,
  );
});

describe("the digest of a subject", () => {
  it("is a SHA-256 hash that is the same for the same files, and different for each subject", () => {
    const digest = subjectDigest(NODE_HTTP);
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(subjectDigest({ ...NODE_HTTP })).toBe(digest);
    expect(subjectDigest(NODE_HTTP_SERVICE)).not.toBe(digest);
  });

  it("changes with a file, a package, the image and the program", () => {
    const fewer = { ...NODE_HTTP, files: NODE_HTTP.files.filter((name) => name !== "loop.ts") };
    const more = { ...NODE_HTTP, packages: [...(NODE_HTTP.packages ?? []), "@mark1russell7/service"] };
    const image = { ...NODE_HTTP, image: NODE_HTTP.image.replace("24.", "25.") };
    const program = { ...NODE_HTTP, program: "node-http.ts" };
    expect(new Set([NODE_HTTP, fewer, more, image, program].map(subjectDigest)).size).toBe(5);
  });

  it("does not read the names that pnpm and esbuild make, and reads each other difference", () => {
    const files = (peers: string, hash: string, code: string): Readonly<Record<string, string>> => ({
      "/m/.chunks/chunk-AAAAAAAA.mjs": "export const one = 1;",
      [`/m/.chunks/chunk-${hash}.mjs`]: `// ../../node_modules/.pnpm/lag@0.5.4_${peers}/node_modules/lag/index.js\n${code}`,
      "/m/index.mjs": `import "./.chunks/chunk-${hash}.mjs";`,
    });
    const base = digestFiles(files("ws@8.0.0", "BBBBBBBB", "export const two = 2;"));
    expect(digestFiles(files("ws@8.0.1_zod@4.0.0", "00000000", "export const two = 2;"))).toEqual(base);
    expect(digestFiles(files("ws@8.0.0", "BBBBBBBB", "export const two = 3;"))).not.toEqual(base);
    // the two chunks stay two texts
    expect(base["/m/.chunks/chunk.mjs"]).toHaveLength(2);
  });

  it("has no path of this computer in its files, thus two computers give one digest", () => {
    const root = fileURLToPath(new URL("../../../", import.meta.url));
    for (const subject of [NODE_HTTP, NODE_HTTP_SERVICE, DOCUMENTS_BARE, DOCUMENTS_HTTP]) for (const content of Object.values(subjectFiles(subject))) expect(content).not.toContain(root);
  });
});
