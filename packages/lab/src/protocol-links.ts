// The links of the driver of the protocol subjects: one connection on one protocol, with one request class in flight. Each link is
// made of parts of Node only, thus the driver in its container needs no package.

import { connect } from "node:http2";
import { Agent, request } from "node:https";
import { createSecureContext, type SecureContext } from "node:tls";
import type { Address, Answer, LinkOf } from "@capacity/documents/open-loop";
import { pathOf, type RequestClass } from "./subject/class.ts";

/**
 * A protocol is the way of a request class to a protocol subject. `tls` is HTTP/1.1 on TLS. `http2` is HTTP/2 with no TLS.
 * `websocket` is one binary frame for each request.
 */
export type Protocol = "tls" | "http2" | "websocket";

/** These protocols are all the protocols. */
export const PROTOCOLS: readonly Protocol[] = ["tls", "http2", "websocket"];

/** This name is the DNS name of the certificate of the TLS subject. The address of the subject changes with its container, and this name does not. */
export const TLS_NAME = "lab-subject";

/** This function gives the trust of a driver in one certificate, as PEM text. The driver then trusts no other certificate. */
export const trustOf = (ca: string): SecureContext => createSecureContext({ ca });

const now = (): bigint => process.hrtime.bigint();

/** This time is the longest wait of a link for one answer, in ms. The deadline of a run is shorter in each case of the lab. */
const ANSWER_LIMIT = 600_000;

/** This function gives an answer. A reply with a size that is not the size of the class has the status 500. */
const answerOf = (asked: RequestClass, status: number, bytes: number, t: bigint): Answer => ({ status: status === 200 && bytes !== asked.reply ? 500 : status, t });

/** The text of a request is its path, its method and its body. */
interface Text {
  readonly path: string;
  readonly method: "GET" | "POST";
  readonly body: Buffer;
}

const texts = new WeakMap<RequestClass, Text>();

/** This function gives the text of a request class. It makes the text of one class one time, thus a large body is one buffer. */
const wireTextOf = (asked: RequestClass): Text => {
  const known = texts.get(asked);
  if (known !== undefined) return known;
  const text: Text = { path: pathOf(asked), method: asked.body === 0 ? "GET" : "POST", body: Buffer.alloc(asked.body, "x") };
  texts.set(asked, text);
  return text;
};

/**
 * This function gives a link of HTTP/1.1 on TLS. Its agent is new, thus a new link has no session of TLS and does a full handshake.
 * The handshake fails when the server has another certificate than `trust`, or a certificate for another name than `TLS_NAME`.
 */
const tlsLink = ({ host, port }: Address, trust: SecureContext | undefined): LinkOf<RequestClass> => {
  if (trust === undefined) throw new Error("A link of TLS needs the certificate of its server (--ca).");
  const agent = new Agent({ keepAlive: true, maxSockets: 1, secureContext: trust, servername: TLS_NAME });
  return {
    call: (asked) =>
      new Promise((resolve, reject) => {
        const { path, method, body } = wireTextOf(asked);
        const sent = request({ host, port, agent, method, path, ...(body.length === 0 ? {} : { headers: { "content-length": body.length } }) }, (response) => {
          let bytes = 0;
          response.on("data", (chunk: Buffer) => {
            bytes += chunk.length;
          });
          response.on("error", reject);
          response.on("end", () => resolve(answerOf(asked, response.statusCode ?? 500, bytes, now())));
        });
        sent.setTimeout(ANSWER_LIMIT, () => sent.destroy(new Error("The server gave no answer.")));
        sent.on("error", reject);
        sent.end(body.length === 0 ? undefined : body);
      }),
    close: () => agent.destroy(),
  };
};

/** This function opens a session of HTTP/2 and gives its link. Each request is one stream of the session. */
const http2Link = async ({ host, port }: Address): Promise<LinkOf<RequestClass>> => {
  const session = connect(`http://${host}:${port}`);
  await new Promise<void>((resolve, reject) => {
    session.once("error", reject);
    session.once("connect", () => resolve());
  });
  // each stream gives the error of its session, thus the link needs no action here
  session.on("error", () => undefined);
  return {
    call: (asked) =>
      new Promise((resolve, reject) => {
        const { path, method, body } = wireTextOf(asked);
        const stream = session.request({ ":path": path, ":method": method, ...(body.length === 0 ? {} : { "content-length": body.length }) }, { endStream: body.length === 0 });
        let status = 500;
        let bytes = 0;
        let ended = false;
        stream.on("response", (headers) => {
          status = headers[":status"] ?? 500;
        });
        stream.on("data", (chunk: Buffer) => {
          bytes += chunk.length;
        });
        stream.on("end", () => {
          ended = true;
          resolve(answerOf(asked, status, bytes, now()));
        });
        stream.on("error", reject);
        stream.on("close", () => {
          if (!ended) reject(new Error("The stream closed with no answer."));
        });
        if (body.length > 0) stream.end(body);
      }),
    close: () => session.close(),
  };
};

/** This byte ends the path of a request in its frame: a line feed. */
const PATH_END = "\n";

const frames = new WeakMap<RequestClass, Buffer<ArrayBuffer>>();

/** This function gives the frame of a request class: its path, a line feed and its body. It makes the frame of one class one time. */
const frameOf = (asked: RequestClass): Buffer<ArrayBuffer> => {
  const frame = frames.get(asked) ?? Buffer.concat([Buffer.from(`${pathOf(asked)}${PATH_END}`), wireTextOf(asked).body]);
  frames.set(asked, frame);
  return frame;
};

/** This function opens a WebSocket and gives its link. */
const webSocketLink = async ({ host, port }: Address): Promise<LinkOf<RequestClass>> => {
  const socket = new WebSocket(`ws://${host}:${port}/`);
  socket.binaryType = "arraybuffer";
  let waiting: { readonly asked: RequestClass; readonly resolve: (answer: Answer) => void; readonly reject: (reason: Error) => void } | undefined;
  await new Promise<void>((resolve, reject) => {
    socket.addEventListener("open", () => resolve(), { once: true });
    socket.addEventListener("error", () => reject(new Error("The WebSocket did not open.")), { once: true });
  });
  socket.addEventListener("close", () => {
    waiting?.reject(new Error("The WebSocket closed."));
    waiting = undefined;
  });
  socket.addEventListener("message", (event: MessageEvent) => {
    const t = now();
    const call = waiting;
    waiting = undefined;
    if (call === undefined) return;
    const data = event.data as ArrayBuffer | string;
    call.resolve(typeof data === "string" ? { status: Number(data), t } : answerOf(call.asked, 200, data.byteLength, t));
  });
  return {
    call: (asked) =>
      new Promise((resolve, reject) => {
        if (socket.readyState !== WebSocket.OPEN) return reject(new Error("The WebSocket is not open."));
        waiting = { asked, resolve, reject };
        socket.send(frameOf(asked));
      }),
    close: () => socket.close(),
  };
};

/** This function opens a link to a protocol subject. A link of TLS connects at its first call, and it needs `trust` (`trustOf`). */
export const openProtocolLink = async (protocol: Protocol, address: Address, trust?: SecureContext): Promise<LinkOf<RequestClass>> => {
  switch (protocol) {
    case "tls":
      return tlsLink(address, trust);
    case "http2":
      return http2Link(address);
    case "websocket":
      return webSocketLink(address);
  }
};
