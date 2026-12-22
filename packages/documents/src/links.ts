// The links of the driver: one connection to a server on one wire, with one call in flight. Each link is made of parts
// of Node only, thus the driver in its container needs no package.

import { Agent, request, type IncomingMessage } from "node:http";
import { TOKEN, type DocumentCall, type Wire } from "./calls.ts";

/** An answer is the status of a call and the time at which its last byte came, in ns. A call that failed on its wire has the status 500. */
export interface Answer {
  readonly status: number;
  readonly t: bigint;
}

/** A link is one open connection. Its caller waits for the answer of a call before it sends the next call. */
export interface Link {
  readonly call: (call: DocumentCall) => Promise<Answer>;
  readonly close: () => void;
}

/** The address of a server. */
export interface Address {
  readonly host: string;
  readonly port: number;
}

const now = (): bigint => process.hrtime.bigint();

/** This time is the longest wait of a link for one answer, in ms. The deadline of a run is shorter in each case of the lab. */
const ANSWER_LIMIT = 600_000;

interface Reply {
  readonly status: number;
  readonly headers: IncomingMessage["headers"];
  readonly text: string;
  readonly t: bigint;
}

/** This function gives a sender of `POST` requests on one kept connection. */
const poster = ({ host, port }: Address): { readonly post: (path: string, headers: Readonly<Record<string, string>>, body: string) => Promise<Reply>; readonly close: () => void } => {
  const agent = new Agent({ keepAlive: true, maxSockets: 1 });
  const post = (path: string, headers: Readonly<Record<string, string>>, body: string): Promise<Reply> =>
    new Promise((resolve, reject) => {
      const bytes = Buffer.from(body);
      const sent = request(
        { host, port, agent, method: "POST", path, headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}`, "content-length": bytes.length, ...headers } },
        (response) => {
          const chunks: Buffer[] = [];
          response.on("data", (chunk: Buffer) => chunks.push(chunk));
          response.on("error", reject);
          response.on("end", () => {
            const t = now();
            resolve({ status: response.statusCode ?? 500, headers: response.headers, text: Buffer.concat(chunks).toString("utf8"), t });
          });
        },
      );
      sent.setTimeout(ANSWER_LIMIT, () => sent.destroy(new Error("The server gave no answer.")));
      sent.on("error", reject);
      sent.end(bytes);
    });
  return { post, close: () => agent.destroy() };
};

/** This function opens a link of JSON over HTTP. `pathOf` gives the path of an operation. */
const httpLink = (address: Address, headers: Readonly<Record<string, string>>, pathOf: (operation: string) => string): Link => {
  const { post, close } = poster(address);
  return {
    call: async ({ operation, input }) => {
      const { status, t } = await post(pathOf(operation), headers, JSON.stringify(input));
      return { status, t };
    },
    close,
  };
};

/** This function gives the JSON-RPC message of a reply of the MCP endpoint: a JSON body, or the last `data` line of an event stream. */
const messageOf = (text: string): { readonly result?: { readonly isError?: boolean }; readonly error?: unknown } => {
  const line = text.startsWith("{")
    ? text
    : text
        .split("\n")
        .findLast((each) => each.startsWith("data:") && each.length > 6)
        ?.slice(5);
  return JSON.parse(line ?? "{}") as ReturnType<typeof messageOf>;
};

/** This text is the version of MCP that the driver speaks. */
const MCP_VERSION = "2025-06-18";

/** This function opens a session of the MCP endpoint and gives its link. Each call is a `tools/call` in that session. */
const mcpLink = async (address: Address): Promise<Link> => {
  const { post, close } = poster(address);
  const accept = { accept: "application/json, text/event-stream" };
  const opened = await post(
    "/mcp",
    accept,
    JSON.stringify({ jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion: MCP_VERSION, capabilities: {}, clientInfo: { name: "capacity-driver", version: "1" } } }),
  );
  const session = opened.headers["mcp-session-id"];
  if (opened.status !== 200 || typeof session !== "string") {
    close();
    throw new Error(`The MCP endpoint opened no session: status ${opened.status}.`);
  }
  const headers = { ...accept, "mcp-session-id": session, "mcp-protocol-version": MCP_VERSION };
  await post("/mcp", headers, JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }));
  let id = 0;
  return {
    call: async ({ operation, input }) => {
      id += 1;
      const { status, text, t } = await post("/mcp", headers, JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name: `doc.${operation}`, arguments: input } }));
      if (status !== 200) return { status, t };
      const { result, error } = messageOf(text);
      return { status: result === undefined || result.isError === true || error !== undefined ? 500 : 200, t };
    },
    close,
  };
};

/** This function opens a WebSocket to the host, sends the `hello` frame and gives its link. */
const webSocketLink = async ({ host, port }: Address): Promise<Link> => {
  const socket = new WebSocket(`ws://${host}:${port}/ws?token=${TOKEN}`);
  let waiting: { readonly resolve: (answer: Answer) => void; readonly reject: (reason: Error) => void } | undefined;
  const end = (): void => {
    waiting?.reject(new Error("The WebSocket closed."));
    waiting = undefined;
  };
  await new Promise<void>((resolve, reject) => {
    socket.addEventListener("open", () => resolve(), { once: true });
    socket.addEventListener("error", () => reject(new Error("The WebSocket did not open.")), { once: true });
  });
  socket.addEventListener("close", end);
  socket.addEventListener("message", (event: MessageEvent) => {
    const t = now();
    const frame = JSON.parse(String(event.data)) as { readonly id: string; readonly type: string };
    if (frame.type === "ping") return socket.send(JSON.stringify({ id: frame.id, type: "pong" }));
    if (frame.type !== "response" && frame.type !== "error") return;
    const { resolve } = waiting ?? {};
    waiting = undefined;
    resolve?.({ status: frame.type === "response" ? 200 : 500, t });
  });
  socket.send(JSON.stringify({ id: "hello", type: "hello", protocol: 1 }));
  let id = 0;
  return {
    call: ({ operation, input }) =>
      new Promise((resolve, reject) => {
        if (socket.readyState !== WebSocket.OPEN) return reject(new Error("The WebSocket is not open."));
        waiting = { resolve, reject };
        id += 1;
        socket.send(JSON.stringify({ id: String(id), type: "request", method: { service: "doc", operation }, payload: input }));
      }),
    close: () => socket.close(),
  };
};

/** This function opens a link to a server on a wire. A link of HTTP connects at its first call. */
export const openLink = async (wire: Wire, address: Address): Promise<Link> => {
  switch (wire) {
    case "bare":
      return httpLink(address, {}, (operation) => `/doc/${operation}`);
    case "http":
      return httpLink(address, { "procedures-protocol": "1" }, (operation) => `/api/doc/${operation}`);
    case "websocket":
      return webSocketLink(address);
    case "mcp":
      return mcpLink(address);
  }
};
