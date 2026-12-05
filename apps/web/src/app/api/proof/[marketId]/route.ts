/**
 * GET /api/proof/<marketId> — public Pyth audit proof for a resolved market.
 *
 * Serves the committed proofs/<marketId>.json (price + feed account + resolve
 * transaction — the price, the feed account, and the transaction; there is
 * NO VAA in any proof today, Hermes needs a Pyth API key we do not have).
 *
 * Why GitHub raw, not the local filesystem: on Vercel the app runs from
 * apps/web, so `proofs/` (repo root) is not in the deployment's working
 * directory — every id 404'd. The proofs live in the public repo, so fetch
 * them from raw.githubusercontent.com, with a local-filesystem fallback for
 * local dev. Two filename shapes exist: the resolver writes
 * proofs/<id>.json, the E2E run wrote proofs/e2e-<id>.json — try both.
 *
 * The E2E proof has a different shape (steps.createMarket / swap / resolve /
 * claimWinnings) than the resolver proofs, so it is normalised here into the
 * same ProofDoc shape the /proof/<id> page renders; the original document
 * is preserved verbatim under `e2e` so nothing is lost.
 */
import { NextResponse } from "next/server";
import { readFileSync } from "fs";
import { join } from "path";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const REPO = "HasanAsgap/strikepulse";
const BRANCH = "main";

/** Feed account -> feed id, for E2E proofs that only record the account. */
const FEED_ID_BY_ACCOUNT: Record<string, { asset: string; feedId: string; expo: number }> = {
  "7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE": {
    asset: "SOL",
    feedId: "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d",
    expo: -8,
  },
  "4cSM2e6rvbGQUFiJbqytoVMi5GgghSMr8LwVrT9VPSPo": {
    asset: "BTC",
    feedId: "e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43",
    expo: -8,
  },
  "42amVS4KgzR9rA28tkVYqVXjq9Qa8dcZQMbH5EYFX6XC": {
    asset: "ETH",
    feedId: "ff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace",
    expo: -8,
  },
};

type RawDoc = Record<string, unknown>;

function isE2eDoc(doc: RawDoc): boolean {
  return typeof doc.steps === "object" && doc.steps !== null && "resolve" in (doc.steps as RawDoc);
}

/** Normalise an E2E-shaped proof into the resolver ProofDoc shape. */
function normaliseE2e(doc: RawDoc): RawDoc {
  const steps = doc.steps as Record<string, Record<string, unknown>>;
  const created = steps.createMarket as Record<string, unknown>;
  const resolved = steps.resolve as Record<string, unknown>;
  const feedAccount = String(resolved.feedAccount);
  const feed = FEED_ID_BY_ACCOUNT[feedAccount];
  const price = Number(resolved.priceAt);
  const name = String(created.name);
  const asset = feed?.asset ?? name.split(" > ")[0] ?? "SOL";
  const expo = feed?.expo ?? -8;
  return {
    marketId: Number(created.marketId),
    marketPda: String(created.marketPda),
    name,
    asset,
    strike: Number(created.strike),
    endTs: Number(created.endTs),
    side: String(resolved.side),
    pyth: {
      source: "onchain-push",
      asset,
      feedId: feed?.feedId ?? "",
      publishTime: Number(resolved.publishTime),
      price,
      rawPrice: String(Math.round(price * Math.pow(10, -expo))),
      expo,
      // The E2E run did not record the confidence interval — honestly absent,
      // not zero. The /proof page renders it as "—".
      conf: null,
      account: feedAccount,
    },
    resolveSignature: String(resolved.signature),
    claimSignature: String(steps.claimWinnings ?? ""),
    createSignature: String(created.signature),
    swapYes: steps.swap_usdcToYes ?? null,
    swapNo: steps.swap_usdcToNo ?? null,
    resolvedAt: String(doc.completedAt ?? ""),
    verify:
      `Verify (on-chain push, E2E run): read account ${feedAccount} via devnet RPC ` +
      `getAccountInfo — it must be a PriceUpdateV2 owned by the Pyth receiver ` +
      `rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ, holding feed ${feed?.feedId ?? "(unknown)"} ` +
      `with publish_time ${resolved.publishTime} and price ${price}. ` +
      `Note: the price was read at resolve time from the sponsored push feed, ` +
      `not necessarily at the exact endTs second; no VAA exists for this proof. ` +
      `Resolve tx and both swap txs are linked from this document.`,
    e2e: doc,
  };
}

async function loadProof(id: number): Promise<RawDoc | null> {
  const names = [`${id}.json`, `e2e-${id}.json`];
  // 1. Local filesystem (local dev: repo root is the cwd).
  for (const name of names) {
    try {
      const raw = readFileSync(join(process.cwd(), "proofs", name), "utf8");
      return JSON.parse(raw) as RawDoc;
    } catch {
      // not present locally — try the next source
    }
  }
  // 2. GitHub raw (Vercel: proofs/ is not in the deployment working dir).
  for (const name of names) {
    try {
      const res = await fetch(
        `https://raw.githubusercontent.com/${REPO}/${BRANCH}/proofs/${name}`,
        { next: { revalidate: 60 } },
      );
      if (res.ok) return (await res.json()) as RawDoc;
    } catch {
      // network blip — try the next name
    }
  }
  return null;
}

export async function GET(_req: Request, { params }: { params: { marketId: string } }) {
  const id = Number(params.marketId);
  if (!Number.isInteger(id) || id < 0) {
    return NextResponse.json({ ok: false, error: "invalid marketId" }, { status: 400 });
  }
  const doc = await loadProof(id);
  if (!doc) {
    return NextResponse.json(
      { ok: false, error: "proof not found (market may not be resolved yet)" },
      { status: 404 },
    );
  }
  if (isE2eDoc(doc)) return NextResponse.json(normaliseE2e(doc));
  return NextResponse.json(doc);
}
