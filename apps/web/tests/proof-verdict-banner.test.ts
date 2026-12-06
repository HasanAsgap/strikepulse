/**
 * Tests for components/ProofVerdictBanner.tsx — the first-paint verdict
 * banner on /proof/[id] (ronde 5 P2). Rendered server-side with
 * renderToStaticMarkup: the verdict text must be in the initial HTML,
 * with no click needed.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ProofVerdictBanner from "../src/components/ProofVerdictBanner";
import type { SsrVerifyResult } from "../src/lib/ssr-verify";

const MATCH_FIELDS = [
  { field: "price" as const, recorded: "6158723287 × 10^-8", live: "6158723287 × 10^-8", match: true },
  { field: "publishTime" as const, recorded: "1796581808", live: "1796581808", match: true },
  { field: "vaa" as const, recorded: "AQID", live: "AQID", match: true },
];

const VAA =
  "AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyAhIiMkJSYnKCkqKywtLi8wMTIzNDU2Nzg5Ojs8PT4/QEFCQ0RFRkdISUpLTE1OT1BRUlNUVVZXWFlaW1xdXl9gYWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXp7fH1+f4CBgoOEhYaHiImKi4yNjo+QkZKTlJWWl5iZmpucnZ6foKGio6SlpqeoqaqrrK2ur7CxsrO0tba3uLm6u7y9vr/AwcLDxMXGx8jJysvMzc7P0NHS09TV1tfY2drb3N3e3+Dh4uPk5ebn6Onq6+zt7u/w8fLz9PX29/j5+vv8/f7/";

function render(props: Parameters<typeof ProofVerdictBanner>[0]): string {
  return renderToStaticMarkup(createElement(ProofVerdictBanner, props));
}

describe("ProofVerdictBanner", () => {
  it("renders FULL MATCH in the initial HTML with price, VAA and resolve tx visible", () => {
    const result: SsrVerifyResult = { status: "match", comparison: { verdict: "match", fields: MATCH_FIELDS } };
    const html = render({
      mode: "verify",
      result,
      priceLabel: "$61,587.23287 SOL",
      vaa: VAA,
      resolveSignature: "4dPBJFFkB6MgZ7qsV3wK92QSTBCyZJJNHhz5LFqLAYXVAeRLvnUtEUZyinqsvVHJ4mB6ugHzXfCaFXgjrpUgtx8j",
    });
    assert.match(html, /FULL MATCH — live Hermes update agrees with the recorded proof/);
    assert.match(html, /data-verdict="match"/);
    assert.match(html, /\$61,587\.23287 SOL/);
    assert.ok(html.includes(VAA), "recorded VAA is visible in the banner");
    assert.match(html, /solscan\.io\/tx\/4dPBJFFk/);
  });

  it("renders PARTIAL MATCH (never FULL MATCH) when the VAA was not recorded", () => {
    const result: SsrVerifyResult = {
      status: "partial",
      comparison: {
        verdict: "partial",
        fields: [
          { field: "price", recorded: "6158723287 × 10^-8", live: "6158723287 × 10^-8", match: true },
          { field: "publishTime", recorded: "1796581808", live: "1796581808", match: true },
          { field: "vaa", recorded: "(not recorded in this proof)", live: "AQID", match: null },
        ],
      },
    };
    const html = render({ mode: "verify", result });
    assert.match(html, /PARTIAL MATCH/);
    assert.doesNotMatch(html, /FULL MATCH/);
    assert.match(html, /data-verdict="partial"/);
    assert.match(html, /NOT RECORDED/);
  });

  it("renders MISMATCH in red when the live update disagrees", () => {
    const result: SsrVerifyResult = {
      status: "mismatch",
      comparison: {
        verdict: "mismatch",
        fields: [
          { field: "price", recorded: "6158723287 × 10^-8", live: "6158723288 × 10^-8", match: false },
          { field: "publishTime", recorded: "1796581808", live: "1796581808", match: true },
          { field: "vaa", recorded: "AQID", live: "AQID", match: true },
        ],
      },
    };
    const html = render({ mode: "verify", result });
    assert.match(html, /MISMATCH — live Hermes update disagrees/);
    assert.match(html, /data-verdict="mismatch"/);
  });

  it("renders a neutral 'live check unavailable' banner — never a fake verdict — on failure", () => {
    const result: SsrVerifyResult = {
      status: "unavailable",
      error: "live verification unavailable: PYTH_API_KEY is not configured on the server",
    };
    const html = render({ mode: "verify", result });
    assert.match(html, /LIVE CHECK UNAVAILABLE — proof below unchanged/);
    assert.match(html, /PYTH_API_KEY/);
    assert.doesNotMatch(html, /FULL MATCH|PARTIAL MATCH|MISMATCH —/);
    assert.match(html, /data-verdict="unavailable"/);
  });

  it("renders the honest push banner for push-based proofs (no Hermes check applies)", () => {
    const html = render({ mode: "push" });
    assert.match(html, /PUSH-BASED PROOF — no VAA recorded; Hermes exact-timestamp check does not apply/);
    assert.match(html, /data-verdict="push"/);
    assert.doesNotMatch(html, /FULL MATCH|PARTIAL MATCH|MISMATCH/);
  });
});
