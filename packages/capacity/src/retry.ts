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
