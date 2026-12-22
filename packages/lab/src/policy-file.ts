/**
 * This module makes the scale policy files of the package `capacity`. A policy file is the scale rule of an app for
 * infrastructure code. It gives the size of an instance, the lowest and the highest count, and each metric that adds an
 * instance. The function `scalePolicy` of the package gives it from the laws. The file also holds its inputs, so a test can
 * make it again.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { scalePolicy, type ScalePolicy, type ScalePolicyModel } from "@mark1russell7/capacity";
import { readScalePolicy } from "@mark1russell7/capacity/schema";
import { compositionsOf, scalePartsOf } from "./scale-line.ts";

/** This suffix is the suffix of a scale policy file of the folder `limits`. The name of the file is the id of the policy and the suffix. */
export const POLICY_SUFFIX = ".scale.json";

/** This function reads a scale policy file. It throws an `Error` for a file that `readScalePolicy` does not accept. */
export const policyFrom = (file: string): ScalePolicy => {
  const found = readScalePolicy(JSON.parse(readFileSync(file, "utf8")));
  if (found.tag === "err") throw new Error(`The file ${file} is not a correct policy:\n${found.error.map((each) => `  ${each.path}: ${each.message}`).join("\n")}`);
  return found.value;
};

/** This function gives the scale model of a policy from the package folder `root`: its instance, its limits and its laws. */
export const policyModel = (root: string, { id, instance: { id: size }, source }: ScalePolicy): ScalePolicyModel => {
  const { instances, limits, catalog } = scalePartsOf(root, [size], source.limits);
  const [instance] = instances;
  const [set] = limits;
  if (instance === undefined || set === undefined) throw new Error(`The policy "${id}" has no instance or no limit set.`);
  return { instance, limits: set.limits, compositions: compositionsOf(catalog, source.compositions), catalog };
};

/**
 * This function reads a scale policy file, and it gives the policy of its inputs from the laws of the package of the file. It
 * throws each `Error` of `policyFrom` and `policyModel`, and one for a problem of `scalePolicy`.
 */
export const expectedScalePolicy = (file: string): { readonly read: ScalePolicy; readonly expected: ScalePolicy } => {
  const read = policyFrom(file);
  const { source, given, whole, least, loads, id, title } = read;
  const expected = scalePolicy({ id, title, source }, policyModel(join(file, "..", ".."), read), loads, { given, whole, least });
  if (expected.tag === "err") throw new Error(`The policy "${id}" has a problem: ${expected.error.path}: ${expected.error.message}`);
  return { read, expected: expected.value };
};
