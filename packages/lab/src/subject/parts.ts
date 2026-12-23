// The parts of the service runner that a case can add to the service subject: loops, checks, the decisions of a
// limiter and retries. Each part does no work of its own. Thus the added cost is the cost of the runner.

import type { Server } from "node:http";
import { retry, type service } from "@mark1russell7/service";
import { realClock } from "@mark1russell7/service/clock";
import { keyedLimiter, memoryStore } from "@mark1russell7/service/limiter";
import { loop, type Schedule } from "@mark1russell7/service/loop";

/** This record tells how many parts a subject holds. Each value is a whole number, 0 or more. */
export interface PartAmounts {
  /** This count is the loops of the process. Each loop starts one empty round in each period. */
  readonly loops: number;
  /** This count is the active checks of the service. Each check passes at once in each period. */
  readonly checks: number;
  /** This time is the period of each loop and each check, in ms. A subject with a loop or a check needs a value above 0. */
  readonly period: number;
  /** This count is the decisions of a limiter for each request. The limiter permits each one. */
  readonly decisions: number;
  /** This count is the retries for each request. Each one starts 1 ms after the try that failed. */
  readonly retries: number;
}

/** This record is a subject with no added part. */
export const NO_PARTS: PartAmounts = { loops: 0, checks: 0, period: 0, decisions: 0, retries: 0 };

/** This count is the keys of the limiter. The requests use them in turn. */
export const LIMITER_KEYS = 64;

/** This record counts the work of the parts from the start of the subject. */
export interface PartCounts {
  rounds: number;
  checks: number;
  decisions: number;
  refused: number;
  retries: number;
}

/** The parts of a subject are their counts, a function that starts them, and a function that stops the loops. */
export interface Parts {
  readonly counts: PartCounts;
  start(): void;
  stop(): Promise<void>;
}

const ms = (value: number): { readonly value: number; readonly unit: string } => ({ value, unit: "ms" });
const count = (value: number): { readonly value: number; readonly unit: string } => ({ value, unit: "count" });

/**
 * This function gives the schedule of each loop: one round in each period from the planned start, with no jitter and no
 * backoff. The first rounds spread over one period, thus the loops do not start together.
 */
export const partSchedule = (period: number, index: number, loops: number): Schedule => ({
  from: "start",
  period: ms(period),
  jitter: 0,
  first: ms((period * index) / loops),
  timeout: ms(period),
  backoff: null,
  overlap: "skip",
  lanes: 1,
  budget: null,
  hold: false,
  stable: null,
});

/**
 * This function adds parts to a service that did not start. It gives the parts, with the counts of their work.
 *
 * - The checks join the service: each one is a check of the local state with no gate. The health runtime starts and stops them.
 * - The loops start at `start` and end at `stop`.
 * - The decisions and the retries occur at the start of each request, before its work. The retries do not delay the reply.
 * - `start` adds them to the server, and a caller starts the parts after the service runs. The transport of the runner refuses
 *   a server that has a listener of its own at the startup.
 * - The function throws a `RangeError` for a loop or a check with no period.
 */
export const addParts = (subject: { readonly server: Server; readonly service: ReturnType<typeof service> }, amounts: PartAmounts): Parts => {
  const { loops, checks, period, decisions, retries } = amounts;
  if (loops + checks > 0 && !(period > 0)) throw new RangeError("A subject with a loop or a check needs a period above 0 ms.");
  const counts: PartCounts = { rounds: 0, checks: 0, decisions: 0, refused: 0, retries: 0 };

  for (let index = 0; index < checks; index += 1) {
    subject.service.check(
      { name: `part-check-${index}`, dependency: null, step: "local-state", ownConnection: false, gates: null, poll: { interval: ms(period), timeout: ms(period), jitter: 0 } },
      () => {
        counts.checks += 1;
        return "ok";
      },
    );
  }

  const made = Array.from({ length: loops }, (_, index) =>
    loop(
      partSchedule(period, index, loops),
      () => {
        counts.rounds += 1;
      },
      { name: `part-loop-${index}` },
    ),
  );

  const atRequest: (() => void)[] = [];
  if (decisions > 0) {
    // the bucket permits more than a load can ask, thus each decision is a permitted take
    const limiter = keyedLimiter(
      "part-limiter",
      {
        key: "connection",
        policy: { type: "token-bucket", rate: { value: 1e9, unit: "count/s" }, burst: count(1e9) },
        store: { kind: "local" },
        evict: { maxKeys: count(LIMITER_KEYS) },
      },
      memoryStore(realClock),
    );
    let request = 0;
    atRequest.push(() => {
      const key = String(request % LIMITER_KEYS);
      request += 1;
      for (let each = 0; each < decisions; each += 1) {
        counts.decisions += 1;
        if (!limiter.tryTakeSync(key).allowed) counts.refused += 1;
      }
    });
  }

  if (retries > 0) {
    const failed = new Error("The try fails, thus the next one is a retry.");
    atRequest.push(() => {
      void retry(
        (attempt) => {
          if (attempt > 1) counts.retries += 1;
          return attempt <= retries ? Promise.reject(failed) : Promise.resolve();
        },
        { tries: retries + 1, base: 1, factor: 1, cap: 1 },
      );
    });
  }

  return {
    counts,
    start: () => {
      for (const each of atRequest) subject.server.prependListener("request", each);
      for (const each of made) each.start();
    },
    stop: async () => {
      await Promise.all(made.map((each) => each.stop()));
    },
  };
};
