// The procedures of the document service and the policy of its host.

import { ProcedureRegistry, ServerError, defineProcedure, hostPolicy, type HostPolicy, type ProcedureContext } from "@procedures/client";
import { z } from "zod";
import { TENANT, TOKEN } from "./calls.ts";
import { MAX_PAGE, type DocumentStore } from "./store.ts";

/** This name tells how a caller got its principal. */
const VIA = "tenant-token";

const id = z.string().min(1).max(256);
const document = z.object({ id, body: z.unknown(), version: z.number().int().positive() });

/** This function gives the tenant of a call from its principal. The input of a call cannot name a tenant. */
const tenantOf = (context: ProcedureContext): string => {
  const { principal } = context;
  if (principal?.via !== VIA) throw new ServerError("The call has no tenant.", "UNAUTHORIZED", false);
  return principal.id;
};

/** This function gives a registry with the procedures `doc.put`, `doc.get` and `doc.list` over a store. */
export const documentRegistry = (store: DocumentStore): ProcedureRegistry => {
  const registry = new ProcedureRegistry();
  registry.registerAll([
    defineProcedure({
      path: ["doc", "put"],
      input: z.object({ id, body: z.unknown() }),
      output: z.object({ version: z.number().int().positive() }),
      metadata: { description: "This procedure writes the body of a document and gives its new version.", effects: { reads: [], writes: ["docs"] } },
      handler: (input, context) => store.put(tenantOf(context), input.id, input.body),
    }),
    defineProcedure({
      path: ["doc", "get"],
      input: z.object({ id }),
      output: z.object({ doc: document.nullable() }),
      metadata: { description: "This procedure gives a document of the tenant, or null.", effects: { reads: ["docs"], writes: [], idempotent: true } },
      handler: async (input, context) => ({ doc: (await store.get(tenantOf(context), input.id)) ?? null }),
    }),
    defineProcedure({
      path: ["doc", "list"],
      input: z.object({ after: id.nullable(), limit: z.number().int().min(1).max(MAX_PAGE) }),
      output: z.object({ docs: z.array(document) }),
      metadata: { description: "This procedure gives a page of the documents of the tenant, in the order of their ids.", effects: { reads: ["docs"], writes: [], idempotent: true } },
      handler: async (input, context) => ({ docs: [...(await store.list(tenantOf(context), { after: input.after ?? undefined, limit: input.limit }))] }),
    }),
  ]);
  return registry;
};

/**
 * This function gives the policy of the host. A call gets the principal of the tenant from the bearer token. A WebSocket
 * of the web platform cannot send a header, thus its token can also be in the query of the upgrade.
 */
export const documentPolicy = (): HostPolicy =>
  hostPolicy({
    principalOf: (credentials) => {
      const token = credentials.bearer ?? credentials.query?.["token"];
      return token === TOKEN ? { principal: { id: TENANT, via: VIA } } : undefined;
    },
  });
