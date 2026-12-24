/**
 * The cron's memory: ONE small private JSON file in Vercel Blob (AlmiStudy has no database, and one writer a day does
 * not need one). Not connected → the site uses lib/fees/records.json alone, and the cron refuses to run.
 */
import { get, put } from "@vercel/blob";
import type { StateFile } from "./core";

const PATH = "fees/state.json";

export const storeConfigured = () => Boolean(process.env.BLOB_STORE_ID || process.env.BLOB_READ_WRITE_TOKEN);

export async function readState(): Promise<{ state: StateFile | null; etag: string | null }> {
  const r = await get(PATH, { access: "private", useCache: false });
  if (!r) return { state: null, etag: null };
  if (r.statusCode !== 200) throw new Error(`fee store answered ${r.statusCode}`);
  const state = JSON.parse(await new Response(r.stream).text()) as StateFile;
  if (state.version !== 1 || typeof state.fees !== "object") throw new Error("fee store: unknown format");
  return { state, etag: r.blob.etag };
}

const options = { access: "private", contentType: "application/json", addRandomSuffix: false } as const;

/** keeps the file as it was before today's write: one copy per day of the month, so 31 at most */
export async function backupState(state: StateFile, today: string): Promise<void> {
  await put(`fees/backup-day-${today.slice(8)}.json`, JSON.stringify(state), { ...options, allowOverwrite: true });
}

/** refuses to overwrite a file another run changed since we read it */
export async function writeState(state: StateFile, etag: string | null): Promise<void> {
  await put(PATH, JSON.stringify(state), etag ? { ...options, allowOverwrite: true, ifMatch: etag } : { ...options, allowOverwrite: false });
}
