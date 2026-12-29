import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { appWorkloadProblems, checkApp, fillPlaceholders, metricsGaps, placeholdersOf, requestPath } from "./app-check.ts";
import { counterIncrease, liveMeasures, observationOf, ratesAsLevels, type SeriesReading } from "./app-metrics.ts";
import type { AppContract } from "./app.ts";
import { sampleApp } from "./app.fixture.ts";
import { observedWorkload } from "./observe.ts";
import { readApp } from "./schema.ts";
import { sampleWorkload } from "./workload.fixture.ts";
import type { Workload } from "./workload.ts";

type Mutable<T> = T extends readonly (infer U)[] ? Mutable<U>[] : T extends object ? { -readonly [K in keyof T]: Mutable<T[K]> } : T;

/** This function gives the code and the path of each problem of the sample contract after a change. */
const problemsOf = (change: (app: Mutable<AppContract>) => void): readonly string[] => {
  const app = structuredClone(sampleApp()) as Mutable<AppContract>;
  change(app);
  return checkApp(app as AppContract).map((each) => `${each.code} ${each.path}`);
};

/** This function gives the code and the path of each problem of the sample workload against the sample contract, after a change. */
const workloadProblemsOf = (change: (workload: Mutable<Workload>) => void): readonly string[] => {
  const workload = structuredClone(sampleWorkload()) as Mutable<Workload>;
  change(workload);
  return appWorkloadProblems(sampleApp(), workload as Workload).map((each) => `${each.code} ${each.path}`);
};

