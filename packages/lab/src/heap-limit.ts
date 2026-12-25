import { valueIn } from "@mark1russell7/quantity";
import { caseLevel, subjectNameOf } from "./case.ts";
import { caseValue, measured } from "./reads.ts";
import type { CaseRecord } from "./record.ts";
import { NODE_HTTP_GC } from "./subjects.ts";
import type { CheckProblem } from "./verdict.ts";

/**
 * These shares are the least and the most heap limit of V8 over the memory of its container. V8 gives the old space half of
 * the memory of a small machine, and it adds the young space. A container of 1011 MiB gave a limit of 530 MiB, the share 0.524.
 * A limit outside the shares is not a limit from the memory of the container: a flag, or a different rule of V8.
 */
export const HEAP_LIMIT_SHARES: { readonly least: number; readonly most: number } = { least: 0.5, most: 0.6 };

/** The read of the heap limit of one case: its value in bytes, or undefined when the record gives none, and its problems. */
export interface HeapLimitRead {
  readonly limit: number | undefined;
  readonly problems: readonly CheckProblem[];
}

/**
 * This function examines the heap limit of V8 in the record of a case. Only the subject `node-http-gc` gives the limit, on each Node.
 *
 * - The limit must be in `HEAP_LIMIT_SHARES` of the memory of the instance.
 * - The live heap of the case (the level `heap`) must be below the limit. Else the process stops, and the run measures no collector.
 *
 * A record of another subject, or of an older lab, gives no limit and no problem.
 */
export const heapLimitOf = (record: CaseRecord): HeapLimitRead => {
  const { case: value } = record;
  const { memory } = value.instance.resources;
  if (subjectNameOf(value) !== NODE_HTTP_GC.name || memory === undefined || !measured(record, "gc.heap.limit")) return { limit: undefined, problems: [] };
  const limit = caseValue(record, "gc.heap.limit");
  if (typeof limit !== "number") return { limit: undefined, problems: [limit] };
  const problems: CheckProblem[] = [];
  const share = limit / valueIn(memory, "B");
  const { least, most } = HEAP_LIMIT_SHARES;
  if (share < least || share > most) {
    problems.push({ code: "limit", path: value.id, message: `The heap limit of V8 is ${limit} B, the share ${share.toFixed(3)} of the memory of the container. The share must be from ${least} to ${most}.` });
  }
  const heap = caseLevel(value, "heap");
  if (heap >= limit) problems.push({ code: "limit", path: value.id, message: `The live heap of the case is ${heap} B. It must be below the heap limit of V8, ${limit} B.` });
  return { limit, problems };
};
