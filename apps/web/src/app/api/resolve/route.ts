/**
 * POST /api/resolve — resolve expired StrikePulse markets with Pyth proof.
 *
 * For each expired, unresolved market our builder created:
 *  1. Fetch the official Pyth price update at the market's endTs
 *     (price + VAA) — the verifiable audit proof.
 *  2. Derive the winning side (price > strike => YES, else NO).
 *  3. Call resolveMarket on-chain with that side.
 *  4. Return the proof JSON (the caller / GitHub Action persists it to
 *     proofs/<marketId>.json and commits it; the file write here only works
 *     on a persistent filesystem).
 *
 * Called by the GitHub Actions scheduler every 5 minutes (and manually).
 * Requires the builder keypair. Auth: Bearer STRIKEPULSE_CRON_SECRET when set.
 */
import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { fetchPriceAt, parseMarketName, resolveSide, verifyInstructions } from "@/lib/pyth";
import { evaluateResolveGuard, formatDecisionLog } from "@/lib/resolve-guard";
import { decodeName, isStrikePulseMarket } from "@/lib/markets";
import { getBuilderClient, requireCronSecret } from "@/lib/server";
import { mkdirSync, writeFileSync } from "fs";
import { join } from "path";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  if (!requireCronSecret(req)) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  try {
    const { client, keypair } = getBuilderClient();
    const now = Math.floor(Date.now() / 1000);
    const all = await client.fetchAllMarkets(443);
    const builder = keypair.publicKey.toBase58();
    const due = all.filter(
      ({ account }) =>
        isStrikePulseMarket(account, builder) &&
        !account.resolved &&
        account.endTs.toNumber() <= now,
    );

    const resolved: unknown[] = [];
    const failed: unknown[] = [];
    for (const { publicKey, account } of due) {
      const marketId = account.marketId.toNumber();
      const name = decodeName(account.name);
      const parsed = parseMarketName(name);
      if (!parsed) {
        failed.push({ marketId, error: "unparseable name" });
        continue;
      }
      try {
        const endTs = account.endTs.toNumber();
        const proof = await fetchPriceAt(parsed.asset, endTs);
        // GUARD: never resolve on a stale or low-confidence price. A skipped
        // market can be retried next run; a wrongly resolved one cannot be undone.
        const decision = evaluateResolveGuard(proof, endTs);
        console.log(formatDecisionLog(marketId, decision));
        if (!decision.ok) {
          failed.push({ marketId, error: `guard refused: ${decision.reason}`, proof });
          continue;
        }
        const side = resolveSide(proof.price, parsed.strike);
        const signature = await client.send.resolveMarket(publicKey, side);
        const proofDoc = {
          marketId,
          marketPda: publicKey.toBase58(),
          name,
          asset: parsed.asset,
          strike: parsed.strike,
          endTs,
          side,
          pyth: proof,
          resolveSignature: signature,
          resolvedAt: new Date().toISOString(),
          verify: verifyInstructions(proof),
        };
        try {
          const dir = join(process.cwd(), "proofs");
          mkdirSync(dir, { recursive: true });
          writeFileSync(join(dir, `${marketId}.json`), JSON.stringify(proofDoc, null, 2));
        } catch {
          // Ephemeral filesystem (Vercel): the proof still goes out in the response.
        }
        resolved.push({ marketId, name, side, price: proof.price, signature, proof: proofDoc });
      } catch (e) {
        failed.push({ marketId, error: e instanceof Error ? e.message : String(e) });
      }
    }
    return NextResponse.json({ ok: true, resolved, failed });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
