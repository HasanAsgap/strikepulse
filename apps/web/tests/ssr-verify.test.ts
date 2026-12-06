/**
 * Tests for lib/ssr-verify.ts — the SSR live check behind the proof page's
 * first-paint verdict banner (ronde 5 P2).
 *
 * Rules under test: push proofs are never SSR-verified (unfair MISMATCH
 * risk); a failed / timed-out / misconfigured live check is "unavailable",
 * never a fake verdict; the verify route is self-fetched with the recorded
 * values and a short (8 s) budget.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  shouldVerifyAtSsr,
  verifyProofServerSide,
  SSR_VERIFY_TIMEOUT_MS,
  type SsrVerifyResult,
} from "../src/lib/ssr-verify";

const BASE = "https://strikepulse.vercel.app";
const MARKET_ID = 133979170113749;
const RECORDED = {
  feedId: "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d",
  publishTime: 1796581808,
  rawPrice: "6158723287",
  expo: -8,
  vaa: "AQID",
};

const MATCH_BODY = {
  verdict: "match",
  fields: [
    { field: "price", recorded: "6158723287 × 10^-8", live: "6158723287 × 10^-8", match: true },
    { field: "publishTime", recorded: "1796581808", live: "1796581808", match: true },
    { field: "vaa", recorded: "AQID", live: "AQID", match: true },
  ],
};

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("shouldVerifyAtSsr", () => {
  it("verifies Hermes-sourced proofs (pda-vaa + legacy Hermes)", () => {
    assert.equal(shouldVerifyAtSsr("hermes"), true);
  });

  it("never verifies push-based proofs (push price can lag Hermes per-second)", () => {
    assert.equal(shouldVerifyAtSsr("onchain-push"), false);
  });
});

describe("verifyProofServerSide", () => {
  it("defaults to an 8 s SSR budget", () => {
    assert.equal(SSR_VERIFY_TIMEOUT_MS, 8000);
  });

  it("self-fetches the verify route with the recorded values and returns MATCH", async () => {
    let seenUrl = "";
    const fetchImpl = (async (url: string) => {
      seenUrl = url;
      return jsonResponse(200, MATCH_BODY);
    }) as typeof fetch;
    const r = await verifyProofServerSide(BASE, MARKET_ID, RECORDED, { fetchImpl });
    assert.equal(r.status, "match");
    assert.equal(
      seenUrl,
      `${BASE}/api/proof/${MARKET_ID}/verify?feedId=${RECORDED.feedId}&publishTime=1796581808&rawPrice=6158723287&expo=-8&vaa=AQID`,
    );
    if (r.status === "match") assert.equal(r.comparison.fields.length, 3);
  });

  it("omits the vaa param when the proof recorded none", async () => {
    let seenUrl = "";
    const fetchImpl = (async (url: string) => {
      seenUrl = url;
      return jsonResponse(200, { verdict: "partial", fields: [] });
    }) as typeof fetch;
    const { vaa: _omit, ...noVaa } = RECORDED;
    const r = await verifyProofServerSide(BASE, MARKET_ID, noVaa, { fetchImpl });
    assert.equal(r.status, "partial");
    assert.ok(!seenUrl.includes("vaa="), seenUrl);
  });

  it("passes PARTIAL and MISMATCH verdicts through unchanged", async () => {
    const partial = (async () => jsonResponse(200, { verdict: "partial", fields: [] })) as typeof fetch;
    assert.equal((await verifyProofServerSide(BASE, MARKET_ID, RECORDED, { fetchImpl: partial })).status, "partial");
    const mismatch = (async () =>
      jsonResponse(200, { verdict: "mismatch", fields: [] })) as typeof fetch;
    assert.equal((await verifyProofServerSide(BASE, MARKET_ID, RECORDED, { fetchImpl: mismatch })).status, "mismatch");
  });

  it("is unavailable (never a verdict) when the server has no PYTH_API_KEY (503)", async () => {
    const fetchImpl = (async () =>
      jsonResponse(503, {
        error: "live verification unavailable: PYTH_API_KEY is not configured on the server",
      })) as typeof fetch;
    const r: SsrVerifyResult = await verifyProofServerSide(BASE, MARKET_ID, RECORDED, { fetchImpl });
    assert.equal(r.status, "unavailable");
    if (r.status === "unavailable") assert.match(r.error, /PYTH_API_KEY/);
  });

  it("is unavailable when Hermes errors (502) or the route fails", async () => {
    const hermesDown = (async () => jsonResponse(502, { error: "Hermes returned HTTP 500" })) as typeof fetch;
    const r1 = await verifyProofServerSide(BASE, MARKET_ID, RECORDED, { fetchImpl: hermesDown });
    assert.equal(r1.status, "unavailable");
    if (r1.status === "unavailable") assert.match(r1.error, /Hermes returned HTTP 500/);
    const routeDown = (async () => new Response("oops", { status: 500 })) as typeof fetch;
    const r2 = await verifyProofServerSide(BASE, MARKET_ID, RECORDED, { fetchImpl: routeDown });
    assert.equal(r2.status, "unavailable");
  });

  it("is unavailable on a malformed verify response (no verdict / no fields)", async () => {
    const fetchImpl = (async () => jsonResponse(200, { verdict: "match" })) as typeof fetch;
    const r = await verifyProofServerSide(BASE, MARKET_ID, RECORDED, { fetchImpl });
    assert.equal(r.status, "unavailable");
    if (r.status === "unavailable") assert.match(r.error, /malformed/);
  });

  it("is unavailable (never a verdict) when the live check times out", async () => {
    const fetchImpl = ((url: string, init?: { signal?: AbortSignal }) => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const e = new Error("aborted");
          e.name = "AbortError";
          reject(e);
        });
      });
    }) as typeof fetch;
    const r = await verifyProofServerSide(BASE, MARKET_ID, RECORDED, { fetchImpl, timeoutMs: 50 });
    assert.equal(r.status, "unavailable");
    if (r.status === "unavailable") assert.match(r.error, /timed out/);
  });

  it("is unavailable when fetch itself throws", async () => {
    const fetchImpl = (async () => {
      throw new Error("network down");
    }) as typeof fetch;
    const r = await verifyProofServerSide(BASE, MARKET_ID, RECORDED, { fetchImpl });
    assert.equal(r.status, "unavailable");
    if (r.status === "unavailable") assert.equal(r.error, "network down");
  });
});
