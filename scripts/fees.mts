// THE FEE STEP OF ADDING A UNIVERSITY. Reads the official pages, writes lib/fees/records.json (the repo, never production).
//
//   npm run fees -- add scripts/data/fees/iceland.json    check every fee in the file on its live page, then store it
//   npm run fees -- import <folder> [report.json] [files]  the research files of _handoffs: find each verified row on its
//                                                         live page, then the same check as "add". With file names
//                                                         (wave9_ru_kz_kg_uz ...) the fees of all other files stay
//   npm run fees -- dry-run                               re-read every stored fee; writes nothing
//
// A candidate is a FeeRecord without id, readDate, status and reason, plus "key". A fee whose words and figure are on
// the page today is stored as VERIFIED with today's date; anything else is stored as NEEDS-RECHECK with its link and
// the reason, and the site shows the link instead of a number.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { day, hiddenBecause, missing, nextState, notOnPage, site, type FeeRecord, type Page, type UniversityRef } from "../lib/fees/core";
import { fetchPage } from "../lib/fees/fetch-page";
import { candidate, noNeedToRead } from "../lib/fees/find";
import { matcher } from "../lib/fees/match";
import { listedUnsafe } from "../lib/fees/safety";
import { read } from "../lib/fees/research";
import { runCheck } from "../lib/fees/run";

const ROOT = join(import.meta.dirname, "..");
const FILE = join(ROOT, "lib", "fees", "records.json");
type File = { lastIdBeforeFees: number; fees: FeeRecord[] };
type Uni = UniversityRef & { name: string; country: { iso2: string; name: string } };
type Candidate = Omit<FeeRecord, "id" | "readDate" | "status" | "reason"> & { key: string; reason?: string };

