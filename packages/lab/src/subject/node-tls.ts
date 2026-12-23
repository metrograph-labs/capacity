// The TLS subject: the bare server behind node:https. The handler is the handler of the bare subject, thus the difference of
// the two subjects is TLS alone.

import { createServer, type Server } from "node:https";
import { nodeHttp, type NodeHttpOptions } from "./node-http.ts";

/** The key and the certificate of the server, each as PEM text. */
export interface TlsIdentity {
  readonly key: string;
  readonly cert: string;
}

/**
 * This function makes the TLS subject: a server of `node:https` at the defaults of Node, with the key and the certificate that it
 * gets. It gives the answers of the bare subject (`nodeHttp`).
 */
export const nodeTls = ({ key, cert }: TlsIdentity, options: NodeHttpOptions = {}): Server => {
  const server = createServer({ key, cert });
  for (const listener of nodeHttp(options).listeners("request")) server.on("request", listener as (...args: unknown[]) => void);
  return server;
};
