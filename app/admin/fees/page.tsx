import type { Metadata } from "next";
import { money } from "@/lib/fees/core";
import { FEES, feesOf } from "@/lib/fees/current";
import { readState, storeConfigured } from "@/lib/fees/store";
import { getAllCountries, getUniversitiesByCountrySlug, hadOldTuitionLine } from "@/lib/page-relations";

// Owner only: proxy.ts asks for STUDY_ADMIN_PASSWORD before this page renders.
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Fee checks", robots: { index: false, follow: false } };

export default async function FeeAdmin() {
  let lastRun = "The fee store is not connected, so the daily check does not run.";
  if (storeConfigured()) {
    try {
      const r = (await readState()).state?.runs.at(-1);
      lastRun = r
        ? `Last check ${r.at.slice(0, 16).replace("T", " ")} UTC: ${r.pages} pages read, ${r.verified} fees confirmed, ${r.needsRecheck} need a recheck.`
        : "The daily check has not run yet.";
    } catch {
      lastRun = "The fee store could not be read. Every number is hidden until it can.";
    }
  }

  const fees = await feesOf(getAllCountries().flatMap((c) => getUniversitiesByCountrySlug(c.slug)));
  const countries = [];
  let shown = 0;
  for (const c of getAllCountries()) {
    const unis = getUniversitiesByCountrySlug(c.slug);
    const rows = unis.flatMap((u) => (fees.get(u.id) ?? []).map((p) => ({ u, ...p })));
    shown += rows.filter((r) => !r.hidden).length;
    const recheck = rows.filter((r) => r.hidden);
    const old = unis.filter((u) => !fees.has(u.id) && hadOldTuitionLine(u.id));
    if (recheck.length || old.length) countries.push({ c, recheck, old });
  }
  const recheckCount = countries.reduce((n, x) => n + x.recheck.length, 0);
  const oldCount = countries.reduce((n, x) => n + x.old.length, 0);
  countries.sort((a, b) => b.recheck.length - a.recheck.length || b.old.length - a.old.length);

  return (
    <main className="mx-auto w-full max-w-4xl px-6 py-10 text-sm">
      <h1 className="text-2xl font-semibold tracking-tight mb-3">Fee checks</h1>
      <p className="mb-1">{lastRun}</p>
      <p className="mb-6">
        {shown} of {FEES.length} fees are shown. {recheckCount} need a recheck. {oldCount} universities had an old fee
        line without a source; it is hidden.
      </p>
      {countries.map(({ c, recheck, old }) => (
        <details key={c.slug} open={recheck.length > 0} className="border-t border-zinc-200 py-3">
          <summary className="cursor-pointer font-medium">
            {c.name}: {recheck.length} to recheck, {old.length} old lines hidden
          </summary>
          <ul className="mt-2 space-y-2">
            {recheck.map(({ u, fee, hidden }) => (
              <li key={fee.id}>
                <span className="font-medium">{u.name}</span> · {fee.label}
                {fee.amount && fee.currency ? ` (was ${money(fee)}, ${fee.academicYear ?? "no year"})` : ""}
                <br />
                Reason: {hidden}. <a className="underline break-all" href={fee.sourceUrl} target="_blank" rel="noopener noreferrer">{fee.sourceUrl}</a>
              </li>
            ))}
            {old.length ? (
              <li>
                <span className="font-medium">Reason: no fee source, academic year or read date.</span>{" "}
                {old.map((u) => u.name).join(" · ")}
              </li>
            ) : null}
          </ul>
        </details>
      ))}
    </main>
  );
}
