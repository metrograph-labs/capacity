import { readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { Wire } from "@capacity/documents";
import { canonicalHash } from "@mark1russell7/rigor-generators";
import { buildSync } from "esbuild";
import { loadedPackages, type PackageVersions } from "./packages.ts";
import type { Protocol } from "./protocol-links.ts";
import type { TlsIdentity } from "./subject/node-tls.ts";

/** This folder is where the files of a subject are in its container. */
export const SUBJECT_FOLDER = "/opt/subject";

/**
 * A lab subject is a program that a run measures, as data. Its image is a stock image, pinned by
 * its digest, and its files go into the container before it starts. Thus the image stays stock.
 */
export interface LabSubject {
  /** This name is the id of the subject in a law and in a record, for example `node-http`. */
  readonly name: string;
  /** This image is the stock image of the subject: `name@sha256:<64 hex digits>`. */
  readonly image: string;
  /** These names are the files of the subject, in the folder `src/subject` of this package. They go into the container as they are. */
  readonly files: readonly string[];
  /** This name is the file that Node starts. */
  readonly program: string;
  /** This text is in the line that tells that the subject serves. */
  readonly ready: string;
  /**
   * These names are the packages that the files import, each with its export, for example `@mark1russell7/service/http`.
   * The stock image has no packages. Thus `packageFiles` puts each one into `node_modules` as JavaScript, as npm installs it.
   */
  readonly packages?: readonly string[];
  /**
   * This wire is the way of each call to a subject of the document service (`@capacity/documents`). The driver of that
   * package then sends the calls. With no value, the requests are the requests of `subject/class.ts`, from the client `load`.
   */
  readonly wire?: Wire;
  /**
   * This protocol is the way of each request to a protocol subject. The driver of the protocols (`protocol-driver.ts`) then sends
   * the request classes. With no value, the requests go on HTTP/1.1 on plain TCP.
   */
  readonly protocol?: Protocol;
  /**
   * These names are the levels of a demand that the program takes as flags, for example `loops` as `--loops`. Each subject
   * takes the level `heap`, thus the list does not name it. With no value, the subject takes no other level.
   */
  readonly levels?: readonly string[];
}

/**
 * This image is the stock image of Node of each subject and of the driver of the document service. It is the image of the
 * lab clients of `@mark1russell7/harness`, by the same digest.
 */
export const NODE_IMAGE = "node:24.21.0-alpine@sha256:ebfe2f90462722a7a4de65e91990e97fe0d401c70e0e762c5b53302f905ec1c1";

/**
 * This rule is the rule of an image of Node that a dispatch names: the full version, Alpine and the digest. Another base system changes the C library too, thus its laws hold more than the change of Node.
 */
const NODE_RULE = /^node:(\d+)\.(\d+)\.(\d+)-alpine[0-9.]*@sha256:[0-9a-f]{64}$/;

/** This version is the oldest Node of a subject: the major and the minor. The service runner needs it, and it starts TypeScript files. */
export const LEAST_NODE: readonly [major: number, minor: number] = [22, 19];

/** This text tells the correct images of Node, for the message of a problem. */
export const NODE_IMAGE_TEXT: string = `node:<version>-alpine@sha256:<digest> with Node ${LEAST_NODE.join(".")} or later`;

/** The version of Node of an image: its major, and its full version, for example `26.3.0`. */
export interface NodeVersion {
  readonly major: number;
  readonly version: string;
}

/** This function gives the version of Node of a pinned image (`NODE_RULE`). Another image, and a Node before `LEAST_NODE`, give undefined. */
export const nodeVersionOf = (image: string): NodeVersion | undefined => {
  const [, major, minor, patch] = NODE_RULE.exec(image) ?? [];
  if (major === undefined || Number(major) < LEAST_NODE[0] || (Number(major) === LEAST_NODE[0] && Number(minor) < LEAST_NODE[1])) return undefined;
  return { major: Number(major), version: `${major}.${minor}.${patch}` };
};

/**
 * This function gives the name of a subject on the Node of an image, for example `node-http-node26`. The laws of each major have
 * their own subject. Thus they do not replace the laws of `NODE_IMAGE`, and no gate and no composition reads them.
 */
export const nodeSubjectName = (name: string, { major }: NodeVersion): string => `${name}-node${major}`;

/**
 * This subject is the bare subject of layer 1: a server of `node:http` on the stock image of Node. Its one package is the
 * watch of its event loop (`loop.ts`).
 */
export const NODE_HTTP: LabSubject = {
  name: "node-http",
  image: NODE_IMAGE,
  files: ["class.ts", "lines.ts", "loop.ts", "node-http.main.ts", "node-http.ts", "perform.ts"],
  program: "node-http.main.ts",
  ready: '"ev":"listening"',
  packages: ["@mark1russell7/lag/node"],
};

/**
 * This subject is the bare subject with the watch of its garbage collector (`subject/gc.ts`). Its server and its work are the
 * files of the bare subject. The watch raises the CPU time of a request, thus the other laws come from the bare subject.
 */
export const NODE_HTTP_GC: LabSubject = {
  ...NODE_HTTP,
  name: "node-http-gc",
  files: [...NODE_HTTP.files, "gc.ts", "node-http-gc.main.ts"],
  program: "node-http-gc.main.ts",
};

/**
 * This subject is the service subject of layer 2: the work of the bare subject through the service runner of
 * `@mark1russell7/service`. It has the flags and the lines of the bare subject. Thus a case can name either subject.
 * Its files start from TypeScript, as the files of the bare subject and of an app do. Its package is JavaScript in `node_modules`.
 */
export const NODE_HTTP_SERVICE: LabSubject = {
  name: "node-http-service",
  image: NODE_IMAGE,
  files: ["class.ts", "lines.ts", "loop.ts", "node-http-service.main.ts", "node-http-service.ts", "perform.ts"],
  program: "node-http-service.main.ts",
  ready: '"ev":"listening"',
  packages: ["@mark1russell7/lag/node", "@mark1russell7/service", "@mark1russell7/service/http"],
};

/**
 * This subject is the service subject with added parts of the runner (`subject/parts.ts`): loops, checks, the decisions of a
 * limiter and retries. A case gives the count of each part as a level. The files of the service subject stay the same.
 */
export const NODE_HTTP_PARTS: LabSubject = {
  ...NODE_HTTP_SERVICE,
  name: "node-http-parts",
  files: ["class.ts", "lines.ts", "loop.ts", "node-http-parts.main.ts", "node-http-service.ts", "parts.ts", "perform.ts"],
  program: "node-http-parts.main.ts",
  packages: [...(NODE_HTTP_SERVICE.packages ?? []), "@mark1russell7/service/clock", "@mark1russell7/service/limiter", "@mark1russell7/service/loop"],
  levels: ["loops", "checks", "period", "decisions", "retries"],
};

/**
 * This subject is the service subject with a workflow runner (`subject/runs.ts`). Each request starts runs, and a sweep reads
 * the open runs of another runner. A case gives each amount as a level. The files of the service subject stay the same.
 */
export const NODE_HTTP_RUNS: LabSubject = {
  ...NODE_HTTP_SERVICE,
  name: "node-http-runs",
  files: ["class.ts", "lines.ts", "loop.ts", "node-http-runs.main.ts", "node-http-service.ts", "parts.ts", "perform.ts", "runs.ts"],
  program: "node-http-runs.main.ts",
  packages: [...(NODE_HTTP_PARTS.packages ?? []), "@mark1russell7/workflow-runner"],
  levels: ["open", "period", "starts", "steps"],
};

/** This function gives a protocol subject. It has the work, the flags and the lines of the bare subject, and its own server. */
const protocolSubject = (protocol: Protocol, files: readonly string[], packages: readonly string[] = []): LabSubject => ({
  name: `node-${protocol}`,
  image: NODE_IMAGE,
  files: ["class.ts", "lines.ts", "loop.ts", "node-http.ts", "perform.ts", "protocol.ts", `node-${protocol}.main.ts`, `node-${protocol}.ts`, ...files],
  program: `node-${protocol}.main.ts`,
  ready: '"ev":"listening"',
  packages: ["@mark1russell7/lag/node", ...packages],
  protocol,
});

/** This subject is the bare server behind TLS: `node:https` with a key and a certificate that each cell gives it (`identityFiles`). */
export const NODE_TLS: LabSubject = protocolSubject("tls", []);

/** This subject does the work of the bare subject on HTTP/2 with no TLS: a server of `node:http2`. */
export const NODE_HTTP2: LabSubject = protocolSubject("http2", []);

/** This subject does the work of the bare subject on a WebSocket: a server of the package `ws`, with one frame for each request. */
export const NODE_WEBSOCKET: LabSubject = protocolSubject("websocket", [], ["ws"]);

const DOCUMENT_FILES: readonly string[] = ["class.ts", "documents.ts", "lines.ts", "loop.ts", "perform.ts"];

/**
 * This subject is the document service on a bare handler of `node:http`, with its store in memory. It is the base of the
 * three subjects of the procedures host. Each one gives the same answers to the same calls.
 */
export const DOCUMENTS_BARE: LabSubject = {
  name: "documents-bare",
  image: NODE_IMAGE,
  files: [...DOCUMENT_FILES, "documents-bare.main.ts"],
  program: "documents-bare.main.ts",
  ready: '"ev":"listening"',
  packages: ["@mark1russell7/lag/node", "@capacity/documents/bare", "@capacity/documents/store"],
  wire: "bare",
};

/** This function gives the subject of the document service on the procedures host for one wire. The program is the same for each wire. */
const documentsHost = (name: string, wire: Wire): LabSubject => ({
  name,
  image: NODE_IMAGE,
  files: [...DOCUMENT_FILES, "documents-host.main.ts"],
  program: "documents-host.main.ts",
  ready: '"ev":"listening"',
  // @procedures/client loads `ws` by its name when a host has the face of the WebSocket
  packages: ["@mark1russell7/lag/node", "@capacity/documents/host", "@capacity/documents/store", "ws"],
  wire,
});

/** This subject is the document service on the procedures host. The driver sends each call as JSON over HTTP. */
export const DOCUMENTS_HTTP: LabSubject = documentsHost("documents-http", "http");

/** This subject is the document service on the procedures host. The driver sends each call on an open WebSocket. */
export const DOCUMENTS_WEBSOCKET: LabSubject = documentsHost("documents-websocket", "websocket");

/** This subject is the document service on the procedures host. The driver sends each call in an open session of MCP. */
export const DOCUMENTS_MCP: LabSubject = documentsHost("documents-mcp", "mcp");

/** These modules are the drivers on Node: the driver of the document service, and the driver of the protocol subjects. */
export const DRIVERS = { documents: "@capacity/documents/driver", protocols: "./protocol-driver.ts" } as const;

const drivers = new Map<string, string>();

/**
 * This function gives the program of a driver as one text of JavaScript. A driver imports only Node. Thus its container is
 * the stock image, and the text is an argument of `node -e`. The function makes the text of one driver one time.
 */
export const driverProgram = (name: keyof typeof DRIVERS = "documents"): string => {
  const known = drivers.get(name);
  if (known !== undefined) return known;
  const text = buildSync({
    stdin: {
      contents: `import { main } from "${DRIVERS[name]}"; process.exit(await main(process.argv.slice(1), (text) => process.stdout.write(text)));`,
      resolveDir: fileURLToPath(new URL("./", import.meta.url)),
    },
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node24",
    minifySyntax: true,
    write: false,
    logLevel: "silent",
  }).outputFiles[0]?.text as string;
  drivers.set(name, text);
  return text;
};

/** This function gives the package and the export of an import: `@a/b/c` gives `@a/b` and `./c`, and `a` gives `a` and `.`. */
const exportOf = (entry: string): { readonly name: string; readonly path: string; readonly file: string } => {
  const parts = entry.split("/");
  const size = entry.startsWith("@") ? 2 : 1;
  const rest = parts.slice(size).join("/");
  return { name: parts.slice(0, size).join("/"), path: rest === "" ? "." : `./${rest}`, file: rest === "" ? "index" : rest };
};

/** This path is the file of the private key of the TLS subject in its container. */
export const KEY_PATH: string = `${SUBJECT_FOLDER}/key.pem`;

/**
 * This function gives the files of the key and the certificate of the TLS subject for its container. They are new for each cell,
 * thus they are not in `subjectFiles` and not in the digest of the subject.
 */
export const identityFiles = ({ key, cert }: TlsIdentity): Readonly<Record<string, string>> => ({ [KEY_PATH]: key, [`${SUBJECT_FOLDER}/cert.pem`]: cert });

/** This text is in each output of esbuild that loads a module with `require` when it starts. An ES module of Node has no `require`. */
const DYNAMIC_REQUIRE = "Dynamic require of";

/** This function gives a module a `require` of Node when its code uses one. Each other module stays as it is. */
const withRequire = (text: string): string =>
  text.includes(DYNAMIC_REQUIRE) ? `import { createRequire as nodeRequire } from "node:module";\nconst require = nodeRequire(import.meta.url);\n${text}` : text;

/** The install of a list of exports: the files of the container, and the versions of the packages in them. */
interface Install {
  readonly files: Readonly<Record<string, string>>;
  readonly packages: PackageVersions;
}

const installs = new Map<string, Install>();

/**
 * This function gives the files of the packages that a subject imports, in its folder `node_modules`. It gives the
 * path of each file in the container, and its content.
 *
 * - `esbuild` bundles each export with the packages that it imports, as JavaScript modules. Node strips no types in `node_modules`.
 * - The exports share their common modules, as Node loads one copy of each module.
 * - The modules keep each module of the imports (`treeShaking: false`). Thus the code in memory is the code of the packages.
 * - Each package gets a `package.json` with its exports.
 * - A bundled CommonJS module can load a module of Node with `require`. A module with such a load gets a `require` of Node.
 *
 * The function makes the files of one list of exports one time.
 */
const installOf = (entries: readonly string[]): Install => {
  const key = entries.join(" ");
  const known = installs.get(key);
  if (known !== undefined) return known;
  const folder = fileURLToPath(new URL("./subject/", import.meta.url));
  // esbuild writes no file (`write: false`). This folder only gives the relative path of each output.
  const out = join(folder, "node_modules");
  const exports = entries.map(exportOf);
  const result = buildSync({
    entryPoints: exports.map((each, index) => ({ in: entries[index] as string, out: `${each.name}/${each.file}` })),
    absWorkingDir: folder,
    bundle: true,
    splitting: true,
    platform: "node",
    format: "esm",
    target: "node24",
    treeShaking: false,
    outdir: out,
    outExtension: { ".js": ".mjs" },
    chunkNames: ".chunks/[name]-[hash]",
    write: false,
    metafile: true,
    logLevel: "silent",
  });
  const files: Record<string, string> = {};
  for (const file of result.outputFiles) files[`${SUBJECT_FOLDER}/node_modules/${relative(out, file.path).split(sep).join("/")}`] = withRequire(file.text);
  for (const name of new Set(exports.map((each) => each.name))) {
    const map = Object.fromEntries(exports.filter((each) => each.name === name).map((each) => [each.path, `./${each.file}.mjs`]));
    files[`${SUBJECT_FOLDER}/node_modules/${name}/package.json`] = `${JSON.stringify({ name, type: "module", exports: map }, null, 2)}\n`;
  }
  const install = { files, packages: loadedPackages(result.metafile, folder) };
  installs.set(key, install);
  return install;
};

/** This function gives the files of the packages that a subject imports (`installOf`), by the path of each file in the container. */
export const packageFiles = (entries: readonly string[]): Readonly<Record<string, string>> => installOf(entries).files;

/** This function gives the version of each package that a subject loads, also a package that another package imports. */
export const subjectPackages = (subject: LabSubject): PackageVersions => (subject.packages === undefined ? {} : installOf(subject.packages).packages);

/**
 * This function gives the files of a subject for its container: the path of each file in the
 * container, and its content. Node starts the program of the subject from this folder. A subject
 * with packages also gets the files of its packages (`packageFiles`).
 */
export const subjectFiles = (subject: LabSubject): Readonly<Record<string, string>> => ({
  ...Object.fromEntries(
    subject.files.map((name) => [`${SUBJECT_FOLDER}/${name}`, readFileSync(new URL(`./subject/${name}`, import.meta.url), "utf8")]),
  ),
  ...(subject.packages === undefined ? {} : packageFiles(subject.packages)),
});

/**
 * This function removes from a text the names that the package manager and the bundler make. They are the folder of a package
 * in the store of pnpm, which names the peers of the package, and the hash of a chunk. An added package can change the two
 * names with no change of the code.
 */
const withNoMadeNames = (text: string): string => text.replaceAll(/\.pnpm\/[^/\s]+\//g, ".pnpm/").replaceAll(/\bchunk-[A-Z0-9]{8}\b/g, "chunk");

/**
 * This function gives the files of a subject with no made names, for its digest. The key of each file is its path. The chunks
 * lose their hash, thus they go into one list in the order of their contents.
 */
export const digestFiles = (files: Readonly<Record<string, string>>): Readonly<Record<string, readonly string[]>> => {
  const plain: Record<string, string[]> = {};
  for (const [path, content] of Object.entries(files)) (plain[withNoMadeNames(path)] ??= []).push(withNoMadeNames(content));
  return Object.fromEntries(Object.entries(plain).map(([path, contents]) => [path, contents.sort()]));
};

const digests = new Map<string, string>();

/**
 * This function gives the digest of the version of a subject: a SHA-256 hash in hex. The hash covers the path and the
 * content of each file (`subjectFiles`), the image and the program. Thus a change of the source, of a package or of Node
 * gives a new digest. A change of only the names that pnpm and esbuild make gives the same digest (`digestFiles`).
 * The function calculates the digest of one subject one time.
 */
export const subjectDigest = (subject: LabSubject): string => {
  const key = canonicalHash(subject);
  const known = digests.get(key);
  if (known !== undefined) return known;
  const digest = canonicalHash({ image: subject.image, program: subject.program, files: digestFiles(subjectFiles(subject)) });
  digests.set(key, digest);
  return digest;
};
