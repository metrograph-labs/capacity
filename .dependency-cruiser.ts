// The import boundaries of the workspace (@mark1russell7/boundaries): another package is imported only
// through an entry of its package.json, and no file imports itself through other files (`cycles: "error"`).
// Start the check with `pnpm check:boundaries`.
import { boundaries, type Config } from "@mark1russell7/boundaries";

const config: Config = boundaries(import.meta.dirname, { cycles: "error" });
export default config;
