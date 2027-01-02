/**
 * This function gives the factor of the load of a client that retries: the mean count of tries for each request. A try fails with the
 * chance `failure`, and the client makes at most `tries` tries, the first try included. The factor is
 * `1 + f + f² + … + f^(n − 1)`.
 *
 * - With no failure, the factor is 1. When each try fails, the factor is `tries`.
 * - Layers of clients that each retry multiply their factors. Three layers of 3 tries send 27 requests when each try fails.
 * - The function takes each failure as independent. In an overload, more load makes more failures. Thus the factor is then the least factor.
 * - `scaleDemand` with this factor gives the demand of the service. The CPU time of the retries in the client is a different cost.
 *
 * The function throws a `RangeError` for a chance outside 0 to 1. It also throws one for a count of tries that is not a whole number of 1 or more.
 */
export const retryFactor = (failure: number, tries: number): number => {
  if (!(failure >= 0 && failure <= 1)) throw new RangeError(`The chance of a failure is ${failure}. It is a number from 0 to 1.`);
  if (!Number.isSafeInteger(tries) || tries < 1) throw new RangeError(`The count of tries is ${tries}. It is a whole number of 1 or more.`);
  return failure === 1 ? tries : -Math.expm1(tries * Math.log(failure)) / (1 - failure);
};

/** The load of a client that retries, at one chance of a failure. */
export interface RetryLoad {
  /** This number is the mean count of tries for each request: `retryFactor`. */
  readonly factor: number;
  /** This number is the share of the requests that get a good answer in their tries, from 0 to 1. */
  readonly answered: number;
  /** This number is the count of tries that arrive at the service for one good answer. It is `Infinity` when no try gets one. */
  readonly arrivals: number;
}

/**
 * This function gives the load that a client with retries puts on a service, for each request and for each good answer. A try fails with the
 * chance `failure`, and the client makes at most `tries` tries, the first try included.
 *
 * - `factor` is `(1 − f^n) / (1 − f)`, and `answered` is `1 − f^n`.
 * - `arrivals` is `factor / answered`, thus `1 / (1 − f)`. The count of tries is not in it. More tries make more requests good, and each good
 *   answer has the same load.
 * - A client that waits for each good answer sees `arrivals − 1` failed tries for it. A failure of 50 % gives one, and a failure of 90 % gives nine.
 *
 * The function takes each failure as independent, as `retryFactor` does, and it throws the same errors.
 */
export const retryLoad = (failure: number, tries: number): RetryLoad => ({
  factor: retryFactor(failure, tries),
  answered: failure === 1 ? 0 : -Math.expm1(tries * Math.log(failure)),
  arrivals: 1 / (1 - failure),
});
