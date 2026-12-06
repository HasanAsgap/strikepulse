/**
 * Verdict banner for the /proof/[id] page — rendered into the FIRST PAINT
 * (server component), so a judge sees the live Hermes verdict without
 * clicking anything.
 *
 * - mode "verify": the result of the SSR live check. MATCH is green,
 *   PARTIAL amber, MISMATCH red, and a failed/unreachable live check is a
 *   NEUTRAL banner ("live check unavailable — proof below unchanged") —
 *   never a fake verdict.
 * - mode "push": push-based proofs (source "onchain-push") carry no VAA
 *   and their price can lag Hermes per-second updates, so the
 *   exact-timestamp Hermes check does not apply. The banner says so
 *   honestly instead of risking an unfair MISMATCH.
 *
 * The manual HermesVerifyButton stays below this banner for a re-check.
 */
import React from "react";
import type { SsrVerifyResult } from "@/lib/ssr-verify";

const FIELD_LABELS: Record<string, string> = {
  price: "Price (raw × 10^expo)",
  publishTime: "Publish time",
  vaa: "VAA",
};

function short(s: string, n = 24): string {
  return s.length > n * 2 ? `${s.slice(0, n)}…${s.slice(-n)}` : s;
}

interface Props {
  mode: "verify" | "push";
  /** Required when mode is "verify". */
  result?: SsrVerifyResult;
  /** Human price line shown on a MATCH, e.g. "$61,587.23287 SOL". */
  priceLabel?: string;
  /** Recorded VAA (shown truncated on a MATCH). */
  vaa?: string;
  /** Resolve tx signature (linked on a MATCH). */
  resolveSignature?: string;
}

export default function ProofVerdictBanner({ mode, result, priceLabel, vaa, resolveSignature }: Props) {
  if (mode === "push") {
    return (
      <section
        data-testid="proof-verdict-banner"
        data-verdict="push"
        className="mt-6 rounded-2xl border border-amber-600 bg-amber-950 p-6"
      >
        <p className="text-sm font-bold text-amber-300">
          PUSH-BASED PROOF — no VAA recorded; Hermes exact-timestamp check does not apply
        </p>
        <p className="mt-1 text-sm text-amber-200">
          This proof uses the latest sponsored push update, not necessarily the price at the
          exact expiry second, so an exact-timestamp comparison against Hermes could disagree
          even when the proof is correct. The recorded price, publish time and resolve
          transaction below are unchanged — use the manual button to re-check live.
        </p>
      </section>
    );
  }

  if (!result) return null;

  if (result.status === "unavailable") {
    return (
      <section
        data-testid="proof-verdict-banner"
        data-verdict="unavailable"
        className="mt-6 rounded-2xl border border-zinc-700 bg-zinc-900 p-6"
      >
        <p className="text-sm font-bold text-zinc-200">
          LIVE CHECK UNAVAILABLE — proof below unchanged
        </p>
        <p className="mt-1 break-words text-sm text-zinc-400">{result.error}</p>
        <p className="mt-2 text-xs text-zinc-500">
          The live Hermes check could not run, so no verdict is claimed. The recorded proof
          below is unchanged — use the manual button to retry the live check.
        </p>
      </section>
    );
  }

  const { status, comparison } = result;
  const box =
    status === "match"
      ? "border-emerald-600 bg-emerald-950"
      : status === "partial"
        ? "border-amber-600 bg-amber-950"
        : "border-rose-700 bg-rose-950";
  const title =
    status === "match"
      ? "text-emerald-300"
      : status === "partial"
        ? "text-amber-300"
        : "text-rose-300";
  return (
    <section
      data-testid="proof-verdict-banner"
      data-verdict={status}
      className={`mt-6 rounded-2xl border p-6 ${box}`}
    >
      <p className={`text-sm font-bold ${title}`}>
        {status === "match" && "FULL MATCH — live Hermes update agrees with the recorded proof"}
        {status === "partial" &&
          "PARTIAL MATCH — price and publish time agree, but the VAA was not recorded in this proof so it cannot be compared (not a full MATCH)"}
        {status === "mismatch" && "MISMATCH — live Hermes update disagrees with the recorded proof"}
      </p>
      {status === "match" && (
        <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
          {priceLabel && (
            <div><dt className="text-zinc-500">Pyth price at expiry</dt><dd className="font-mono font-bold">{priceLabel}</dd></div>
          )}
          {vaa && (
            <div className="sm:col-span-2"><dt className="text-zinc-500">VAA (matched)</dt><dd className="break-all font-mono text-xs">{vaa}</dd></div>
          )}
          {resolveSignature && (
            <div><dt className="text-zinc-500">Resolve transaction</dt><dd><a className="font-mono underline" href={`https://solscan.io/tx/${resolveSignature}?cluster=devnet`} target="_blank" rel="noreferrer">{short(resolveSignature, 16)}</a></dd></div>
          )}
        </dl>
      )}
      <dl className="mt-3 space-y-2 text-sm">
        {comparison.fields.map((f) => (
          <div key={f.field} className="grid gap-1 sm:grid-cols-[140px_1fr_1fr_90px]">
            <dt className="text-zinc-400">{FIELD_LABELS[f.field]}</dt>
            <dd className="break-all font-mono text-xs">recorded: {f.recorded}</dd>
            <dd className="break-all font-mono text-xs">live: {f.live}</dd>
            <dd className="font-bold">
              {f.match === null ? (
                <span className="text-amber-300">NOT RECORDED</span>
              ) : f.match ? (
                <span className="text-emerald-300">MATCH</span>
              ) : (
                <span className="text-rose-300">MISMATCH</span>
              )}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
