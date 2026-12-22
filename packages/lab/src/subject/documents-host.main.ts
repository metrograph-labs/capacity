// documents-host --port N [--ballast BYTES] [--keep-alive-timeout MS] [--cost US]
//
// The program of the document service on the procedures host, with the faces HTTP, WebSocket and MCP on one listener. It has
// the flags and the lines of the bare subject (node-http.main.ts). The service owns SIGTERM and SIGINT, and the program
// writes `stopping` at the signal.

import { documentHost } from "@capacity/documents/host";
import { documentStart } from "./documents.ts";
import { emit } from "./lines.ts";
import { watchLoop } from "./loop.ts";

const { port, keepAliveTimeout, store, listening } = documentStart("documents-host");
const stopLoop = watchLoop();
const { host, service } = documentHost(store, { port, ...(keepAliveTimeout === undefined ? {} : { keepAliveTimeout }) });

const stopping = (signal: string): void => {
  emit("stopping", { signal });
  stopLoop();
};
process.once("SIGTERM", () => stopping("SIGTERM"));
process.once("SIGINT", () => stopping("SIGINT"));

const life = await service.run();
const http = host.info.endpoints().find((endpoint) => endpoint.address.startsWith("http"));
listening(http === undefined ? port : Number(new URL(http.address).port), { state: life.state });
