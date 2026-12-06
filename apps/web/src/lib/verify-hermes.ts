/**
 * Live Hermes re-verification — pure helpers (no fetch here, so unit-testable).
 *
 * The /proof/[id] page records a price proof (price + publishTime, and a VAA
 * only when the resolver captured one — no proof recorded today carries a
 * VAA; Hermes has required a Pyth API key since 26 Aug 2026 and the
 * resolver's Hermes path is key-gated). The "Verify Live with Pyth Hermes"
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
  /** Base64 VAA, when the proof recorded one (none recorded today). */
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
  return `${HERMES_BASE_URL}/v2/updates/price/${publishTime}?ids[]=${feedId}`;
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
    vaa?: unknown;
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
  return {
    rawPrice: price.price,
    expo: price.expo,
    publishTime: price.publish_time,
    vaa: typeof update.vaa === "string" ? update.vaa : "",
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
