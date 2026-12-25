/**
 * Is a link still safe to show? A university's domain can expire and be bought by a betting site, or be hacked.
 * Two layers: the list below (checked by a person; those links never leave the server) and the daily check, which
 * looks at every fee page it opens and hides a link by itself when the page has moved away or shows such content.
 * Pure code: no network, no clock.
 */
import { isOfficial, normalise, site, type FeeRecord, type Page, type UniversityRef } from "./core";

/** Read on 2026-12-25, when every official website on the cards was opened once. Remove a line when the site is clean again
 *  or the card has a new official address. */
export const UNSAFE_SEEN = "2026-12-25";
export const UNSAFE: { site: string; why: string }[] = [
  // the domain no longer belongs to the university
  { site: "uoipd.by", why: "Institute of Entrepreneurial Activity (Belarus): the address redirects to a betting site" },
  { site: "kaznau.kz", why: "Kazakh National Agricultural Research University: the address is now a casino site" },
  { site: "tarsu.kz", why: "Taraz Regional University (Kazakhstan): the address is now a casino site" },
  { site: "siu-sd.com", why: "Sudan International University: the address redirects to a lottery site" },
  { site: "unmuhkupang.ac.id", why: "Universitas Muhammadiyah Kupang (Indonesia): the address leads to a web hosting company" },
  { site: "shu.lu", why: "Sacred Heart University Luxembourg: the address is for sale" },
  { site: "lsb.lu", why: "Luxembourg School of Business: the address is for sale" },
  { site: "korkyt.kz", why: "Korkyt Ata Kyzylorda University (Kazakhstan): the address opens a webmail sign-in page; the university is at korkyt.edu.kz" },
  { site: "qla.qa", why: "Qatar Leadership Academy: the address belongs to the Qatar Lawyers Association" },
  { site: "ami.edu.kg", why: "Asian Medical Institute (Kyrgyzstan): the site does not open and its owner is not confirmed" },
  { site: "zarmeduniversity.com", why: "Zarmed University (Uzbekistan): a look-alike site of an agent; the university is at zarmeduniver.com" },
  // still the university's site, but it is hacked: "HACKED BY", or hidden links and texts for betting sites
  { site: "ump.edu.pl", why: "Poznań University of Medical Sciences: leads to pums.edu.pl, which shows \"HACKED BY\"" },
  { site: "pums.edu.pl", why: "Poznań University of Medical Sciences: shows \"HACKED BY\"" },
  { site: "mmu.ac.ke", why: "Multimedia University of Kenya: betting content was planted on the site" },
  { site: "hu.edu.pk", why: "Hazara University (Pakistan): betting content was planted on the site" },
  { site: "unicross.edu.ng", why: "University of Cross River State (Nigeria): betting content was planted on the site" },
  { site: "univ-alger.dz", why: "University of Algiers: betting content was planted on the site" },
  { site: "ytu.edu.mm", why: "Yangon Technological University: betting content was planted on the site" },
  { site: "unmuha.ac.id", why: "Universitas Muhammadiyah Aceh (Indonesia): betting content was planted on the site" },
  { site: "sherubtse.edu.bt", why: "Sherubtse College (Bhutan): betting content was planted on the site" },
  { site: "umrah.ac.id", why: "Universitas Maritim Raja Ali Haji (Indonesia): betting content was planted on the site" },
  { site: "umuslim.ac.id", why: "Universitas Almuslim (Indonesia): betting content was planted on the site" },
  { site: "ru.edu.zm", why: "Rusangu University (Zambia): betting content was planted on the site" },
  { site: "ucenfotec.ac.cr", why: "Universidad CENFOTEC (Costa Rica): betting content was planted on the site" },
  { site: "ust.ac.id", why: "Universitas Katolik Santo Thomas (Indonesia): betting content was planted on the site" },
  { site: "sjuni.edu.ge", why: "Samtskhe-Javakheti State University (Georgia): betting content was planted on the site" },
  { site: "iul.edu.lb", why: "Islamic University of Lebanon: betting content was planted on the site" },
  { site: "fuwukari.edu.ng", why: "Federal University Wukari (Nigeria): betting content was planted on the site" },
  { site: "futminna.edu.ng", why: "Federal University of Technology Minna (Nigeria): betting content was planted on the site" },
  { site: "unikastpaulus.ac.id", why: "Universitas Katolik Indonesia Santu Paulus Ruteng: betting content was planted on the site" },
  { site: "unjfsc.edu.pe", why: "Universidad Nacional José Faustino Sánchez Carrión (Peru): betting content was planted on the site" },
];

