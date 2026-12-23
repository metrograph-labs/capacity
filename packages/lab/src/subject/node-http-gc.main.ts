// node-http-gc --port N [--ballast BYTES] [--keep-alive-timeout MS] [--cost US]
//
// The program of the bare subject (node-http.main.ts) with the watch of its garbage collector (gc.ts). It has the
// flags and the lines of the bare subject, and one line `gc` each 100 ms.

import { watchGc } from "./gc.ts";
import "./node-http.main.ts";

const stopGc = watchGc();
process.once("SIGTERM", stopGc);
process.once("SIGINT", stopGc);
