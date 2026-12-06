/**
 * Live Hermes re-verification — pure helpers (no fetch here, so unit-testable).
 *
 * The /proof/[id] page records a price proof (price + publishTime, and a VAA
 * when the resolver captured one — proofs written since fix ronde 4 record
 * the base64 VAA from Hermes binary.data[0]; older proofs carry none).
 * The "Verify Live with Pyth Hermes"
 * button re-fetches the same update from hermes.pyth.network in the
 * browser and compares it field by field against the recorded proof.
 *
 * Honesty rules, enforced here and in the button component:
 * - A field that was never recorded (VAA) is reported as NOT RECORDED, never
 *   as a match and never as a mismatch.
 * - The verdict is MATCH only when every comparable field matches AND the
 *   VAA was recorded and matches. If the comparable fields match but the VAA
 *   was not recorded, the verdict is PARTIAL — never a full MATCH.
 * - Any comparable field that differs is MISMATCH.
 * - A failed fetch (Hermes 401 without an API key, network error, malformed
 *   body) is an ERROR, shown as-is. It is never rendered as a MATCH.
 */
export const HERMES_BASE_URL = "https://hermes.pyth.network";

export interface RecordedProofPrice {
  feedId: string;
  publishTime: number;
  rawPrice: string;
  expo: number;
  /** Base64 VAA, when the proof recorded one (ronde 4+ proofs record it). */
  vaa?: string;
}

export interface HermesLiveUpdate {
  rawPrice: string;
  expo: number;
  publishTime: number;
  /** Base64 VAA from the Hermes binary update ("" when Hermes sent none). */
  vaa: string;
}

/** Exact Hermes URL for the price update at `publishTime` (same shape as the proof's hermesUrl). */
export function hermesPriceUrl(feedId: string, publishTime: number): string {
  // &encoding=base64 is REQUIRED: Hermes v2 carries the VAA only in
  // binary.data[0]; without it no VAA is returned at all.
  return `${HERMES_BASE_URL}/v2/updates/price/${publishTime}?ids[]=${feedId}&encoding=base64`;
}

/**
 * Parse a Hermes /v2/updates/price response body into the single update we
 * asked for. Throws on an empty or malformed body — the caller must surface
 * that as an error, never as a match.
 */
export function parseHermesPriceResponse(body: unknown): HermesLiveUpdate {
  const parsed = (body as { parsed?: unknown } | null | undefined)?.parsed;
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error("Hermes returned no price updates");
  }
  const update = parsed[0] as {
    price?: { price?: unknown; expo?: unknown; publish_time?: unknown };
  };
  const price = update?.price;
  if (
    !price ||
    typeof price.price !== "string" ||
    typeof price.expo !== "number" ||
    typeof price.publish_time !== "number"
  ) {
    throw new Error("Hermes response is missing price / expo / publish_time");
  }
  // The VAA lives in binary.data[0] (base64 when &encoding=base64 is
  // requested). It is NEVER in parsed[0].vaa — that field does not exist,
  // and reading it there is why no proof ever carried a VAA before.
  const binary = (body as { binary?: unknown } | null | undefined)?.binary;
  const data = (binary as { data?: unknown } | null | undefined)?.data;
  const vaa = Array.isArray(data) && typeof data[0] === "string" ? data[0] : "";
  return {
    rawPrice: price.price,
    expo: price.expo,
    publishTime: price.publish_time,
    vaa,
  };
}

export interface FieldCheck {
  field: "price" | "publishTime" | "vaa";
  recorded: string;
  live: string;
  /**
   * null = the proof never recorded this field, so there is nothing to
   * compare (not a match, not a mismatch).
   */
  match: boolean | null;
}

export interface HermesComparison {
  verdict: "match" | "partial" | "mismatch";
  fields: FieldCheck[];
}

/** Human-readable "raw × 10^expo" rendering, used in the comparison table. */
export function priceDisplay(rawPrice: string, expo: number): string {
  return `${rawPrice} × 10^${expo}`;
}

/**
 * Compare a recorded proof price against a live Hermes update, field by
 * field. Price compares raw price AND exponent (same human price with a
 * different exponent is still a mismatch — the proof must reproduce
 * exactly). VAA compares only when the proof recorded one.
 */
export function compareHermesUpdate(
  recorded: RecordedProofPrice,
  live: HermesLiveUpdate,
): HermesComparison {
  const fields: FieldCheck[] = [
    {
      field: "price",
      recorded: priceDisplay(recorded.rawPrice, recorded.expo),
      live: priceDisplay(live.rawPrice, live.expo),
      match: recorded.rawPrice === live.rawPrice && recorded.expo === live.expo,
    },
    {
      field: "publishTime",
      recorded: String(recorded.publishTime),
      live: String(live.publishTime),
      match: recorded.publishTime === live.publishTime,
    },
    {
      field: "vaa",
      recorded: recorded.vaa ?? "(not recorded in this proof)",
      live: live.vaa === "" ? "(none returned by Hermes)" : live.vaa,
      match: recorded.vaa ? recorded.vaa === live.vaa : null,
    },
  ];
  const comparable = fields.filter((f) => f.match !== null);
  const verdict: HermesComparison["verdict"] = comparable.some((f) => f.match === false)
    ? "mismatch"
    : fields.some((f) => f.match === null)
      ? "partial"
      : "match";
  return { verdict, fields };
}

/**
 * Build the same-origin URL for GET /api/proof/<marketId>/verify carrying
 * the recorded proof values — the exact URL the proof page fetches
 * server-side (first paint) and the button fetches in the browser
 * (re-verify). Pure helper so the param shape is unit-tested in one place:
 * the VAA param is sent only when the proof recorded one; without it the
 * route can at best answer PARTIAL, which is the honest verdict for a
 * pre-ronde-4 proof.
 */
export function buildVerifyUrl(
  base: string,
  marketId: number,
  recorded: RecordedProofPrice,
): string {
  const params = new URLSearchParams({
    feedId: recorded.feedId,
    publishTime: String(recorded.publishTime),
    rawPrice: recorded.rawPrice,
    expo: String(recorded.expo),
  });
  if (recorded.vaa) params.set("vaa", recorded.vaa);
  return `${base}/api/proof/${marketId}/verify?${params.toString()}`;
}
