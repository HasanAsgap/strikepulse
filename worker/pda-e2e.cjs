#!/usr/bin/env node
/**
 * Manual live E2E driver for the PDA integration (fix ronde 4).
 * NOT part of the keeper and NOT run by CI — run once by hand to prove the
 * keeper code path end-to-end on devnet, then record the evidence in the
 * ronde-4 report. Never prints the keypair.
 *
 * Flow: create one 300s PDA market (SOL) -> seed 20 mUSDC -> wait for
 * expiry -> fetch the VAA for endTs via the PR preview deployment's
 * /api/proof/[id]/verify (the preview has PYTH_API_KEY server-side; this
 * machine has no key) -> resolve via PDA (VAA-post) -> read the
 * PriceUpdateV2 account -> write proofs/<id>.json -> re-verify via the
 * preview endpoint and expect FULL MATCH.
 *
 * Env: SIGNER_KEYPAIR_PATH (builder keypair), PREVIEW_URL (Vercel preview).
 * State: /tmp/pda-e2e-state.json (resume-safe).
 */
const fs = require("fs");
const path = require("path");
const { Connection, Keypair, PublicKey } = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { PmAmmClient } = require("@pm-amm/sdk");
const pda = require("./pda.cjs");

const RPC = process.env.SOLANA_RPC_URL || "https://api.devnet.solana.com";
const PREVIEW = (process.env.PREVIEW_URL || "https://strikepulse-git-fix-r4-pda-integration-hasan-asgap.vercel.app").replace(/\/$/, "");
const STATE_FILE = "/tmp/pda-e2e-state.json";
const PROOFS_DIR = "/home/hatch/workspace/goals/solana-perps-hackathon/work/strikepulse-r4/proofs";
const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const SOL_FEED = "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d";
const SOL_PUSH_ACCOUNT = new PublicKey("7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function loadState() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, "utf8")); } catch { return {}; }
}
function saveState(patch) {
  const s = { ...loadState(), ...patch };
  fs.writeFileSync(STATE_FILE, JSON.stringify(s, null, 2));
  return s;
}
function loadKeypair() {
  const p = process.env.SIGNER_KEYPAIR_PATH ||
    "/home/hatch/workspace/goals/solana-perps-hackathon/hidden_files/builder-keypair.json";
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(p, "utf8"))));
}
async function readPushPrice(conn) {
  const info = await conn.getAccountInfo(SOL_PUSH_ACCOUNT);
  if (!info) throw new Error("no SOL push account");
  const d = pda.decodePriceUpdateV2(info.data);
  return { price: Number(d.price) * Math.pow(10, d.expo), rawPrice: d.price.toString(), expo: d.expo, publishTime: Number(d.publishTime) };
}
async function fetchVaaFromPreview(endTs, rawPriceGuess, expo) {
  const url = `${PREVIEW}/api/proof/0/verify?feedId=${SOL_FEED}&publishTime=${endTs}&rawPrice=${rawPriceGuess}&expo=${expo}`;
  const res = await fetch(url);
  const body = await res.json();
  if (!res.ok) throw new Error(`preview verify ${res.status}: ${JSON.stringify(body).slice(0, 300)}`);
  const fields = {};
  for (const f of body.fields || []) fields[f.field] = f;
  const vaa = fields.vaa?.live;
  if (!vaa || vaa.startsWith("(")) throw new Error(`preview returned no live VAA (fields.vaa.live=${vaa})`);
  return { vaa, livePublishTime: Number(fields.publishTime?.live), livePrice: fields.price?.live, verdict: body.verdict };
}

