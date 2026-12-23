// The driver of the protocol subjects: the open loop of @capacity/documents that sends request classes on TLS, HTTP/2 or a WebSocket.
// The client `load` of @mark1russell7/harness sends HTTP/1.1 on plain TCP only. A request of the plan is the path of its class.

import { runDriver, type DriverProgram, type Way } from "@capacity/documents/open-loop";
import { PROTOCOLS, openProtocolLink, trustOf, type Protocol } from "./protocol-links.ts";
import { EMPTY, classOf, type RequestClass } from "./subject/class.ts";

/** This function reads a request of a plan: the path of a request class. It throws for a path that is not a class. */
const askedOf = (request: string): RequestClass => {
  const asked = classOf(request);
  if (asked === undefined) throw new Error(`The request ${request.slice(0, 80)} is not the path of a request class.`);
  return asked;
};

/**
 * This function gives the way of a protocol: its links. A synthetic subject needs no call before a plan. `ca` is the certificate of
 * the TLS subject as PEM text. All links share its one read, thus a new link has no cost for it.
 */
export const protocolWay = (protocol: Protocol, ca?: string): Way<RequestClass> => {
  const trust = ca === undefined ? undefined : trustOf(ca);
  return { open: (address) => openProtocolLink(protocol, address, trust), warm: EMPTY, seeds: () => [] };
};

const PROGRAM: DriverProgram<RequestClass, Protocol> = { wires: PROTOCOLS, wayOf: protocolWay, callOf: askedOf };

/** This function starts the driver from a command line and gives its exit code. `write` gets the text of the lines. */
export const main = (argv: readonly string[], write: (text: string) => void): Promise<number> => runDriver(PROGRAM, argv, write);
