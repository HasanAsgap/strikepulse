#!/usr/bin/env node
/**
 * StrikePulse resolver worker — rolling markets + Pyth auto-resolution.
 *
 * CommonJS on purpose: @anchor-lang/core is CJS; the SDK's ESM build fails
 * under raw Node (named `BN` import). Run with `node worker/resolver.cjs`.
 *
 * What it does (one run):
 *  1. ROLL — for each asset (SOL/BTC/ETH) x duration (15m/1h/24h), create a
 *     market if no live StrikePulse market exists for that pair. Strike =
 *     live Pyth spot, rounded clean. Seed = 20 mUSDC.
 *  2. RESOLVE — for each expired, unresolved StrikePulse market: fetch the
 *     official Pyth price at endTs (price + VAA), derive the side, write the
 *     public audit proof to proofs/<marketId>.json, call resolveMarket.
 *  3. REGISTRY — update proofs/registry.json (market list for the UI).
 *
 * Env:
 *   SOLANA_RPC_URL (default https://api.devnet.solana.com)
 *   BUILDER_KEYPAIR_JSON — JSON array of secret-key bytes (GitHub Secret)
 *   SIGNER_KEYPAIR_PATH — local JSON keypair file (dev)
 *   PYTH_HERMES_URL (default https://hermes.pyth.network)
 *   PYTH_API_KEY — Pyth API key (free at https://app.pyth.com/signup).
 *     Since the Pyth Core upgrade (26 Aug 2026) Hermes needs a Bearer key on
 *     every request. Without it the worker falls back to the key-free
 *     on-chain sponsored push feed (see lib/pyth.ts for the full story).
 *   STRIKEPULSE_DRY_RUN=1 — print what would happen, send nothing.
 *
 * The builder keypair is DEVNET ONLY and must never be committed.
 */
const fs = require("fs");
const path = require("path");
const { Connection, Keypair, PublicKey } = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { PmAmmClient } = require("@pm-amm/sdk");
const { evaluateResolveGuard, formatDecisionLog } = require("./resolver-lib.cjs");
const { evaluateRollGuard, formatRollGuardLog } = require("./roll-guard.cjs");
const {
  PDA_AUTHORITY,
  isPdaAuthority,
  freshMarketId,
  createPdaMarket,
  depositLiquidityHttp,
  loadPdaProgram,
  loadPythReceiver,
  extractVaaFromHermes,
  pickPushCandidate,
  isInResolveWindow,
  resolvePdaMarketWithVaa,
  resolvePdaMarketWithPushAccount,
} = require("./pda.cjs");

const RPC = process.env.SOLANA_RPC_URL || "https://api.devnet.solana.com";
const HERMES = process.env.PYTH_HERMES_URL || "https://hermes.pyth.network";
const PYTH_API_KEY = process.env.PYTH_API_KEY || "";
const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const PYTH_RECEIVER_PROGRAM = new PublicKey("rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ");
const PYTH_PUSH_PROGRAM = new PublicKey("pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT");
const PRICE_UPDATE_V2_DISCRIMINATOR = "22f123639d7ef4cd";
const DRY_RUN = process.env.STRIKEPULSE_DRY_RUN === "1";

const ASSETS = ["SOL", "BTC", "ETH"];
// Burn control (8 Dec 2026): 15m dropped — it rolls 4x/hour per asset and
// its rent (0.02 SOL/market) was the largest recurring drain after the
// PDA-duplicate bug below. 1h is SOL-only (see roll loop); 24h stays
// for all assets via PDA (3/day, 0.05 SOL each).
const DURATIONS = [3600, 86400];
const SEED_USDC = 0.1; // EMERGENCY 9 Des 17:50 WIB: faucet pm-amm DOWN, mUSDC 7.48 — seed kecil agar demo tetap live sampai faucet kembali; kembalikan ke 20 bila mUSDC >= 100
const STRIKE_STEP = { SOL: 1, BTC: 100, ETH: 10 };
const FEEDS = {
  SOL: "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d",
  BTC: "e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43",
  ETH: "ff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace",
  // JUP/USD — verified from the Hermes price_feeds list 4 Dec 2026
  // (symbol Crypto.JUP/USD). Configured; no JUP market exists yet.
  JUP: "0a0408d619e9380abad35060f9192039ed5042fa6f82301d0e48bb52be830996",
};

