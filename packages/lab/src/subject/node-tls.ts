// The TLS subject: the bare server behind node:https. The handler is the handler of the bare subject, thus the difference of
// the two subjects is TLS alone.

import { createServer, type Server } from "node:https";
import { selfSigned } from "./certificate.ts";
import { nodeHttp, type NodeHttpOptions } from "./node-http.ts";

/**
 * This function makes the TLS subject: a server of `node:https` at the defaults of Node, with a new certificate. It gives the
 * answers of the bare subject (`nodeHttp`).
 */
export const nodeTls = (options: NodeHttpOptions = {}): Server => {
  const server = createServer(selfSigned());
  for (const listener of nodeHttp(options).listeners("request")) server.on("request", listener as (...args: unknown[]) => void);
  return server;
};