describe("the contract of an app", () => {
  it("reads the sample contract from the data of a file, with no problem and no gap", () => {
    expect(checkApp(sampleApp())).toEqual([]);
    expect(readApp(JSON.parse(JSON.stringify(sampleApp())))).toEqual({ tag: "ok", value: sampleApp() });
    expect(metricsGaps(sampleApp())).toEqual([]);
  });

  it("gives a shape problem for a field that a contract does not have", () => {
    expect(readApp({ ...sampleApp(), owner: "me" })).toMatchObject({ tag: "err", error: [{ code: "shape", path: "" }] });
  });

  it("gives the placeholders of a text in their order, and puts their values in", () => {
    expect(placeholdersOf("--port={port} --to {service.payments}/v1")).toEqual(["port", "service.payments"]);
    expect(placeholdersOf("no placeholder")).toEqual([]);
    expect(fillPlaceholders("--to {service.payments}/v1", { "service.payments": "http://127.0.0.1:9000" })).toBe("--to http://127.0.0.1:9000/v1");
    expect(fillPlaceholders("--port={port}", {})).toBeUndefined();
    const read = sampleApp().classes[0]!.entry;
    expect(read.kind === "http" ? requestPath(read, { body: 0, reply: 2048, wait: 5 }) : undefined).toBe("/items?reply=2048&wait=5");
  });

  it("examines the format, the id, the repository and each variable", () => {
    expect(problemsOf((app) => void (app.format = "capacity-app/2" as never))).toEqual(["format format"]);
    expect(problemsOf((app) => void (app.repository = "http://example.org/shop.git"))).toEqual(["id repository"]);
    expect(problemsOf((app) => void (app.repository = "https://"))).toEqual(["id repository"]);
    expect(problemsOf((app) => void (app.repository = "https://example.org/my shop.git"))).toEqual(["id repository"]);
    expect(problemsOf((app) => void (app.variables[0]!.unit = "bytes"))).toEqual(["unit variables[0].unit"]);
    expect(problemsOf((app) => void (app.variables[4]!.min = 0))).toEqual(["range variables[4].min"]);
    expect(problemsOf((app) => void (app.variables[3]!.id = "rate"))).toContain("id variables[3].id");
    expect(problemsOf((app) => void (app.variables[1]!.id = "body"))).toContain("id variables[1].id");
  });

  it("examines each class: its rate, its request variables and its entry", () => {
    expect(problemsOf((app) => void (app.classes[0]!.rate.unit = "B"))).toEqual(["unit classes[0].rate.unit"]);
    expect(problemsOf((app) => void (app.classes[0]!.request[0] = "connections"))).toContain("variable classes[0].request[0]");
    expect(problemsOf((app) => void (app.classes[0]!.entry = { kind: "http", method: "GET", path: "items?reply={reply}&wait={wait}", body: "body" }))).toEqual([
      "entry classes[0].entry.path",
    ]);
    expect(problemsOf((app) => void (app.classes[0]!.entry = { kind: "http", method: "GET", path: "/items?reply={reply}&wait={wait}&n={count}", body: "body" }))).toEqual([
      "placeholder classes[0].entry.path",
    ]);
    expect(problemsOf((app) => void (app.classes[0]!.entry = { kind: "http", method: "GET", path: "/items?reply={reply}", body: "body" }))).toEqual(["entry classes[0].entry"]);
    expect(problemsOf((app) => void (app.classes[0]!.entry = { kind: "http", method: "GET", path: "/items?reply={reply}&body={body}", body: "wait" }))).toEqual([
      "unit classes[0].entry.body",
    ]);
    expect(problemsOf((app) => void (app.classes[2]!.entry = { kind: "service", service: "bank" }))).toEqual(["service classes[2].entry.service"]);
  });

  it("examines the content of a body: its texts, its variable and the smallest body", () => {
    const content = { type: "application/json", open: '{"rows":[', item: '{"id":"{item.id}"}', between: ",", close: "]}" };
    const withContent = (more: Partial<typeof content>, change: (app: Mutable<AppContract>) => void = () => undefined): readonly string[] =>
      problemsOf((app) => {
        app.variables.find((each) => each.id === "body")!.min = 64;
        app.classes[0]!.entry = { kind: "http", method: "POST", path: "/items?reply={reply}&wait={wait}", body: "body", content: { ...content, ...more } };
        change(app);
      });
    expect(withContent({})).toEqual([]);
    expect(withContent({ type: "json", open: "{rows}" })).toEqual(["entry classes[0].entry.content.type", "entry classes[0].entry.content.open"]);
    // The smallest body has 36 B: a smaller amount of the variable cannot hold one item.
    expect(withContent({}, (app) => void (app.variables.find((each) => each.id === "body")!.min = 36))).toEqual([]);
    expect(withContent({}, (app) => void (app.variables.find((each) => each.id === "body")!.min = 35))).toEqual(["range classes[0].entry.content"]);
    expect(withContent({}, (app) => void delete (app.classes[0]!.entry as { body?: string }).body)).toContain("entry classes[0].entry.content");
  });

  it("reads a content from the data of a file, and refuses a field that a content does not have", () => {
    const withContent = (more: object): unknown => {
      const app = structuredClone(sampleApp()) as Mutable<AppContract>;
      app.variables.find((each) => each.id === "body")!.min = 64;
      const content = { type: "application/json", open: "[", item: '"{item.id}"', between: ",", close: "]", ...more };
      app.classes[0]!.entry = { kind: "http", method: "POST", path: "/items?reply={reply}&wait={wait}", body: "body", content };
      return JSON.parse(JSON.stringify(app));
    };
    expect(readApp(withContent({}))).toEqual({ tag: "ok", value: withContent({}) });
    expect(readApp(withContent({ seed: 1 }))).toMatchObject({ tag: "err", error: [{ code: "shape" }] });
  });

  it("accepts a series with the attributes of its metric, in the form of a reading", () => {
    const named = (id: string): readonly string[] => problemsOf((app) => void (app.metrics[0]!.id = id));
    expect(named('app.requests{app.class="read"}')).toEqual([]);
    expect(named('app.requests{app.class="read",app.outcome="done"}')).toEqual([]);
    for (const wrong of ["app.requests{}", "app.requests{app.class=read}", 'app.requests{app.class="read"', 'app.requests{app.class="read",}', 'app.requests{app.class="a"b"}']) {
      expect(named(wrong), wrong).toEqual(["id metrics[0].id"]);
    }
  });

  it("gives a problem for a request variable that no class has", () => {
    expect(
      problemsOf((app) => {
        for (const entry of app.classes.slice(0, 2)) {
          entry.request = ["body", "reply"];
          entry.entry = { kind: "http", method: "GET", path: "/items?reply={reply}", body: "body" };
        }
        app.metrics = app.metrics.filter((series) => !("total" in series.of && series.of.total === "wait"));
      }),
    ).toEqual(["variable variables[2]"]);
  });

  it("examines each command, its placeholders, its port, its store, the seed of each store variable and the URL of each service", () => {
    expect(problemsOf((app) => void (app.start.run.argv[3] = "{workload}"))).toEqual(["placeholder start.run.argv[3]", "command start.run"]);
    expect(problemsOf((app) => void (app.start.run.argv[5] = "data"))).toEqual(["command start.run"]);
    expect(problemsOf((app) => void (app.start.seed!.argv[5] = "data"))).toEqual(["command start.seed"]);
    expect(problemsOf((app) => void (app.services[0]!.fake.argv[3] = "9000"))).toEqual(["command services[0].fake"]);
    expect(problemsOf((app) => void (app.services[0]!.fake.argv[5] = "workload.json"))).toEqual(["command services[0].fake"]);
    expect(problemsOf((app) => void (app.start.run.env["PAYMENTS_URL"] = "{service.bank}"))).toEqual(["placeholder start.run.env.PAYMENTS_URL", "service services[0]"]);
    expect(problemsOf((app) => void (app.start.install!.argv = ["pnpm", "install", "{store}"]))).toEqual(["placeholder start.install.argv[2]"]);
    expect(problemsOf((app) => void delete app.start.seed)).toEqual(["command start"]);
    expect(problemsOf((app) => void (app.start.seed!.argv[3] = "1048576"))).toEqual(["command start.seed"]);
    expect(problemsOf((app) => void (app.start.seed!.cwd = "../scripts"))).toEqual(["command start.seed.cwd"]);
    expect(problemsOf((app) => void (app.start.run.env = { payments: "{service.payments}" }))).toEqual(["command start.run.env.payments"]);
    expect(problemsOf((app) => void (app.start.run.ready = { kind: "http", path: "health" }))).toEqual(["command start.run.ready.path"]);
    expect(problemsOf((app) => void (app.start.run.env = {}))).toEqual(["service services[0]"]);
  });

  it("reads the lines of a run, and refuses an empty ev, two lines of one kind and two lines of one ev", () => {
    const pass = { kind: "pass", ev: "lab-pass", title: "The end of a pass" } as const;
    const write = { kind: "write", ev: "lab-write", title: "A write of the snapshot" } as const;
    const readings = { kind: "readings", ev: "lab-readings", title: "A collection of the live metrics" } as const;
    const withLines = { ...sampleApp(), start: { ...sampleApp().start, run: { ...sampleApp().start.run, lines: [pass, write, readings] } } };
    expect(readApp(JSON.parse(JSON.stringify(withLines)))).toEqual({ tag: "ok", value: withLines });
    expect(readApp({ ...withLines, start: { ...withLines.start, run: { ...withLines.start.run, lines: [{ ...pass, kind: "other" }] } } })).toMatchObject({ tag: "err", error: [{ code: "shape" }] });
    expect(problemsOf((app) => void ((app.start.run as { lines?: unknown }).lines = [{ ...pass, ev: " " }]))).toEqual(["command start.run.lines[0].ev"]);
    expect(problemsOf((app) => void ((app.start.run as { lines?: unknown }).lines = [pass, { ...write, kind: "pass" }]))).toEqual(["command start.run.lines[1].kind"]);
    expect(problemsOf((app) => void ((app.start.run as { lines?: unknown }).lines = [pass, { ...write, ev: "lab-pass" }]))).toEqual(["command start.run.lines[1].ev"]);
  });

  it("reads a run variable, needs a line amounts for it, and refuses it to the seed", () => {
    const routes = { id: "routes", title: "The routes that the configuration makes", kind: "run", unit: "{route}", min: 1, max: 1e7, scale: "log" } as const;
    const amounts = { kind: "amounts", ev: "lab-amounts", title: "The amounts of the run variables" } as const;
    const measured = (app: Mutable<AppContract>): void => {
      (app as { variables: unknown[] }).variables.push(routes);
      (app.start.run as { lines?: unknown }).lines = [amounts];
    };
    expect(problemsOf(measured)).toEqual([]);
    const withRoutes = { ...sampleApp(), variables: [...sampleApp().variables, routes], start: { ...sampleApp().start, run: { ...sampleApp().start.run, lines: [amounts] } } };
    expect(readApp(JSON.parse(JSON.stringify(withRoutes)))).toEqual({ tag: "ok", value: withRoutes });
    expect(problemsOf((app) => void (app as { variables: unknown[] }).variables.push(routes))).toEqual(["command start.run.lines"]);
    expect(
      problemsOf((app) => {
        measured(app);
        app.start.seed!.argv.push("--routes={variable.routes}");
      }),
    ).toEqual(["placeholder start.seed.argv[" + String(sampleApp().start.seed!.argv.length) + "]"]);
  });

  it("gives the amount of a store or a level variable to the seed, and refuses it to the run and a request variable to the seed", () => {
    expect(problemsOf((app) => void app.start.seed!.argv.push("--connections={variable.connections}"))).toEqual([]);
    expect(problemsOf((app) => void app.start.run.argv.push("--catalog={variable.catalog}"))).toEqual(["placeholder start.run.argv[6]"]);
    expect(problemsOf((app) => void (app.start.seed!.env["CONNECTIONS"] = "{variable.connections}"))).toEqual([]);
    expect(problemsOf((app) => void app.start.seed!.argv.push("--body={variable.body}"))).toEqual(["placeholder start.seed.argv[6]"]);
    expect(problemsOf((app) => void (app.start.seed!.env["QUEUE"] = "{variable.queue}"))).toEqual(["placeholder start.seed.env.QUEUE"]);
    expect(problemsOf((app) => void app.start.install!.argv.push("{variable.connections}"))).toEqual(["placeholder start.install.argv[3]"]);
    expect(problemsOf((app) => void app.services[0]!.fake.argv.push("{variable.connections}"))).toEqual(["placeholder services[0].fake.argv[6]"]);
  });

  it("examines each series: its kind, its unit and its target", () => {
    expect(problemsOf((app) => void (app.metrics[0]!.kind = "gauge"))).toEqual(["series metrics[0].kind"]);
    expect(problemsOf((app) => void (app.metrics[0]!.unit = "B"))).toEqual(["unit metrics[0].unit"]);
    expect(problemsOf((app) => void (app.metrics[9]!.of = { level: "wait" }))).toEqual(["series metrics[9].of"]);
    expect(problemsOf((app) => void (app.metrics[3]!.of = { total: "wait", class: "settle" }))).toEqual(["series metrics[3].of"]);
    expect(problemsOf((app) => void (app.metrics[1]!.of = { rate: "read" }))).toEqual(["series metrics[1].of"]);
    expect(problemsOf((app) => void (app.metrics[1]!.id = "shop_read_total"))).toContain("id metrics[1].id");
  });

  it("gives each gap of the live metrics", () => {
    const app = sampleApp();
    const fewer = { ...app, metrics: app.metrics.filter((series) => series.id !== "shop_read_wait_total" && series.id !== "shop_connections" && series.id !== "shop_settle_total") };
    expect(metricsGaps(fewer).map((gap) => [gap.need, gap.class, gap.variable])).toEqual([
      ["total", "read", "wait"],
      ["rate", "settle", undefined],
      ["level", undefined, "connections"],
    ]);
  });
});

