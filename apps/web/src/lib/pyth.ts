/**
 * Pyth oracle — price proof for StrikePulse auto-resolution.
 *
 * The PREDICT program has NO on-chain oracle: resolution is authority-only
 * (see predict-pm-amm.dev §7). StrikePulse closes that gap with a verifiable
 * Pyth proof, and publishes it as a public JSON audit proof in
 * proofs/<marketId>.json before calling resolveMarket with the side the
 * proof implies.
 *
 * TWO price paths (both verified live on devnet 3 Dec 2026):
 *
 * 1. HERMES (exact price-at-timestamp + VAA) — the strongest proof.
 *    Since the Pyth Core upgrade (26 Aug 2026) EVERY Hermes request needs a
 *    Pyth API key: `Authorization: Bearer $PYTH_API_KEY`. Without a key
 *    Hermes answers 401 `unauthorized` (verified live). Get a free key at
 *    https://app.pyth.com/signup (free trial included) and set PYTH_API_KEY
 *    as a GitHub Secret / Vercel env var. When the key is present this path
 *    is used: the proof carries the exact price at the market's endTs plus
 *    its Wormhole VAA, re-verifiable at hermes.pyth.network.
 *
 * 2. ON-CHAIN SPONSORED PUSH (key-free fallback, always available).
 *    Pyth's sponsored push-feed accounts live on Solana and are readable by
 *    anyone with an ordinary RPC account lookup — no Pyth credential needed.
 *    The account is a PDA of the Price Feed program, derived as
 *    findProgramAddress([shard:u16 LE, feedId:bytes32], pythWSnsw...) with
 *    shard 0 (derivation verified against the two independently known
 *    accounts: SOL 7UVimf...jLiE and USDC Dpw1...eFbX, both bump-matched).
 *    The account holds a PriceUpdateV2 (134 bytes): discriminator
 *    22f123639d7ef4cd, verification level byte 40 (1 = Full), then the price
 *    message (feedId 32B, price i64, conf u64, exponent i32, publishTime i64).
 *    The resolver reads the account at resolve time; the proof records the
 *    account, slot and ACTUAL publishTime, so anyone can re-verify it.
 *    Caveat: the published price is the latest one, not necessarily the
 *    price at the exact endTs second. On devnet SOL/BTC update ~every
 *    minute, USDC ~15 min, ETH can lag hours — the proof's publishTime makes
 *    that lag transparent instead of hidden.
 *
 * Feed IDs verified via Hermes price_feeds metadata (3 Dec 2026).
 * Sponsored accounts verified live on devnet (3 Dec 2026):
 *   SOL  7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE  (age 17 s at read)
 *   BTC  4cSM2e6rvbGQUFiJbqytoVMi5GgghSMr8LwVrT9VPSPo  (age 101 s)
 *   ETH  42amVS4KgzR9rA28tkVYqVXjq9Qa8dcZQMbH5EYFX6XC  (age ~2.7 h, devnet lag)
 *   USDC Dpw1EAVrSB1ibxiDQyTAW6Zip3J4Btk2x4SgApQCeFbX  (age 1013 s)
 */
import { Connection, PublicKey } from "@solana/web3.js";

export const PYTH_HERMES_URL =
  process.env.PYTH_HERMES_URL ?? "https://hermes.pyth.network";

/** Pyth Core receiver program (owns every PriceUpdateV2 account). */
export const PYTH_RECEIVER_PROGRAM = new PublicKey(
  "rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ",
);

/** Pyth Price Feed (push) program — the PDA program for feed accounts. */
export const PYTH_PUSH_PROGRAM = new PublicKey(
  "pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT",
);

const PRICE_UPDATE_V2_DISCRIMINATOR = "22f123639d7ef4cd";

export const PYTH_FEEDS: Record<string, string> = {
  SOL: "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d",
  BTC: "e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43",
  ETH: "ff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace",
  // JUP/USD — verified from the Hermes price_feeds list 4 Dec 2026
  // (symbol Crypto.JUP/USD). Configured; no JUP market exists yet.
  JUP: "0a0408d619e9380abad35060f9192039ed5042fa6f82301d0e48bb52be830996",
};

/** Sponsored push-feed accounts, shard 0 (derived, verified live). */
export const PYTH_FEED_ACCOUNTS: Record<string, string> = {
  SOL: "7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE",
  BTC: "4cSM2e6rvbGQUFiJbqytoVMi5GgghSMr8LwVrT9VPSPo",
  ETH: "42amVS4KgzR9rA28tkVYqVXjq9Qa8dcZQMbH5EYFX6XC",
  // JUP account is DERIVED from the feed ID (same PDA formula, bump 252) —
  // not yet read live on-chain. The resolver fails loudly if it is absent.
  JUP: "7dbob1psH1iZBS7qPsm3Kwbf5DzSXK8Jyg31CTgTnxH5",
};

