/**
 * RR-STUDY-FEES · THE RULES FOR A FEE. Pure code: no network, no storage, no clock of its own.
 *
 * A fee is shown as a number only while ALL of this holds:
 *   1. it is complete: amount, currency, student type, academic year, official source URL, read date;
 *   2. the words that prove it (figure, year, student type) were found on the official page at the last reading;
 *   3. that reading is at most MAX_AGE_DAYS old, and the academic year has not ended.
 * Anything else is NEEDS-RECHECK: the visitor gets the link, never the number.
 */

import { danger as dangerOf, type Danger } from "./safety";

export const MAX_AGE_DAYS = 90; // a fee read longer ago than this is never shown
export const RECHECK_DAYS = 45; // the cron re-reads a fee at this age, so it has 45 days in hand for retries
const DAY = 86_400_000;

export type StudentType = "all" | "eu" | "domestic" | "international";

export type FeeRecord = {
  /** `${universityId}:${key}`, unique */
  id: string;
  universityId: string;
  /** what is being paid: "Annual registration fee", "Tuition per year, master's programmes" */
  label: string;
  amount: number | null;
  /** set when the page lists one fee per programme: amount is the lowest, amountMax the highest */
  amountMax?: number;
  /** the page says "from" or "up to" this amount */
  bound?: "from" | "up to";
  /** what one payment covers, exactly as the page says; never converted */
  unit?: "per year" | "per semester" | "per term" | "per quarter" | "per month" | "per credit" | "whole course";
  /** a rule of the state or region, not a price the university set: shown with that label */
  scope?: "national" | "regional";
  /** ISO 4217 */
  currency: string | null;
  studentType: StudentType | null;
  /** the page's own group, for the visitor: "students from outside the EU/EEA/EFTA" */
  studentLabel: string | null;
  /** "2026-2027", or "2027" where the year is the calendar year */
  academicYear: string | null;
  sourceUrl: string;
  /** exact words of the page. figure holds the amount(s); year and student prove the other two */
  quotes: { figure: string; year: string; student: string; unit?: string } | null;
  /** YYYY-MM-DD, the day the quotes were found on the live page */
  readDate: string | null;
  status: "VERIFIED" | "NEEDS-RECHECK";
  reason?: string;
  /** set by the daily check, never in the file: the link itself may not be shown (lib/fees/safety.ts) */
  danger?: Danger;
};

/** what the cron remembers about one fee; `hash` ties it to the exact record it checked */
export type FeeState = {
  hash: string;
  status: "VERIFIED" | "NEEDS-RECHECK";
  reason?: string;
  lastAttempt: string; // YYYY-MM-DD
  lastVerified: string | null; // YYYY-MM-DD
  failures: number;
  /** what the public page showed after the last run, so an expiry refreshes the page too */
  shown: boolean;
  danger?: Danger;
};

export type RunSummary = {
  at: string;
  dry: boolean;
  pages: number;
  fees: number;
  verified: number;
  needsRecheck: number;
  changed: number;
  /** links hidden because they lead away or show hacked or betting content */
  unsafe?: number;
};

export type StateFile = { version: 1; updatedAt: string; runs: RunSummary[]; fees: Record<string, FeeState> };

export const day = (d: Date): string => d.toISOString().slice(0, 10);
const at = (ymd: string) => Date.parse(`${ymd}T00:00:00Z`);
export const daysBetween = (from: string, to: string) => Math.round((at(to) - at(from)) / DAY);

// ── Text ────────────────────────────────────────────────────────────────────

const NAMED: Record<string, string> = {
  nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", ndash: "-", mdash: "-", minus: "-", hyphen: "-",
  rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"', euro: "€", pound: "£", yen: "¥", cent: "¢", thinsp: " ", ensp: " ",
  emsp: " ", shy: "", eth: "ð", ETH: "Ð", thorn: "þ", THORN: "Þ", aelig: "æ", AElig: "Æ", szlig: "ß", oslash: "ø", Oslash: "Ø",
};
const MARKS: Record<string, string> = { acute: "\u0301", grave: "\u0300", uml: "\u0308", circ: "\u0302", tilde: "\u0303", cedil: "\u0327", ring: "\u030a", caron: "\u030c" };
const point = (n: number) => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : " ");