describe("a workload against the contract of its app", () => {
  it("accepts the sample workload, and a class that names the class of the app with `of`", () => {
    expect(workloadProblemsOf(() => undefined)).toEqual([]);
    expect(workloadProblemsOf((workload) => void Object.assign(workload.classes[0]!, { id: "read-small", of: "read" }))).toEqual([]);
  });

  it("gives a problem for a class, a variable or a level that the app does not have", () => {
    expect(workloadProblemsOf((workload) => void (workload.classes[0]!.id = "search"))).toEqual(["class classes[0].id"]);
    expect(workloadProblemsOf((workload) => void Object.assign(workload.classes[0]!, { of: "search" }))).toEqual(["class classes[0].of"]);
    expect(workloadProblemsOf((workload) => void (workload.classes[0]!.request["size"] = { value: 1, unit: "B" }))).toEqual(["variable classes[0].request.size"]);
    expect(workloadProblemsOf((workload) => void delete workload.classes[0]!.request["wait"])).toEqual(["variable classes[0].request"]);
    expect(workloadProblemsOf((workload) => void (workload.levels["catalog"] = { value: 1, unit: "MiB" }))).toEqual(["variable levels.catalog"]);
  });

  it("gives a problem for an amount out of the range of the app, or in a unit of a different kind", () => {
    expect(workloadProblemsOf((workload) => void (workload.classes[1]!.rate = { value: 20_000, unit: "{request}/s" }))).toEqual(["range classes[1].rate"]);
    expect(workloadProblemsOf((workload) => void (workload.classes[0]!.request["wait"] = { value: 2, unit: "min" }))).toEqual(["range classes[0].request.wait"]);
    expect(workloadProblemsOf((workload) => void (workload.classes[0]!.request["reply"] = { value: 2, unit: "ms" }))).toEqual(["unit classes[0].request.reply"]);
    expect(workloadProblemsOf((workload) => void (workload.levels["connections"] = { value: 400, unit: "B" }))).toEqual(["unit levels.connections"]);
  });
});