export interface PythPriceProof {
  /** "hermes" = exact price at endTs + VAA. "onchain-push" = latest sponsored account read. */
  source: "hermes" | "onchain-push";
  asset: string;
  feedId: string;
  /** Unix seconds of the price publish time (== market endTs for Hermes; latest for on-chain). */
  publishTime: number;
  /** Human price, e.g. 71.21 */
  price: number;
  /** Raw price * 10^expo, as published. */
  rawPrice: string;
  expo: number;
  /** Confidence interval, human units. */
  conf: number;
  /** Hermes only: base64 VAA (verifiable attestation) for this update. */
  vaa?: string;
  /** Hermes only: full Hermes URL, for independent re-verification. */
  hermesUrl?: string;
  /** On-chain only: the sponsored price feed account that was read. */
  account?: string;
  /** On-chain only: the slot the account was read at. */
  slot?: number;
}

/**
 * Derive a feed's sponsored push account (shard 0 PDA).
 * Seeds: [shard:u16 little-endian, feedId:32 bytes], program = Price Feed program.
 * Verified: reproduces SOL 7UVimf...jLiE (bump 252) and USDC Dpw1...eFbX.
 */
export function derivePriceFeedAccount(feedId: string, shard = 0): PublicKey {
  const shardBuf = Buffer.alloc(2);
  shardBuf.writeUInt16LE(shard);
  const [pda] = PublicKey.findProgramAddressSync(
    [shardBuf, Buffer.from(feedId, "hex")],
    PYTH_PUSH_PROGRAM,
  );
  return pda;
}

/** Exported for tests: decode a PriceUpdateV2 account buffer. */
export function decodePriceUpdateV2(data: Buffer | Uint8Array): {
  feedId: string;
  price: bigint;
  conf: bigint;
  expo: number;
  publishTime: bigint;
} {
  const buf = Buffer.from(data);
  if (buf.length < 101) throw new Error(`PriceUpdateV2 too short: ${buf.length} bytes`);
  if (buf.subarray(0, 8).toString("hex") !== PRICE_UPDATE_V2_DISCRIMINATOR) {
    throw new Error("not a PriceUpdateV2 account");
  }
  // Byte 40 is the verification level: 1 = Full (all guardian signatures).
  if (buf[40] !== 1) throw new Error("price update is only partly verified");
  return {
    feedId: buf.subarray(41, 73).toString("hex"),
    price: buf.readBigInt64LE(73),
    conf: buf.readBigUInt64LE(81),
    expo: buf.readInt32LE(89),
    publishTime: buf.readBigInt64LE(93),
  };
}

function defaultConnection(): Connection {
  const url =
    process.env.SOLANA_RPC_URL ??
    process.env.NEXT_PUBLIC_RPC_URL ??
    "https://api.devnet.solana.com";
  return new Connection(url, "confirmed");
}

/**
 * Read the latest sponsored push price for `asset` straight off-chain
 * (ordinary RPC account lookup, no Pyth credential). Returns the price plus
 * the account, slot and actual publishTime — everything a proof needs.
 */
export async function readOnChainPrice(
  asset: string,
  connection?: Connection,
): Promise<PythPriceProof> {
  const feedId = PYTH_FEEDS[asset];
  if (!feedId) throw new Error(`unknown asset for Pyth feed: ${asset}`);
  const conn = connection ?? defaultConnection();
  const account = new PublicKey(PYTH_FEED_ACCOUNTS[asset] ?? derivePriceFeedAccount(feedId).toBase58());
  const info = await conn.getAccountInfo(account);
  if (!info) throw new Error(`no Pyth price feed account at ${account.toBase58()}`);
  if (!info.owner.equals(PYTH_RECEIVER_PROGRAM)) {
    throw new Error(`${account.toBase58()} is not owned by the Pyth receiver program`);
  }
  const decoded = decodePriceUpdateV2(info.data);
  if (decoded.feedId !== feedId) {
    throw new Error(`${account.toBase58()} holds a different feed`);
  }
  const slot = await conn.getSlot("confirmed");
  const raw = Number(decoded.price);
  return {
    source: "onchain-push",
    asset,
    feedId,
    publishTime: Number(decoded.publishTime),
    price: raw * Math.pow(10, decoded.expo),
    rawPrice: decoded.price.toString(),
    expo: decoded.expo,
    conf: Number(decoded.conf) * Math.pow(10, decoded.expo),
    account: account.toBase58(),
    slot,
  };
}

interface HermesPriceUpdate {
  price: { price: string; conf: string; expo: number; publish_time: number };
  vaa: string;
  id: string;
}

