import { pageText, type Page } from "./core";

const TIMEOUT_MS = 15_000;
const MAX_BYTES = 4_000_000;

/** one polite GET: a named agent, 15 s, no retry (the back-off is in days, not seconds) */
export async function fetchPage(url: string): Promise<Page> {
  try {
    const res = await fetch(url, {
      cache: "no-store",
      redirect: "follow",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { "user-agent": "AlmiStudyFeeCheck/1.0 (+https://almistudy.almiworld.com)", accept: "text/html" },
    });
    if (!res.ok) return { ok: false, reason: `the page answered ${res.status}`, finalUrl: res.url || url };
    const type = res.headers.get("content-type") ?? "";
    if (!/html|text\/plain/i.test(type)) return { ok: false, reason: `the page is not text (${type.split(";")[0] || "no type"}), so the checker cannot read it`, finalUrl: res.url || url };
    const bytes = await res.arrayBuffer();
    if (bytes.byteLength > MAX_BYTES) return { ok: false, reason: "the page is too large to read", finalUrl: res.url || url };
    let html: string;
    try {
      html = new TextDecoder(type.match(/charset=["']?([\w-]+)/i)?.[1] ?? "utf-8").decode(bytes);
    } catch {
      html = new TextDecoder().decode(bytes);
    }
    return { ok: true, text: pageText(html), finalUrl: res.url || url };
  } catch (e) {
    const timedOut = e instanceof Error && e.name === "TimeoutError";
    return { ok: false, reason: timedOut ? "the page did not answer in 15 seconds" : "the page could not be reached" };
  }
}
