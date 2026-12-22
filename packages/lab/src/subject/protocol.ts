// The parts that the programs of the protocol subjects share: the flags, the ballast, the lines and the stop. The flags and the
// lines are the flags and the lines of the bare subject (node-http.main.ts).

import { emit, fail, numberFlag } from "./lines.ts";
import { watchLoop } from "./loop.ts";
import { BALLAST_PIECE, ballastOf, usedHeap } from "./perform.ts";

/** The flags of a server of a protocol subject. */
export interface ProtocolFlags {
  readonly port: number;
  /** This time is the added CPU time of each request, in us. */
  readonly cost: number;
  /** This time is the time that the server keeps an idle connection, in ms, or undefined for the default of the server. */
  readonly keepAliveTimeout: number | undefined;
}

/** An open server gives its port and its stop. The stop closes the listener and each connection. */
export interface OpenServer {
  readonly port: number;
  readonly stop: () => void;
}

/**
 * This function is the program of a protocol subject. It reads the flags, holds the ballast, watches the event loop and opens the
 * server. Then it writes `listening`. At SIGTERM or SIGINT, it writes `stopping` and stops the server.
 */
export const serveProtocol = async (program: string, open: (flags: ProtocolFlags) => Promise<OpenServer>): Promise<void> => {
  const port = numberFlag("--port") ?? fail(`no --port. Usage: ${program} --port N [--ballast BYTES] [--keep-alive-timeout MS] [--cost US]`);
  const ballast = numberFlag("--ballast") ?? 0;
  const cost = numberFlag("--cost") ?? 0;
  const held = ballastOf(ballast);
  const stopLoop = watchLoop();
  const server = await open({ port, cost, keepAliveTimeout: numberFlag("--keep-alive-timeout") });
  const stop = (signal: string): void => {
    emit("stopping", { signal });
    stopLoop();
    server.stop();
  };
  process.once("SIGTERM", () => stop("SIGTERM"));
  process.once("SIGINT", () => stop("SIGINT"));
  emit("listening", { port: server.port, node: process.version, pid: process.pid, ballast, cost, objects: held.length * BALLAST_PIECE, heap: usedHeap() });
};