/** the one check every fee passes before it is stored: complete, official, and on the page that was just read */
function judge({ key, reason, ...given }: Candidate, page: Page): FeeRecord {
  const c: Partial<FeeRecord> & typeof given = { ...given };
  delete c.id; delete c.status; delete c.readDate; // a stored line used as a pattern brings its own
  const u = unis.get(c.universityId)!;
  const f: FeeRecord = { id: `${c.universityId}:${key}`, ...c, readDate: today, status: "VERIFIED" };
  const gaps = missing(f, u);
  const problem = reason ?? (!page.ok ? page.reason : null) ?? (gaps.length ? gaps.join("; ") : notOnPage(f, u, page)) ?? hiddenBecause(f, u, today);
  return problem ? { ...f, readDate: null, status: "NEEDS-RECHECK", reason: problem } : f;
}
const store = (added: FeeRecord[], drop = new Set(added.map((f) => f.id))) => {
  file.fees = [...file.fees.filter((f) => !drop.has(f.id)), ...added].sort((a, b) => a.id.localeCompare(b.id));
  writeFileSync(FILE, JSON.stringify(file, null, 2) + "\n");
};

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
  const added = candidates.map((c) => judge(c, pages.get(c.sourceUrl)!));
  const ids = new Set(added.map((f) => f.id));
  if (ids.size !== added.length) throw new Error("two candidates have the same university and key");
  store(added);
  for (const f of added) console.log(`${f.status.padEnd(13)} ${unis.get(f.universityId)!.name} · ${f.label}${f.reason ? ` · ${f.reason}` : ` · ${f.currency} ${f.amount}${f.amountMax ? `-${f.amountMax}` : ""} · ${f.academicYear}`}`);
  console.log(`\n${added.filter((f) => f.status === "VERIFIED").length} verified, ${added.filter((f) => f.status !== "VERIFIED").length} need a recheck`);
} else if (mode === "import" && input) {
  const only = process.argv.slice(5);
  const entries = read(input, only);
  // only cards a visitor can see: a merged duplicate made the kept card "two universities with this name" (NYU Abu Dhabi, VCUarts)
  const merged = new Set((JSON.parse(readFileSync(join(ROOT, "lib", "university-merges.json"), "utf8")).merges as { fromId: string }[]).map((m) => m.fromId));
  const find = matcher([...unis.values()].filter((u) => (u as { publishable?: boolean }).publishable !== false && !merged.has(u.id)));
  const table: Record<string, Record<string, number>> = {};
  const count = (country: string, what: string, n = 1) => { const t = (table[country] ??= { entries: 0, verified: 0, matched: 0, shown: 0, linkOnly: 0, unmatched: 0, rows: 0, rowsShown: 0 }); t[what] += n; };
  const unmatched: string[] = [], twice: string[] = [], seen = new Map<string, string>();
  const matched = entries.flatMap((e) => {
    count(e.country, "entries");
    if (!e.verified) return [];
    count(e.country, "verified");
    const m = find(e.country, e.university, [e.website, ...e.rows.filter((r) => r.scope === "university").map((r) => r.url)]);
    const u = m.uni && unis.get(m.uni.id);
    if (!u) { unmatched.push(`${e.country}: ${e.university} (${m.how})`); count(e.country, "unmatched"); return []; }
    if (seen.has(u.id)) { twice.push(`${e.country}: ${e.university} and ${seen.get(u.id)} are both ${u.id}`); count(e.country, "unmatched"); return []; }
    seen.set(u.id, e.university);
    count(e.country, "matched");
    return [{ e, u }];
  });

  // one page per site in a round, then the next round: never two requests to one site at the same time
  const cacheFile = process.env.FEES_PAGE_CACHE;
  const pages = new Map<string, Page>(cacheFile && existsSync(cacheFile) ? JSON.parse(readFileSync(cacheFile, "utf8")) : []);
  const need = new Set(matched.flatMap(({ e, u }) => e.rows.filter((r) => !noNeedToRead(r, u)).map((r) => r.url!)).filter((u) => !pages.has(u)));
  for (let round = 1; need.size; round++) {
    const sites = new Map<string, string>();
    for (const u of need) if (!sites.has(site(u)!)) sites.set(site(u)!, u);
    const queue = [...sites.values()];
    console.log(`round ${round}: ${queue.length} pages`);
    if (round > 1) await new Promise((r) => setTimeout(r, 10_000));
    await Promise.all(Array.from({ length: 12 }, async () => { for (let u = queue.shift(); u; u = queue.shift()) { need.delete(u); pages.set(u, await fetchPage(u)); } }));
    if (cacheFile) writeFileSync(cacheFile, JSON.stringify([...pages]));
  }

  // Campus France lists bachelor's and master's apart; the research has them in one line. The four proven lines are used.
  const national = file.fees.filter((f) => f.universityId === "UNI_2006" && f.scope === "national" && f.status === "VERIFIED");
  const added: FeeRecord[] = [], reasons: Record<string, Record<string, number>> = {};
  for (const { e, u } of matched) {
    // the university's own site is hacked: no number, and no link to offer instead
    if (listedUnsafe(u.officialWebsite)) { count(e.country, "linkOnly"); (reasons[e.country] ??= {})["the university's site is hacked: no link at all"] = 1; continue; }
    const own = file.fees.filter((f) => f.universityId === u.id && !/:r\d+(-\d)?$/.test(f.id));
    if (own.some((f) => f.status === "VERIFIED")) { count(e.country, "shown"); (reasons[e.country] ??= {})["(proven by hand before)"] = ((reasons[e.country] ?? {})["(proven by hand before)"] ?? 0) + 1; continue; }
    const out = e.rows.flatMap((r, i): FeeRecord[] => {
      count(e.country, "rows");
      if (site(r.url) === "campusfrance.org" && national.length === 4) {
        const same = national.filter((f) => f.amount === r.min || f.amount === r.max);
        const page = pages.get(national[0].sourceUrl);
        if (same.length === 2 && page) return same.map((f, k) => judge({ ...f, key: `r${i}-${k}`, universityId: u.id, reason: undefined }, page));
      }
      const page = r.url ? pages.get(r.url) : undefined;
      return [judge(candidate(r, u, !page ? "the page was not read" : page.ok ? page : page.reason, i), page ?? { ok: false, reason: "the page was not read" })];
    });
    const good = out.filter((f) => f.status === "VERIFIED");
    count(e.country, "rowsShown", good.length);
    count(e.country, good.length ? "shown" : "linkOnly");
    for (const f of out) if (f.status !== "VERIFIED") { const c = (reasons[e.country] ??= {}); c[f.reason!] = (c[f.reason!] ?? 0) + 1; }
    // one link per page is enough: a fee that is not proven is a link, not a list of links
    const links = new Map(out.filter((f) => f.status !== "VERIFIED" && f.sourceUrl && !good.some((g) => g.sourceUrl === f.sourceUrl)).map((f) => [f.sourceUrl, f]));
    added.push(...good, ...(good.length || !own.length ? links.values() : []));
  }
  const touched = new Set(added.map((f) => f.universityId));
  const drop = new Set(file.fees.filter((f) => (!only.length && /:r\d+(-\d)?$/.test(f.id)) || touched.has(f.universityId)).map((f) => f.id));
  store(added, drop);
  console.table(table);
  for (const [c, r] of Object.entries(reasons)) console.log(`${c}: ${Object.entries(r).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n}× ${k}`).join("; ")}`);
  console.log(`\nunmatched, not guessed (${unmatched.length}):\n${[...unmatched, ...twice].join("\n")}`);
  console.log(`\n${added.filter((f) => f.status === "VERIFIED").length} fees proven today, ${added.filter((f) => f.status !== "VERIFIED").length} links; the file now holds ${file.fees.length}`);
  if (process.argv[4]) writeFileSync(process.argv[4], JSON.stringify({ today, table, reasons, unmatched, twice }, null, 2));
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
  console.error("use: npm run fees -- add <candidates.json> | import <folder> | dry-run");
  process.exit(1);
}
