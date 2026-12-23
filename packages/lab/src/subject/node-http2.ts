// The HTTP/2 subject: a server of node:http2 with no TLS. Thus its difference from the bare subject is the protocol alone.

import { constants, createServer, type Http2Server, type IncomingHttpHeaders, type ServerHttp2Stream } from "node:http2";
import { classOf } from "./class.ts";
import type { NodeHttpOptions } from "./node-http.ts";
import { perform } from "./perform.ts";

/**
 * This function makes the HTTP/2 subject: a server of `node:http2` at the defaults of Node. Each stream names its class in its
 * path. The answers are the answers of the bare subject: 200 with the reply of the class, or 400 for a request that is not correct.
 */
export const nodeHttp2 = (options: NodeHttpOptions = {}): Http2Server => {
  const cost = options.cost ?? 0;
  const server = createServer();
  server.on("stream", (stream: ServerHttp2Stream, headers: IncomingHttpHeaders) => {
    const asked = classOf(headers[":path"] ?? "");
    let read = 0;
    stream.on("data", (chunk: Buffer) => {
      read += chunk.length;
    });
    // a client that goes away ends its stream with an error, and the server stays up
    stream.on("error", () => stream.close(constants.NGHTTP2_INTERNAL_ERROR));
    stream.on("end", () => {
      if (asked === undefined || read !== asked.body) {
        stream.respond({ ":status": 400, "content-length": 0 }, { endStream: true });
        return;
      }
      perform(cost > 0 ? { ...asked, work: asked.work + cost } : asked, (reply) => {
        if (stream.destroyed) return;
        stream.respond({ ":status": 200, "content-length": reply.length });
        stream.end(reply);
      });
    });
  });
  return server;
};
