// RR-STUDY-FEES gate: no fee is shown as a number unless it is proven, and no university is added without its fee.
//
//   F1 RECORDS   every VERIFIED fee is complete and official; every other fee has a reason and an official link
//   F2 ADDING    a university added after this feature has a fee record and no free-text fee line
//   F3 OLD TEXT  no old fee words reach a page (tuitionNote, "tuition ~GBP ..." in a description)
//   F5 LINKS     no link to a site that is hacked or belongs to a betting company (lib/fees/safety.ts)
//   F4 RHYTHM    the daily cron can read every page at least every 90 days, one page per site per run
//
//   npx tsx scripts/fees-gate.mts         → GREEN, or RED with the rule that failed
//   npx tsx scripts/fees-gate.mts --red   → every planted fault must be caught
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  MAX_AGE_DAYS, RECHECK_DAYS, day, figuresIn, hiddenBecause, isOfficial, lastShowable, merge, missing, pageText, pickJobs, site,
  type FeeRecord, type Page, type StateFile, type UniversityRef,
} from "../lib/fees/core";
import { candidate, noNeedToRead } from "../lib/fees/find";
import { matcher } from "../lib/fees/match";
import type { Row as Research } from "../lib/fees/research";
import { PAGES_PER_RUN, runCheck } from "../lib/fees/run";
import { closeHackedSite, danger, listedUnsafe, noNumber } from "../lib/fees/safety";
import { getAllCountries, getUniversitiesByCountrySlug } from "../lib/page-relations";

const ROOT = join(import.meta.dirname, "..");
const json = (...p: string[]) => JSON.parse(readFileSync(join(ROOT, ...p), "utf8"));
type Row = UniversityRef & { name: string; tuitionNote?: string | null; publishable?: boolean };
type World = { rows: Row[]; fees: FeeRecord[]; lastId: number; shown: { id: string; text: string; links: (string | null | undefined)[] }[]; crons: { path: string; schedule: string }[] };

const load = (): World => {
  const file = json("lib", "fees", "records.json");
  return {
    rows: json("lib", "universities-publishable.json"), fees: file.fees, lastId: file.lastIdBeforeFees,
    shown: getAllCountries().flatMap((c) => getUniversitiesByCountrySlug(c.slug)).map((u) => ({
      id: u.id, text: ["tuitionNote" in u ? "tuitionNote:" : "", u.studyAdvice, u.studentNotes, u.deadlinesNote, u.englishTestNote, u.scholarshipsAvailable].filter(Boolean).join(" | "),
      links: [u.officialWebsite, u.admissionsUrl, u.contactUrl, u.deadlinesUrl, u.scholarshipsUrl, u.source?.url],
    })),
    crons: json("vercel.json").crons,
  };
};

const FREE_CLAIM = /tuition[- ]free/i;
const FEE_FIGURE = /(?:tuition|\bfees?\b)[^.;|]{0,40}(?:[$€£]|\b(?:GBP|USD|EUR|CAD|AUD|ISK|SEK|NOK|DKK|CHF)\b)\s*~?\d/i;

