// documents-bare --port N [--ballast BYTES] [--keep-alive-timeout MS] [--cost US]
//
// The program of the bare document service: a handler on node:http and the store, with no framework. It has the flags and
// the lines of the bare subject (node-http.main.ts). It does not load the procedures host, thus its memory is the memory
// of a bare handler.

import { bareDocuments } from "@capacity/documents/bare";
import { documentStart } from "./documents.ts";
import { emit } from "./lines.ts";
import { watchLoop } from "./loop.ts";

const { port, keepAliveTimeout, store, listening } = documentStart("documents-bare");
const stopLoop = watchLoop();
const server = bareDocuments(store);
if (keepAliveTimeout !== undefined) server.keepAliveTimeout = keepAliveTimeout;

server.listen(port, "0.0.0.0", () => {
  const address = server.address();
  listening(typeof address === "object" && address !== null ? address.port : port);
});

const stop = (signal: string): void => {
  emit("stopping", { signal });
  stopLoop();
  server.close();
  server.closeAllConnections();
};
process.once("SIGTERM", () => stop("SIGTERM"));
process.once("SIGINT", () => stop("SIGINT"));