// Sponsored push-feed accounts, shard 0 — PDA([shard:u16 LE, feedId], push program).
// Verified live on devnet 3 Dec 2026 (SOL age 17 s, BTC 101 s).
const FEED_ACCOUNTS = {
  SOL: "7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE",
  BTC: "4cSM2e6rvbGQUFiJbqytoVMi5GgghSMr8LwVrT9VPSPo",
  ETH: "42amVS4KgzR9rA28tkVYqVXjq9Qa8dcZQMbH5EYFX6XC",
  // JUP account is DERIVED from the feed ID (same PDA formula, bump 252) —
  // not yet read live on-chain. The resolver fails loudly if it is absent.
  JUP: "7dbob1psH1iZBS7qPsm3Kwbf5DzSXK8Jyg31CTgTnxH5",
};

function derivePriceFeedAccount(feedId, shard = 0) {
  const shardBuf = Buffer.alloc(2);
  shardBuf.writeUInt16LE(shard);
  const [pda] = PublicKey.findProgramAddressSync(
    [shardBuf, Buffer.from(feedId, "hex")],
    PYTH_PUSH_PROGRAM,
  );
  return pda;
}

function decodePriceUpdateV2(data) {
  const buf = Buffer.from(data);
  if (buf.length < 101) throw new Error(`PriceUpdateV2 too short: ${buf.length} bytes`);
  if (buf.subarray(0, 8).toString("hex") !== PRICE_UPDATE_V2_DISCRIMINATOR) {
    throw new Error("not a PriceUpdateV2 account");
  }
  if (buf[40] !== 1) throw new Error("price update is only partly verified");
  return {
    feedId: buf.subarray(41, 73).toString("hex"),
    price: buf.readBigInt64LE(73),
    conf: buf.readBigUInt64LE(81),
    expo: buf.readInt32LE(89),
    publishTime: buf.readBigInt64LE(93),
  };
}

/**
 * Key-free spot price: read the sponsored push account straight off-chain.
 * No Pyth credential needed — an ordinary RPC account lookup.
 */
async function readOnChainPrice(conn, asset) {
  const feedId = FEEDS[asset];
  const account = new PublicKey(FEED_ACCOUNTS[asset] ?? derivePriceFeedAccount(feedId).toBase58());
  const info = await conn.getAccountInfo(account);
  if (!info) throw new Error(`no Pyth price feed account at ${account.toBase58()}`);
  if (!info.owner.equals(PYTH_RECEIVER_PROGRAM)) {
    throw new Error(`${account.toBase58()} is not owned by the Pyth receiver program`);
  }
  const d = decodePriceUpdateV2(info.data);
  if (d.feedId !== feedId) throw new Error(`${account.toBase58()} holds a different feed`);
  const slot = await conn.getSlot("confirmed");
  const raw = Number(d.price);
  return {
    source: "onchain-push",
    asset,
    feedId,
    publishTime: Number(d.publishTime),
    price: raw * Math.pow(10, d.expo),
    rawPrice: d.price.toString(),
    expo: d.expo,
    conf: Number(d.conf) * Math.pow(10, d.expo),
    account: account.toBase58(),
    slot,
  };
}