function check(w: World): [string, string][] {
  const bad: [string, string][] = [];
  const byId = new Map(w.rows.map((r) => [r.id, r]));
  const ids = new Set<string>();
  for (const f of w.fees) {
    const u = byId.get(f.universityId);
    if (ids.has(f.id)) bad.push(["F1", `${f.id}: listed twice`]);
    ids.add(f.id);
    if (!u) { bad.push(["F1", `${f.id}: no such university`]); continue; }
    if (f.status === "VERIFIED") for (const m of missing(f, u)) bad.push(["F1", `${f.id} is VERIFIED but: ${m}`]);
    else if (f.status !== "NEEDS-RECHECK" || !f.reason) bad.push(["F1", `${f.id}: not verified and no reason`]);
    if (f.amount !== null && noNumber(f.sourceUrl)) bad.push(["F1", `${f.id} shows a number, but ${noNumber(f.sourceUrl)}`]);
    if (listedUnsafe(f.sourceUrl)) bad.push(["F5", `${f.id}: ${listedUnsafe(f.sourceUrl)}`]);
    // a link without a number may be the plain home page of the card, also where that site still has no https
    if (!isOfficial(f.sourceUrl, u) && !(f.status !== "VERIFIED" && f.sourceUrl === u.officialWebsite)) bad.push(["F1", `${f.id}: ${f.sourceUrl} is not an official site of this university`]);
  }
  const withFee = new Set(w.fees.map((f) => f.universityId));
  for (const r of w.rows) {
    if (Number(r.id.replace(/\D/g, "")) <= w.lastId || r.publishable === false) continue;
    if (!withFee.has(r.id)) bad.push(["F2", `${r.id} "${r.name}" was added without a fee check: npm run fees -- add <file>`]);
    if (r.tuitionNote) bad.push(["F2", `${r.id} "${r.name}" carries a free-text fee line; fees belong in lib/fees/records.json`]);
  }
  for (const s of w.shown) {
    for (const l of s.links) if (listedUnsafe(l)) bad.push(["F5", `${s.id} links to ${l}: ${listedUnsafe(l)}`]);
    if (s.text.startsWith("tuitionNote:")) bad.push(["F3", `${s.id}: the old fee line reaches the pages`]);
    const m = s.text.match(FEE_FIGURE) ?? s.text.match(FREE_CLAIM);
    if (m) bad.push(["F3", `${s.id}: a fee figure without a source reaches the pages: "${m[0]}"`]);
  }
  const cron = w.crons.find((c) => c.path === "/api/cron/fees");
  if (!cron || !/^\d+ \d+ \* \* \*$/.test(cron.schedule)) bad.push(["F4", "vercel.json: /api/cron/fees does not run every day"]);
  const urls = new Set(w.fees.filter((f) => f.quotes).map((f) => f.sourceUrl));
  const all = new Set(w.fees.map((f) => f.sourceUrl)).size;
  if (all > PAGES_PER_RUN * RECHECK_DAYS) bad.push(["F4", `${all} linked pages are more than ${PAGES_PER_RUN} a day can check in ${RECHECK_DAYS} days`]);
  const perSite = new Map<string, number>();
  for (const u of urls) perSite.set(site(u)!, (perSite.get(site(u)!) ?? 0) + 1);
  const days = MAX_AGE_DAYS - RECHECK_DAYS;
  if (urls.size > PAGES_PER_RUN * days) bad.push(["F4", `${urls.size} fee pages are more than ${PAGES_PER_RUN} a day can re-read in ${days} days`]);
  for (const [s, n] of perSite) if (n > days) bad.push(["F4", `${s}: ${n} fee pages, but only one page per site is read per day (${days} days in hand)`]);
  return bad;
}

// ── Planted faults ──────────────────────────────────────────────────────────

const U: UniversityRef = { id: "UNI_T", officialWebsite: "https://www.example.ac.uk/", country: { iso2: "GB" } };
const URL_ = "https://www.example.ac.uk/fees";
const HTML = (fee: string) => `<html><script>var x="£99,999"</script><body><h1>Fees 2026/27</h1><p>Overseas students&nbsp;pay <b>&pound;${fee}</b> a year.</p></body></html>`;
const GOOD: FeeRecord = {
  id: "UNI_T:t", universityId: "UNI_T", label: "Tuition per year", amount: 24500, currency: "GBP", studentType: "international", studentLabel: "overseas students",
  academicYear: "2026-2027", sourceUrl: URL_, quotes: { figure: "Overseas students pay £24,500 a year", year: "Fees 2026/27", student: "Overseas students pay" },
  readDate: "2026-12-25", status: "VERIFIED",
};
const page = (html: string, finalUrl = URL_): Page => ({ ok: true, text: pageText(html), finalUrl });
const D = (s: string) => new Date(`${s}T03:20:00Z`);
const run = (fees: FeeRecord[], p: Page | ((u: string) => Page), now = "2027-02-10", state: StateFile | null = null, u = U) =>
  runCheck({ fees, university: (id) => (id === u.id ? u : undefined), state, fetchPage: async (x) => (typeof p === "function" ? p(x) : p), now: D(now), dry: false });
