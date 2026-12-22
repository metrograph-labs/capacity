// node-http2 --port N [--ballast BYTES] [--keep-alive-timeout MS] [--cost US]
//
// The program of the HTTP/2 subject (node-http2.ts). It has the flags and the lines of the bare subject. A session of HTTP/2 has
// no keep-alive time by default, thus the flag --keep-alive-timeout sets the time-out of an idle session.

import { once } from "node:events";
import type { ServerHttp2Session } from "node:http2";
import type { AddressInfo } from "node:net";
import { nodeHttp2 } from "./node-http2.ts";
import { serveProtocol } from "./protocol.ts";

await serveProtocol("node-http2", async ({ port, cost, keepAliveTimeout }) => {
  const server = nodeHttp2({ cost });
  if (keepAliveTimeout !== undefined) server.setTimeout(keepAliveTimeout);
  const sessions = new Set<ServerHttp2Session>();
  server.on("session", (session) => {
    sessions.add(session);
    session.once("close", () => sessions.delete(session));
  });
  await once(server.listen(port, "0.0.0.0"), "listening");
  return {
    port: (server.address() as AddressInfo).port,
    stop: () => {
      server.close();
      for (const session of sessions) session.destroy();
    },
  };
});
