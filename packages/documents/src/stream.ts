// The stream of a plan and the lines of a driver: the types that the open loop and the processes of a driver share.

/** The connections of a stream are the size of its pool, or `fresh` for a new connection for each arrival. */
export type StreamConnections = number | "fresh";

/** A stream of a plan is its key, its calls and its connections. The times of its arrivals are in ms from the start. */
export interface StreamOf<C> {
  readonly key: string;
  readonly times: readonly number[];
  readonly calls: readonly C[];
  readonly size: StreamConnections;
  /** The number of each arrival in the plan, for a stream that is a part of a stream of the plan. The default is the index in `times`. */
  readonly numbers?: readonly number[];
}

/** This function writes one line of the driver: the event, its time in ns on CLOCK_MONOTONIC, and its fields. */
export type Emit = (ev: string, t: bigint, fields?: Readonly<Record<string, unknown>>) => void;
