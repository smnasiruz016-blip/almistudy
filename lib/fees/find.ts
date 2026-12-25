/**
 * Turns one row of the research files into a fee record, using only words that stand on the official page today.
 * The row says what to look for. The number is taken only if the page itself ties it to the same academic year, the
 * same student group and the same unit. When the page is unclear the answer is a reason, never a guess.
 */
import { figuresIn, isOfficial, namesCurrency, namesYear, normalise, ruleSource, site, yearEnd, type FeeRecord, type StudentType, type UniversityRef } from "./core";
import type { Row } from "./research";
import { listedUnsafe, noNumber } from "./safety";

export type Candidate = Omit<FeeRecord, "id" | "readDate" | "status" | "reason"> & { key: string; reason?: string };
type Unit = NonNullable<FeeRecord["unit"]>;

const REACH = 240; // the lowest and the highest fee must stand this close together to be one range

// ── What the row claims ─────────────────────────────────────────────────────

export function studentTypeOf(s: string): StudentType | null {
  const t = s.toLowerCase();
  if (/\d/.test(t.replace(/§\s?\d+/g, "").replace(/f-?1|j-?1/g, ""))) return null; // several groups with several amounts in one line
  if (/^russian and foreign/.test(t)) return "all";
  if (/^general\b/.test(t)) return null; // the page does not say that foreign students pay this too
  if (/\bnon-?\s?(eu|eea|resident)|international|out-of-state|nonresident|foreign|overseas|third-country|abroad/.test(t)) return /\band eu\b|eu and non-eu|resident,|spanish/.test(t) ? "all" : "international";
  if (/\beu\b|\beea\b/.test(t)) return "eu";
  if (/^home|domestic|^swiss|in-state|^resident/.test(t)) return "domestic";
  if (/^all\b|isee|regional tax|^standard|same rate|semester contribution/.test(t)) return "all";
  return null;
}

/** "2026/27 (effective Fall 2026)" → 2026-2027; a year we inferred, or two years in one line, is no year */
export function yearOf(s: string, country: string): string | null {
  if (/infer|as (?:at|of)\b|folder|not (stated|labelled|printed|shown on)|current|undated|no year|latest found/i.test(s)) return null;
  const spans = new Set([...s.matchAll(/(?<!\d)(20\d\d)\s*[-/–]\s*(20)?(\d\d)(?!\d)/g)].filter((m) => (Number(m[1]) + 1) % 100 === Number(m[3])).map((m) => `${m[1]}-20${m[3]}`));
  if (spans.size === 1) return [...spans][0];
  if (spans.size > 1) return null;
  if (/fall 2026.*(winter|spring|summer) 2027/i.test(s)) return "2026-2027";
  const years = new Set(s.match(/(?<!\d)20\d\d(?!\d)/g) ?? []);
  return years.size === 1 && /^(Australia|New Zealand|Malaysia|South Korea|Japan|China)$/.test(country) ? [...years][0] : null;
}