/** The official page mixes an agent's commission into the fee (owner's decision, 2026-12-25): the link may be shown, a number never. */
export const NO_NUMBER: { site: string; why: string }[] = [
  { site: "bsmi.uz", why: "the fee on the page includes an agent's commission" },
];
export const noNumber = (url: string | null | undefined): string | null => NO_NUMBER.find((x) => x.site === site(url))?.why ?? null;

/** why a person closed this site; null = it is not on the list */
export function listedUnsafe(url: string | null | undefined): string | null {
  const s = site(url);
  return UNSAFE.find((x) => x.site === s)?.why ?? null;
}

/** when a fee page on the university's own site is hacked, the card shows none of that site's links */
export function closeHackedSite<U extends UniversityRef & { admissionsUrl: string | null; contactUrl?: string; deadlinesUrl?: string; scholarshipsUrl?: string }>(u: U, fees: { fee: FeeRecord }[] | undefined): U {
  const bad = new Set((fees ?? []).filter((p) => p.fee.danger?.kind === "hacked").map((p) => site(p.fee.sourceUrl)));
  return bad.size ? closeLinks(u, (url) => bad.has(site(url))) : u;
}

export function closeLinks<U extends { officialWebsite: string | null; admissionsUrl: string | null; contactUrl?: string; deadlinesUrl?: string; scholarshipsUrl?: string }>(u: U, unsafe: (url: string) => boolean): U {
  const keep = (url: string | null | undefined) => (url && !unsafe(url) ? url : null);
  return {
    ...u, officialWebsite: keep(u.officialWebsite), admissionsUrl: keep(u.admissionsUrl),
    contactUrl: keep(u.contactUrl) ?? undefined, deadlinesUrl: keep(u.deadlinesUrl) ?? undefined, scholarshipsUrl: keep(u.scholarshipsUrl) ?? undefined,
  };
}

const HACKED = /\b(?:hacked|defaced|pwned) by\b/;
// Phrases that only spammers put on a university page: one is enough.
const SPAM = ["slot gacor", "situs slot", "judi online", "judi bola", "deneme bonusu", "bahis siteleri", "canlı bahis", "ставки на спорт", "букмекерск", "онлайн казино", "1xbet", "mostbet", "melbet", "paripesa", "vavada"];
// Words a real page may use once (a course on casino management): two different ones are needed.
const BETTING = ["online casino", "casino bonus", "casino online", "live casino", "free spins", "sportsbook", "sports betting", "betting site", "slot online", "togel", "казино", "1win", "pin-up"];
const BETTING_HOST = /casino|1xbet|1win|mostbet|melbet|paripesa|betwinner|vavada|slot|togel|bahis|gambl|(?:^|[.-])bet(?:s|ting)?(?:[.-]|\d)/;

const hostOf = (url: string) => { try { return new URL(url).hostname.toLowerCase(); } catch { return ""; } };

export type Danger = {
  reason: string;
  /** hacked = the site itself shows bad content or sends to a betting site, so none of its links is shown;
   *  moved = this one address leads to another site */
  kind: "hacked" | "moved";
};

/** what is wrong with a page that a link of ours leads to; null = nothing seen */
export function danger(page: Page, u: UniversityRef): Danger | null {
  if (page.finalUrl && !isOfficial(page.finalUrl.replace(/^http:/i, "https:"), u)) {
    const host = hostOf(page.finalUrl);
    return BETTING_HOST.test(host) ? { kind: "hacked", reason: `the link leads to a betting site (${host})` } : { kind: "moved", reason: `the link leads to another site (${host})` };
  }
  if (!page.ok) return null;
  const t = normalise(page.text);
  if (HACKED.test(t)) return { kind: "hacked", reason: "the page shows \"hacked by\"" };
  const spam = SPAM.filter((w) => t.includes(w)), words = [...spam, ...BETTING.filter((w) => t.includes(w))];
  return spam.length || words.length >= 2 ? { kind: "hacked", reason: `the page shows betting content (${words.slice(0, 3).join(", ")})` } : null;
}