async function fetchPriceAtHermes(asset, publishTime) {
  if (!PYTH_API_KEY) {
    throw new Error("PYTH_API_KEY is not set (free at https://app.pyth.com/signup)");
  }
  // &encoding=base64 is REQUIRED: Hermes v2 carries the VAA only in
  // binary.data[0] (parsed[0] has no vaa field — the old code read it
  // there, so no proof ever recorded a VAA). The receiver SDK posts
  // base64 VAAs, so base64 is the encoding on both sides.
  const path = `/v2/updates/price/${publishTime}?ids[]=${FEEDS[asset]}&encoding=base64`;
  const res = await fetch(`${HERMES}${path}`, {
    headers: { Authorization: `Bearer ${PYTH_API_KEY}` },
  });
  if (!res.ok) throw new Error(`hermes ${res.status}: ${await res.text()}`);
  const body = await res.json();
  const u = body.parsed?.[0];
  if (!u) throw new Error(`no Pyth update for ${asset} at ${publishTime}`);
  const raw = Number(u.price.price);
  const expo = u.price.expo;
  return {
    source: "hermes",
    asset,
    feedId: FEEDS[asset],
    publishTime: u.price.publish_time,
    price: raw * Math.pow(10, expo),
    rawPrice: u.price.price,
    expo,
    conf: Number(u.price.conf) * Math.pow(10, expo),
    // VAA lives in binary.data[0], never in parsed[0].vaa.
    vaa: extractVaaFromHermes(body),
    vaaEncoding: "base64",
    hermesUrl: `${HERMES}${path}`,
  };
}

/**
 * Price proof for `asset` at `publishTime` (a market's endTs).
 * Hermes (exact + VAA) when PYTH_API_KEY is set, else the on-chain sponsored
 * push feed (latest published price, actual publishTime recorded in proof).
 */
async function fetchPriceAt(conn, asset, publishTime) {
  if (PYTH_API_KEY) {
    try {
      return await fetchPriceAtHermes(asset, publishTime);
    } catch (e) {
      console.log(`Hermes failed (${e.message}) — falling back to on-chain push feed`);
    }
  }
  return readOnChainPrice(conn, asset);
}

async function fetchSpotPrice(conn, asset) {
  return (await readOnChainPrice(conn, asset)).price;
}

function verifyInstructions(proof) {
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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Rate-limit errors happen BEFORE a transaction is sent (blockhash fetch),
// so retrying them cannot double-send. Only 429 / blockhash-fetch failures
// are retried; every other error (incl. insufficient lamports) fails fast.
const RATE_LIMIT_RE = /429|too many requests|failed to get recent blockhash|blockhash not found/i;
async function withRateLimitRetry(fn, label, attempts = 3) {
  for (let i = 1; i <= attempts; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i < attempts && RATE_LIMIT_RE.test(e.message)) {
        const wait = 15000 * i;
        console.log(`${label}: rate-limited (attempt ${i}/${attempts}) — retrying in ${wait / 1000}s`);
        await sleep(wait);
        continue;
      }
      throw e;
    }
  }
}

function decodeName(name) {
  if (typeof name === "string") return name;
  return Buffer.from(name.filter((b) => b !== 0)).toString("utf8");
}

function parseMarketName(name) {
  const m = /^([A-Z]{3,4}) > ([0-9.]+) @ (\S+)$/.exec(name);
  if (!m || !ASSETS.includes(m[1])) return null;
  return { asset: m[1], strike: Number(m[2]), expiryIso: m[3] };
}

function roundStrike(asset, spot) {
  const step = STRIKE_STEP[asset];
  return Math.round(spot / step) * step;
}

function marketName(asset, strike, endTs) {
  const iso = new Date(endTs * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
  return `${asset} > ${strike.toFixed(2)} @ ${iso}`;
}

function loadKeypair() {
  if (process.env.BUILDER_KEYPAIR_JSON) {
    return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(process.env.BUILDER_KEYPAIR_JSON)));
  }
  const p = process.env.SIGNER_KEYPAIR_PATH;
  if (p) {
    return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(p, "utf8"))));
  }
  throw new Error("no builder keypair: set BUILDER_KEYPAIR_JSON or SIGNER_KEYPAIR_PATH");
}