export function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => point(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => point(Number(n)))
    .replace(/&([A-Za-z])(acute|grave|uml|circ|tilde|cedil|ring|caron);/g, (_, l, m) => (l + MARKS[m]).normalize("NFC"))
    .replace(/&([A-Za-z]+);/g, (whole, n) => NAMED[n] ?? whole);
}

/** the words a visitor can read: no scripts, styles, comments, hidden templates or tags */
export function pageText(html: string): string {
  return decodeEntities(
    html
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1\s*>/gi, " ")
      .replace(/<[^>]+>/g, " "),
  );
}

/** one spelling for quotes, dashes, spaces and case, so only a change of words or figures counts as a change */
export function normalise(s: string): string {
  return decodeEntities(s)
    .normalize("NFC")
    .replace(/[\u200b-\u200d\u2060\ufeff\u00ad]/g, "")
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/[\u2018\u2019\u201b]/g, "'")
    .replace(/[\u201c-\u201e]/g, '"')
    .replace(/\s+/g, " ")
    .replace(/ ?- ?/g, "-")
    .trim()
    .toLowerCase();
}

/** is the quote on the page as whole figures? "ISK 100" is not found in "ISK 100,500", nor "5,000" in "75,000" */
export function quoteFound(normalPage: string, quote: string): boolean {
  const q = normalise(quote);
  if (!q) return false;
  for (let i = normalPage.indexOf(q); i !== -1; i = normalPage.indexOf(q, i + 1)) {
    const before = normalPage.slice(Math.max(0, i - 2), i);
    const after = normalPage.slice(i + q.length, i + q.length + 2);
    const cutsStart = /^\d/.test(q) && /\d[.,']?$/.test(before);
    const cutsEnd = /\d$/.test(q) && /^[.,']?\d/.test(after);
    if (!cutsStart && !cutsEnd) return true;
  }
  return false;
}

const CURRENCY_WORDS: Record<string, string> = {
  ISK: "isk|kr\\.?|krónur|króna", GBP: "gbp|£", USD: "usd|us\\$|\\$|доллар[а-я]* сша", CAD: "cad|ca\\$|c\\$|\\$", AUD: "aud|a\\$|au\\$|\\$", EUR: "eur|euros?|€",
  PLN: "pln|zł|zl", BYN: "byn|бел\\.? ?руб[а-я.]*|белорусских рублей", JPY: "jpy|yen|¥|円", KRW: "krw|won|₩|원",
  MYR: "myr|rm", TRY: "try|tl|₺", CNY: "cny|rmb|yuan|¥|元", HUF: "huf|ft",
  RUB: "rub|rur|rou?bles?|руб[а-я]*\\.?|₽", KZT: "kzt|tenge|тенге|теңге|₸", UZS: "uzs|сум|so'm", AED: "aed|dhs?\\.?", SAR: "sar|sr|riyals?", QAR: "qar|qr",
};
const currencyPattern = (c: string) => CURRENCY_WORDS[c] ?? c.toLowerCase();

/** the page's own currency words must stand in the proof: "$" alone is accepted only for the dollar the site charges in */
export function namesCurrency(text: string, currency: string): boolean {
  return new RegExp(`(^|[^a-z])(${currencyPattern(currency)})([^a-z]|$)`, "i").test(normalise(text));
}

/** every money figure in a quote: grouped numbers (100,000 · 100.000 · 2 850) and numbers that touch the currency */
export function figuresIn(quote: string, currency: string): number[] {
  const q = normalise(quote);
  const cur = currencyPattern(currency);
  const out: number[] = [];
  for (const m of q.matchAll(/(?<![\d.,])(\d{1,3}(?:[.,' ]\d{3})+|\d+)(?:[.,](\d{2}))?(?!\d)/g)) {
    const grouped = /[.,' ]/.test(m[1]);
    const before = q.slice(0, m.index);
    const after = q.slice(m.index + m[0].length);
    const curBefore = new RegExp(`(?:^|[^a-z])(?:${cur})\\s*$`).test(before);
    if (/[a-z]$/.test(before) && !curBefore) continue; // a course code such as CK201
    const touches = curBefore || new RegExp(`^\\s*(?:${cur})(?:[^a-z]|$)`).test(after);
    if (!grouped && !touches) continue;
    out.push(Number(m[1].replace(/[.,' ]/g, "")) + (m[2] ? Number(m[2]) / 100 : 0));
  }
  return out;
}

// ── Official hosts ──────────────────────────────────────────────────────────

const SECOND_LEVEL = new Set(["ac", "edu", "co", "com", "gov", "org", "net", "gob", "go", "or", "sch", "gouv", "k12", "bel", "gv"]);

/** the domain a site is registered under: english.hi.is → hi.is, www.ox.ac.uk → ox.ac.uk */
export function site(url: string | null | undefined): string | null {
  let host: string;
  try {
    host = new URL(url ?? "").hostname.toLowerCase();
  } catch {
    return null;
  }
  const p = host.split(".");
  if (p.length < 2 || p[p.length - 1] === "") return null;
  const three = p.length > 2 && p[p.length - 1].length === 2 && SECOND_LEVEL.has(p[p.length - 2]);
  return p.slice(three ? -3 : -2).join(".");
}

/**
 * Official sources that are not on the university's own domain. Each line is a decision with its reason. A national
 * portal names its country, so it can never vouch for a university of another country.
 */
export const OFFICIAL_ELSEWHERE: { site: string; universityId?: string; iso2?: string; rule?: true; names?: RegExp; why: string }[] = [
  { site: "hi.is", universityId: "UNI_0165", why: "Hólar is now University of Iceland at Hólar; holar.is redirects to hi.is, whose fee regulation lists its programmes (UIH)" },
  { site: "wisconsin.edu", iso2: "US", names: /^University of Wisconsin/, why: "Universities of Wisconsin, the state system that sets the tuition of its own campuses" },
  { site: "sdbor.edu", iso2: "US", names: /South Dakota|Dakota State|Black Hills State|Northern State/, why: "the South Dakota Board of Regents, which sets the tuition of the state universities" },
  // rule: true = this site states a national or regional rule, so its line must carry that label (scope)
  { site: "campusfrance.org", iso2: "FR", rule: true, why: "Campus France, the French state agency: publishes the national tuition of public universities under the Ministry of Higher Education" },
  { site: "www.gov.uk", iso2: "GB", rule: true, why: "GOV.UK, the UK government: the fee limit for home students in England" },
  { site: "gov.wales", iso2: "GB", rule: true, why: "the Welsh Government: the fee limit for home students in Wales" },
  { site: "nidirect.gov.uk", iso2: "GB", rule: true, why: "the Northern Ireland government: the fee for home students there" },
  { site: "hea.ie", iso2: "IE", rule: true, why: "the Higher Education Authority of Ireland: the student contribution under the Free Fees scheme" },
  { site: "daad.de", iso2: "DE", rule: true, why: "DAAD, the German national agency for student exchange, funded by the federal government: the rules of the states" },
  { site: "baden-wuerttemberg.de", iso2: "DE", rule: true, why: "the state government of Baden-Württemberg: its tuition for students from outside the EU" },
  { site: "rijksoverheid.nl", iso2: "NL", rule: true, why: "the government of the Netherlands: the statutory tuition fee" },
];

export type UniversityRef = { id: string; name?: string; officialWebsite: string | null; country: { iso2: string } };

/** the state or regional rule this page belongs to, if it is one */
export const ruleSource = (url: string, u: UniversityRef) => OFFICIAL_ELSEWHERE.find((o) => o.rule && o.site === site(url) && o.iso2 === u.country.iso2);

export function isOfficial(url: string, u: UniversityRef): boolean {
  if (!/^https:\/\//i.test(url)) return false;
  const s = site(url);
  if (!s) return false;
  if (s === site(u.officialWebsite)) return true;
  return OFFICIAL_ELSEWHERE.some((o) => o.site === s && (o.universityId ? o.universityId === u.id : o.iso2 === u.country.iso2) && (!o.names || o.names.test(u.name ?? "")));
}

// ── The record itself ───────────────────────────────────────────────────────

/** last day of an academic year: "2026-2027" → 31 Aug 2027, "2027" (calendar year) → 31 Dec 2027 */
export function yearEnd(academicYear: string): string | null {
  const m = academicYear.match(/^(20\d\d)(?:-(20\d\d))?$/);
  if (!m) return null;
  if (!m[2]) return `${m[1]}-12-31`;
  return Number(m[2]) === Number(m[1]) + 1 ? `${m[2]}-08-31` : null;
}

/** does the quoted text name this academic year? 2026-2027 · 2026/27 · 2026-27 · autumn 2026 is not enough */
export function namesYear(text: string, academicYear: string): boolean {
  const q = normalise(text);
  const [a, b] = academicYear.split("-");
  if (!b) return new RegExp(`(?<!\\d)${a}(?!\\d)`).test(q);
  return new RegExp(`(?<!\\d)${a}\\s*(?:[-/]|to )\\s*(?:${b}|${b.slice(2)})(?!\\d)`).test(q);
}

const STUDENT_WORDS: Record<StudentType, RegExp | null> = {
  all: null,
  eu: /\beu\b|\beea\b|european/,
  domestic: /domestic|home|resident|in-state|citizen|national|local/,
  international: /国际|留学生|иностранн|cudzoziem|not nationals|out of country|international|overseas|foreign|non-?\s?(?:eu|eea|resident|home)|outside|out-of-state|third.countr/,
};

/** what a record lacks. Empty = complete. This is rule 1, and the part of rule 2 that needs no network. */
export function missing(f: FeeRecord, u: UniversityRef): string[] {
  const out: string[] = [];
  if (f.amount === null || !Number.isFinite(f.amount) || f.amount <= 0) out.push("no amount");
  if (!f.currency || !/^[A-Z]{3}$/.test(f.currency)) out.push("no named currency");
  if (!f.studentType || !f.studentLabel) out.push("no student type");
  if (!f.academicYear || !yearEnd(f.academicYear)) out.push("no academic year");
  if (!f.sourceUrl) out.push("no source");
  else if (!isOfficial(f.sourceUrl, u)) out.push("the source is not an official site");
  else if (ruleSource(f.sourceUrl, u) && !f.scope) out.push("a national rule is not labelled as one");
  if (f.unit && !f.quotes?.unit) out.push("no words that prove the unit");
  if (!f.readDate || !/^\d{4}-\d\d-\d\d$/.test(f.readDate)) out.push("no read date");
  if (!f.quotes) out.push("no words from the page");
  if (out.length || !f.quotes || f.amount === null || !f.currency || !f.academicYear || !f.studentType) return out;
  const figures = figuresIn(f.quotes.figure, f.currency);
  const lo = Math.min(...figures), hi = Math.max(...figures);
  if (!figures.length || lo !== f.amount || hi !== (f.amountMax ?? f.amount)) out.push("the quoted words do not hold this amount");
  if (!namesCurrency(`${f.quotes.figure} ${f.quotes.year}`, f.currency)) out.push("the quoted words do not name the currency");
  if (!namesYear(f.quotes.year, f.academicYear)) out.push("the quoted words do not name the academic year");
  const words = STUDENT_WORDS[f.studentType];
  const student = normalise(f.quotes.student);
  const opposite = (f.studentType === "eu" || f.studentType === "domestic") && /not nationals|outside|\bnon-?/.test(student);
  if (words && (opposite || !words.test(student))) out.push("the quoted words do not name the student type");
  return out;
}

/** ties the cron's memory to the exact claim it checked: edit the record and the old memory no longer applies */
export function hashOf(f: FeeRecord): string {
  const s = JSON.stringify([f.sourceUrl, f.amount, f.amountMax ?? null, f.currency, f.studentType, f.academicYear, f.quotes, ...(f.unit || f.bound || f.scope ? [f.unit, f.bound, f.scope] : [])]);
  let a = 0x811c9dc5, b = 0x1b873593;
  for (let i = 0; i < s.length; i++) {
    a = Math.imul(a ^ s.charCodeAt(i), 0x01000193);
    b = Math.imul(b ^ s.charCodeAt(i), 0x5bd1e995);
  }
  return (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0");
}

/** the record in the repo plus what the cron has learned since */
export function merge(f: FeeRecord, s: FeeState | undefined): FeeRecord {
  if (!s || s.hash !== hashOf(f) || (f.readDate && s.lastAttempt < f.readDate)) return f;
  return { ...f, status: s.status, reason: s.reason, readDate: s.lastVerified ?? f.readDate, ...(s.danger ? { danger: s.danger } : {}) };
}

/** why a (merged) fee may not be shown today; null = it may */
export function hiddenBecause(f: FeeRecord, u: UniversityRef, today: string): string | null {
  if (f.danger) return f.danger.reason;
  if (f.status !== "VERIFIED") return f.reason ?? "not verified yet";
  const gaps = missing(f, u);
  if (gaps.length) return gaps.join("; ");
  const age = daysBetween(f.readDate!, today);
  if (age > MAX_AGE_DAYS) return `last read ${f.readDate}, more than ${MAX_AGE_DAYS} days ago`;
  if (today > yearEnd(f.academicYear!)!) return `the academic year ${f.academicYear} has ended`;
  return null;
}

/** the first day this fee may no longer be shown (the browser checks it too, in case the cron ever stops) */
export function lastShowable(f: FeeRecord): string {
  const old = day(new Date(at(f.readDate!) + MAX_AGE_DAYS * DAY));
  const end = yearEnd(f.academicYear!)!;
  return old < end ? old : end;
}

// ── Reading a page ──────────────────────────────────────────────────────────

export type Page = { ok: true; text: string; finalUrl: string } | { ok: false; reason: string; finalUrl?: string };

/** rule 2 against the page as it is today. null = every quoted word and figure is still there */
export function notOnPage(f: FeeRecord, u: UniversityRef, page: Page): string | null {
  if (!page.ok) return page.reason;
  if (!isOfficial(page.finalUrl, u)) return "the page now leads to a site that is not official";
  const bad = dangerOf(page, u);
  if (bad) return bad.reason;
  if (!f.quotes) return "no words from the page";
  const text = normalise(page.text);
  if (!quoteFound(text, f.quotes.figure)) return "the figure is no longer on the page";
  if (!quoteFound(text, f.quotes.year)) return "the academic year is no longer on the page";
  if (f.quotes.student && !quoteFound(text, f.quotes.student)) return "the student type is no longer on the page";
  if (f.quotes.unit && !quoteFound(text, f.quotes.unit)) return "the unit (year, semester, credit) is no longer on the page";
  return null;
}

/** the memory of one fee after a reading */
export function nextState(f: FeeRecord, prev: FeeState | undefined, u: UniversityRef, page: Page, today: string): FeeState {
  const hash = hashOf(f);
  const old = prev?.hash === hash ? prev : undefined;
  const lastVerified = old?.lastVerified ?? f.readDate;
  const danger = dangerOf(page, u);
  if (!f.quotes) {
    // a link without a number: only the link itself is checked. An error page is tried again sooner than a good one
    return { hash, status: "NEEDS-RECHECK", reason: danger?.reason ?? f.reason, lastAttempt: today, lastVerified: null, failures: danger || (!page.ok && !/^the page is not text/.test(page.reason)) ? (old?.failures ?? 0) + 1 : 0, shown: false, ...(danger ? { danger } : {}) };
  }
  const gaps = missing({ ...f, readDate: today }, u);
  const problem = danger?.reason ?? (page.ok && gaps.length ? gaps.join("; ") : null) ?? notOnPage(f, u, page);
  const s: FeeState = problem
    ? { hash, status: "NEEDS-RECHECK", reason: problem, lastAttempt: today, lastVerified, failures: (old?.failures ?? 0) + 1, shown: false, ...(danger ? { danger } : {}) }
    : { hash, status: "VERIFIED", lastAttempt: today, lastVerified: today, failures: 0, shown: false };
  s.shown = hiddenBecause(merge(f, s), u, today) === null;
  return s;
}

/** the day a fee is due again: 45 days after a good reading, 1, 2, 4, 8, 16, 30 days after repeated failures */
export function dueDate(f: FeeRecord, s: FeeState | undefined): string {
  const live = s && s.hash === hashOf(f) && !(f.readDate && s.lastAttempt < f.readDate) ? s : undefined;
  if (!live) return f.status === "VERIFIED" && f.readDate ? day(new Date(at(f.readDate) + RECHECK_DAYS * DAY)) : "0000-00-00";
  const wait = live.status === "VERIFIED" || live.failures === 0 ? RECHECK_DAYS : Math.min(30, 2 ** Math.max(0, live.failures - 1));
  return day(new Date(at(live.lastAttempt) + wait * DAY));
}

export type Job = { url: string; fees: FeeRecord[] };

/** today's pages: most overdue first, ONE page per site, never more than `limit`. Pages that prove a number go first;
 *  what is left of the day's pages goes to the links without a number, to see that they are still safe. */
export function pickJobs(fees: FeeRecord[], state: StateFile | null, today: string, limit: number): Job[] {
  const byUrl = new Map<string, { due: string; proves: boolean; fees: FeeRecord[] }>();
  for (const f of fees) {
    const proves = !!(f.quotes?.figure && f.quotes.year);
    const due = dueDate(f, state?.fees[f.id]);
    const e = byUrl.get(f.sourceUrl);
    if (e) {
      e.fees.push(f);
      e.proves ||= proves;
      if (due < e.due) e.due = due;
    } else byUrl.set(f.sourceUrl, { due, proves, fees: [f] });
  }
  const sites = new Set<string>();
  const jobs: Job[] = [];
  for (const [url, e] of [...byUrl].filter(([, e]) => e.due <= today).sort((a, b) => Number(b[1].proves) - Number(a[1].proves) || a[1].due.localeCompare(b[1].due) || a[0].localeCompare(b[0]))) {
    const s = site(url);
    if (!s || sites.has(s)) continue;
    sites.add(s);
    jobs.push({ url, fees: e.fees });
    if (jobs.length === limit) break;
  }
  return jobs;
}

export function money(f: FeeRecord): string {
  const n = (x: number) => x.toLocaleString("en-US");
  return `${f.bound ? `${f.bound} ` : ""}${f.currency} ${n(f.amount!)}${f.amountMax && f.amountMax !== f.amount ? ` to ${n(f.amountMax)}` : ""}`;
}

// ── The old free-text line (tuitionNote) and descriptions ───────────────────

/** The old line had no source, year or read date, so none of its fee words are shown. Its safety, visa and
 *  recognition advice (always after the first ⚠️, never a fee figure) stays. */
export function adviceOnly(tuitionNote: string | null): string | null {
  const i = tuitionNote?.indexOf("⚠") ?? -1;
  return i < 0 ? null : tuitionNote!.slice(i).trim();
}

/** ten UK descriptions carry "; tuition ~GBP 28,000-55,000" and the Czech language notes "(Czech-medium tuition-FREE)":
 *  fee claims without a source, so they are not shown */
export function withoutFeeFigures(text: string | null): string | null {
  return text ? text.replace(/;\s*tuition ~[A-Z]{3} [\d,]+-[\d,]+(?=\))/g, "").replace(/ \(Czech-medium tuition-FREE\)/g, "") : text;
}