async function ensureFunds(conn, pubkey) {
  const sol = await conn.getBalance(pubkey);
  const ata = (await import("@solana/spl-token")).getAssociatedTokenAddressSync(USDC_MINT, pubkey);
  let usdc = 0;
  try { usdc = Number((await conn.getTokenAccountBalance(ata)).value.uiAmount ?? 0); } catch { usdc = 0; }
  console.log(`builder ${(sol / 1e9).toFixed(3)} SOL · ${usdc} mUSDC`);
  if (usdc < 50) {
    console.log("claiming faucet (1,000 mUSDC)…");
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 30000);
      const res = await fetch("https://pm-amm-devnet.vercel.app/api/faucet", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ wallet: pubkey.toBase58() }),
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      const body = await res.json();
      if (res.ok) console.log(`faucet ok: +${body.amount} mUSDC`);
      else console.log(`faucet ${res.status}: ${body.error} (continuing)`);
    } catch (e) { console.log(`faucet unreachable (${e.message}) — continuing`); }
  }
}
async function main() {
  const phase = process.argv[2] || "all";
  const st = loadState();
  const kp = loadKeypair();
  const conn = new Connection(RPC, "confirmed");
  const provider = new AnchorProvider(conn, new Wallet(kp), { commitment: "confirmed" });
  const client = PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT);
  const program = pda.loadPdaProgram(conn, kp);
  const pythReceiver = pda.loadPythReceiver(conn, kp);
  console.log("builder:", kp.publicKey.toBase58(), "| preview:", PREVIEW);

  if (phase === "all" || phase === "create") {
    if (st.marketId) { console.log("already created:", st.marketId, st.marketPda); }
    else {
      await ensureFunds(conn, kp.publicKey);
      const spot = await readPushPrice(conn);
      const strike = Math.round(spot.price);
      const now = Math.floor(Date.now() / 1000);
      const endTs = now + 600; // 10 min: pm-AMM floor is 5 min (300s) and the
      // on-chain duration is endTs minus execution time, so 300s evaporates
      // in transit (InvalidDuration). The spike proved 600s works.
      const iso = new Date(endTs * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
      const name = `SOL > ${strike.toFixed(2)} @ ${iso}`;
      const marketId = await pda.freshMarketId(conn);
      console.log(`creating PDA market #${marketId} ${name} (spot ${spot.price}, expo ${spot.expo}, endTs ${endTs})`);
      const { marketPda, signature } = await pda.createPdaMarket({
        conn, payer: kp, program, marketId, endTs, name,
        initialPriceBps: 5000, feedIdHex: SOL_FEED, strike, strikeExponent: spot.expo,
      });
      console.log("CREATE_SIG", signature);
      const seedSig = await pda.depositLiquidityHttp({ conn, client, marketPda, amountUsdc: 20 });
      console.log("SEED_SIG", seedSig);
      // Verify on-chain: authority == PDA, MarketConfig matches.
      const mInfo = await conn.getAccountInfo(new PublicKey(marketPda));
      const m = pda.decodeMarketAccount(mInfo.data);
      const cInfo = await conn.getAccountInfo(pda.deriveMarketPdas(marketId).marketConfig);
      const c = pda.decodeMarketConfig(cInfo.data);
      console.log("MARKET authority==PDA:", m.authority === pda.PDA_AUTHORITY.toBase58(), "| endTs:", m.endTs, "| resolved:", m.resolved);
      console.log("CONFIG feed==SOL:", c.feedId === SOL_FEED, "| strike:", c.strikePrice.toString(), "exp", c.strikeExponent, "| endTs:", c.endTs);
      if (m.authority !== pda.PDA_AUTHORITY.toBase58()) throw new Error("market authority is not the PDA");
      saveState({ marketId, marketPda, createSig: signature, seedSig, name, strike, endTs, expo: spot.expo });
    }
  }

  if (phase === "all" || phase === "resolve") {
    const s = loadState();
    if (!s.marketId) throw new Error("no market created yet — run create first");
    const now = Math.floor(Date.now() / 1000);
    if (now < s.endTs) {
      const wait = (s.endTs - now + 5) * 1000;
      console.log(`waiting ${Math.ceil(wait / 1000)}s for expiry (endTs ${s.endTs})…`);
      await sleep(wait);
    }
    const guess = await readPushPrice(conn);
    console.log("push price at expiry:", guess.price, "raw", guess.rawPrice, "publishTime", guess.publishTime);
    // VAA path first (via the PR preview, which holds PYTH_API_KEY). The
    // preview is behind Vercel Deployment Protection, so this is expected
    // to fail from this machine — the keeper's own design then falls back
    // to an existing in-window on-chain PriceUpdateV2 (push). Both paths
    // call the same resolve_via_pda instruction; only the price-update
    // account's origin differs.
    let vaa = null;
    let livePublishTime = null;
    try {
      const v = await fetchVaaFromPreview(s.endTs, guess.rawPrice, s.expo);
      vaa = v.vaa; livePublishTime = v.livePublishTime;
      console.log("preview verify (guess) verdict:", v.verdict, "| live publishTime:", livePublishTime, "| vaa len:", vaa.length);
    } catch (e) {
      console.log("VAA via preview unavailable:", e.message, "— falling back to on-chain push update");
    }
    let signatures;
    let priceUpdateAccount;
    let resolution;
    let proofPyth;
    if (vaa && pda.isInResolveWindow(livePublishTime, s.endTs)) {
      const r = await pda.resolvePdaMarketWithVaa({
        conn, caller: kp, program, pythReceiver,
        marketId: s.marketId, feedIdHex: SOL_FEED, vaaBase64: vaa,
      });
      signatures = r.signatures; priceUpdateAccount = r.priceUpdateAccount; resolution = "pda-vaa";
      console.log("RESOLVE_SIGS", JSON.stringify(signatures));
    } else {
      if (vaa) console.log("live VAA publish_time outside PDA window — using push fallback");
      // Stable sponsored push account first (never closed); ephemeral
      // freshest accounts can close mid-flight (6015) — retry.
      // Poll: the push oracle posts ~every minute, so the first
      // in-window update can appear up to ~60s after endTs. Poll every
      // 10s until the window's end (endTs+115s), never past it.
      let done = false;
      const pollDeadline = s.endTs + 115;
      for (let attempt = 1; attempt <= 3 && !done; attempt++) {
        let best = null;
        while (!best && Math.floor(Date.now() / 1000) < pollDeadline) {
          best = await pda.pickPushCandidate(conn, SOL_FEED, "7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE", s.endTs);
          if (!best) { console.log("no in-window update yet — polling…"); await new Promise((r) => setTimeout(r, 10000)); }
        }
        console.log(`push candidate attempt ${attempt}:`, JSON.stringify(best));
        if (!best) throw new Error(`no in-window on-chain price update (window [${s.endTs}, ${s.endTs + 120}]) — aborting honestly`);
        try {
          const r = await pda.resolvePdaMarketWithPushAccount({
            conn, caller: kp, program, marketId: s.marketId, priceUpdatePubkey: best.key,
          });
          signatures = [r.signature]; priceUpdateAccount = best.key; resolution = "pda-push";
          console.log("RESOLVE_SIG", r.signature);
          done = true;
        } catch (e) {
          if (/6015|WrongPriceUpdateOwner/.test(e.message) && attempt < 3) {
            console.log(`candidate ${best.key} closed mid-flight (6015) — retrying`);
            continue;
          }
          throw e;
        }
      }
    }
    console.log("PRICE_UPDATE_ACCOUNT", priceUpdateAccount);
    // Verify on-chain state + read the consumed price update.
    const mInfo = await conn.getAccountInfo(new PublicKey(s.marketPda));
    const m = pda.decodeMarketAccount(mInfo.data);
    const puInfo = await conn.getAccountInfo(new PublicKey(priceUpdateAccount));
    const pu = pda.decodePriceUpdateV2(puInfo.data);
    console.log("MARKET resolved:", m.resolved, "| winning_side (1=Yes,2=No):", m.winningSide);
    console.log("PRICE_UPDATE feed==SOL:", pu.feedId === SOL_FEED, "| price:", pu.price.toString(), "expo", pu.expo, "| publishTime:", pu.publishTime.toString(), "| conf:", pu.conf.toString());
    if (m.resolved !== 1) throw new Error("market not resolved on-chain");
    const side = m.winningSide === 1 ? "yes" : "no";
    const price = Number(pu.price) * Math.pow(10, pu.expo);
    const proof = {
      marketId: s.marketId,
      marketPda: s.marketPda,
      authority: pda.PDA_AUTHORITY.toBase58(),
      resolution,
      name: s.name,
      asset: "SOL",
      strike: s.strike,
      endTs: s.endTs,
      side,
      pyth: {
        source: resolution === "pda-vaa" ? "hermes" : "onchain-push",
        asset: "SOL",
        feedId: SOL_FEED,
        publishTime: Number(pu.publishTime),
        price,
        rawPrice: pu.price.toString(),
        expo: pu.expo,
        conf: Number(pu.conf) * Math.pow(10, pu.expo),
        ...(resolution === "pda-vaa"
          ? { vaa, vaaEncoding: "base64", hermesUrl: `https://hermes.pyth.network/v2/updates/price/${s.endTs}?ids[]=${SOL_FEED}&encoding=base64` }
          : {}),
        account: priceUpdateAccount,
      },
      resolveSignature: signatures[signatures.length - 1],
      resolveSignatures: signatures,
      resolvedAt: new Date().toISOString(),
      verify:
        resolution === "pda-vaa"
          ? `Verify: GET https://hermes.pyth.network/v2/updates/price/${s.endTs}?ids[]=${SOL_FEED}&encoding=base64 — the returned price at publish_time ${Number(pu.publishTime)} must match pyth.price, and the VAA must match pyth.vaa. On-chain: read PriceUpdateV2 account ${priceUpdateAccount} via devnet RPC getAccountInfo — owner must be the Pyth receiver rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ.`
          : `Verify (on-chain push): read account ${priceUpdateAccount} via devnet RPC getAccountInfo — it must be a PriceUpdateV2 owned by the Pyth receiver rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ, holding feed ${SOL_FEED} with publish_time ${Number(pu.publishTime)} and price ${pu.price.toString()} * 10^${pu.expo}. No VAA exists for this proof (resolved from the sponsored push feed, not Hermes).`,
    };
    fs.mkdirSync(PROOFS_DIR, { recursive: true });
    fs.writeFileSync(path.join(PROOFS_DIR, `${s.marketId}.json`), JSON.stringify(proof, null, 2));
    console.log("PROOF_WRITTEN", path.join(PROOFS_DIR, `${s.marketId}.json`));
    saveState({ resolveSigs: signatures, priceUpdateAccount, side, proofPrice: price, proofPublishTime: Number(pu.publishTime), proofRawPrice: pu.price.toString() });
  }

  if (phase === "all" || phase === "verify") {
    const s = loadState();
    if (!s.proofRawPrice) throw new Error("no proof yet — run resolve first");
    const proof = JSON.parse(fs.readFileSync(path.join(PROOFS_DIR, `${s.marketId}.json`), "utf8"));
    const params = new URLSearchParams({
      feedId: SOL_FEED,
      publishTime: String(s.proofPublishTime),
      rawPrice: s.proofRawPrice,
      expo: String(s.expo),
    });
    if (proof.pyth.vaa) params.set("vaa", proof.pyth.vaa);
    // The PR preview is behind Vercel Deployment Protection (302 for
    // unauthenticated calls). Try it first; fall back to production, which
    // is reachable but runs the pre-R4 code (it verifies price+publishTime
    // correctly for push proofs, but can never return a live VAA, so a
    // VAA proof verifies as MISMATCH there — FULL MATCH via the fixed
    // endpoint needs the preview bypass or a post-merge production).
    const bases = [PREVIEW, "https://strikepulse.vercel.app"];
    let res = null;
    let body = null;
    let usedBase = null;
    for (const base of bases) {
      try {
        const r = await fetch(`${base}/api/proof/${s.marketId}/verify?${params.toString()}`);
        const b = await r.json();
        if (b.verdict) { res = r; body = b; usedBase = base; break; }
        console.log(`verify via ${base}: no verdict (status ${r.status}) — trying next`);
      } catch (e) { console.log(`verify via ${base} failed: ${e.message} — trying next`); }
    }
    if (!body) throw new Error("no verify endpoint reachable (preview protected, production unreachable?)");
    console.log("VERIFY_VIA", usedBase);
    console.log("VERIFY_STATUS", res.status);
    console.log("VERIFY_VERDICT", body.verdict);
    console.log("VERIFY_FIELDS", JSON.stringify(body.fields, null, 2));
    const expected = proof.resolution === "pda-vaa" ? "match" : "partial";
    if (body.verdict !== expected) throw new Error(`expected ${expected.toUpperCase()}, got ${body.verdict}`);
    console.log(`${expected.toUpperCase()} CONFIRMED for market`, s.marketId);
    saveState({ verified: body.verdict });
  }
}
main().catch((e) => { console.error("FATAL", e); process.exit(1); });
