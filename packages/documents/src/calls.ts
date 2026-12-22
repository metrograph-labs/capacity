// The calls of the document service, as data. The lab makes them, the driver sends them on each wire, and the two
// servers answer them. This file imports nothing, thus the lab and each container can load it alone.

/**
 * A wire is the way of a call to its server. `bare` is JSON over HTTP to the bare handler. `http`, `websocket` and `mcp`
 * are the three faces of the procedures host.
 */
export type Wire = "bare" | "http" | "websocket" | "mcp";

/** These wires are all the wires, the bare handler first. */
export const WIRES: readonly Wire[] = ["bare", "http", "websocket", "mcp"];

/** This text is the token of the driver. The servers map it to the tenant `TENANT`. It protects nothing: it is test data. */
export const TOKEN = "lab-driver";

/** This name is the tenant of the driver. */
export const TENANT = "lab";

/** An operation is the name of a procedure of the service, after its namespace `doc`. */
export type Operation = "get" | "list" | "put";

/** A call is one operation with its input. The driver gets it as JSON text, and it writes it as each wire needs it. */
export interface DocumentCall {
  readonly operation: Operation;
  readonly input: Readonly<Record<string, unknown>>;
}

/** This text starts the id of each document that the driver writes before a run. The bytes of its body follow. */
const SEED = "reply-";

/** This function gives a body of `bytes` letters `x`. As JSON text, it has two bytes more. */
const bodyOf = (bytes: number): string => "x".repeat(bytes);

/**
 * This function gives the call for a request with `body` bytes or a reply with `reply` bytes.
 *
 * - A request with a body is a `put` of one document. Each request writes the same document, thus the store does not grow.
 * - A request for a reply is a `get` of a document of that size. The driver writes the document before the run (`seedsOf`).
 * - With 0 and 0, the call is a `get` of a document that is not there. It is the smallest call.
 *
 * It throws a `RangeError` for a request with a body and a reply, because one operation has only one of the two.
 */
export const callOf = ({ body, reply }: { readonly body: number; readonly reply: number }): DocumentCall => {
  if (body > 0 && reply > 0) throw new RangeError(`A call of the document service has a body or a reply, not both: ${body} and ${reply} bytes.`);
  if (body > 0) return { operation: "put", input: { id: "body", body: bodyOf(body) } };
  return { operation: "get", input: { id: reply > 0 ? `${SEED}${reply}` : "absent" } };
};

/** This function gives the `put` calls that a server needs before the calls of a run: one for each document that a `get` reads. */
export const seedsOf = (calls: readonly DocumentCall[]): readonly DocumentCall[] => {
  const ids = new Set(calls.filter((call) => call.operation === "get").map((call) => String(call.input["id"])));
  return [...ids]
    .filter((id) => id.startsWith(SEED))
    .map((id): DocumentCall => ({ operation: "put", input: { id, body: bodyOf(Number(id.slice(SEED.length))) } }));
};
