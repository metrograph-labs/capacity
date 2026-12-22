/**
 * The document service of the lab, as data for a cell: its wires and its calls. The servers are in the entries `/bare`
 * and `/host`, and the driver is in `/driver`. Thus a container loads only its own part.
 */
export { callOf, seedsOf, TENANT, TOKEN, WIRES } from "./calls.ts";
export type { DocumentCall, Operation, Wire } from "./calls.ts";
