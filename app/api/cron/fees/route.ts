/**
 * The daily fee check (vercel.json). GET with "Authorization: Bearer <CRON_SECRET>", which Vercel sends by itself.
 * ?dry=1 reads the pages and reports, but writes nothing. Outside production it is always dry and opens no database.
 */
import { timingSafeEqual, createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { currentFees, FEES } from "@/lib/fees/current";
import { fetchPage } from "@/lib/fees/fetch-page";
import { runCheck } from "@/lib/fees/run";
import { day, daysBetween } from "@/lib/fees/core";
import { inProduction, pooledUrl, prepare, readStore, saveRun, withDb } from "@/lib/fees/db";
import { getUniversityById } from "@/lib/page-relations";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** A page rendered while the database was away shows links only. So every page is rendered again once after each
 *  deployment and once a week, not only when its own fee is read. */
const FULL_REFRESH_DAYS = 7;

const digest = (s: string) => createHash("sha256").update(s).digest();

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return Response.json({ error: "CRON_SECRET is not set" }, { status: 503 });
  if (!timingSafeEqual(digest(request.headers.get("authorization") ?? ""), digest(`Bearer ${secret}`))) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  const dry = !inProduction() || new URL(request.url).searchParams.get("dry") === "1";
  const now = new Date();
  const check = (state: Parameters<typeof runCheck>[0]["state"]) => runCheck({ fees: FEES, university: getUniversityById, state, fetchPage, now, dry });

  if (dry) {
    const fees = await currentFees();
    const run = await check(fees.from === "database" ? fees.store.state : null);
    return Response.json({ ...run.summary, fees_from: fees.from, refreshed: 0, results: run.results });
  }

  try {
    const ready = await prepare(FEES);
    const store = await withDb(pooledUrl(), readStore);
    const run = await check(store.state);

    const today = day(now);
    const deployment = process.env.VERCEL_DEPLOYMENT_ID ?? process.env.VERCEL_GIT_COMMIT_SHA ?? "unknown";
    const full = store.refreshedFor !== deployment || !store.refreshedOn || daysBetween(store.refreshedOn, today) >= FULL_REFRESH_DAYS;
    await withDb(pooledUrl(), (db) => saveRun(db, store, FEES, run.state, run.summary, run.results, full ? { for: deployment, on: today } : { for: store.refreshedFor, on: store.refreshedOn }));

    const refresh = new Set(full ? FEES.map((f) => f.universityId) : run.refresh);
    const countries = new Set<string>();
    for (const id of refresh) {
      const u = getUniversityById(id);
      if (!u) continue;
      revalidatePath(`/university/${u.slug}`);
      countries.add(u.country.slug);
    }
    for (const c of countries) revalidatePath(`/universities/${c}`);
    console.log("[fees]", JSON.stringify(run.summary));
    return Response.json({ ...run.summary, database: ready, full_refresh: full, refreshed: refresh.size, results: run.results });
  } catch (e) {
    console.error("[fees] the check stopped and wrote nothing:", e instanceof Error ? e.message : e);
    return Response.json({ error: "the fee database could not be used; nothing was written" }, { status: 500 });
  }
}
