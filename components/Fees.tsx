import { FeeUntil } from "@/components/FeeUntil";
import { lastShowable, money, type FeeRecord } from "@/lib/fees/core";
import type { PublicFee } from "@/lib/fees/current";

const longDate = (ymd: string) =>
  new Date(`${ymd}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

const link = "underline hover:no-underline";

function CheckOfficial({ url, what }: { url: string | null; what?: string }) {
  if (!url) return <p>Check the fee with the university.</p>;
  return (
    <p>
      {what ? `${what}: check` : "Check"} the fee on the{" "}
      <a href={url} target="_blank" rel="noopener noreferrer nofollow" className={link}>university&apos;s official website</a>
    </p>
  );
}

function Fee({ fee, website }: { fee: FeeRecord; website: string | null }) {
  return (
    <FeeUntil last={lastShowable(fee)} otherwise={<CheckOfficial url={website} what={fee.label} />}>
      <div>
        <p>
          <strong className="font-semibold">{money(fee)}</strong> · {fee.label} · {fee.studentLabel}
          {fee.scope && <span className="text-zinc-600 dark:text-zinc-400"> · {fee.scope} rule, not set by the university</span>}
        </p>
        <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-0.5">
          <a href={fee.sourceUrl} target="_blank" rel="noopener noreferrer nofollow" className={link}>Official source</a>
          {" · "}checked {longDate(fee.readDate!)} · {fee.academicYear!.replace("-", "–")}
        </p>
      </div>
    </FeeUntil>
  );
}

/** Where a visitor should look when we cannot show the number: the fee page if it still opens, else the home page. */
function linkFor(p: PublicFee, website: string | null) {
  if (p.fee.danger) return p.fee.sourceUrl === website ? null : website; // the link leads away or is hacked
  const dead = /^the page (answered|did not|could not)|not official/.test(p.hidden ?? "");
  return dead ? website : p.fee.sourceUrl;
}

export function Fees({ fees, website }: { fees: PublicFee[] | undefined; website: string | null }) {
  if (!fees?.length) return <CheckOfficial url={website} />;
  const shown = fees.filter((p) => !p.hidden);
  const hidden = fees.filter((p) => p.hidden);
  return (
    <div className="space-y-2">
      {shown.map((p) => <Fee key={p.fee.id} fee={p.fee} website={website} />)}
      {hidden.map((p) => <CheckOfficial key={p.fee.id} url={linkFor(p, website)} what={fees.length > 1 ? p.fee.label : undefined} />)}
    </div>
  );
}
