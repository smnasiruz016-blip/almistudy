// Part of `npm run build`. In a PRODUCTION build only: creates the fee tables (direct connection) and stores the reviewed
// records. If the database cannot be reached the build goes on: pages show the official link, never an old number, and the
// next daily check repairs it.
import records from "../lib/fees/records.json";
import type { FeeRecord } from "../lib/fees/core";
import { inProduction, prepare } from "../lib/fees/db";

if (!inProduction()) console.log("fee database: not a production build, so it is not opened");
else {
  try {
    const r = await prepare(records.fees as FeeRecord[]);
    console.log(`fee database: ${r.migrations.length ? `created ${r.migrations.join(", ")}` : "tables up to date"}; ${r.stored} records stored, ${r.removed} removed`);
  } catch (e) {
    console.error("fee database: NOT READY, every fee number stays hidden until it is:", e instanceof Error ? e.message : e);
  }
}