describe("the increase of a counter", () => {
  it("adds each rise, and the whole value after a new start of the process", () => {
    expect(counterIncrease([])).toBe(0);
    expect(counterIncrease([7])).toBe(0);
    expect(counterIncrease([5, 8, 2, 4])).toBe(7);
  });

  it("is the last value less the first for a counter with no new start, and it adds over a split of the readings (property test)", async () => {
    const values = fc.array(fc.nat({ max: 1_000_000 }), { minLength: 1, maxLength: 40 });
    await fc.assert(
      fc.property(values, (steps) => {
        const rising = steps.reduce<number[]>((all, step) => [...all, (all.at(-1) ?? 0) + step], []);
        return counterIncrease(rising) === (rising.at(-1) ?? 0) - (rising[0] ?? 0);
      }),
    );
    await fc.assert(
      fc.property(values, fc.nat(), (counts, cut) => {
        const at = cut % counts.length;
        return counterIncrease(counts) === counterIncrease(counts.slice(0, at + 1)) + counterIncrease(counts.slice(at));
      }),
    );
  });
});

describe("the observation of the live metrics", () => {
  const WINDOW = { origin: "https://metrics.example/shop", from: "2026-11-22T14:00:00Z", to: "2026-11-22T14:01:00Z" };
  const AT = ["2026-11-22T14:00:00Z", "2026-11-22T14:00:30Z", "2026-11-22T14:01:00Z"];

  /** This function gives the readings of a series at the three times of the window. */
  const series = (id: string, values: readonly number[]): readonly SeriesReading[] => values.map((value, index) => ({ series: id, at: AT[index] ?? "", value }));

  /** The readings of the sample workload in the window: 900 reads and 100 writes in each second, and no settled payment. */
  const READINGS: readonly SeriesReading[] = [
    ...series("shop_read_total", [0, 30_000, 24_000]),
    ...series("shop_read_body_total", [0, 0, 0]),
    ...series("shop_read_reply_total", [0, 30_000 * 2048, 24_000 * 2048]),
    ...series("shop_read_wait_total", [0, 30_000 * 5, 24_000 * 5]),
    ...series("shop_write_total", [100, 3100, 6100]),
    ...series("shop_write_body_total", [0, 3000 * 4096, 6000 * 4096]),
    ...series("shop_write_reply_total", [0, 3000 * 200, 6000 * 200]),
    ...series("shop_write_wait_total", [0, 3000 * 20, 6000 * 20]),
    ...series("shop_settle_total", [12, 12, 12]),
    ...series("shop_connections", [380, 400, 420]),
    { series: "shop_read_total", at: "2026-11-22T14:05:00Z", value: 99_999_999 },
  ];

  it("gives the workload of the window, through a new start of the process, and the app accepts it", () => {
    const observation = observationOf(sampleApp(), WINDOW, READINGS);
    expect(observation.tag).toBe("ok");
    if (observation.tag !== "ok") return;
    expect(observation.value.classes.map((entry) => entry.id)).toEqual(["read", "write"]);
    const workload = observedWorkload(observation.value, { id: "shop/live", title: "The shop in one minute" });
    expect(workload.tag).toBe("ok");
    if (workload.tag !== "ok") return;
    const [read, write] = workload.value.classes;
    expect(read?.rate).toEqual({ value: 900, unit: "{request}/s" });
    expect(read?.request).toEqual({ body: { value: 0, unit: "B" }, reply: { value: 2048, unit: "B" }, wait: { value: 5, unit: "ms" } });
    expect(write?.rate).toEqual({ value: 100, unit: "{request}/s" });
    expect(workload.value.levels).toEqual({ connections: { value: 400, unit: "{connection}" } });
    expect(appWorkloadProblems(sampleApp(), workload.value)).toEqual([]);
  });

  it("gives a problem for each gap, for a counter with one reading, for a gauge with none and for a window that is not correct", () => {
    const app = sampleApp();
    const fewer = { ...app, metrics: app.metrics.filter((each) => each.id !== "shop_read_wait_total") };
    const paths = (result: ReturnType<typeof observationOf>): readonly string[] => (result.tag === "err" ? result.error.map((each) => each.path) : []);
    expect(paths(observationOf(fewer, WINDOW, READINGS))).toEqual(["metrics"]);
    const lonely = READINGS.filter((reading) => reading.series !== "shop_write_total" || reading.at === AT[0]);
    expect(paths(observationOf(app, WINDOW, lonely))).toEqual(["readings.shop_write_total"]);
    expect(paths(observationOf(app, WINDOW, READINGS.filter((reading) => reading.series !== "shop_connections")))).toEqual(["readings.shop_connections"]);
    expect(paths(observationOf(app, { ...WINDOW, to: WINDOW.from }, READINGS))).toEqual(["window"]);
  });

  it("leaves out a class that is not part of the load, and refuses a name that is no class", () => {
    const app = sampleApp();
    const fewer = { ...app, metrics: app.metrics.filter((each) => each.id !== "shop_settle_total") };
    expect(observationOf(fewer, WINDOW, READINGS)).toMatchObject({ tag: "err" });
    expect(observationOf(fewer, WINDOW, READINGS, { without: ["settle"] })).toEqual(observationOf(app, WINDOW, READINGS));
    expect(observationOf(app, WINDOW, READINGS, { without: ["refund"] })).toMatchObject({ tag: "err", error: [{ path: "without" }] });
  });

  it("gives the live value of each measure: busy cores from a counter of seconds, and the mean or the peak of a gauge", () => {
    const app = sampleApp();
    const more: AppContract = {
      ...app,
      metrics: [
        ...app.metrics,
        { id: "process_resident_memory_bytes", kind: "gauge", unit: "B", of: { measure: "memory" } },
        { id: "process_network_bytes_total", kind: "counter", unit: "B", of: { measure: "network.tx" } },
      ],
    };
    const readings = [
      ...series("process_cpu_seconds_total", [100, 115, 130]),
      ...series("process_resident_memory_bytes", [100, 400, 100]),
      ...series("process_network_bytes_total", [0, 600, 6000]),
    ];
    expect(liveMeasures(more, WINDOW, readings)).toEqual({
      tag: "ok",
      value: { cpu: { value: 0.5, unit: "{core}" }, memory: { value: 250, unit: "B" }, "network.tx": { value: 100, unit: "B/s" } },
    });
    expect(liveMeasures(more, WINDOW, readings, { peak: ["memory"] })).toMatchObject({ value: { memory: { value: 400, unit: "B" } } });
    expect(liveMeasures(more, WINDOW, [], { peak: ["cpu"] })).toMatchObject({
      tag: "err",
      error: [{ path: "peak" }, { path: "readings.process_cpu_seconds_total" }, { path: "readings.process_resident_memory_bytes" }, { path: "readings.process_network_bytes_total" }],
    });
    expect(liveMeasures(app, { ...WINDOW, to: WINDOW.from }, readings)).toMatchObject({ tag: "err", error: [{ path: "window" }] });
  });

  it("gives each reading of a gauge the weight of the time around it, for a level and for a live measure", () => {
    const app: AppContract = { ...sampleApp(), metrics: [...sampleApp().metrics, { id: "process_resident_memory_bytes", kind: "gauge", unit: "B", of: { measure: "memory" } }] };
    const at = (second: number): string => new Date(Date.parse(WINDOW.from) + second * 1000).toISOString();
    /** This function gives the mean level and the mean live memory of one gauge that has these readings, each a second and a value. */
    const means = (read: readonly (readonly [second: number, value: number])[]): readonly (number | undefined)[] => {
      const gauge = (id: string): readonly SeriesReading[] => read.map(([second, value]) => ({ series: id, at: at(second), value }));
      const others = READINGS.filter((reading) => reading.series !== "shop_connections");
      const observation = observationOf(app, WINDOW, [...others, ...gauge("shop_connections")]);
      const live = liveMeasures(app, WINDOW, [...series("process_cpu_seconds_total", [0, 1, 2]), ...gauge("process_resident_memory_bytes")]);
      return [observation.tag === "ok" ? observation.value.levels["connections"]?.value : undefined, live.tag === "ok" ? live.value["memory"]?.value : undefined];
    };
    // the level goes from 0 to 60 on a straight line, thus its mean is 30
    const steady = [0, 10, 20, 30, 40, 50, 60].map((second) => [second, second] as const);
    expect(means(steady)).toEqual([30, 30]);
    // a missed reading and an extra burst of readings do not move the mean: the plain means are 31.7 and 36.6
    expect(means(steady.filter(([second]) => second !== 20))).toEqual([30, 30]);
    const burst = means([...steady, [51, 51], [52, 52], [53, 53]]);
    for (const mean of burst) expect(mean).toBeCloseTo(30, 9);
    // the order of the readings has no effect, and one reading gives its value
    expect(means([...steady].reverse())).toEqual([30, 30]);
    expect(means([[30, 7]])).toEqual([7, 7]);
  });

  it("gives the rate of each class as a level, for a law that reads it as one", () => {
    const { classes, levels } = sampleWorkload();
    const demand = ratesAsLevels({ classes, levels });
    expect(demand.classes).toEqual([]);
    expect(demand.levels).toEqual({ ...levels, ...Object.fromEntries(classes.map((each) => [each.id, each.rate])) });
  });
});
