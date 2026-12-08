/**
 * Server-side (SSR) Hermes verification for the /proof/[id] page.
 *
 * The proof page used to show a verdict ONLY after a judge clicked the
 * "Verify Live with Pyth Hermes" button — the initial HTML carried no
 * verdict at all (ronde 5 P2). This helper runs the same server verify
 * route (/api/proof/<id>/verify) during SSR, with a short timeout, so the
 * first paint already carries the verdict banner.
 *
 * Honesty rules (same as the verify route and the button):
 * - A failed / timed-out / misconfigured live check is "unavailable" —
 *   the page renders a neutral banner and the proof below is unchanged.
 *   It is NEVER rendered as a MATCH, PARTIAL or MISMATCH.
 * - Push-based proofs (source "onchain-push") are NOT verified this way:
 *   a push price can lag Hermes per-second updates, so an exact-timestamp
 *   comparison could produce an unfair MISMATCH. `shouldVerifyAtSsr`
 *   gates that — the page renders an honest push banner instead.
 */
import type { HermesComparison } from "./verify-hermes";

export type SsrVerifyStatus = "match" | "partial" | "mismatch" | "unavailable";

export type SsrVerifyResult =
  | { status: "match" | "partial" | "mismatch"; comparison: HermesComparison }
  | { status: "unavailable"; error: string };

export interface RecordedProofPriceInput {
  feedId: string;
  publishTime: number;
  rawPrice: string;
  expo: number;
  vaa?: string;
}

/** Short SSR budget: the verdict banner must not make the page slow. */
export const SSR_VERIFY_TIMEOUT_MS = 8000;

/**
 * Only Hermes-sourced proofs (pda-vaa + legacy Hermes) get an SSR
 * exact-timestamp check. Push-based proofs do not — see the module doc.
 */
export function shouldVerifyAtSsr(source: "hermes" | "onchain-push"): boolean {
  return source === "hermes";
}

export interface VerifyProofServerSideOptions {
  /** Short timeout for the self-fetch (default 8 s). */
  timeoutMs?: number;
  /** Injectable fetch for tests (defaults to the global fetch). */
  fetchImpl?: typeof fetch;
}

/**
 * Self-fetch the server verify route for one proof and return its verdict,
 * or "unavailable" with the reason when the live check cannot run
 * (no PYTH_API_KEY → 503, Hermes error → 502, timeout, malformed body).
 * Never throws for a failed live check — the caller renders the neutral
 * banner instead.
 */
export async function verifyProofServerSide(
  base: string,
  marketId: number,
  recorded: RecordedProofPriceInput,
  opts: VerifyProofServerSideOptions = {},
): Promise<SsrVerifyResult> {
  const timeoutMs = opts.timeoutMs ?? SSR_VERIFY_TIMEOUT_MS;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const params = new URLSearchParams({
    feedId: recorded.feedId,
    publishTime: String(recorded.publishTime),
    rawPrice: recorded.rawPrice,
    expo: String(recorded.expo),
  });
  if (recorded.vaa) params.set("vaa", recorded.vaa);
  // Node 22: AbortSignal.timeout() does not reliably cancel the self-fetch
  // (2 cancel tests fail) — use an explicit AbortController + timer instead.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${base}/api/proof/${marketId}/verify?${params.toString()}`, {
      cache: "no-store",
      signal: controller.signal,
    });
    const body = (await res.json().catch(() => ({}))) as {
      verdict?: unknown;
      fields?: unknown;
      error?: unknown;
    };
    if (!res.ok) {
      return {
        status: "unavailable",
        error:
          typeof body.error === "string" && body.error !== ""
            ? body.error
            : `verification request failed: ${res.status}`,
      };
    }
    if (
      (body.verdict !== "match" && body.verdict !== "partial" && body.verdict !== "mismatch") ||
      !Array.isArray(body.fields)
    ) {
      return { status: "unavailable", error: "verification response was malformed" };
    }
    return {
      status: body.verdict,
      comparison: body as unknown as HermesComparison,
    };
  } catch (e) {
    const msg =
      e instanceof Error && e.name === "AbortError"
        ? `live check timed out after ${Math.round(timeoutMs / 1000)} s`
        : e instanceof Error
          ? e.message
          : String(e);
    return { status: "unavailable", error: msg };
  } finally {
    clearTimeout(timer);
  }
}
