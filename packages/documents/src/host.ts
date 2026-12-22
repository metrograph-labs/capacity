// The document service on the procedures host: the procedures over HTTP, WebSocket and MCP, on one listener of the
// service runner. The host has each face in each run. Thus the memory of a run is the memory of a whole host.

import { kubernetes, service } from "@mark1russell7/service";
import { mcpFace } from "@procedures/mcp-server";
import { LOCAL_LISTENER_KNOBS, createProcedureHost, type ProcedureHost } from "@procedures/peer";
import { documentPolicy, documentRegistry } from "./procedures.ts";
import type { DocumentStore } from "./store.ts";

const s = (value: number): { readonly value: number; readonly unit: string } => ({ value, unit: "s" });

/** These options change the listener of the host. */
export interface DocumentHostOptions {
  /** This number is the port of the listener. With 0, the system gives a free port. */
  readonly port: number;
  /** This time is the time that the listener keeps an idle connection, in ms. 0 keeps each connection. The default is the default of the host. */
  readonly keepAliveTimeout?: number;
}

/** The document host is the procedures host and the declaration of its service. */
export interface DocumentHost {
  readonly host: ProcedureHost;
  readonly service: ReturnType<typeof service>;
}

/**
 * This function declares the document service over a store. Nothing starts until `service.run()`.
 *
 * - The faces are HTTP (`/api`), WebSocket (`/ws`) and MCP over Streamable HTTP (`/mcp`).
 * - The declaration is a pod at the defaults of Kubernetes, as the service subject of the lab.
 */
export const documentHost = (store: DocumentStore, options: DocumentHostOptions): DocumentHost => {
  const keep = options.keepAliveTimeout;
  const idle = keep === undefined ? {} : { server_idle_close: { value: keep === 0 ? Number.POSITIVE_INFINITY : keep, unit: "ms" } };
  const host = createProcedureHost({
    registry: documentRegistry(store),
    policy: documentPolicy(),
    faces: { http: true, ws: true, mcp: mcpFace() },
    listen: [{ port: options.port, host: "0.0.0.0", knobs: { ...LOCAL_LISTENER_KNOBS, ...idle } }],
  });
  const declared = host
    .declare(service("documents").profile(kubernetes({ grace: s(30), preStop: s(0) })))
    .readiness({ type: "debounce", interval: s(5), failAfter: 3, recoverAfter: 1 })
    .liveness({ type: "window", failAfter: s(45) })
    .startup(s(60));
  return { host, service: declared };
};
