/**
 * Tests for burner.ts ensureFunded — the relayer fallback must also run
 * when the faucet SUCCEEDS but gives 0 SOL (its SOL pool is capped):
 * a burner with 0 SOL cannot pay fees and every trade fails simulation.
 */
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { PublicKey, LAMPORTS_PER_SOL, type Connection } from "@solana/web3.js";
import { ensureFunded } from "../src/lib/burner";

const OWNER = new PublicKey("BvpH86KkLg6Ayi32SUJPg9p7crdfJv4gQQcJPyye9DoC");

type FetchCall = { url: string; body: unknown };
const calls: FetchCall[] = [];

// Mutable fake chain state: SOL returned per getBalance call, mUSDC balance.
let solSeq: number[] = [];
let usdcBal = 0;
let faucetReply: { ok: boolean; status: number; body: Record<string, unknown> } = {
  ok: true,
  status: 200,
  body: { signature: "faucetSig", amount: 1000, sol: 0 },
};
let relayerReply: { ok: boolean; status: number; body: Record<string, unknown> } = {
  ok: true,
  status: 200,
  body: { funded: true, signature: "relayerSig", usdc: 0, sol: 0.02 },
};

function fakeConnection(): Connection {
  return {
    getBalance: async () => (solSeq.shift() ?? 0) * LAMPORTS_PER_SOL,
    getTokenAccountBalance: async () => ({ value: { uiAmount: usdcBal } }),
    confirmTransaction: async () => {},
  } as unknown as Connection;
}

const origFetch = globalThis.fetch;

beforeEach(() => {
  calls.length = 0;
  solSeq = [];
  usdcBal = 0;
  faucetReply = {
    ok: true,
    status: 200,
    body: { signature: "faucetSig", amount: 1000, sol: 0 },
  };
  relayerReply = {
    ok: true,
    status: 200,
    body: { funded: true, signature: "relayerSig", usdc: 0, sol: 0.02 },
  };
  globalThis.fetch = (async (url: string, init?: { body?: string }) => {
    const u = String(url);
    calls.push({ url: u, body: init?.body ? JSON.parse(init.body) : undefined });
    const reply = u.includes("fund-burner") ? relayerReply : faucetReply;
    return {
      ok: reply.ok,
      status: reply.status,
      headers: { get: () => null },
      json: async () => reply.body,
    } as unknown as Response;
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = origFetch;
});

describe("ensureFunded relayer fallback", () => {
  it("calls the relayer when the faucet succeeds but gives 0 SOL", async () => {
    // before: 0 SOL / 0 mUSDC; after faucet: 0 SOL / 1000 mUSDC;
    // after relayer: 0.02 SOL / 1000 mUSDC.
    solSeq = [0, 0, 0.02];
    usdcBal = 1000;
    const { balances, fund } = await ensureFunded(fakeConnection(), OWNER);
    assert.equal(calls.filter((c) => c.url.includes("fund-burner")).length, 1);
    assert.equal(calls.filter((c) => c.url.includes("faucet")).length, 1);
    assert.deepEqual(fund, { funded: true, signature: "relayerSig", usdc: 1000, sol: 0.02 });
    assert.equal(balances.sol, 0.02);
    assert.equal(balances.usdc, 1000);
  });

  it("does NOT call the relayer when the faucet gives SOL", async () => {
    solSeq = [0, 0.5];
    usdcBal = 1000;
    faucetReply.body = { signature: "faucetSig", amount: 1000, sol: 0.5 };
    const { fund } = await ensureFunded(fakeConnection(), OWNER);
    assert.equal(calls.filter((c) => c.url.includes("fund-burner")).length, 0);
    assert.deepEqual(fund, { funded: true, signature: "faucetSig", usdc: 1000, sol: 0.5 });
  });

  it("calls the relayer when the faucet refuses and SOL is low (existing path)", async () => {
    solSeq = [0];
    usdcBal = 0;
    faucetReply = { ok: false, status: 429, body: { error: "daily cap" } };
    const { fund } = await ensureFunded(fakeConnection(), OWNER);
    assert.equal(calls.filter((c) => c.url.includes("fund-burner")).length, 1);
    assert.deepEqual(fund, { funded: true, signature: "relayerSig", usdc: 0, sol: 0.02 });
  });

  it("returns early when the burner is already funded", async () => {
    solSeq = [0.5];
    usdcBal = 1000;
    const { fund } = await ensureFunded(fakeConnection(), OWNER);
    assert.equal(calls.length, 0);
    assert.equal(fund, null);
  });
});
