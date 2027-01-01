/**
 * The check of the packages of the laws. A law holds for the versions of the packages of its run. When the lockfile gives newer
 * versions, the law tells the cost of code that nobody uses. Then this check gives a problem, and the law needs a new Lab run.
 */
import type { Law } from "@mark1russell7/capacity";
import { SUBJECTS } from "./case.ts";
import { LAW_PACKAGES, packageConditionsOf, startPackages, type PackageVersions } from "./packages.ts";
import { subjectPackages } from "./subjects.ts";

/** A stale law has a package of another version than the lockfile, or it has no version of a package that its run loads. */
export interface StaleLaw {
  readonly law: string;
  /** This name is the name of the condition of the package, for example `service`. */
  readonly package: string;
  /** This text is the version of the run, or null when the law does not tell it. */
  readonly measured: string | null;
  /** This text is the version that the lockfile gives the program of the law. */
  readonly locked: string;
}

/** The versions that a check compares the laws with. */
export interface LockedPackages {
  /** This text is the version of `@mark1russell7/harness` of the lab. */
  readonly harness: string;
  /** This function gives the packages of the program of a law. The default is `lawProgramPackages`, which reads the installed packages. */
  readonly of?: (law: Law) => PackageVersions | undefined;
}

/** This function tells if a law is the law of a start. Such a law has the condition `start` (`START_CONDITIONS`), and no harness ran its cases. */
const isStartLaw = (law: Law): boolean => law.conditions["start"] !== undefined;

/**
 * This function gives the installed packages that the program of a law loads. The law of a start has the start program, and a law of load has
 * a subject of `SUBJECTS`. A subject on another Node (`node-http-node26`) has the packages of its base. It gives undefined for an unknown subject.
 */
export const lawProgramPackages = (law: Law): PackageVersions | undefined => {
  if (isStartLaw(law)) return startPackages();
  const subject = SUBJECTS[law.subject.replace(/-node\d+$/, "")];
  return subject === undefined ? undefined : subjectPackages(subject);
};

/**
 * This function gives each package of each law that does not have the version of the lockfile. A law of load also needs the version of the harness.
 * A law compares only the packages that its program loads. Thus a new service gives no stale law of the bare server.
 *
 * It throws a `RangeError` for a law of an unknown subject, because such a law has no check.
 */
export const staleLaws = (laws: readonly Law[], { harness, of = lawProgramPackages }: LockedPackages): readonly StaleLaw[] =>
  laws.flatMap((law) => {
    const packages = of(law);
    if (packages === undefined) throw new RangeError(`The law "${law.id}" has the subject "${law.subject}", which the lab does not know. Its packages have no check.`);
    const locked = { ...(isStartLaw(law) ? {} : { harness }), ...packageConditionsOf(packages) };
    return Object.entries(locked).flatMap(([name, version]) => {
      const measured = law.conditions[name];
      return measured === version ? [] : [{ law: law.id, package: name, measured: measured === undefined ? null : String(measured), locked: String(version) }];
    });
  });

/** This function gives the stale laws as Markdown: one line for each law, with each package that differs. */
export const staleLawsSummaryOf = (stale: readonly StaleLaw[]): string => {
  if (stale.length === 0) return "Each law is from the packages of the lockfile.\n";
  const byLaw = new Map<string, StaleLaw[]>();
  for (const each of stale) byLaw.set(each.law, [...(byLaw.get(each.law) ?? []), each]);
  const lines = [...byLaw].map(([law, own]) => `- \`${law}\`: ${own.map((each) => `\`${each.package}\` ${each.measured ?? "has no version"}, and the lockfile has ${each.locked}`).join("; ")}`);
  return [`### The laws from other packages than the lockfile: ${byLaw.size}`, "", ...lines, ""].join("\n");
};

/** These names are the packages of the check: the harness and the packages of `LAW_PACKAGES`. */
export const CHECKED_PACKAGES: readonly string[] = ["harness", ...Object.keys(LAW_PACKAGES)];
