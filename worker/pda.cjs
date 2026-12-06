/**
 * PDA authority integration for StrikePulse (fix ronde 4).
 *
 * The strikepulse_pda program (AnZbjPsfLPwvpecNyPq38PanDQ2VUBxpdxA4XPMZG4Wh)
 * owns an authority PDA (Dra4HNucn8ZzpTWM3M4Exanrqd9m5kVayjUkFJLEh8Hm) that
 * is the authority of every market created through it. Resolution is
 * permissionless: anyone calls `resolve_via_pda` with an on-chain Pyth
 * PriceUpdateV2 whose publish_time is inside [end_ts, end_ts+120s]; the
 * program checks the price against the strike stored in its MarketConfig
 * and CPIs into pm-AMM `resolve_market` as the PDA signer.
 *
 * Devnet proof (spike, 7 Dec 2026): market 900001 resolved via PDA,
 * tx 2asuP26LqN82dnu8wUExqEUyH4b12kJaGzarPtxH6WKByPs8eesL1cb6cVo7QE9if5cBqtLVKBx3oidbGXNQ713D.
 * See hidden_files/SPIKE-PDA-DEVNET-20261206.md.
 *
 * Safety boundary (hard rule): ONLY markets created through this program
 * ever carry the PDA authority. Builder-authority markets (the 3 live ones
 * expiring 7 Dec 19:52 WIB and all 100 already resolved) are NEVER moved
 * to the PDA — pm-AMM has no transfer_authority, and the legacy keeper
 * path keeps resolving them. `isPdaAuthority()` is the single check.
 *
 * VAA posting: the keeper posts its own VAA (Hermes + PYTH_API_KEY) via
 * the @pythnetwork/pyth-solana-receiver SDK (PythTransactionBuilder) and
 * consumes it in the same transaction batch with `resolve_via_pda`.
 * `closeUpdateAccounts: false` keeps the PriceUpdateV2 account as a
 * permanent on-chain audit record. Fallback when Hermes is unavailable:
 * consume an existing in-window PriceUpdateV2 posted by the sponsored
 * push feed (freshestPriceUpdate, same lookup the spike used).
 *
 * Anchor `.rpc()` is NOT used: wss to api.devnet.solana.com is broken via
 * this VM's proxy, so every send goes through sendAndConfirm (raw send +
 * HTTP getSignatureStatuses polling), the same pattern the spike proved.
 */

const fs = require("fs");
const path = require("path");
const anchor = require("@coral-xyz/anchor");
const {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  SYSVAR_RENT_PUBKEY,
} = require("@solana/web3.js");
const {
  PythSolanaReceiver,
} = require("@pythnetwork/pyth-solana-receiver");

const PDA_PROGRAM_ID = new PublicKey(
  "AnZbjPsfLPwvpecNyPq38PanDQ2VUBxpdxA4XPMZG4Wh",
);
const PDA_AUTHORITY = new PublicKey(
  "Dra4HNucn8ZzpTWM3M4Exanrqd9m5kVayjUkFJLEh8Hm",
);
const PDA_CONFIG = new PublicKey(
  "B55VAHEpYNojPBZ8GSiCyL4WeedffrPofzB2NS5zGynn",
);
const PM_AMM_ID = new PublicKey(
  "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y",
);
const PYTH_RECEIVER_PROGRAM = new PublicKey(
  "rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ",
);
const TOKEN_METADATA_PROGRAM = new PublicKey(
  "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s",
);
const TOKEN_PROGRAM = new PublicKey(
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
);
const PRICE_UPDATE_V2_DISCRIMINATOR = "22f123639d7ef4cd";

// The PDA program only allows these feeds (FeedNotAllowed otherwise).
const PDA_ALLOWED_FEEDS = new Set([
  "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d", // SOL/USD
  "e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43", // BTC/USD
  "ff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace", // ETH/USD
]);

// The on-chain resolve window: publish_time must be in [endTs, endTs+120s].
const PDA_RESOLVE_WINDOW_SECS = 120;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function pda(seeds, programId) {
  return PublicKey.findProgramAddressSync(seeds, programId)[0];
}

function marketIdBuffer(marketId) {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(marketId));
  return b;
}

