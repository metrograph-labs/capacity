/** The load of a page start: the numbers of a page and its files that do not change with the device. */
export interface PageLoad {
  /** The bytes on the wire of the page and its files. */
  readonly bytes: number;
  /** The count of the files that the page needs after its HTML. */
  readonly files: number;
  /** The levels of the start. The HTML is level 1. A file is on the level after the file that names it. */
  readonly levels: number;
  /** The bytes of the text that the browser parses and runs, with no compression. */
  readonly textBytes: number;
}

/** The device of a page start: its link and its CPU. */
export interface PageDevice {
  /** The round trip of the link, in milliseconds. */
  readonly rttMs: number;
  /** The speed of the link, in bytes for each millisecond. */
  readonly bytesPerMs: number;
  /** The connections that carry files at one time. A browser opens 6 to one origin over HTTP/1.1. Over HTTP/2, one connection carries many files: give `Infinity`. */
  readonly connections: number;
  /** The CPU time to parse and run 1 KiB of text on this device, in milliseconds. */
  readonly textMsPerKib: number;
}

/** The cost of a page start on a device. */
export interface PageStartCost {
  /** The round trips: the larger of the levels and the rounds that the connections need. */
  readonly trips: number;
  /** The time of the round trips and the bytes, in milliseconds. */
  readonly networkMs: number;
  /** The CPU time of the text, in milliseconds. */
  readonly cpuMs: number;
}

/** The knees of a page start: the load where a different part of the law starts to set the cost. */
export interface PageStartKnees {
  /** The largest count of files that adds no round trip. One more file adds one. */
  readonly files: number;
  /** The bytes that take as long as the round trips. Above it, the bytes are more than one half of the network time. */
  readonly bytes: number;
}

const KIB = 1024;

const checkNumber = (name: string, value: number, least: number, whole: boolean): void => {
  if (!(value >= least) || (whole ? !Number.isSafeInteger(value) : value === Number.POSITIVE_INFINITY)) {
    throw new RangeError(`The field ${name} is ${value}. It is a ${whole ? "whole " : ""}number of ${least} or more.`);
  }
};

const checkLoad = (load: PageLoad): void => {
  checkNumber("bytes", load.bytes, 0, false);
  checkNumber("files", load.files, 0, true);
  checkNumber("levels", load.levels, 1, true);
  checkNumber("textBytes", load.textBytes, 0, false);
};

const checkDevice = (device: PageDevice): void => {
  checkNumber("rttMs", device.rttMs, 0, false);
  checkNumber("textMsPerKib", device.textMsPerKib, 0, false);
  if (!(device.bytesPerMs > 0)) throw new RangeError(`The field bytesPerMs is ${device.bytesPerMs}. It is a number above 0.`);
  if (device.connections !== Number.POSITIVE_INFINITY) checkNumber("connections", device.connections, 1, true);
};

/** This function gives the round trips. One file or more takes at least one round trip after the HTML, also with no limit of the connections. */
const tripsOf = (load: PageLoad, device: PageDevice): number => Math.max(load.levels, 1 + (load.files === 0 ? 0 : Math.max(1, Math.ceil(load.files / device.connections))));

/**
 * This function gives the cost of a cold page start by calculation, with no fit. The laws of this package come from runs. This law comes from
 * the way that a browser loads a page, and a run can test it.
 *
 * - The HTML takes one round trip. The files then take one round trip for each level after it, or for each group of `connections` files, if that is more.
 * - The network time is `trips × rttMs + bytes ÷ bytesPerMs`.
 * - The CPU time is the text at `textMsPerKib`. The time of a slow device is the time of a fast one, times its slowdown.
 * - The two times can overlap, because a browser parses a file while another file loads. Thus the start takes at least the larger of the two,
 *   and at most their sum, with no other work of the page.
 * - The law leaves out the name lookup, the start of a connection and TLS. It counts the time of the server as 0.
 *
 * The function throws a `RangeError` for a number outside its range.
 */
export const pageStart = (load: PageLoad, device: PageDevice): PageStartCost => {
  checkLoad(load);
  checkDevice(device);
  const trips = tripsOf(load, device);
  return { trips, networkMs: trips * device.rttMs + load.bytes / device.bytesPerMs, cpuMs: (load.textBytes / KIB) * device.textMsPerKib };
};

/**
 * This function gives the knees of a page start. Below the knee of the files, a page with fewer files is not faster: its levels set the
 * round trips. Below the knee of the bytes, a smaller page saves less than a page with one level less can save.
 *
 * The function throws a `RangeError` for a number outside its range.
 */
export const pageStartKnees = (load: PageLoad, device: PageDevice): PageStartKnees => {
  checkLoad(load);
  checkDevice(device);
  const rounds = tripsOf(load, device) - 1;
  return { files: rounds === 0 ? 0 : rounds * device.connections, bytes: (rounds + 1) * device.rttMs * device.bytesPerMs };
};