const UNIT: [Unit, RegExp][] = [
  ["per semester", /每学期|\/ ?学期|(?:за|в) семестр|za semestr|\/ ?semestr\b|\b(?:per|each|a|every) semester\b|\/ ?(?:semester|sem)\b|semester (?:fee|tuition|rate)|\bpro semester\b/],
  ["per term", /\b(?:per|each|a) (?:term|trimester)\b|\/ ?term\b/],
  ["per quarter", /\b(?:per|each|a) quarter\b(?![- ](?:credit|hour|unit))/],
  ["per month", /\b(?:per|a|each) month\b|monthly|\/ ?month\b/],
  ["per credit", /\b(?:per|each|a) (?:ects|semester|quarter|sem\.?)?[ -]?(?:credits?|cr\.?|units?|hours?|points?|cats)\b(?: hour)?|\/ ?(?:credit|unit|ects|cr\b)|per uoc|credit hour (?:rate|tuition)/],
  ["whole course", /\b(?:total|full|whole|entire)[- ](?:programme|program|course|degree)|\b(?:per|for the (?:whole |entire |full )?) ?(?:programme|program|course)\b|programme total|total (?:tuition|fee|cost) (?:for|of) the/],
  ["per year", /每学年|每年|\/ ?学年|\/ ?年(?!级)|(?:в|за) (?:учебный )?год(?![а-я])|\(учебный год\)|za rok\b|rocznie|\b(?:per|a|each|every) (?:academic |study |full )?(?:year|annum)\b|annual(?:ly)?|yearly|\bp\.? ?a\.?(?= |$)|\/ ?(?:academic )?(?:year|yr)\b|per academic year/],
];
/** words that mean a year only when the research file says "per year" as well */
const YEAR_TOO = /academic year|cost of attendance|fall (?:and|&|\/|\+) spring|full[- ]year|two semesters/gi;
const ANY_UNIT = new RegExp(UNIT.map(([, r]) => r.source).join("|"), "gi");
/** the unit that is named first: "per year ($35,329 per semester)" is a yearly fee */
export const unitOf = (s: string): Unit | null =>
  UNIT.map(([u, r]) => ({ u, at: s.toLowerCase().search(r) })).filter((x) => x.at >= 0).sort((a, b) => a.at - b.at)[0]?.u ?? null;
/** a credit, a credit hour, a unit and a point are not the same thing: the page's own word is kept */
const creditWord = (said: string) => {
  const m = said.toLowerCase().match(/ects|uoc|hour|unit|point/)?.[0];
  return { ects: "per ECTS credit", uoc: "per UOC", hour: "per credit hour", unit: "per unit", point: "per point" }[m ?? ""] ?? "per credit";
};
/** the file writes "year", "semester", "programme" where the page has a sentence */
const claimedUnit = (r: Row): Unit | null =>
  /^year\b/i.test(r.unit) ? "per year" : /^semester\b/i.test(r.unit) ? "per semester" : /^programme\b/i.test(r.unit) ? "whole course" : unitOf(r.unit) ?? null;

