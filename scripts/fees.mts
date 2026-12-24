// THE FEE STEP OF ADDING A UNIVERSITY. Reads the official pages, writes lib/fees/records.json (the repo, never production).
//
//   npm run fees -- add scripts/data/fees/iceland.json    check every fee in the file on its live page, then store it
//   npm run fees -- dry-run                               re-read every stored fee; writes nothing
//
// A candidate is a FeeRecord without id, readDate, status and reason, plus "key". A fee whose words and figure are on
// the page today is stored as VERIFIED with today's date; anything else is stored as NEEDS-RECHECK with its link and
// the reason, and the site shows the link instead of a number.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { day, hiddenBecause, missing, nextState, notOnPage, site, type FeeRecord, type Page, type UniversityRef } from "../lib/fees/core";
import { fetchPage } from "../lib/fees/fetch-page";
import { runCheck } from "../lib/fees/run";

const ROOT = join(import.meta.dirname, "..");
const FILE = join(ROOT, "lib", "fees", "records.json");
type File = { lastIdBeforeFees: number; fees: FeeRecord[] };
type Uni = UniversityRef & { name: string; country: { iso2: string; name: string } };
type Candidate = Omit<FeeRecord, "id" | "readDate" | "status" | "reason"> & { key: string; reason?: string };

const file: File = JSON.parse(readFileSync(FILE, "utf8"));
const unis = new Map((JSON.parse(readFileSync(join(ROOT, "lib", "universities-publishable.json"), "utf8")) as Uni[]).map((u) => [u.id, u]));
const [mode, input] = process.argv.slice(2);
const now = new Date();
const today = day(now);

/** two pages of one site are read 5 s apart; different sites at the same time */
async function readPages(urls: string[]): Promise<Map<string, Page>> {
  const bySite = new Map<string, string[]>();
  for (const u of new Set(urls)) bySite.set(site(u) ?? u, [...(bySite.get(site(u) ?? u) ?? []), u]);
  const out = new Map<string, Page>();
  const queue = [...bySite.values()];
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let list = queue.shift(); list; list = queue.shift()) {
      for (const [i, u] of list.entries()) {
        if (i) await new Promise((r) => setTimeout(r, 5000));
        out.set(u, await fetchPage(u));
      }
    }
  }));
  return out;
}

if (mode === "add" && input) {
  const candidates: Candidate[] = JSON.parse(readFileSync(input, "utf8"));
  for (const c of candidates) if (!unis.has(c.universityId)) throw new Error(`${c.universityId} is not in lib/universities-publishable.json`);
  const pages = await readPages(candidates.map((c) => c.sourceUrl));
  const added = candidates.map(({ key, reason, ...c }): FeeRecord => {
    const u = unis.get(c.universityId)!;
    const f: FeeRecord = { id: `${c.universityId}:${key}`, ...c, readDate: today, status: "VERIFIED" };
    const page = pages.get(c.sourceUrl)!;
    const gaps = missing(f, u);
    const problem = reason ?? (!page.ok ? page.reason : null) ?? (gaps.length ? gaps.join("; ") : notOnPage(f, u, page));
    return problem ? { ...f, readDate: null, status: "NEEDS-RECHECK", reason: problem } : f;
  });
  const ids = new Set(added.map((f) => f.id));
  if (ids.size !== added.length) throw new Error("two candidates have the same university and key");
  file.fees = [...file.fees.filter((f) => !ids.has(f.id)), ...added].sort((a, b) => a.id.localeCompare(b.id));
  writeFileSync(FILE, JSON.stringify(file, null, 2) + "\n");
  for (const f of added) console.log(`${f.status.padEnd(13)} ${unis.get(f.universityId)!.name} · ${f.label}${f.reason ? ` · ${f.reason}` : ` · ${f.currency} ${f.amount}${f.amountMax ? `-${f.amountMax}` : ""} · ${f.academicYear}`}`);
  console.log(`\n${added.filter((f) => f.status === "VERIFIED").length} verified, ${added.filter((f) => f.status !== "VERIFIED").length} need a recheck`);
} else if (mode === "dry-run") {
  const withWords = file.fees.filter((f) => f.quotes);
  const pages = await readPages(withWords.map((f) => f.sourceUrl));
  let same = 0;
  for (const f of withWords) {
    const s = nextState(f, undefined, unis.get(f.universityId)!, pages.get(f.sourceUrl)!, today);
    if (s.status === f.status) same++;
    console.log(`${s.status.padEnd(13)} ${f.id}${s.reason ? ` · ${s.reason}` : ""}${s.status === f.status ? "" : `   ← was ${f.status}`}`);
  }
  const visible = file.fees.filter((f) => !hiddenBecause(f, unis.get(f.universityId)!, today)).length;
  const first = await runCheck({ fees: file.fees, university: (id) => unis.get(id), state: null, fetchPage: async (u) => pages.get(u) ?? { ok: false, reason: "not read" }, now, dry: true });
  console.log(`\nall ${file.fees.length} stored fees: ${withWords.length} can be checked by machine, ${same} unchanged, ${withWords.length - same} would change; ${visible} are shown today`);
  console.log(`what the first cron run would do today: ${JSON.stringify(first.summary)}`);
} else {
  console.error("use: npm run fees -- add <candidates.json> | dry-run");
  process.exit(1);
}
