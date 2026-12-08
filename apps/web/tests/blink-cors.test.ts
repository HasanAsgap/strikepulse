/**
 * Tests for ronde 11 P0 #2 — Blink CORS headers + withBlinkRpcRetry export.
 *
 * Pure tests (header constants, retry classification) always run. The retry
 * test uses a stub step function and real Connection objects (constructing
 * one hits no network); the sleeps make the success-after-retry case take
 * ~1.5 s, which is fine.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Connection } from "@solana/web3.js";
import { BLINK_CORS_HEADERS, withBlinkRpcRetry } from "../src/lib/blink";
import { RPC_URL } from "../src/lib/config";

describe("BLINK_CORS_HEADERS", () => {
  it("allows any origin — the action is public, the wallet signs", () => {
    assert.equal(BLINK_CORS_HEADERS["Access-Control-Allow-Origin"], "*");
  });

  it("allows the methods Blink clients use, including the preflight", () => {
    const methods = BLINK_CORS_HEADERS["Access-Control-Allow-Methods"];
    for (const m of ["GET", "POST", "PUT", "OPTIONS"]) {
      assert.ok(methods.split(",").map((s) => s.trim()).includes(m), `missing ${m}`);
    }
  });

  it("allows and exposes the Solana Actions headers", () => {
    const allow = BLINK_CORS_HEADERS["Access-Control-Allow-Headers"];
    assert.ok(allow.includes("X-Action-Version"), "Allow-Headers must include X-Action-Version");
    assert.ok(allow.includes("X-Blockchain-Ids"), "Allow-Headers must include X-Blockchain-Ids");
    assert.ok(allow.includes("Content-Type"), "Allow-Headers must include Content-Type");
    const expose = BLINK_CORS_HEADERS["Access-Control-Expose-Headers"];
    assert.ok(expose.includes("X-Action-Version"));
    assert.ok(expose.includes("X-Blockchain-Ids"));
  });

  it("identifies the devnet chain, matching the demo cluster", () => {
    assert.equal(BLINK_CORS_HEADERS["X-Blockchain-Ids"], "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1");
    assert.equal(BLINK_CORS_HEADERS["X-Action-Version"], "2.1.1");
  });
});

describe("withBlinkRpcRetry", () => {
  it("retries transient errors and returns the later success", async () => {
    const primary = new Connection(RPC_URL, "confirmed");
    let calls = 0;
    const result = await withBlinkRpcRetry(async () => {
      calls += 1;
      if (calls < 3) throw new Error("fetch failed");
      return "ok";
    }, primary);
    assert.equal(result, "ok");
    assert.equal(calls, 3);
  });

  it("throws a user error immediately without retrying", async () => {
    const primary = new Connection(RPC_URL, "confirmed");
    let calls = 0;
    await assert.rejects(
      withBlinkRpcRetry(async () => {
        calls += 1;
        throw new Error("market not found: deadbeef");
      }, primary),
      /market not found/,
    );
    assert.equal(calls, 1);
  });
});
