/** One recheck run. The network and the store are passed in, so the tests drive the same code the cron runs. */
import { day, hashOf, hiddenBecause, merge, nextState, pickJobs, type FeeRecord, type FeeState, type Page, type RunSummary, type StateFile, type UniversityRef } from "./core";

export const PAGES_PER_RUN = 40; // 40 pages a day re-reads 3,600 pages in 90 days
const AT_ONCE = 6; // six different sites at a time, never two requests to one site

export type RunResult = {
  summary: RunSummary;
  state: StateFile;
  /** universities whose page must be rendered again */
  refresh: string[];
  results: { id: string; url: string; status: string; reason?: string }[];
};

export async function runCheck(opts: {
  fees: FeeRecord[];
  university: (id: string) => UniversityRef | undefined;
  state: StateFile | null;
  fetchPage: (url: string) => Promise<Page>;
  now: Date;
  dry: boolean;
  limit?: number;
}): Promise<RunResult> {
  const { fees, university, now, dry, limit = PAGES_PER_RUN } = opts;
  const today = day(now);
  const old = opts.state?.fees ?? {};
  const next: Record<string, FeeState> = {};
  const refresh = new Set<string>();
  const results: RunResult["results"] = [];
  let changed = 0;

  // carry the memory of every fee that still exists; one whose record was edited starts again from the record
  // (a fee the cron has not read yet is remembered as the repo shows it, so its expiry is noticed too)
  for (const f of fees) {
    if (old[f.id]?.hash === hashOf(f)) next[f.id] = old[f.id];
    else if (f.status === "VERIFIED" && f.readDate) next[f.id] = { hash: hashOf(f), status: "VERIFIED", lastAttempt: f.readDate, lastVerified: f.readDate, failures: 0, shown: true };
  }

  const jobs = pickJobs(fees, opts.state, today, limit);
  const queue = [...jobs];
  await Promise.all(
    Array.from({ length: Math.min(AT_ONCE, queue.length) }, async () => {
      for (let job = queue.shift(); job; job = queue.shift()) {
        const page = await opts.fetchPage(job.url);
        for (const f of job.fees) {
          const u = university(f.universityId);
          if (!u) continue;
          const before = merge(f, old[f.id]).status;
          const s = nextState(f, old[f.id], u, page, today);
          next[f.id] = s;
          if (s.status !== before) changed++;
          // the "checked" date moved, or the number must go; a link without a number changes only when it becomes unsafe or safe again
          if (f.quotes || s.danger?.reason !== old[f.id]?.danger?.reason) refresh.add(f.universityId);
          results.push({ id: f.id, url: job.url, status: s.status, ...(s.reason ? { reason: s.reason } : {}) });
        }
      }
    }),
  );

  // a fee that crossed 90 days or the end of its academic year since the last run leaves the page too
  for (const f of fees) {
    const s = next[f.id];
    const u = university(f.universityId);
    if (!u) continue;
    const showable = hiddenBecause(merge(f, s), u, today) === null;
    if (s && s.shown !== showable) {
      next[f.id] = { ...s, shown: showable };
      refresh.add(f.universityId);
    }
  }

  const summary: RunSummary = {
    at: now.toISOString(), dry, pages: jobs.length, fees: results.length,
    verified: results.filter((r) => r.status === "VERIFIED").length,
    needsRecheck: results.filter((r) => r.status !== "VERIFIED").length, changed,
    unsafe: Object.values(next).filter((s) => s.danger).length,
  };
  const state: StateFile = { version: 1, updatedAt: now.toISOString(), runs: [...(opts.state?.runs ?? []), summary].slice(-30), fees: next };
  return { summary, state, refresh: [...refresh], results };
}
