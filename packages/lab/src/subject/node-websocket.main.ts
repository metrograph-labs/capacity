// node-websocket --port N [--ballast BYTES] [--keep-alive-timeout MS] [--cost US]
//
// The program of the WebSocket subject (node-websocket.ts). It has the flags and the lines of the bare subject. A WebSocket has no
// keep-alive time, thus the program accepts the flag --keep-alive-timeout and does not use it.

import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { nodeWebSocket } from "./node-websocket.ts";
import { serveProtocol } from "./protocol.ts";

await serveProtocol("node-websocket", async ({ port, cost }) => {
  const server = nodeWebSocket(port, { cost });
  await once(server, "listening");
  return {
    port: (server.address() as AddressInfo).port,
    stop: () => {
      server.close();
      for (const client of server.clients) client.terminate();
    },
  };
});
