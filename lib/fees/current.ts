/** The fees as they stand now: the reviewed records, as the database holds them, with what the daily check has learned. Server only. */
import { PHASE_PRODUCTION_BUILD } from "next/constants";
import records from "./records.json";
import { day, hiddenBecause, merge, type FeeRecord, type UniversityRef } from "./core";
import { inProduction, pooledUrl, readStore, withDb, type Store } from "./db";

export const FEES = records.fees as FeeRecord[];

const BY_UNIVERSITY = new Map<string, FeeRecord[]>();
for (const f of FEES) BY_UNIVERSITY.set(f.universityId, [...(BY_UNIVERSITY.get(f.universityId) ?? []), f]);

export type Fees = { from: "database"; store: Store } | { from: "repo" } | { from: "nowhere" };

async function load(only: string[] | null): Promise<Fees> {
  if (!inProduction()) return { from: "repo" }; // a preview or a developer's machine: never the production database
  try {
    return { from: "database", store: await withDb(pooledUrl(), (db) => readStore(db, only)) };
  } catch (e) {
    console.error("[fees] the database could not be read; every number is hidden:", e instanceof Error ? e.message : e);
    return { from: "nowhere" };
  }
}

let atBuild: Promise<Fees> | undefined;
/** One read of everything per build worker, also when it fails. After the build a fresh read of what one page needs. */
export const currentFees = (only: string[] | null = null): Promise<Fees> =>
  process.env.NEXT_PHASE === PHASE_PRODUCTION_BUILD ? (atBuild ??= load(null)) : load(only);

export type PublicFee = { fee: FeeRecord; hidden: string | null };

/** Each fee of a university, with the reason if it may not be shown. An unknown fee is not a true fee: if the database
 *  cannot be read, or does not hold exactly this record, the visitor gets the official link and no number. */
export async function feesOf(universities: UniversityRef[], known?: Fees): Promise<Map<string, PublicFee[]>> {
  const out = new Map<string, PublicFee[]>();
  const wanted = universities.filter((u) => BY_UNIVERSITY.has(u.id));
  if (!wanted.length) return out;
  const now = known ?? (await currentFees(wanted.map((u) => u.id)));
  const today = day(new Date());
  for (const u of wanted) {
    out.set(u.id, BY_UNIVERSITY.get(u.id)!.map((f) => {
      if (now.from === "nowhere") return { fee: f, hidden: "the fee database could not be read" };
      if (now.from === "repo") return { fee: f, hidden: hiddenBecause(f, u, today) };
      if (JSON.stringify(now.store.records.get(f.id)) !== JSON.stringify(f)) return { fee: f, hidden: "the fee database does not hold this record yet" };
      const fee = merge(f, now.store.state.fees[f.id]);
      return { fee, hidden: hiddenBecause(fee, u, today) };
    }));
  }
  return out;
}