async function ensureFunds(conn, pubkey) {
  const sol = await conn.getBalance(pubkey);
  const ata = (await import("@solana/spl-token")).getAssociatedTokenAddressSync(USDC_MINT, pubkey);
  let usdc = 0;
  try {
    usdc = Number((await conn.getTokenAccountBalance(ata)).value.uiAmount ?? 0);
  } catch {
    usdc = 0;
  }
  console.log(`builder ${pubkey.toBase58()} — ${(sol / 1e9).toFixed(3)} SOL · ${usdc} mUSDC`);
  if (DRY_RUN) {
    console.log("dry-run: skipping faucet/airdrop (no funds needed)");
    return;
  }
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
      if (res.ok) {
        await conn.confirmTransaction(body.signature, "confirmed");
        console.log(`faucet ok: +${body.amount} mUSDC${body.sol ? ` +${body.sol} SOL` : ""}`);
      } else {
        console.log(`faucet ${res.status}: ${body.error} (continuing with current balance)`);
      }
    } catch (e) {
      // A faucet failure must never crash the resolver: resolution can still
      // run (it needs no mUSDC), and market creation retries next run.
      console.log(`faucet unreachable (${e.message}) — continuing with current balance`);
    }
  }
  if (sol < 0.05 * 1e9) {
    console.log("low SOL — requesting devnet airdrop…");
    try {
      const sig = await conn.requestAirdrop(pubkey, 1 * 1e9);
      await conn.confirmTransaction(sig, "confirmed");
      console.log("airdrop ok: +1 SOL");
    } catch (e) {
      console.log(`airdrop refused (${String(e.message).split("\n")[0]}) — markets may fail on fees`);
    }
  }
}