/** All PDAs for one market id. Mirrors the IDL seeds exactly. */
function deriveMarketPdas(marketId) {
  const mid = marketIdBuffer(marketId);
  const market = pda([Buffer.from("market"), mid], PM_AMM_ID);
  return {
    authority: PDA_AUTHORITY,
    config: PDA_CONFIG,
    marketConfig: pda([Buffer.from("market-config"), mid], PDA_PROGRAM_ID),
    market,
    yesMint: pda([Buffer.from("yes_mint"), market.toBuffer()], PM_AMM_ID),
    noMint: pda([Buffer.from("no_mint"), market.toBuffer()], PM_AMM_ID),
    vault: pda([Buffer.from("vault"), market.toBuffer()], PM_AMM_ID),
    yesMetadata: pda(
      [Buffer.from("metadata"), TOKEN_METADATA_PROGRAM.toBuffer(), pda([Buffer.from("yes_mint"), market.toBuffer()], PM_AMM_ID).toBuffer()],
      TOKEN_METADATA_PROGRAM,
    ),
    noMetadata: pda(
      [Buffer.from("metadata"), TOKEN_METADATA_PROGRAM.toBuffer(), pda([Buffer.from("no_mint"), market.toBuffer()], PM_AMM_ID).toBuffer()],
      TOKEN_METADATA_PROGRAM,
    ),
  };
}

/** The single authority check: is this market PDA-owned (and therefore resolvable via the PDA program)? */
function isPdaAuthority(authorityPubkey) {
  return new PublicKey(authorityPubkey).equals(PDA_AUTHORITY);
}

/** Random 48-bit market id, the same range the pm-AMM SDK's randomU48() uses. */
function randomMarketId() {
  // 48 bits from crypto randomness; fits in a JS number (< 2^53).
  const b = require("crypto").randomBytes(6);
  return Number(BigInt("0x" + b.toString("hex")));
}

/** True when no pm-AMM market account exists yet at this id's PDA. */
async function isMarketIdFree(conn, marketId) {
  const { market } = deriveMarketPdas(marketId);
  return (await conn.getAccountInfo(market)) === null;
}

/** Generate a fresh market id that is not already taken on-chain. */
async function freshMarketId(conn, attempts = 10) {
  for (let i = 0; i < attempts; i++) {
    const id = randomMarketId();
    if (await isMarketIdFree(conn, id)) return id;
  }
  throw new Error(`no free market id after ${attempts} attempts`);
}

function priceToSide(price, strike) {
  return price > strike ? "yes" : "no";
}

function isInResolveWindow(publishTime, endTs) {
  return publishTime >= endTs && publishTime <= endTs + PDA_RESOLVE_WINDOW_SECS;
}

/**
 * Extract the base64 VAA from a Hermes v2 price-updates response.
 *
 * Hermes v2 puts the VAA in `binary.data[0]`, NOT in `parsed[0].vaa`
 * (that field does not exist — the old resolver read it and every proof
 * it wrote carried no VAA). Callers must request `&encoding=base64` so
 * the VAA is base64, the encoding the Pyth receiver SDK expects for
 * `addPostPriceUpdates`.
 */
function extractVaaFromHermes(body) {
  const vaa = body?.binary?.data?.[0];
  if (typeof vaa !== "string" || vaa.length === 0) {
    throw new Error(
      "Hermes response carries no VAA in binary.data[0] — request &encoding=base64",
    );
  }
  return vaa;
}

/**
 * Fetch the Hermes price + VAA for one asset at one publish time.
 * Returns the same shape as the resolver's Hermes proof, with `vaa` set.
 */
