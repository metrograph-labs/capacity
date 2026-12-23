// The driver of the document service: an open loop (open-loop.ts) that sends the same calls on each wire. It opens a session
// of MCP or a WebSocket, which the client `load` of the harness cannot do. It writes the documents that the plan reads before a run.

import { WIRES, seedsOf, type DocumentCall, type Wire } from "./calls.ts";
import { openLink } from "./links.ts";
import { openLoop, readStreams, runDriver, type DriverProgram, type OpenLoopOptions, type StreamOf, type Way } from "./open-loop.ts";

export { WARM_CALLS, type Emit } from "./open-loop.ts";

/** A stream of a plan of the document service has document calls. */
export type DriverStream = StreamOf<DocumentCall>;

/** This function reads a request of a plan: a `DocumentCall` as JSON. */
const callOf = (request: string): DocumentCall => JSON.parse(request) as DocumentCall;

/** This function reads the streams of the text of a plan. It throws for another format, and for a stream with no pool. */
export const streamsOf = (text: string): readonly DriverStream[] => readStreams(text, callOf);

/** This function gives the way of a wire: its links, and the documents that a plan reads. */
const wayOf = (wire: Wire): Way<DocumentCall> => ({ open: (address) => openLink(wire, address), warm: { operation: "get", input: { id: "absent" } }, seeds: seedsOf });

/** The options of one run of the driver. */
export interface DriveOptions extends Omit<OpenLoopOptions<DocumentCall>, "address" | "way"> {
  readonly host: string;
  readonly port: number;
  readonly wire: Wire;
}

/** This function does one run: it opens the connections, writes the documents, waits for `go` and sends each stream. */
export const drive = ({ host, port, wire, ...rest }: DriveOptions): Promise<void> => openLoop({ ...rest, address: { host, port }, way: wayOf(wire) });

const PROGRAM: DriverProgram<DocumentCall, Wire> = { wires: WIRES, wayOf, callOf };

/** This function starts the driver from a command line and gives its exit code. `write` gets the text of the lines. */
export const main = (argv: readonly string[], write: (text: string) => void): Promise<number> => runDriver(PROGRAM, argv, write);