export function levelOf(s: string): string | null {
  const t = s.trim();
  if (!t || /^(all|UG\+PG|see quote|degree programmes?.*|Bachelor and (consecutive )?Master.*|Bachelor's\/Master's.*)$/i.test(t)) return "";
  if (/\d/.test(t)) return null; // amounts of several levels in one line
  if (/^(UG|undergraduate|bachelor'?s?|licenciatura|grau|grado)$/i.test(t)) return "undergraduate";
  const only = t.match(/^(?:UG|undergraduate|bachelor'?s?) \((.{1,40})\)$/i)?.[1];
  if (only) return `undergraduate (${only})`;
  if (/^(PGT?|graduate|postgraduate( taught)?|master'?s?)$/i.test(t)) return "master's";
  return t.length <= 44 ? t.replace(/^UG\b/, "undergraduate").replace(/^PG\b/, "postgraduate") : null;
}

// ── What the page says ──────────────────────────────────────────────────────

const EUROPE = "(?:eu|eea|eer|efta|eec|switzerland|swiss|european (?:union|economic area))";
const GROUP = new RegExp(
  `(?<intl>国际学生|国际本科生|留学生|иностранн[а-я]+ (?:граждан|студент)[а-я]*|cudzoziemc\\S+|not nationals|international(?=(?: \\(?(?:and [a-z-]+ )?(?:students?|undergrad\\w*|graduate|postgrad\\w*|fees?|tuition|applicants?|candidates?|citizens?|status|rates?|freshm\\w+|entrants?|domestic|home|non-?|eu\\b|uk\\b|full|part|bachelor\\w*|master\\w*|per\\b))|\\W*(?:\\d|$)|\\s*[^\\w\\s-])|overseas(?! payment)|(?:\\bnon[- ]?|\\bniet-|outside (?:of )?(?:the )?)${EUROPE}\\b(?:\\W{0,3}(?:(?:and|or|the|of)\\W)*${EUROPE}\\b)*|\\bnon[- ]?uk\\b|\\bnon[- ]?(?:[a-z]+ )?residents?\\b|nonresidents?|third[- ]countr\\w+|outside (?:of )?(?:the )?(?:uk|state)|foreign(?! (?:stud(?:y|ies)\\b|languages?|affairs|exchange)|er physical)|out[- ]of[- ](?:state|country)|rest of (?:the )?world)` +
  `|(?<eu>\\b${EUROPE}\\b(?:\\W{0,3}(?:(?:and|or|the)\\W)*${EUROPE}\\b)*|statutory|wettelijk)` +
  `|(?<home>\\bhome (?:fees?|students?|status|tuition|undergrad\\w*|postgrad\\w*)|domestic|in[- ]state|\\buk(?: (?:fees?|students?|home|full|undergrad\\w*)|:)|\\bresidents?\\b)`, "gi");
const YEARISH = /(?<!\d)20\d\d\s*(?:[-/–—]|to )\s*(?:20)?\d\d(?!\d)/g;
/** a single year counts only as the year of an intake or an academic year, not as a deadline ("April 30, 2026", "2026 年 5 月") */
const INTAKE = /(?<!\d)(20\d\d)(?!\d)(?! ?年 ?\d{1,2} ?月)(?=.{0,24}?(?:academic|intake|entry|enrol|admission|tuition|fees?\b|session|prospectus|招生|入学|学年|级|本科|秋季|春季|international|undergraduate))|(?<=(?:academic year|intake|entry|enrolment|enrollment|admissions?|tuition fees|fees|fall|autumn|session|registration)(?: (?:for|in|of|year|the))* )(20\d\d)(?!\d)/gi;
const LEVELISH = new RegExp("(?<ug>本科|бакалавр|специалитет|undergraduate|bachelor|\\bba\\b|\\bbsc\\b)|(?<pg>硕士|博士|研究生|магистр|ординатур|аспирант|postgraduate|master'?s|(?<!under)\\bgraduate (?:tuition|student|program|fee|rate)|\\bmsc\\b|\\bmba\\b|doctora|\\bphd\\b)", "gi"); // a string: the compile target refuses named groups in a literal
const NUMBER = /(?<![\d.,])(\d{1,3}(?:[.,' \u00a0]\d{3})+|\d+)(?:[.,](\d{2}))?(?!\d)/g;

const lastBefore = (t: string, re: RegExp, end: number, reach: number) => {
  const from = Math.max(0, end - reach);
  let hit: RegExpMatchArray | null = null;
  for (const m of t.slice(from, end).matchAll(re)) hit = m;
  return hit ? { at: from + hit.index!, text: hit[0], groups: hit.groups } : null;
};
type Num = { at: number; end: number };
/**
 * Table headings: "2026-27 2027-28" or "Resident Non-Resident" above a row of amounts. The heading that belongs to the
 * amount is the one in the same place of the row; if the row does not have as many amounts as headings, nobody knows.
 */
function heading(t: string, re: RegExp, a: number, reach: number, nums: Num[], same: (m: { text: string; groups?: Record<string, string> }) => string) {
  const from = Math.max(0, a - reach);
  const all = [...t.slice(from, a).matchAll(re)].map((m) => ({ at: from + m.index!, text: m[0], groups: m.groups }));
  let i = all.length - 1;
  if (i < 0) return null;
  const row = [all[i]];
  for (; i > 0 && row[0].at - (all[i - 1].at + all[i - 1].text.length) <= 30 && !/\d{3}/.test(t.slice(all[i - 1].at + all[i - 1].text.length, row[0].at)); i--) {
    if (same(all[i - 1]) === same(row[0])) row[0] = all[i - 1]; else row.unshift(all[i - 1]);
  }
  if (row.length === 1) return { ...row[0], whole: [row[0].at, row[0].at + row[0].text.length] };
  let k = nums.findIndex((n) => n.at === a);
  const money = (x: Num, y: Num) => /^[^\da-z]{0,12}$/i.test(t.slice(x.end, y.at));
  let first = k, last = k;
  while (first > 0 && money(nums[first - 1], nums[first])) first--;
  while (last < nums.length - 1 && money(nums[last], nums[last + 1])) last++;
  k -= first;
  if (last - first + 1 !== row.length) return undefined;
  const end = row[row.length - 1];
  return { ...row[k], whole: [row[0].at, end.at + end.text.length] };
}
const firstAfter = (t: string, re: RegExp, start: number, reach: number) => {
  const m = [...t.slice(start, start + reach).matchAll(re)][0];
  return m ? { at: start + m.index!, text: m[0], groups: m.groups } : null;
};
/** whole words around a hit, so the stored proof reads as the page does */
const around = (t: string, from: number, to: number) => {
  while (from > 0 && /\S/.test(t[from - 1])) from--;
  while (to < t.length && /\S/.test(t[to])) to++;
  return t.slice(from, to).trim();
};

type Proof = { figure: string; year: string; student: string; unit: string; unitIs: Unit; group: string; bound?: "from" | "up to" };

/** every place where the page shows these amounts; the first one that proves all parts wins, else the last thing missing */
export function prove(pageText: string, w: { min: number; max: number; currency: string; year: string; type: StudentType; unit: Unit | null; level: string }): Proof | string {
  const t = pageText.replace(/[\u200b-\u200d\u2060\ufeff\u00ad]/g, "").replace(/\s+/g, " ");
  const nums = [...t.matchAll(NUMBER)].map((m) => ({ at: m.index!, end: m.index! + m[0].length, v: Number(m[1].replace(/[.,' \u00a0]/g, "")) + (m[2] ? Number(m[2]) / 100 : 0) }));
  const starts = nums.filter((n) => n.v === w.min || n.v === w.max);
  if (!nums.some((n) => n.v === w.min) || !nums.some((n) => n.v === w.max)) return "the page no longer shows this amount";
  const spans = w.min === w.max
    ? starts.map((n) => [n.at, n.end])
    : starts.flatMap((a) => nums.filter((b) => b.at > a.at && b.end - a.at <= REACH && b.v === (a.v === w.min ? w.max : w.min)).slice(0, 1).map((b) => [a.at, b.end]));
  if (!spans.length) return "the lowest and the highest fee are not in one place on the page";
  let why = "";
  const rank = ["the page does not name the currency beside the amount", "the page does not tie the amount to this academic year", "the page does not tie the amount to this student group", "the page does not say what the amount is paid for (year, semester, credit or course)", "the page shows this amount for another study level"];
  const no = (r: number) => { if (!why || rank.indexOf(why) < r) why = rank[r]; };
  for (const [a, b] of spans) {
    // money that is not tuition: the application fee, the balance of a bank account
    if (/(?:application fee|报名费|资金证明|存款|proof of funds|bank (?:statement|deposit|certificate))[^\d]{0,30}$/i.test(t.slice(Math.max(0, a - 60), a))) { if (!why) why = "the page shows this amount for something else than tuition"; continue; }
    // the proof: the amount with the words before it, as far as the figure rule still sees only these amounts
    const right = figuresIn(t.slice(a, b), w.currency);
    let figure = "";
    for (const back of [90, 60, 45, 30, 20, 12, 4, 0]) {
      for (const on of [30, 6, 0]) {
        const q = around(t, Math.max(0, a - back), Math.min(t.length, b + on));
        const f = figuresIn(q, w.currency);
        if (f.length && Math.min(...f) === w.min && Math.max(...f) === w.max && namesCurrency(q, w.currency)) { figure = q; break; }
      }
      if (figure) break;
    }
    if (!figure && right.length) {
      // a table that names its currency once, in the heading: the year words must then carry the currency
      const q = around(t, Math.max(0, a - 8), b);
      const f = figuresIn(q, w.currency);
      if (f.length && Math.min(...f) === w.min && Math.max(...f) === w.max) figure = q;
    }
    if (!figure) { no(0); continue; }

    // the nearest academic year before the amount (or in the words right after it) must be the claimed one
    const y = heading(t, YEARISH, a, 6000, nums, (m) => m.text.replace(/\D/g, "").replace(/^(20\d\d)20/, "$1"));
    if (y === undefined) { no(1); continue; }
    const yAfter = firstAfter(t, YEARISH, b, 60);
    const dated = (h: { at: number } | null) => h && !/(?:\d ?(?:st|nd|rd|th)?|jan\w*|feb\w*|mar\w*|apr\w*|may|june?|july?|aug\w*|sep\w*|oct\w*|nov\w*|dec\w*)[ ,.]*$/i.test(t.slice(Math.max(0, h.at - 12), h.at));
    const single = /^\d{4}$/.test(w.year) ? [...t.slice(Math.max(0, a - 6000), a).matchAll(INTAKE)].map((m) => ({ at: Math.max(0, a - 6000) + m.index!, text: m[0] })).filter(dated).pop() ?? null : null;
    const yearHit = /^\d{4}$/.test(w.year) ? (single && namesYear(single.text, w.year) ? single : null)
      : y && namesYear(y.text, w.year) ? y : (!y || a - y.at > 400) && yAfter && namesYear(yAfter.text, w.year) ? yAfter : null;
    if (!yearHit) { no(1); continue; }
    const whole = "whole" in yearHit ? (yearHit.whole as number[]) : [yearHit.at, yearHit.at + yearHit.text.length];
    let year = around(t, Math.max(0, whole[0] - 24), whole[1] + 12);
    if (!namesCurrency(`${figure} ${year}`, w.currency)) year = around(t, Math.max(0, yearHit.at - 60), yearHit.at + yearHit.text.length + 130);
    if (!namesCurrency(`${figure} ${year}`, w.currency)) { no(0); continue; }

    // the nearest student group must be the claimed one
    let student = "", group = "";
    if (w.type !== "all") {
      const inside = [...t.slice(a, b).matchAll(GROUP)];
      const before = heading(t, GROUP, a, 3000, nums, (m) => (m.groups?.intl ? "i" : m.groups?.eu ? "e" : "h"));
      if (before === undefined) { no(2); continue; }
      const after = firstAfter(t, GROUP, b, 50);
      const hit = before && a - before.at < 200 ? before : after ?? before;
      const is = hit?.groups?.intl ? "international" : hit?.groups?.eu ? "eu" : hit?.groups?.home ? "domestic" : null;
      if (!hit || is !== w.type || inside.length) { no(2); continue; }
      student = around(t, Math.max(0, hit.at - 14), hit.at + hit.text.length + 14);
      group = hit.text.toLowerCase();
    }

    // the unit, from the nearest words, and the same as in the research file when that names one
    // words that belong to another amount ("14.60 per credit, for 60 credits € 1,181.40") say nothing about this one
    const ofOther = (at: number) => nums.some((n) => n.at !== a && n.end !== b && n.end <= at && at - n.end <= 14 && !/^20\d\d$/.test(String(n.v)));
    const after = firstAfter(t, ANY_UNIT, b, 70);
    const near = after && !ofOther(after.at) ? after : null;
    const far = [...t.slice(Math.max(0, a - 700), a).matchAll(ANY_UNIT)].map((m) => ({ at: Math.max(0, a - 700) + m.index!, text: m[0] })).filter((m) => !ofOther(m.at)).pop() ?? null;
    let u = near && (!far || near.at - b < 40 || near.at - b <= a - far.at) ? near : far;
    let unitIs = u && unitOf(u.text);
    if (w.unit === "per year" && !unitIs) { u = lastBefore(t, YEAR_TOO, a, 700); unitIs = u && "per year"; }
    if (!u || !unitIs || (w.unit && unitIs !== w.unit) || (!w.unit && unitIs === "per credit")) { no(3); continue; }

    const lv = lastBefore(t, LEVELISH, a, 1200);
    if (lv && ((w.level.startsWith("undergraduate") && lv.groups?.pg) || (w.level === "master's" && lv.groups?.ug))) { no(4); continue; }

    const lead = normalise(t.slice(Math.max(0, a - 24), a));
    const bound = w.min !== w.max ? undefined : /\b(?:from|starting at|starts at|at least|minimum(?: of)?)[^a-z\d]*(?:[a-z]{3})?[^a-z\d]*$/.test(lead) ? "from" as const : /\b(?:up to|maximum(?: of)?|at most)[^a-z\d]*(?:[a-z]{3})?[^a-z\d]*$/.test(lead) ? "up to" as const : undefined;
    return { figure, year, student, unit: around(t, u.at, u.at + u.text.length), unitIs, group, bound };
  }
  return why || "the page no longer shows this amount";
}

/** the group in the page's own terms: "non-resident" stays that, it is not turned into "international" */
function studentLabel(type: StudentType, group: string): string {
  if (type === "all") return "all students";
  if (type === "eu") return "EU/EEA students";
  if (type === "domestic") return "home students";
  if (/resident|out[- ]of[- ]state|outside (?:of )?(?:the )?state/.test(group)) return "non-resident (out-of-state) students";
  if (/eu|eea|eer|european|third/.test(group)) return "students from outside the EU/EEA";
  return "international students";
}

export function kindOf(r: Row): string {
  const s = `${r.studentType} ${r.level} ${r.unit}`;
  if (/^regional tax/i.test(r.studentType)) return "Regional student tax";
  if (/semester contribution|social contribution/i.test(s)) return "Semester contribution";
  if ((r.max ?? r.min ?? 0) < 100 && /öh\b|öh-|union/i.test(`${s} ${r.text}`)) return "Student union fee (ÖH)";
  if (/free fees|student contribution/i.test(s)) return "Student contribution";
  return /tuition (?:and|&|\+) (?:mandatory |required |student |compulsory )?fees|incl(?:udes|uding|\.)?\b[^;]*fees|all-in/i.test(`${r.unit} ${r.text}`) ? "Tuition and fees" : "Tuition";
}

/** Lines the finder would accept, but a person read the page and refused them (25 Dec 2026). */
const REFUSED: { site: string; amount: number; why: string }[] = [
  { site: "mercy.edu", amount: 11775, why: "the academic year on the page belongs to another amount" },
  { site: "salford.ac.uk", amount: 16920, why: "the page gives one range for all study levels together" },
  { site: "fjnu.edu.cn", amount: 15000, why: "the only year on the page belongs to the scholarship notices" },
  { site: "fjnu.edu.cn", amount: 16000, why: "the only year on the page belongs to the scholarship notices" },
  { site: "fjnu.edu.cn", amount: 19000, why: "the only year on the page belongs to the scholarship notices" },
  { site: "unideb.hu", amount: 8000, why: "the amount on the page belongs to a law course" },
  { site: "bme.hu", amount: 14650, why: "the page gives two amounts for the same course" },
  { site: "unige.it", amount: 120, why: "the page gives this amount only as a minimum" },
];

/** what can be said about a row before its page is opened; null = open the page */
export function noNeedToRead(r: Row, u: UniversityRef): string | null {
  const rule = r.url ? ruleSource(r.url, u) : undefined;
  if (listedUnsafe(r.url)) return "the fee page is hacked or leads to a betting site";
  if (!r.url || !isOfficial(r.url, u)) return "the amount was read on a site that is not the university's own";
  if (noNumber(r.url)) return noNumber(r.url);
  if (r.scope !== "university" && !rule && /national|regional/.test(r.scope) && !isOfficial(r.url, u)) return "the national rule was not read on an official site";
  if (/\.pdf(\?|#|$)/i.test(r.url)) return "the amounts are only in a PDF, which the checker cannot read";
  if (r.min === null || r.max === null && r.min === null || !/^[A-Z]{3}$/.test(r.currency ?? "")) return "the research has no single amount";
  if (r.min <= 0) return "no fixed amount: it starts at zero";
  if (/\bestimated?\b/i.test(r.unit)) return "the page gives only an estimate";
  const refused = REFUSED.find((x) => x.site === site(r.url) && x.amount === r.min);
  if (refused) return refused.why;
  if (/\bvaries\b|\bfirst year\b|\b(?:2nd|3rd|4th) yr\b|yrs 1-2|by study year/i.test(r.unit)) return "the fee changes with the year of study";
  if (/\bcis\b|far abroad|visa|central-asian|azerbaijan|neighbours/i.test(r.studentType)) return "the page has different fees for different countries";
  if (r.oneCourse) return "the amount is an example of one course, not the fee of the university";
  if (/(?:application|exam(?:ination)?|registration|processing|admission|enrol?lment)\)? fee|报名费/i.test(`${r.level} ${r.unit}`)) return "the amount is an application, exam or registration fee, not tuition";
  if (/in addition to|supplement|surcharge|on top of/i.test(r.unit)) return "the amount is only a part of the tuition";
  if (!studentTypeOf(r.studentType)) return "the line mixes student groups";
  const y = yearOf(r.year, r.country);
  if (!y || !yearEnd(y)) return "the page does not name one academic year";
  if (levelOf(r.level) === null) return "the line mixes study levels";
  return null;
}

export function candidate(r: Row, u: UniversityRef, page: { text: string } | string, n: number): Candidate {
  const type = studentTypeOf(r.studentType), level = levelOf(r.level) ?? "", kind = kindOf(r);
  const official = r.url && isOfficial(r.url, u) && !listedUnsafe(r.url) ? r.url : u.officialWebsite;
  const scope = r.url && (r.scope !== "university" || ruleSource(r.url, u)) ? (r.scope === "regional" ? "regional" as const : "national" as const) : undefined;
  const base = { key: `r${n}`, universityId: u.id, sourceUrl: official ?? "", ...(scope ? { scope } : {}) };
  const plain = [kind, level].filter(Boolean).join(", ");
  const no = (reason: string): Candidate => ({ ...base, label: plain, amount: null, currency: null, studentType: null, studentLabel: null, academicYear: null, quotes: null, reason });
  const early = noNeedToRead(r, u);
  if (early) return no(early);
  if (typeof page === "string") return no(page);
  const year = yearOf(r.year, r.country)!, min = r.min!, max = r.max ?? r.min!;
  const p = prove(page.text, { min, max, currency: r.currency!, year, type: type!, unit: claimedUnit(r), level });
  if (typeof p === "string") return no(p);
  const unit = p.unitIs;
  const words = unit === "whole course" ? `${kind} for the whole course` : kind === "Semester contribution" && unit === "per semester" ? kind : `${kind} ${unit === "per credit" ? creditWord(p.unit) : unit}`;
  return {
    ...base, label: [words, level, /isee/i.test(r.studentType) ? "set by family income (ISEE)" : "", /english/i.test(r.studentType) && !/english/i.test(level) ? "English-taught" : ""].filter(Boolean).join(", "),
    amount: min, ...(max !== min ? { amountMax: max } : {}), ...(p.bound ? { bound: p.bound } : {}), currency: r.currency, unit,
    studentType: type, studentLabel: studentLabel(type!, p.group), academicYear: year,
    quotes: { figure: p.figure, year: p.year, student: p.student, unit: p.unit },
  };
}
