// The parts that the two programs of the document service share: the flags, the store and the line `listening`.

import { memoryStore, type DocumentStore } from "@capacity/documents/store";
import { emit, fail, numberFlag } from "./lines.ts";
import { BALLAST_PIECE, ballastOf, spin, usedHeap } from "./perform.ts";

/** The start of a document program is its flags, its store and the writer of its line `listening`. */
export interface DocumentStart {
  readonly port: number;
  /** This time is the time that the server keeps an idle connection, in ms, or undefined for the default of the server. */
  readonly keepAliveTimeout: number | undefined;
  readonly store: DocumentStore;
  /** This function writes the line `listening` with the port of the listener. */
  readonly listening: (port: number, fields?: Readonly<Record<string, unknown>>) => void;
}

/**
 * This function reads the flags of a document program. They are the flags of the bare subject (node-http.main.ts). The time
 * of `--cost` goes into each call of the store, thus it is equal for the bare handler and for the host.
 */
export const documentStart = (program: string): DocumentStart => {
  const port = numberFlag("--port") ?? fail(`no --port. Usage: ${program} --port N [--ballast BYTES] [--keep-alive-timeout MS] [--cost US]`);
  const keepAliveTimeout = numberFlag("--keep-alive-timeout");
  const ballast = numberFlag("--ballast") ?? 0;
  const cost = numberFlag("--cost") ?? 0;
  const held = ballastOf(ballast);
  return {
    port,
    keepAliveTimeout,
    store: cost === 0 ? memoryStore() : memoryStore(() => spin(cost)),
    listening: (bound, fields = {}) => {
      emit("listening", { port: bound, node: process.version, pid: process.pid, ballast, cost, objects: held.length * BALLAST_PIECE, heap: usedHeap(), ...fields });
    },
  };
};