/** is the number shown on `now`, after a run that saw page p? */
async function shownAfter(p: Page, now = "2027-02-10", f = GOOD) {
  const r = await run([f], p, now);
  return { shown: hiddenBecause(merge(f, r.state.fees[f.id]), U, now) === null, why: r.state.fees[f.id]?.reason, r };
}

async function red(): Promise<number> {
  let blind = 0;
  const say = (name: string, caught: boolean, how = "") => { if (!caught) blind++; console.log(`  [${caught ? "CAUGHT" : "BLIND "}] ${name}${how ? ` → ${how}` : ""}`); };
  const static_ = (name: string, rule: string, plant: (w: World) => void) => {
    const w = load();
    const before = new Set(check(w).map(([, m]) => m));
    plant(w);
    const hit = check(w).find(([r, m]) => r === rule && !before.has(m));
    say(name, Boolean(hit), hit?.[1].slice(0, 120));
  };
  const first = (w: World) => w.fees.find((f) => f.status === "VERIFIED")!;

  // the control: a true page keeps the number, so the faults below are not caught by a check that refuses everything
  const ok = await shownAfter(page(HTML("24,500")));
  say("control: an unchanged page keeps the number and moves the read date", ok.shown && ok.r.state.fees["UNI_T:t"].lastVerified === "2027-02-10" && ok.r.refresh.length === 1);

  // the four faults the owner named
  static_("a fee without a source", "F1", (w) => { first(w).sourceUrl = ""; });
  say("a fee without a source, at display", hiddenBecause({ ...GOOD, sourceUrl: "" }, U, "2026-12-26") !== null);
  say("an old read date (91 days)", hiddenBecause(GOOD, U, "2027-03-26") !== null && hiddenBecause(GOOD, U, "2027-03-25") === null, hiddenBecause(GOOD, U, "2027-03-26") ?? "");
  const changed = await shownAfter(page(HTML("25,900")));
  say("a changed figure", !changed.shown, changed.why);
  const dead = await shownAfter({ ok: false, reason: "the page answered 404" });
  say("a dead page", !dead.shown, dead.why);

  // their near neighbours
  static_("a source that is not official", "F1", (w) => { first(w).sourceUrl = "https://www.topuniversities.com/fees"; });
  static_("a source on another university's site", "F1", (w) => { first(w).sourceUrl = "https://www.ox.ac.uk/fees"; });
  static_("an amount that is not in the quoted words", "F1", (w) => { first(w).amount = 75000; });
  static_("no academic year", "F1", (w) => { first(w).academicYear = null; });
  static_("the wrong academic year", "F1", (w) => { first(w).academicYear = "2025-2026"; });
  static_("no currency", "F1", (w) => { first(w).currency = null; });
  static_("the wrong currency", "F1", (w) => { first(w).currency = "JPY"; });
  static_("no student type", "F1", (w) => { first(w).studentType = null; });
  static_("the non-EU words offered as proof of an EU fee", "F1", (w) => { const f = w.fees.find((x) => x.status === "VERIFIED" && x.studentType === "international")!; f.studentType = "eu"; });
  static_("a new university without a fee check", "F2", (w) => { w.rows.push({ ...w.rows[0], id: `UNI_${w.lastId + 1}`, tuitionNote: null }); });
  static_("a new university with a free-text fee", "F2", (w) => { w.rows.push({ ...w.rows[0], id: `UNI_${w.lastId + 1}`, tuitionNote: "about USD 9,000" }); });
  static_("the old fee line back on a page", "F3", (w) => { w.shown[0].text = "tuitionNote: free"; });
  static_("a fee figure in a description", "F3", (w) => { w.shown[0].text = "Good school (tuition ~GBP 28,000-55,000)"; });
  static_("a 'tuition-free' claim in a language note", "F3", (w) => { w.shown[0].text = "Primary in Czech (Czech-medium tuition-FREE)."; });
  static_("a national rule shown as the university's own fee", "F1", (w) => { delete w.fees.find((f) => f.status === "VERIFIED" && f.scope)!.scope; });
  static_("a unit without the words that prove it", "F1", (w) => { const f = w.fees.find((x) => x.status === "VERIFIED" && x.unit)!; f.quotes = { ...f.quotes!, unit: undefined }; });
  static_("the betting site back on a card", "F5", (w) => { w.shown[0].links.push("https://www.uoipd.by/"); });
  static_("the hacked fee page as a source", "F5", (w) => { first(w).sourceUrl = "https://pums.edu.pl/admissions/medicine-program/tuition-costs-of-living/"; });
  static_("a casino domain as the website of a card", "F5", (w) => { w.shown[0].links.push("http://www.tarsu.kz/"); });
  static_("the look-alike agent site as the website of a card", "F5", (w) => { w.shown[0].links.push("https://zarmeduniversity.com/"); });
  static_("the webmail page back on a card", "F5", (w) => { w.shown[0].links.push("https://korkyt.kz"); });
  static_("a number from the page with an agent's commission in it", "F1", (w) => { const f = first(w); f.universityId = "UNI_6646"; f.sourceUrl = "https://bsmi.uz/en/announcements/"; });
  static_("the cron removed", "F4", (w) => { w.crons = []; });
  static_("more pages on one site than 45 days can read", "F4", (w) => { for (let i = 0; i < 46; i++) w.fees.push({ ...first(w), id: `x${i}`, sourceUrl: `https://english.hi.is/${i}` }); });
  const longer = await shownAfter(page(HTML("24,5000")));
  say("a figure that only starts the same (24,500 → 24,5000)", !longer.shown, longer.why);
  const script = await shownAfter(page(`<script>Fees 2026/27 Overseas students pay £24,500 a year</script><p>Fees moved</p>`));
  say("the words only in a script, not on the page", !script.shown, script.why);
  const newYear = await shownAfter(page(HTML("24,500").replace("2026/27", "2027/28")));
  say("same figure, new academic year", !newYear.shown, newYear.why);
  const hijack = await shownAfter(page(HTML("24,500"), "https://casino.example.com/"));
  say("the page now leads to another site", !hijack.shown, hijack.why);
  // links that go bad: the number goes, the link goes, and /admin/fees gets the reason
  const LINK: FeeRecord = { ...GOOD, id: "UNI_T:l", amount: null, currency: null, studentType: null, studentLabel: null, academicYear: null, quotes: null, readDate: null, status: "NEEDS-RECHECK", reason: "the amounts are only in a PDF" };
  const CARD = { ...U, admissionsUrl: "https://www.example.ac.uk/apply", contactUrl: "https://www.example.ac.uk/contact" };
  const bet = await run([GOOD, LINK], page("<p>Welcome</p>", "https://paripesa.team/ru/"));
  const betFees = [GOOD, LINK].map((f) => ({ fee: merge(f, bet.state.fees[f.id]) }));
  const closed = closeHackedSite(CARD, betFees);
  say("a redirect to a betting domain: number, fee link and every link of that site are hidden, and it is listed", betFees.every((p) => p.fee.danger?.kind === "hacked" && hiddenBecause(p.fee, U, "2027-02-10") !== null) && !closed.officialWebsite && !closed.admissionsUrl && !closed.contactUrl && bet.summary.unsafe === 2, betFees[1].fee.danger?.reason);
  const defaced = await shownAfter(page(HTML("24,500").replace("</body>", "<a>HACKED BY SOMEONE</a></body>")));
  say("the right fee on a hacked page is not shown", !defaced.shown && defaced.r.state.fees["UNI_T:t"].danger?.kind === "hacked", defaced.why);
  say("betting words on a page of the university's own domain", danger(page("<p>Welcome</p><a>deneme bonusu</a>"), U)?.kind === "hacked");
  say("control: a course about casinos is not betting content", danger(page("<p>BSc Hospitality with a module on casino management</p>"), U) === null);
  const moved = await run([LINK], page("<p>New home</p>", "https://www.other.org/"));
  const movedFees = [{ fee: merge(LINK, moved.state.fees[LINK.id]) }];
  say("a link that leads to another site is hidden, the rest of the card stays", movedFees[0].fee.danger?.kind === "moved" && closeHackedSite(CARD, movedFees).officialWebsite === U.officialWebsite, movedFees[0].fee.danger?.reason);
  const errorAway = await run([LINK], { ok: false, reason: "the page answered 403", finalUrl: "https://1xbet.example.com/" });
  say("a redirect to a betting domain that answers with an error", errorAway.state.fees[LINK.id].danger?.kind === "hacked");
  const healed = await run([LINK], page("<p>Fees</p>"), "2027-02-11", bet.state);
  say("a repaired link comes back after the next reading, with its old reason", !healed.state.fees[LINK.id].danger && healed.state.fees[LINK.id].reason === LINK.reason && healed.refresh.length === 1);
  const quiet = await run([LINK], page("<p>Fees</p>"), "2027-03-20", healed.state);
  say("a good link without a number is checked once in 45 days", quiet.summary.pages === 0 && (await run([LINK], page("<p>Fees</p>"), "2027-03-28", healed.state)).summary.pages === 1);
  say("numbers are read before links when the day is full", pickJobs([{ ...LINK, sourceUrl: "https://a.example.org/" }, GOOD], null, "2027-02-10", 1)[0].url === URL_);
  const pdf = await shownAfter({ ok: false, reason: "the page is not text (application/pdf), so the checker cannot read it" });
  say("a page the checker cannot read", !pdf.shown, pdf.why);
  say("an academic year that has ended", hiddenBecause({ ...GOOD, readDate: "2027-08-30" }, U, "2027-09-01") !== null && lastShowable({ ...GOOD, readDate: "2027-08-30" }) === "2027-08-31");

  // importing a line of the research files
  const R: Research = {
    file: "t", country: "United Kingdom", university: "T", website: null, scope: "university", level: "UG", studentType: "international", min: 24500, max: 24500,
    currency: "GBP", unit: "", year: "2026-27", text: "", url: URL_, readDate: "2026-12-25", oneCourse: false,
  };
  const P = (body: string) => ({ text: pageText(`<h1>Undergraduate fees</h1>${body}`) });
  const line = (r: Partial<Research>, body = "<h2>2026/27</h2><p>Overseas students pay £24,500 a year.</p>") => candidate({ ...R, ...r }, U, P(body), 0);
  const good = line({});
  say("control: a research line that the page confirms is taken", !good.reason && good.amount === 24500 && good.unit === "per year" && good.studentLabel === "international students", good.reason ?? good.label);
  const refuse = (name: string, c: ReturnType<typeof candidate>) => say(name, Boolean(c.reason) && c.amount === null, c.reason);
  refuse("import: the page shows another figure", line({}, "<h2>2026/27</h2><p>Overseas students pay £25,900 a year.</p>"));
  refuse("import: the figure stands under another academic year", line({}, "<h2>2026/27</h2><p>Overseas students: ask us.</p><h2>2027/28</h2><p>Overseas students pay £24,500 a year.</p>"));
  refuse("import: the figure belongs to home students", line({}, "<h2>2026/27</h2><p>Overseas students: ask us. Home students pay £24,500 a year.</p>"));
  refuse("import: the page says per semester, the file says per year", line({ unit: "per year" }, "<h2>2026/27</h2><p>Overseas students pay £24,500 per semester.</p>"));
  refuse("import: the page never says what the amount is for", line({}, "<h2>2026/27</h2><p>Overseas students: £24,500.</p>"));
  refuse("import: the figure is for master's students", line({}, "<h2>2026/27 Master's</h2><p>Overseas students pay £24,500 a year.</p>"));
  refuse("import: lowest and highest fee far apart", line({ max: 30000 }, `<h2>2026/27</h2><p>Overseas students pay £24,500 a year.</p>${"<p>text</p>".repeat(80)}<p>Overseas £30,000 a year</p>`));
  refuse("import: read on a site that is not official", line({ url: "https://www.topuniversities.com/fees" }));
  refuse("import: one course as an example", line({ oneCourse: true }));
  refuse("import: a year we inferred", line({ year: "2026-27 (inferred)" }));
  refuse("import: the page has other fees for other countries", line({ studentType: "foreign (far abroad)" }));
  refuse("import: a general fee that does not say foreign students pay it too", line({ studentType: "general (no separate foreign rate)" }));
  refuse("import: the fee of the first year only", line({ unit: "first year" }));
  const ruble = (currency: string) => line({ currency, min: 350000, max: 350000, studentType: "foreign", unit: "per year" }, "<h2>2026 – 2027 учебный год</h2><p>Стоимость обучения в год, руб. Для иностранных граждан 350 000,00</p>");
  say("import: a Russian page in rubles is read, and is not taken as tenge", ruble("RUB").amount === 350000 && Boolean(ruble("KZT").reason), ruble("KZT").reason);
  const from = line({}, "<h2>2026/27</h2><p>Overseas students pay from £24,500 a year.</p>");
  say("import: 'from £24,500' stays 'from'", from.bound === "from", from.bound ?? from.reason);
  const credit = line({ unit: "per credit" }, "<h2>2026/27</h2><p>Overseas students pay £24,500 per credit.</p>");
  say("import: a fee per credit stays per credit", credit.unit === "per credit" && credit.amount === 24500, credit.label);
  const unis = [["A", "Lincoln University"], ["B", "Lincoln University"], ["C", "University of Basel (Universität Basel / UNIBAS)"]].map(([id, name]) => ({ id, name, officialWebsite: `https://www.${id}.edu/`, country: { iso2: "US", name: "X" } }));
  say("import: two universities with one name are not guessed; a name in brackets is found", !matcher(unis)("X", "Lincoln University", []).uni && matcher(unis)("X", "Universität Basel", []).uni?.id === "C");
  say("import: a PDF is a link, it is not opened", noNeedToRead({ ...R, url: `${URL_}.pdf` }, U) !== null);

  // the rhythm
  const second = await run([GOOD], page(HTML("24,500")), "2027-02-11", dead.r.state);
  say("a page that recovers is retried the next day and shown again", second.state.fees["UNI_T:t"].status === "VERIFIED" && second.refresh.length === 1);
  let st: StateFile | null = null, reads = 0;
  for (let i = 0; i < 40; i++) { const r = await run([GOOD], { ok: false, reason: "the page answered 500" }, day(new Date(D("2027-02-10").getTime() + i * 86_400_000)), st); st = r.state; reads += r.summary.pages; }
  say("back-off: a page dead for 40 days is read 6 times, not 40", reads === 6, `${reads} reads`);
  const three = ["a", "b", "c"].map((k) => ({ ...GOOD, id: `UNI_T:${k}`, sourceUrl: `${URL_}/${k}` }));
  say("three due pages of one site: one request per run", pickJobs(three, null, "2027-02-10", 40).length === 1);
  say("a record edited in the repo is not judged by the old memory", merge({ ...GOOD, amount: 1 }, dead.r.state.fees["UNI_T:t"]).status === "VERIFIED");
  const aged = await run([GOOD], (() => { throw new Error("must not be read"); }) as never, "2026-12-30");
  say("a fee read 5 days ago is left alone", aged.summary.pages === 0 && aged.refresh.length === 0);
  const old = { ...GOOD, readDate: "2027-08-01" };
  const ended = await run([old], (() => { throw new Error("must not be read"); }) as never, "2027-09-02");
  // the real file for 100 days: 40 pages a day at most, and no proven fee waits longer than 90 days for its next reading
  const w = load(), rows = new Map(w.rows.map((r) => [r.id, r]));
  const proven = w.fees.filter((f) => f.status === "VERIFIED"), links = w.fees.filter((f) => !f.quotes);
  let mem: StateFile | null = null, most = 0, oldest = 0, sameSite = 0;
  const start = proven.map((f) => f.readDate!).sort().at(-1)!;
  for (let i = 1; i <= 100; i++) {
    const now = new Date(D(start).getTime() + i * 86_400_000), read: string[] = [];
    const r = await runCheck({ fees: [...proven, ...links], university: (id) => rows.get(id), state: mem, now, dry: false, fetchPage: async (url) => {
      read.push(site(url)!);
      return { ok: true, finalUrl: url, text: proven.filter((f) => f.sourceUrl === url).map((f) => Object.values(f.quotes!).join(" | ")).join(" | ") };
    } });
    mem = r.state; most = Math.max(most, read.length); sameSite += read.length - new Set(read).size;
    for (const f of proven) oldest = Math.max(oldest, (now.getTime() - D(mem.fees[f.id].lastVerified!).getTime()) / 86_400_000);
  }
  say("the real file for 100 days: every proven fee is re-read before it is 90 days old", most <= PAGES_PER_RUN && sameSite === 0 && Math.round(oldest) <= MAX_AGE_DAYS, `${proven.length} fees, at most ${most} pages a day, oldest reading ${Math.round(oldest)} days`);
  const unseen = links.filter((f) => !mem?.fees[f.id]).length;
  say("... and every link without a number is checked in those 100 days", unseen === 0, `${links.length} links, ${unseen} not reached`);
  say("the end of an academic year refreshes the page between two readings", ended.refresh.length === 1);
  say("figures: 1 200,50 € · 28.000 € · RM 45,000 · course code CK201", JSON.stringify([figuresIn("1 200,50 €", "EUR"), figuresIn("28.000 €", "EUR"), figuresIn("RM 45,000 in 2026", "MYR"), figuresIn("CK201 €21,700", "EUR")]) === "[[1200.5],[28000],[45000],[21700]]");
  return blind;
}

const w = load();
const bad = check(w);
if (process.argv.includes("--red")) {
  if (bad.length) { console.error("the clean tree is RED, so a planted fault proves nothing"); process.exit(1); }
  const blind = await red();
  console.log(blind ? `FEES GATE --red: ${blind} fault(s) NOT caught` : "FEES GATE --red: every planted fault was caught");
  process.exit(blind ? 1 : 0);
}
for (const [r, m] of bad.slice(0, 30)) console.error(`✗ ${r}  ${m}`);
const today = day(new Date());
const byId = new Map(w.rows.map((r) => [r.id, r]));
const open = w.fees.filter((f) => !hiddenBecause(f, byId.get(f.universityId)!, today)).length;
console.log(bad.length ? `FEES GATE RED: ${bad.length} problem(s)` : `FEES GATE GREEN: ${w.fees.length} fees of ${new Set(w.fees.map((f) => f.universityId)).size} universities · ${open} may be shown today · ${w.fees.length - open} show the official link`);
process.exit(bad.length ? 1 : 0);