async function fetchHermes(path: string): Promise<unknown> {
  const apiKey = process.env.PYTH_API_KEY;
  if (!apiKey) {
    throw new Error(
      "PYTH_API_KEY is not set — Hermes requires a Pyth API key since 26 Aug 2026 " +
        "(free at https://app.pyth.com/signup). Falling back to the on-chain sponsored push feed.",
    );
  }
  const res = await fetch(`${PYTH_HERMES_URL}${path}`, {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (!res.ok) throw new Error(`hermes ${res.status}: ${await res.text()}`);
  return res.json() as Promise<unknown>;
}

/**
 * Official Pyth price for `asset` at `publishTime` (unix seconds), via Hermes.
 * Hermes returns the closest update at-or-after the requested time; the proof
 * records the ACTUAL publish_time it returned, so resolution is auditable.
 * Requires PYTH_API_KEY.
 */
export async function fetchPriceAtHermes(
  asset: string,
  publishTime: number,
): Promise<PythPriceProof> {
  const feedId = PYTH_FEEDS[asset];
  if (!feedId) throw new Error(`unknown asset for Pyth feed: ${asset}`);
  const path = `/v2/updates/price/${publishTime}?ids[]=${feedId}`;
  const body = (await fetchHermes(path)) as {
    parsed?: HermesPriceUpdate[];
    binary?: { data?: string[] };
  };
  const update = body.parsed?.[0];
  if (!update) throw new Error(`no Pyth update for ${asset} at ${publishTime}`);
  const raw = Number(update.price.price);
  const expo = update.price.expo;
  return {
    source: "hermes",
    asset,
    feedId,
    publishTime: update.price.publish_time,
    price: raw * Math.pow(10, expo),
    rawPrice: update.price.price,
    expo,
    conf: Number(update.price.conf) * Math.pow(10, expo),
    vaa: update.vaa,
    hermesUrl: `${PYTH_HERMES_URL}${path}`,
  };
}

/**
 * Price proof for `asset` at `publishTime` (a market's endTs).
 * Prefers Hermes (exact price + VAA) when PYTH_API_KEY is set; otherwise
 * reads the sponsored on-chain push account (latest published price, with
 * its actual publishTime recorded in the proof). The proof's `source` field
 * always says which path was used — never silently substitute one for the other.
 */
export async function fetchPriceAt(
  asset: string,
  publishTime: number,
  connection?: Connection,
): Promise<PythPriceProof> {
  if (process.env.PYTH_API_KEY) {
    try {
      return await fetchPriceAtHermes(asset, publishTime);
    } catch (e) {
      console.warn(`Hermes failed (${e instanceof Error ? e.message : e}) — falling back to on-chain push feed`);
    }
  }
  return readOnChainPrice(asset, connection);
}

/** Latest spot price for `asset` (for the UI / implied-prob comparison). Key-free: on-chain read. */
export async function fetchSpotPrice(asset: string, connection?: Connection): Promise<number> {
  const proof = await readOnChainPrice(asset, connection);
  return proof.price;
}

/** Resolution side for a "price > strike at endTs" binary market. */
export function resolveSide(price: number, strike: number): "yes" | "no" {
  return price > strike ? "yes" : "no";
}

/** Human-readable re-verification instructions for a proof. */
export function verifyInstructions(proof: PythPriceProof): string {
  if (proof.source === "hermes" && proof.hermesUrl) {
    return `Verify: GET ${proof.hermesUrl} — the returned price at publish_time ${proof.publishTime} must match pyth.price, and the VAA must match pyth.vaa.`;
  }
  return (
    `Verify (on-chain push): read account ${proof.account} at slot ${proof.slot} ` +
    `via devnet RPC getAccountInfo — it must be a PriceUpdateV2 owned by the Pyth receiver ` +
    `${PYTH_RECEIVER_PROGRAM.toBase58()}, holding feed ${proof.feedId} with publish_time ` +
    `${proof.publishTime} and price ${proof.rawPrice} * 10^${proof.expo}. ` +
    `Note: publish_time is the latest sponsored update, not necessarily the exact endTs second ` +
    `(devnet SOL/BTC update ~every minute; ETH can lag hours). A Pyth API key upgrades this ` +
    `to an exact price-at-timestamp Hermes proof with VAA.`
  );
}

/** Parse a StrikePulse market name "SOL > 200.00 @ 2026-12-03T10:00:00Z" back into parts. */
export function parseMarketName(name: string): { asset: string; strike: number } | null {
  const m = /^([A-Z]{3,4}) > ([0-9.]+) @ /.exec(name);
  if (!m) return null;
  // Only assets with a configured Pyth feed can ever be resolved — anything
  // else is not a StrikePulse market (keeps this in sync with markets.ts).
  if (!(m[1] in PYTH_FEEDS)) return null;
  return { asset: m[1], strike: Number(m[2]) };
}
