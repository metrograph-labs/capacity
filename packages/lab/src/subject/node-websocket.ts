// The WebSocket subject: a server of the package ws. One binary frame is one request, and one frame is its reply.

import { WebSocketServer } from "ws";
import { classOf } from "./class.ts";
import type { NodeHttpOptions } from "./node-http.ts";
import { perform } from "./perform.ts";

/** This byte ends the path of a request in its frame: a line feed. The body follows it. */
const PATH_END = 0x0a;

/**
 * This function makes the WebSocket subject: a server of `ws` at its defaults, on a port. The frame of a request is the path of its
 * class, a line feed and the body. The reply is a binary frame with the reply of the class. A request that is not correct gets
 * the text frame `400`.
 */
export const nodeWebSocket = (port: number, options: NodeHttpOptions = {}): WebSocketServer => {
  const cost = options.cost ?? 0;
  const server = new WebSocketServer({ port });
  server.on("connection", (socket) => {
    // a client that goes away gives an error on its socket, and the server stays up
    socket.on("error", () => socket.terminate());
    socket.on("message", (data) => {
      const frame = data as Buffer;
      const cut = frame.indexOf(PATH_END);
      const asked = cut < 0 ? undefined : classOf(frame.toString("latin1", 0, cut));
      if (asked === undefined || frame.length - cut - 1 !== asked.body) {
        socket.send("400");
        return;
      }
      perform(cost > 0 ? { ...asked, work: asked.work + cost } : asked, (reply) => socket.send(reply, { binary: true }));
    });
  });
  return server;
};
