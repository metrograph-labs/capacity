// node-tls --port N [--ballast BYTES] [--keep-alive-timeout MS] [--cost US]
//
// The program of the TLS subject (node-tls.ts). It has the flags and the lines of the bare subject.

import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { nodeTls } from "./node-tls.ts";
import { serveProtocol } from "./protocol.ts";

await serveProtocol("node-tls", async ({ port, cost, keepAliveTimeout }) => {
  const server = nodeTls({ cost });
  if (keepAliveTimeout !== undefined) server.keepAliveTimeout = keepAliveTimeout;
  await once(server.listen(port, "0.0.0.0"), "listening");
  return {
    port: (server.address() as AddressInfo).port,
    stop: () => {
      server.close();
      server.closeAllConnections();
    },
  };
});
