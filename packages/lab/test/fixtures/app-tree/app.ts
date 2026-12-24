/**
 * This script is the app of the tests of the lab program `app-start`. It reads its store, and it is ready at a line or
 * at a path. The variable `FIXTURE_MODE` selects the end of the app:
 *
 * - `server`: the app serves the port, and it closes the server at `SIGTERM`. The path `/ready` gives the status 200. A
 *   request `POST /items/<n>` gives the status 201 and `n` bytes, after the app read its body of 10 bytes. Each other request gives 404.
 * - `exit`: the app ends with the code 3 before the end of the watch.
 * - `fail`: the app fails at its import.
 * - `lines`: the app writes a line `fixture-write` before its ready line, and one more in two chunks after it. Then it
 *   writes a line `fixture-pass` each 10 milliseconds. It also writes a line that is not JSON and a line of another event.
 *   Its line `fixture-readings` has one reading and one item that is not a reading.
 * - `block`: the app blocks its event loop for 150 milliseconds at its import. It writes its ready line, and 300
 *   milliseconds later it blocks its event loop for 300 milliseconds.
 * - `fill-start`: the app keeps new arrays at its import, until V8 stops it at its heap limit.
 * - `fill-watch`: the app writes its ready line, and 300 milliseconds later it keeps new arrays until V8 stops it.
 * - With no mode, the app writes its ready line, and it has no listener of `SIGTERM`.
 */
import { readdirSync } from "node:fs";
import { createServer } from "node:http";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { store: { type: "string" }, port: { type: "string" } } });
const store = values.store;
if (store === undefined || store !== process.env["FIXTURE_STORE"]) throw new Error("The argument and the environment give different stores.");
const files = readdirSync(store).length;
const mode = process.env["FIXTURE_MODE"] ?? "";
if (mode === "fail") throw new Error("The fixture fails at its import.");
/** This function keeps new arrays until V8 stops the process at its heap limit. */
const fill = (): never => {
  const kept: number[][] = [];
  for (;;) kept.push(Array.from({ length: 1000 }, (_, index) => index + kept.length));
};
if (mode === "fill-start") fill();
if (mode === "server") {
  const server = createServer((request, response) => {
    let bytes = 0;
    request.on("data", (chunk: Buffer) => (bytes += chunk.length));
    request.on("end", () => {
      const item = /^\/items\/(\d+)$/.exec(request.url ?? "");
      const posted = item !== null && request.method === "POST" && bytes === 10;
      response.statusCode = posted ? 201 : request.url === "/ready" ? 200 : 404;
      response.end(posted ? "x".repeat(Number(item[1])) : undefined);
    });
  });
  server.listen(Number(values.port), "127.0.0.1");
  process.once("SIGTERM", () => {
    server.close();
    server.closeAllConnections();
  });
} else if (mode === "block") {
  /** This function keeps the event loop busy for a time in milliseconds, as a long synchronous task does. */
  const block = (ms: number): void => {
    const until = performance.now() + ms;
    while (performance.now() < until) {
      // The loop does no other work until the time ends.
    }
  };
  block(150);
  console.log(`fixture ready with ${files} files`);
  setTimeout(() => block(300), 300);
  setInterval(() => undefined, 1000);
} else if (mode === "lines") {
  console.log(JSON.stringify({ ev: "fixture-write", longestMs: 3, writeMs: 2, rowsMs: 1, wallMs: 4, cpuMs: 2 }));
  console.log(`fixture ready with ${files} files`);
  process.stdout.write('{"ev":"fixture-wr');
  process.stdout.write('ite","longestMs":7,"other":"x"}\n');
  console.log("not a JSON line");
  console.log(JSON.stringify({ ev: "fixture-other" }));
  console.log(JSON.stringify({ ev: "fixture-readings", readings: [{ series: "requests", at: "2026-11-24T12:00:00.000Z", value: 3 }, { series: "bad" }] }));
  setInterval(() => console.log(JSON.stringify({ ev: "fixture-pass" })), 10);
} else {
  console.log(`fixture ready with ${files} files`);
  if (mode === "exit") setTimeout(() => process.exit(3), 10);
  else if (mode === "fill-watch") setTimeout(fill, 300);
  else setInterval(() => undefined, 1000);
}
