// node-tls --port N [--ballast BYTES] [--keep-alive-timeout MS] [--cost US]
//
// The program of the TLS subject (node-tls.ts). It has the flags and the lines of the bare subject. Its key and its certificate are
// the files key.pem and cert.pem in the folder of the program. The lab makes the two for each cell.

import { once } from "node:events";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { nodeTls } from "./node-tls.ts";
import { serveProtocol } from "./protocol.ts";

const [key, cert] = ["./key.pem", "./cert.pem"].map((name) => readFileSync(new URL(name, import.meta.url), "utf8")) as [string, string];

await serveProtocol("node-tls", async ({ port, cost, keepAliveTimeout }) => {
  const server = nodeTls({ key, cert }, { cost });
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
