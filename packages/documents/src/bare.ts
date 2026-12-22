// The bare handler of the document service: a server of node:http and the store, with no framework. It is the base of
// the comparison, thus it does only what each caller needs: the token, the JSON of the two bodies and the store.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { isRecord } from "@mark1russell7/optional/read";
import { TENANT, TOKEN } from "./calls.ts";
import { MAX_PAGE, type DocumentStore } from "./store.ts";

/** An operation of the bare handler gives its output, or undefined for an input that is not correct. */
type Handler = (store: DocumentStore, input: Readonly<Record<string, unknown>>) => Promise<unknown> | undefined;

const isId = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 256;

/** The operations by their path. A `Map` has no key of a prototype, thus the path of a request finds only these three. */
const HANDLERS: ReadonlyMap<string, Handler> = new Map<string, Handler>([
  ["/doc/put", (store, { id, body }) => (isId(id) ? store.put(TENANT, id, body) : undefined)],
  ["/doc/get", (store, { id }) => (isId(id) ? store.get(TENANT, id).then((doc) => ({ doc: doc ?? null })) : undefined)],
  [
    "/doc/list",
    (store, { after, limit }) =>
      (after === null || isId(after)) && typeof limit === "number" && Number.isInteger(limit) && limit >= 1 && limit <= MAX_PAGE
        ? store.list(TENANT, { after: after ?? undefined, limit }).then((docs) => ({ docs }))
        : undefined,
  ],
]);

const send = (response: ServerResponse, status: number, value: unknown): void => {
  const text = Buffer.from(JSON.stringify(value));
  response.writeHead(status, { "content-type": "application/json", "content-length": text.length }).end(text);
};

/** This function parses JSON text that holds an object. It gives undefined for each other text. */
const inputOf = (text: string): Readonly<Record<string, unknown>> | undefined => {
  try {
    const value: unknown = JSON.parse(text);
    return isRecord(value) ? value : undefined;
  } catch {
    return undefined;
  }
};

/**
 * This function makes the bare handler over a store: `POST /doc/<operation>` with the input as JSON. The reply is the
 * output as JSON.
 *
 * - A request with no correct token gets 401.
 * - A path that is not an operation gets 404, and an input that is not correct gets 400.
 * - A failure of the store gets 500.
 */
export const bareDocuments = (store: DocumentStore): Server =>
  createServer((request: IncomingMessage, response: ServerResponse) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      if (request.headers.authorization !== `Bearer ${TOKEN}`) return send(response, 401, { error: "The request has no correct token." });
      const handler = HANDLERS.get(request.url ?? "");
      if (typeof handler !== "function" || request.method !== "POST") return send(response, 404, { error: "The path is not an operation." });
      const input = inputOf(Buffer.concat(chunks).toString("utf8"));
      const output = input === undefined ? undefined : handler(store, input);
      if (output === undefined) return send(response, 400, { error: "The input is not correct." });
      output.then(
        (value) => send(response, 200, value),
        () => send(response, 500, { error: "The store failed." }),
      );
    });
  });
