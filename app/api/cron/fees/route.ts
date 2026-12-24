/**
 * The daily fee check (vercel.json). GET with "Authorization: Bearer <CRON_SECRET>", which Vercel sends by itself.
 * ?dry=1 reads the pages and reports, but writes nothing. Outside production it is always dry.
 */
import { timingSafeEqual, createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { FEES } from "@/lib/fees/current";
import { fetchPage } from "@/lib/fees/fetch-page";
import { runCheck } from "@/lib/fees/run";
import { day } from "@/lib/fees/core";
import { backupState, readState, storeConfigured, writeState } from "@/lib/fees/store";
import { getUniversityById } from "@/lib/page-relations";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const digest = (s: string) => createHash("sha256").update(s).digest();

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return Response.json({ error: "CRON_SECRET is not set" }, { status: 503 });
  if (!timingSafeEqual(digest(request.headers.get("authorization") ?? ""), digest(`Bearer ${secret}`))) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  const dry = process.env.VERCEL_ENV !== "production" || new URL(request.url).searchParams.get("dry") === "1";
  if (!dry && !storeConfigured()) return Response.json({ error: "the fee store is not connected; nothing was checked" }, { status: 503 });

  const { state, etag } = storeConfigured() ? await readState() : { state: null, etag: null };
  const now = new Date();
  const run = await runCheck({ fees: FEES, university: getUniversityById, state, fetchPage, now, dry });

  if (!dry) {
    if (state) await backupState(state, day(now));
    await writeState(run.state, etag);
    const countries = new Set<string>();
    for (const id of run.refresh) {
      const u = getUniversityById(id);
      if (!u) continue;
      revalidatePath(`/university/${u.slug}`);
      countries.add(u.country.slug);
    }
    for (const c of countries) revalidatePath(`/universities/${c}`);
  }
  console.log("[fees]", JSON.stringify(run.summary));
  return Response.json({ ...run.summary, refreshed: dry ? 0 : run.refresh.length, results: run.results });
}
