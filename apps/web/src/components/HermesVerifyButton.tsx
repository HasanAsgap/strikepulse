"use client";

/**
 * "Verify Live with Pyth Hermes" — re-fetches the recorded price update from
 * hermes.pyth.network in the browser and compares it field by field against
 * the proof (price + publishTime + VAA) via lib/verify-hermes.
 *
 * Honesty: a failed fetch (Hermes answers 401 without a Pyth API key, which
 * it has required since 26 Aug 2026; network error; malformed body) is shown
 * as an ERROR with the status/message as-is — never as a MATCH. A proof
 * whose VAA was never recorded can at best be PARTIAL, never MATCH.
 */
import { useState } from "react";
import {
  compareHermesUpdate,
  hermesPriceUrl,
  parseHermesPriceResponse,
  type HermesComparison,
} from "@/lib/verify-hermes";

interface Props {
  feedId: string;
  publishTime: number;
  rawPrice: string;
  expo: number;
  vaa?: string;
  hermesUrl?: string;
}

type Status = "idle" | "checking" | "done" | "error";

const FIELD_LABELS: Record<string, string> = {
  price: "Price (raw × 10^expo)",
  publishTime: "Publish time",
  vaa: "VAA",
};

export default function HermesVerifyButton({ feedId, publishTime, rawPrice, expo, vaa, hermesUrl }: Props) {
  const [status, setStatus] = useState<Status>("idle");
  const [result, setResult] = useState<HermesComparison | null>(null);
  const [error, setError] = useState<string | null>(null);

  const verify = async () => {
    setStatus("checking");
    setResult(null);
    setError(null);
    const url = hermesUrl ?? hermesPriceUrl(feedId, publishTime);
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15000);
      let res: Response;
      try {
        res = await fetch(url, { signal: controller.signal });
      } finally {
        clearTimeout(timeout);
      }
      if (!res.ok) {
        const body = (await res.text()).slice(0, 200);
        const hint =
          res.status === 401
            ? " Pyth Hermes has required an API key since 26 Aug 2026 — this browser request carries none, so live verification is blocked until a key is supplied."
            : "";
        throw new Error(`Hermes returned HTTP ${res.status}${body ? `: ${body}` : ""}.${hint}`);
      }
      const live = parseHermesPriceResponse(await res.json());
      setResult(compareHermesUpdate({ feedId, publishTime, rawPrice, expo, vaa }, live));
      setStatus("done");
    } catch (e) {
      setError(
        e instanceof DOMException && e.name === "AbortError"
          ? "Hermes request timed out after 15 s."
          : e instanceof Error
            ? e.message
            : String(e),
      );
      setStatus("error");
    }
  };

  return (
    <div className="mt-4">
      <button
        type="button"
        onClick={() => void verify()}
        disabled={status === "checking"}
        className="rounded-full bg-emerald-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
      >
        {status === "checking" ? "Verifying with Hermes…" : "Verify Live with Pyth Hermes"}
      </button>
      <p className="mt-2 text-xs text-zinc-500">
        Re-fetches this exact price update from hermes.pyth.network in your browser and compares
        price, publish time and VAA against the recorded proof.
      </p>

      {status === "error" && error && (
        <div className="mt-3 rounded-xl border border-rose-700 bg-rose-950 p-4">
          <p className="text-sm font-bold text-rose-300">VERIFICATION FAILED — no result claimed</p>
          <p className="mt-1 break-words text-sm text-rose-200">{error}</p>
          <p className="mt-2 text-xs text-zinc-400">
            The recorded proof below is unchanged. A failed live check is not a MATCH and not a
            MISMATCH — it means Hermes could not be reached or refused the request.
          </p>
        </div>
      )}

      {status === "done" && result && (
        <div
          className={
            result.verdict === "match"
              ? "mt-3 rounded-xl border border-emerald-600 bg-emerald-950 p-4"
              : result.verdict === "partial"
                ? "mt-3 rounded-xl border border-amber-600 bg-amber-950 p-4"
                : "mt-3 rounded-xl border border-rose-700 bg-rose-950 p-4"
          }
        >
          <p
            className={
              result.verdict === "match"
                ? "text-sm font-bold text-emerald-300"
                : result.verdict === "partial"
                  ? "text-sm font-bold text-amber-300"
                  : "text-sm font-bold text-rose-300"
            }
          >
            {result.verdict === "match" && "MATCH — live Hermes update agrees with the recorded proof"}
            {result.verdict === "partial" &&
              "PARTIAL MATCH — price and publish time agree, but the VAA was not recorded in this proof so it cannot be compared (not a full MATCH)"}
            {result.verdict === "mismatch" && "MISMATCH — live Hermes update disagrees with the recorded proof"}
          </p>
          <dl className="mt-3 space-y-2 text-sm">
            {result.fields.map((f) => (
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
        </div>
      )}
    </div>
  );
}