async function fetchVaaFromHermes({ asset, feedId, publishTime, hermesUrl, apiKey }) {
  if (!apiKey) {
    throw new Error("PYTH_API_KEY is not set (free at https://app.pyth.com/signup)");
  }
  const url =
    `${hermesUrl}/v2/updates/price/${publishTime}` +
    `?ids[]=${feedId}&encoding=base64`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${apiKey}` },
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
    feedId,
    publishTime: u.price.publish_time,
    price: raw * Math.pow(10, expo),
    rawPrice: u.price.price,
    expo,
    conf: Number(u.price.conf) * Math.pow(10, expo),
    vaa: extractVaaFromHermes(body),
    vaaEncoding: "base64",
    hermesUrl: url,
  };
}

/** Decode a PriceUpdateV2 account buffer (same layout as the resolver). */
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
 * Freshest fully-verified PriceUpdateV2s for a feed, from any poster.
 * Same getProgramAccounts lookup the spike proof used (discriminator +
 * feed memcmp filters, verification_level == Full). Returns the single
 * freshest as `best` plus the top 5 as `top` — the freshest account is
 * often an ephemeral one-off that its poster closes within seconds, so
 * callers must be ready to fall through to the next candidate.
 */
async function freshestPriceUpdate(conn, feedIdHex, limit = 5) {
  const bs58 = require("bs58");
  const disc = bs58.encode(Buffer.from([34, 241, 35, 99, 157, 126, 244, 205]));
  const feed = bs58.encode(Buffer.from(feedIdHex, "hex"));
  const accs = await conn.getProgramAccounts(PYTH_RECEIVER_PROGRAM, {
    filters: [
      { memcmp: { offset: 0, bytes: disc } },
      { memcmp: { offset: 41, bytes: feed } },
    ],
  });
  const now = Math.floor(Date.now() / 1000);
  const list = [];
  for (const a of accs) {
    const d = a.account.data;
    if (d[40] !== 1) continue; // Full only
    list.push({
      key: a.pubkey.toBase58(),
      publishTime: Number(d.readBigInt64LE(93)),
      price: d.readBigInt64LE(73).toString(),
      conf: d.readBigUInt64LE(81).toString(),
      exponent: d.readInt32LE(89),
      ageS: now - Number(d.readBigInt64LE(93)),
    });
  }
  list.sort((a, b) => b.publishTime - a.publishTime);
  return { total: accs.length, best: list[0] ?? null, top: list.slice(0, limit) };
}

/**
 * Read + validate one PriceUpdateV2 account live: must exist, be owned by
 * the Pyth receiver, be fully verified, and hold the expected feed.
 * Returns the decoded update or null (never throws for a bad account —
 * callers treat null as "try the next candidate").
 */
async function readPriceUpdateAccount(conn, pubkey, feedIdHex) {
  try {
    const info = await conn.getAccountInfo(new PublicKey(pubkey));
    if (!info) return null;
    if (!info.owner.equals(PYTH_RECEIVER_PROGRAM)) return null;
    const d = decodePriceUpdateV2(info.data);
    if (d.feedId !== feedIdHex.toLowerCase()) return null;
    return {
      key: new PublicKey(pubkey).toBase58(),
      publishTime: Number(d.publishTime),
      price: d.price.toString(),
      conf: d.conf.toString(),
      exponent: d.expo,
    };
  } catch {
    return null;
  }
}

/**
 * Pick the best in-window PriceUpdateV2 for a PDA push-fallback resolve.
 * The known stable sponsored push account (updated in place by the push
 * oracle, never closed) is tried FIRST — the freshest ephemeral accounts
 * are often closed by their poster within seconds, which surfaces on-chain
 * as WrongPriceUpdateOwner (6015). Then the freshest few, newest first.
 * Returns the candidate or null when none is in-window right now.
 */
async function pickPushCandidate(conn, feedIdHex, stableAccountPubkey, endTs) {
  const seen = new Set();
  const candidates = [];
  if (stableAccountPubkey) {
    const stable = await readPriceUpdateAccount(conn, stableAccountPubkey, feedIdHex);
    if (stable && isInResolveWindow(stable.publishTime, endTs)) {
      seen.add(stable.key);
      candidates.push(stable);
    }
  }
  const { top } = await freshestPriceUpdate(conn, feedIdHex);
  for (const c of top) {
    if (seen.has(c.key)) continue;
    seen.add(c.key);
    if (isInResolveWindow(c.publishTime, endTs)) candidates.push(c);
  }
  return candidates[0] ?? null;
}

/** Decode a pm-AMM market account: authority + end_ts + resolved + side. */
function decodeMarketAccount(data) {
  const d = Buffer.from(data);
  return {
    authority: new PublicKey(d.subarray(8, 40)).toBase58(),
    endTs: Number(d.readBigInt64LE(184)),
    resolved: d[312],
    winningSide: d[313],
    bump: d[314],
  };
}

/** Decode a MarketConfig account written by the PDA program. */
function decodeMarketConfig(data) {
  const d = Buffer.from(data);
  return {
    market: new PublicKey(d.subarray(8, 40)).toBase58(),
    marketId: Number(d.readBigUInt64LE(40)),
    feedId: d.subarray(48, 80).toString("hex"),
    strikePrice: d.readBigInt64LE(80),
    strikeExponent: d.readInt32LE(88),
    endTs: Number(d.readBigInt64LE(92)),
    bump: d[100],
  };
}

/** Anchor program instance for strikepulse_pda (IDL shipped in the repo). */
function loadPdaProgram(conn, walletKeypair) {
  const idlPath = path.join(__dirname, "..", "programs", "strikepulse-pda", "idl", "strikepulse_pda.json");
  const idl = JSON.parse(fs.readFileSync(idlPath, "utf8"));
  const wallet = new anchor.Wallet(walletKeypair);
  const provider = new anchor.AnchorProvider(conn, wallet, { commitment: "confirmed" });
  return new anchor.Program(idl, provider);
}

/** Pyth receiver client bound to the same wallet (for VAA posting). */
function loadPythReceiver(conn, walletKeypair) {
  const wallet = new anchor.Wallet(walletKeypair);
  return new PythSolanaReceiver({ connection: conn, wallet });
}

// Anchor .rpc() hangs here (wss broken via proxy); send + HTTP-confirm.
async function confirmHttp(conn, sig, timeoutMs = 90000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const res = await conn.getSignatureStatuses([sig]);
    const st = res.value[0];
    if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) {
      if (st.err) throw new Error(`tx failed on-chain: ${JSON.stringify(st.err)} sig ${sig}`);
      return st.confirmationStatus;
    }
    if (st && st.err) throw new Error(`tx failed on-chain: ${JSON.stringify(st.err)} sig ${sig}`);
    await sleep(1000);
  }
  throw new Error(`confirm timeout for sig ${sig}`);
}

async function sendMethod(conn, walletKeypair, method) {
  const tx = await method.transaction();
  tx.feePayer = walletKeypair.publicKey;
  tx.recentBlockhash = (await conn.getLatestBlockhash("confirmed")).blockhash;
  const signed = await new anchor.Wallet(walletKeypair).signTransaction(tx);
  const sig = await conn.sendRawTransaction(signed.serialize(), {
    skipPreflight: false,
    preflightCommitment: "confirmed",
  });
  await confirmHttp(conn, sig);
  return sig;
}

/**
 * Create a new market under the PDA authority (CPI to pm-AMM
 * initialize_market) and record its strike/feed/end_ts in MarketConfig.
 * `strike` is the human price (e.g. 61.00); it is scaled by 10^-expo.
 * Returns { marketId, marketPda, signature }.
 */
async function createPdaMarket({
  conn,
  payer,
  program,
  marketId,
  endTs,
  name,
  initialPriceBps = 5000,
  feedIdHex,
  strike,
  strikeExponent,
}) {
  if (!PDA_ALLOWED_FEEDS.has(feedIdHex.toLowerCase())) {
    throw new Error(`feed ${feedIdHex} is not in the PDA program allowlist (SOL/BTC/ETH only)`);
  }
  const pdas = deriveMarketPdas(marketId);
  const feedId = Array.from(Buffer.from(feedIdHex, "hex"));
  const strikeScaled = BigInt(Math.round(strike * Math.pow(10, -strikeExponent)));
  const sig = await sendMethod(
    conn,
    payer,
    program.methods
      .createMarket(
        new anchor.BN(marketId.toString()),
        new anchor.BN(endTs),
        name,
        initialPriceBps,
        feedId,
        new anchor.BN(strikeScaled.toString()),
        strikeExponent,
      )
      .accounts({
        payer: payer.publicKey,
        authority: pdas.authority,
        marketConfig: pdas.marketConfig,
        market: pdas.market,
        collateralMint: new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ"),
        yesMint: pdas.yesMint,
        noMint: pdas.noMint,
        vault: pdas.vault,
        yesMetadata: pdas.yesMetadata,
        noMetadata: pdas.noMetadata,
        tokenMetadataProgram: TOKEN_METADATA_PROGRAM,
        tokenProgram: TOKEN_PROGRAM,
        systemProgram: SystemProgram.programId,
        rent: SYSVAR_RENT_PUBKEY,
        pmAmmProgram: PM_AMM_ID,
      }),
  );
  return { marketId, marketPda: pdas.market.toBase58(), signature: sig };
}

/**
 * Build a resolve_via_pda instruction for one market + price-update account.
 * ASYNC: Anchor 0.31 resolves accounts (PDAs) asynchronously, so
 * `.instruction()` returns a Promise — awaiting it is mandatory. The
 * synchronous call returns the Promise object itself (no programId/keys),
 * which crashed the receiver SDK's transaction sizer with
 * "Cannot read properties of undefined (reading 'toBase58')" — the exact
 * failure the CI keeper run hit on both PDA-VAA resolves.
 */
async function buildResolveViaPdaIx(program, marketId, priceUpdatePubkey) {
  const pdas = deriveMarketPdas(marketId);
  return program.methods
    .resolveViaPda(new anchor.BN(marketId.toString()))
    .accounts({
      caller: program.provider.wallet.publicKey,
      authority: pdas.authority,
      config: pdas.config,
      marketConfig: pdas.marketConfig,
      market: pdas.market,
      priceUpdate: new PublicKey(priceUpdatePubkey),
      pmAmmProgram: PM_AMM_ID,
    })
    .instruction();
}

/**
 * Resolve a PDA market by posting our own VAA (Hermes) and consuming it
 * in the same batch. The PriceUpdateV2 account is KEPT (closeUpdateAccounts
 * false) as a permanent on-chain audit record.
 * Returns { signatures, priceUpdateAccount }.
 */
async function resolvePdaMarketWithVaa({
  conn,
  caller,
  program,
  pythReceiver,
  marketId,
  feedIdHex,
  vaaBase64,
}) {
  // The receiver SDK keys its priceFeedIdToPriceUpdateAccount map as
  // "0x" + feedIdHex (see PythSolanaReceiver.cjs addPostPriceUpdates).
  // Passing the bare hex silently misses the lookup and throws
  // "No price update account found for the price feed ID …" even though
  // the VAA was posted fine. Always use the 0x-prefixed key here.
  const feedIdKey = `0x${feedIdHex.toLowerCase()}`;
  const builder = pythReceiver.newTransactionBuilder({ closeUpdateAccounts: false });
  await builder.addPostPriceUpdates([vaaBase64]);
  const priceUpdateAccount = builder.getPriceUpdateAccount(feedIdKey);
  await builder.addPriceConsumerInstructions(async (getPriceUpdateAccount) => [
    {
      instruction: await buildResolveViaPdaIx(
        program,
        marketId,
        getPriceUpdateAccount(feedIdKey),
      ),
      signers: [],
    },
  ]);
  const txs = await builder.buildVersionedTransactions({});
  const signatures = [];
  for (const { tx, signers } of txs) {
    tx.sign([caller, ...signers]);
    const sig = await conn.sendRawTransaction(tx.serialize(), {
      skipPreflight: false,
      preflightCommitment: "confirmed",
    });
    await confirmHttp(conn, sig);
    signatures.push(sig);
  }
  return { signatures, priceUpdateAccount: priceUpdateAccount.toBase58() };
}

/**
 * Fallback: resolve a PDA market from an existing in-window PriceUpdateV2
 * (e.g. one posted by the sponsored push feed). Single transaction.
 * Returns { signature, priceUpdateAccount }.
 */
async function resolvePdaMarketWithPushAccount({
  conn,
  caller,
  program,
  marketId,
  priceUpdatePubkey,
}) {
  const sig = await sendMethod(
    conn,
    caller,
    program.methods
      .resolveViaPda(new anchor.BN(marketId.toString()))
      .accounts({
        caller: caller.publicKey,
        authority: PDA_AUTHORITY,
        config: PDA_CONFIG,
        marketConfig: deriveMarketPdas(marketId).marketConfig,
        market: deriveMarketPdas(marketId).market,
        priceUpdate: new PublicKey(priceUpdatePubkey),
        pmAmmProgram: PM_AMM_ID,
      }),
  );
  return { signature: sig, priceUpdateAccount: priceUpdatePubkey };
}

/**
 * Seed a PDA market with liquidity through the pm-AMM SDK, confirming over
 * HTTP. The SDK confirms via websocket; where wss is broken (this VM's
 * proxy) the send can time out AFTER the transaction landed. The signature
 * is in the timeout error — confirm it over HTTP before declaring failure,
 * so a landed seed is never mistaken for a failed one.
 */
async function depositLiquidityHttp({ conn, client, marketPda, amountUsdc }) {
  try {
    return await client.send.depositLiquidity(new PublicKey(marketPda), amountUsdc);
  } catch (e) {
    const m = /Check signature (\w+)/.exec(e.message || "");
    if (!m) throw e;
    await confirmHttp(conn, m[1]);
    return m[1];
  }
}

module.exports = {
  PDA_PROGRAM_ID,
  PDA_AUTHORITY,
  PDA_CONFIG,
  PM_AMM_ID,
  PYTH_RECEIVER_PROGRAM,
  TOKEN_METADATA_PROGRAM,
  TOKEN_PROGRAM,
  PDA_ALLOWED_FEEDS,
  PDA_RESOLVE_WINDOW_SECS,
  deriveMarketPdas,
  isPdaAuthority,
  randomMarketId,
  isMarketIdFree,
  freshMarketId,
  priceToSide,
  isInResolveWindow,
  extractVaaFromHermes,
  fetchVaaFromHermes,
  decodePriceUpdateV2,
  freshestPriceUpdate,
  readPriceUpdateAccount,
  pickPushCandidate,
  decodeMarketAccount,
  decodeMarketConfig,
  loadPdaProgram,
  loadPythReceiver,
  confirmHttp,
  sendMethod,
  createPdaMarket,
  depositLiquidityHttp,
  buildResolveViaPdaIx,
  resolvePdaMarketWithVaa,
  resolvePdaMarketWithPushAccount,
};