async function main() {
  const kp = loadKeypair();
  const conn = new Connection(RPC, "confirmed");
  const provider = new AnchorProvider(conn, new Wallet(kp), { commitment: "confirmed" });
  const client = PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT);
  const builder = kp.publicKey.toBase58();
  const now = Math.floor(Date.now() / 1000);
  console.log(`StrikePulse resolver — builder ${builder} dryRun=${DRY_RUN} rpc=${RPC} hermes=${PYTH_API_KEY ? "api-key" : "unset (on-chain push fallback)"}`);

  await ensureFunds(conn, kp.publicKey);

  // ROLL GUARD (8 Dec 2026 drain: 14.35 -> 0.0065 SOL in ~7h): no market
  // creation while the builder is below the 1 SOL reserve. Resolves below
  // still run — they cost fee only and keep live markets settling.
  const rollGuard = evaluateRollGuard(await conn.getBalance(kp.publicKey));
  console.log(formatRollGuardLog(rollGuard));
  const canRoll = rollGuard.ok;

  const all = await withRateLimitRetry(() => client.fetchAllMarkets(443), "fetchAllMarkets");
  // Dual authority: builder-authority markets (legacy, incl. the 3 live
  // ones expiring 7 Dec 19:52 WIB — NEVER moved to the PDA) AND
  // PDA-authority markets (new 24h markets). Anything else is not ours.
  const ours = all.filter(({ account }) => {
    if (!parseMarketName(decodeName(account.name))) return false;
    const auth = account.authority.toBase58();
    return auth === builder || isPdaAuthority(auth);
  });

  // Lazily loaded PDA clients (only when a PDA create/resolve is needed).
  let pdaProgram = null;
  let pythReceiver = null;
  function getPdaProgram() {
    if (!pdaProgram) pdaProgram = loadPdaProgram(conn, kp);
    return pdaProgram;
  }
  function getPythReceiver() {
    if (!pythReceiver) pythReceiver = loadPythReceiver(conn, kp);
    return pythReceiver;
  }

  // ---- ROLL ----
  const created = [];
  for (const asset of ASSETS) {
    let spotInfo;
    try {
      // Need the feed exponent too: the PDA program stores strike_price +
      // strike_exponent on-chain, scaled from the live feed exponent.
      spotInfo = await readOnChainPrice(conn, asset);
    } catch (e) {
      console.log(`skip ${asset}: spot fetch failed (${e.message})`);
      continue;
    }
    const spot = spotInfo.price;
    const strike = roundStrike(asset, spot);
    for (const duration of DURATIONS) {
      // Burn control (8 Dec 2026): 1h rolls SOL only. BTC/ETH 1h dropped
      // so the 5 SOL top-up lasts to judging (15 Dec). 24h stays for all.
      if (duration === 3600 && asset !== "SOL") continue;
      // Tolerance, not exact `=== duration`: PDA 24h markets land with
      // endTs-startTs 1-27s SHORT of 86400 (startTs is set on-chain when
      // the tx lands, after endTs=now+86400 was computed), so the exact
      // check never matched them and every run created 3 duplicate 24h
      // markets at 0.05 SOL each (~1.8 SOL/hour; 281 live duplicates by
      // 8 Dec 15:20 WIB). +/-300s matches real markets without confusing
      // the 900/3600/86400 buckets (gaps are far larger than 300s).
      // Roll guard (worker/roll-guard.cjs) adds a low-balance HOLD on top:
      // no creates while the builder is below the 1 SOL reserve.
      const live = ours.some(
        ({ account }) =>
          !account.resolved &&
          account.endTs.toNumber() > now &&
          decodeName(account.name).startsWith(`${asset} > `) &&
          Math.abs(account.endTs.toNumber() - account.startTs.toNumber() - duration) <= 300,
      );
      if (live) continue;
      const end = now + duration;
      const name = marketName(asset, strike, end);
      if (!canRoll) {
        console.log(`roll guard HOLD ${name}: ${rollGuard.reason} (no createMarket call)`);
        continue;
      }
      if (DRY_RUN) {
        console.log(`[dry-run] would create ${name}`);
        continue;
      }
      // PDA AUTHORITY for 24h markets only. Each PDA create transfers
      // 0.05 SOL into the authority PDA (program design, sunk per market),
      // so the high-churn 15m/1h slots stay on the legacy builder path:
      // 24h = 3 markets/day = 0.15 SOL/day (sustainable); 15m/1h on PDA
      // would be ~360/day = ~18 SOL/day and drain the builder in a day.
      const usePda = duration === 86400;
      try {
        if (usePda) {
          const marketId = await freshMarketId(conn);
          const { marketPda, signature } = await withRateLimitRetry(
            () =>
              createPdaMarket({
                conn,
                payer: kp,
                program: getPdaProgram(),
                marketId,
                endTs: end,
                name,
                initialPriceBps: 5000,
                feedIdHex: FEEDS[asset],
                strike,
                strikeExponent: spotInfo.expo,
              }),
            `createPdaMarket ${name}`,
          );
          const seedSig = await withRateLimitRetry(
            () => depositLiquidityHttp({ conn, client, marketPda, amountUsdc: SEED_USDC }),
            `depositLiquidity #${marketId}`,
          );
          console.log(`created PDA #${marketId} ${name} (${signature.slice(0, 12)}…; seed ${seedSig.slice(0, 12)}…)`);
          created.push({ marketId, marketPda, signature, name, asset, strike, duration, endTs: end, authority: "pda" });
        } else {
          const { marketId, marketPda, signature } = await withRateLimitRetry(
            () =>
              client.send.createMarket({
                name,
                durationSecs: duration,
                initialPriceBps: 5000,
                depositUsdc: SEED_USDC,
              }),
            `createMarket ${name}`,
          );
          console.log(`created #${marketId} ${name} (${signature.slice(0, 12)}…)`);
          created.push({ marketId, marketPda, signature, name, asset, strike, duration, endTs: end, authority: "legacy" });
        }
        await sleep(1500); // be gentle with the public RPC
      } catch (e) {
        console.log(`create failed ${name}: ${e.message}`);
      }
    }
  }

  // ---- RESOLVE ----
  const proofsDir = path.join(__dirname, "..", "proofs");
  fs.mkdirSync(proofsDir, { recursive: true });
  const registryPath = path.join(proofsDir, "registry.json");
  let registry = { updatedAt: new Date().toISOString(), markets: [] };
  try {
    registry = JSON.parse(fs.readFileSync(registryPath, "utf8"));
  } catch {
    // first run
  }
  const resolved = [];
  for (const { publicKey, account } of ours) {
    if (account.resolved || account.endTs.toNumber() > now) continue;
    const marketId = account.marketId.toNumber();
    const name = decodeName(account.name);
    const parsed = parseMarketName(name);
    if (!parsed) continue;
    const authority = account.authority.toBase58();
    const isPda = isPdaAuthority(authority);
    try {
      const endTs = account.endTs.toNumber();
      const proof = await fetchPriceAt(conn, parsed.asset, endTs);
      // GUARD: never resolve on a stale or low-confidence price. A skipped
      // market can be retried next run; a wrongly resolved one cannot be undone.
      const decision = evaluateResolveGuard(proof, endTs);
      console.log(formatDecisionLog(marketId, decision));
      if (!decision.ok) {
        console.log(`skip #${marketId} ${name}: ${decision.reason} (no resolveMarket call)`);
        continue;
      }
      const side = proof.price > parsed.strike ? "yes" : "no";
      let signature = "dry-run";
      let resolution = isPda ? "pda-vaa" : "legacy";
      let resolveSignatures = undefined;
      if (!DRY_RUN) {
        if (!isPda) {
          // Legacy builder-authority market: unchanged path.
          signature = await withRateLimitRetry(
            () => client.send.resolveMarket(publicKey, side),
            `resolveMarket #${marketId}`,
          );
        } else if (proof.source === "hermes" && proof.vaa) {
          // PDA market, VAA path: post our own VAA and consume it with
          // resolve_via_pda in the same batch. The PriceUpdateV2 account
          // is kept as a permanent on-chain audit record.
          if (!isInResolveWindow(proof.publishTime, endTs)) {
            console.log(`skip PDA #${marketId} ${name}: hermes publish_time ${proof.publishTime} outside PDA window [${endTs}, ${endTs + 120}] (no resolve call)`);
            continue;
          }
          const { signatures, priceUpdateAccount } = await withRateLimitRetry(
            () =>
              resolvePdaMarketWithVaa({
                conn,
                caller: kp,
                program: getPdaProgram(),
                pythReceiver: getPythReceiver(),
                marketId,
                feedIdHex: proof.feedId,
                vaaBase64: proof.vaa,
              }),
            `resolvePdaMarketWithVaa #${marketId}`,
          );
          proof.account = priceUpdateAccount;
          signature = signatures[signatures.length - 1];
          resolveSignatures = signatures;
        } else {
          // PDA market, push fallback: consume an existing in-window
          // PriceUpdateV2. The stable sponsored push account is tried
          // first (updated in place, never closed); the freshest
          // ephemeral accounts are often closed by their poster within
          // seconds, which surfaces as WrongPriceUpdateOwner (6015) —
          // retry with the next candidate instead of failing. Skip
          // honestly when no in-window update exists.
          let pushSig = null;
          let pushCandidate = null;
          for (let attempt = 1; attempt <= 3 && !pushSig; attempt++) {
            const best = await pickPushCandidate(conn, FEEDS[parsed.asset], FEED_ACCOUNTS[parsed.asset], endTs);
            if (!best) break;
            const pushProof = {
              source: "onchain-push",
              asset: parsed.asset,
              feedId: FEEDS[parsed.asset],
              publishTime: best.publishTime,
              price: Number(best.price) * Math.pow(10, best.exponent),
              rawPrice: best.price,
              expo: best.exponent,
              conf: Number(best.conf) * Math.pow(10, best.exponent),
              account: best.key,
              slot: await conn.getSlot("confirmed"),
            };
            const pushDecision = evaluateResolveGuard(pushProof, endTs);
            console.log(formatDecisionLog(marketId, pushDecision));
            if (!pushDecision.ok) {
              console.log(`skip PDA #${marketId} ${name}: ${pushDecision.reason} (no resolve call)`);
              break;
            }
            try {
              const { signature: s } = await withRateLimitRetry(
                () =>
                  resolvePdaMarketWithPushAccount({
                    conn,
                    caller: kp,
                    program: getPdaProgram(),
                    marketId,
                    priceUpdatePubkey: best.key,
                  }),
                `resolvePdaMarketWithPushAccount #${marketId}`,
              );
              pushSig = s;
              pushCandidate = pushProof;
            } catch (e) {
              // 6015 WrongPriceUpdateOwner = the account was closed
              // between pick and send; retry with the next candidate.
              if (/6015|WrongPriceUpdateOwner/.test(e.message) && attempt < 3) {
                console.log(`push candidate ${best.key} closed mid-flight (6015) — retrying with the next candidate`);
                continue;
              }
              throw e;
            }
          }
          if (!pushSig) {
            console.log(`skip PDA #${marketId} ${name}: no in-window on-chain price update (window [${endTs}, ${endTs + 120}]) (no resolve call)`);
            continue;
          }
          signature = pushSig;
          resolution = "pda-push";
          // The proof must record the price that actually resolved it.
          proof.source = pushCandidate.source;
          proof.publishTime = pushCandidate.publishTime;
          proof.price = pushCandidate.price;
          proof.rawPrice = pushCandidate.rawPrice;
          proof.expo = pushCandidate.expo;
          proof.conf = pushCandidate.conf;
          proof.account = pushCandidate.account;
          proof.slot = pushCandidate.slot;
          delete proof.vaa;
          delete proof.vaaEncoding;
          delete proof.hermesUrl;
        }
      }
      const doc = {
        marketId,
        marketPda: publicKey.toBase58(),
        authority,
        resolution,
        name,
        asset: parsed.asset,
        strike: parsed.strike,
        endTs,
        side,
        pyth: proof,
        resolveSignature: signature,
        ...(resolveSignatures ? { resolveSignatures } : {}),
        resolvedAt: new Date().toISOString(),
        verify: verifyInstructions(proof),
      };
      fs.writeFileSync(path.join(proofsDir, `${marketId}.json`), JSON.stringify(doc, null, 2));
      console.log(`resolved #${marketId} ${name} -> ${side.toUpperCase()} @ ${proof.price} (${signature.slice(0, 12)}…)`);
      resolved.push(doc);
      await sleep(1500);
    } catch (e) {
      console.log(`resolve failed #${marketId} ${name}: ${e.message}`);
    }
  }

  // ---- REGISTRY ----
  const fresh = await withRateLimitRetry(() => client.fetchAllMarkets(443), "fetchAllMarkets (registry)");
  const rows = fresh
    .filter(({ account }) => {
      if (!parseMarketName(decodeName(account.name))) return false;
      const auth = account.authority.toBase58();
      return auth === builder || isPdaAuthority(auth);
    })
    .map(({ publicKey, account }) => ({
      marketId: account.marketId.toNumber(),
      marketPda: publicKey.toBase58(),
      authority: account.authority.toBase58(),
      name: decodeName(account.name),
      startTs: account.startTs.toNumber(),
      endTs: account.endTs.toNumber(),
      resolved: account.resolved,
      winningSide: account.winningSide,
    }))
    .sort((a, b) => b.endTs - a.endTs);
  registry = { updatedAt: new Date().toISOString(), markets: rows };
  fs.writeFileSync(registryPath, JSON.stringify(registry, null, 2));
  console.log(`done: created ${created.length}, resolved ${resolved.length}, registry ${rows.length} markets`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
