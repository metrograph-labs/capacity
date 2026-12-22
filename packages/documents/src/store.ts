// The store of the document service: documents by tenant and id, in memory. The bare handler and the procedures use the
// same store, thus a difference between the two is the cost of the host.

/** This number is the most documents of one page of `list`. The bare handler and the procedures refuse a larger page. */
export const MAX_PAGE = 1000;

/** A document of a tenant is its id, its body and its version. The first write gives version 1. */
export interface Document {
  readonly id: string;
  readonly body: unknown;
  readonly version: number;
}

/** The store gives and takes the documents of one tenant in each call. */
export interface DocumentStore {
  /** This method writes the body of a document and gives its new version. */
  put(tenant: string, id: string, body: unknown): Promise<{ readonly version: number }>;
  /** This method gives a document, or undefined for an id that the tenant does not have. */
  get(tenant: string, id: string): Promise<Document | undefined>;
  /** This method gives a page of the documents of a tenant, in the order of their ids. The page starts after the id `after`. */
  list(tenant: string, page: { readonly after?: string | undefined; readonly limit: number }): Promise<readonly Document[]>;
}

/**
 * This function makes a store in memory. The store keeps a copy of each body and gives a copy, as a store with a
 * network does. Thus a caller cannot change a document of the store.
 *
 * `work` runs at the start of each call. The lab gives a busy wait to make a slower subject. The default does nothing.
 */
export const memoryStore = (work: () => void = () => undefined): DocumentStore => {
  const tenants = new Map<string, Map<string, Document>>();
  const copyOf = (document: Document): Document => ({ ...document, body: structuredClone(document.body) });
  const documentsOf = (tenant: string): Map<string, Document> => {
    const known = tenants.get(tenant);
    if (known !== undefined) return known;
    const made = new Map<string, Document>();
    tenants.set(tenant, made);
    return made;
  };
  return {
    put: async (tenant, id, body) => {
      work();
      const documents = documentsOf(tenant);
      const version = (documents.get(id)?.version ?? 0) + 1;
      documents.set(id, { id, body: structuredClone(body), version });
      return { version };
    },
    get: async (tenant, id) => {
      work();
      const document = tenants.get(tenant)?.get(id);
      return document === undefined ? undefined : copyOf(document);
    },
    list: async (tenant, { after, limit }) => {
      work();
      return [...(tenants.get(tenant)?.values() ?? [])]
        .filter((document) => after === undefined || document.id > after)
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
        .slice(0, limit)
        .map(copyOf);
    },
  };
};
