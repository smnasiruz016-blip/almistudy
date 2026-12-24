/** The fees as they stand now: the records in the repo, corrected by what the cron has learned. Server only. */
import { PHASE_PRODUCTION_BUILD } from "next/constants";
import records from "./records.json";
import { day, hiddenBecause, merge, type FeeRecord, type StateFile, type UniversityRef } from "./core";
import { readState, storeConfigured } from "./store";

export const FEES = records.fees as FeeRecord[];

const BY_UNIVERSITY = new Map<string, FeeRecord[]>();
for (const f of FEES) BY_UNIVERSITY.set(f.universityId, [...(BY_UNIVERSITY.get(f.universityId) ?? []), f]);

const building = process.env.NEXT_PHASE === PHASE_PRODUCTION_BUILD;
let atBuild: Promise<StateFile | null> | undefined;

/** One read per build worker; a fresh read for every page rendered after the build (never a remembered one). */
function currentState(): Promise<StateFile | null> {
  if (!storeConfigured()) return Promise.resolve(null);
  if (building) return (atBuild ??= readState().then((r) => r.state));
  return readState().then((r) => r.state);
}

export type PublicFee = { fee: FeeRecord; hidden: string | null };

/** Each fee of a university, with the reason if it may not be shown. If the store cannot be read, a build fails
 *  (the live site keeps running) and a later render hides every number: an unknown fee is not a true fee. */
export async function feesOf(universities: UniversityRef[]): Promise<Map<string, PublicFee[]>> {
  const out = new Map<string, PublicFee[]>();
  const wanted = universities.filter((u) => BY_UNIVERSITY.has(u.id));
  if (!wanted.length) return out;
  let state: StateFile | null = null;
  let unreadable = false;
  try {
    state = await currentState();
  } catch (e) {
    if (building) throw e;
    console.error("[fees] the store could not be read; numbers are hidden", e instanceof Error ? e.message : e);
    unreadable = true;
  }
  const today = day(new Date());
  for (const u of wanted) {
    out.set(u.id, BY_UNIVERSITY.get(u.id)!.map((f) => {
      const fee = merge(f, state?.fees[f.id]);
      return { fee, hidden: unreadable ? "the fee store could not be read" : hiddenBecause(fee, u, today) };
    }));
  }
  return out;
}
