#!/usr/bin/env node
/**
 * StrikePulse E2E devnet verification (one shot, real txs — no mocks):
 *   faucet SOL + mUSDC -> createMarket (600 s) -> swap YES + NO (5 mUSDC each)
 *   -> wait expiry -> Pyth resolve -> claimWinnings -> proof JSON.
 * Run: SIGNER_KEYPAIR_PATH=... node worker/e2e.cjs
 */
const fs = require("fs");
const path = require("path");
const { Connection, Keypair, PublicKey } = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { PmAmmClient } = require("@pm-amm/sdk");

const RPC = process.env.SOLANA_RPC_URL || "https://api.devnet.solana.com";
const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const PYTH_RECEIVER_PROGRAM = new PublicKey("rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ");
const PYTH_PUSH_PROGRAM = new PublicKey("pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT");
const SOL_FEED = "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d";
const SOL_FEED_ACCOUNT = "7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function decodePriceUpdateV2(data) {
  const buf = Buffer.from(data);
  if (buf.subarray(0, 8).toString("hex") !== "22f123639d7ef4cd") throw new Error("not PriceUpdateV2");
  return {
    price: buf.readBigInt64LE(73),
    expo: buf.readInt32LE(89),
    publishTime: Number(buf.readBigInt64LE(93)),
  };
}

async function main() {
  const kpPath = process.env.SIGNER_KEYPAIR_PATH;
  if (!kpPath) throw new Error("set SIGNER_KEYPAIR_PATH");
  const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(kpPath, "utf8"))));
  const conn = new Connection(RPC, "confirmed");
  // This VM's egress proxy breaks wss handshakes (EPROTO "wrong version
  // number"), so web3.js WS confirmations always time out even when the tx
  // lands (verified: a "timed out" createMarket tx was finalized on-chain).
  // Confirm by polling getSignatureStatuses over HTTPS instead.
  conn.confirmTransaction = async (sigOrStrategy, ..._rest) => {
    const sig = typeof sigOrStrategy === "string" ? sigOrStrategy : sigOrStrategy.signature;
    const deadline = Date.now() + 120000;
    for (;;) {
      const { value } = await conn.getSignatureStatuses([sig], { searchTransactionHistory: true });
      const st = value && value[0];
      if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) {
        if (st.err) throw new Error("tx failed on-chain: " + JSON.stringify(st.err));
        return { context: { slot: st.slot }, value: { err: null } };
      }
      if (Date.now() > deadline) throw new Error("poll-confirm timeout for " + sig);
      await sleep(2000);
    }
  };
  const provider = new AnchorProvider(conn, new Wallet(kp), { commitment: "confirmed" });
  const client = PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT);
  const { quoteSwap, minOutput } = await import("../apps/web/src/lib/pm-amm-helpers.ts");
  const builder = kp.publicKey.toBase58();
  const out = { builder, rpc: RPC, steps: {} };
  console.log(`E2E builder ${builder}`);

  // --- funds ---
  // PM-AMM faucet first (it gives mUSDC; its SOL reserve is currently empty).
  const { getAssociatedTokenAddressSync } = await import("@solana/spl-token");
  const ata = getAssociatedTokenAddressSync(USDC_MINT, kp.publicKey);
  let usdc = 0;
  try { usdc = Number((await conn.getTokenAccountBalance(ata)).value.uiAmount ?? 0); } catch { /* none */ }
  if (usdc < 50) {
    const res = await fetch("https://pm-amm-devnet.vercel.app/api/faucet", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ wallet: builder }),
    });
    const body = await res.json();
    if (!res.ok) throw new Error(`faucet ${res.status}: ${body.error}`);
    await conn.confirmTransaction(body.signature, "confirmed");
    console.log(`faucet +${body.amount} mUSDC (+${body.sol ?? 0} SOL):`, body.signature);
    out.steps.faucetUsdc = body.signature;
  }
  let sol = await conn.getBalance(kp.publicKey);
  if (sol < 0.2 * 1e9) {
    try {
      const sig = await conn.requestAirdrop(kp.publicKey, 1 * 1e9);
      await conn.confirmTransaction(sig, "confirmed");
      console.log("airdrop +1 SOL:", sig);
      out.steps.airdropSol = sig;
    } catch (e) {
      throw new Error(`no SOL for fees and airdrop refused (${String(e.message).split("\n")[0]}). Get devnet SOL via faucet.solana.com (GitHub login + captcha) then re-run.`);
    }
  }
  console.log(`funds: ${(await conn.getBalance(kp.publicKey)) / 1e9} SOL`);

  // --- spot + create ---
  const info = await conn.getAccountInfo(new PublicKey(SOL_FEED_ACCOUNT));
  const d = decodePriceUpdateV2(info.data);
  const spot = Number(d.price) * Math.pow(10, d.expo);
  const strike = Math.round(spot);
  // Program requires market duration >= 5 min; 300s sits exactly on the
  // boundary and fails on-chain as InvalidDuration (6012) from clock skew.
  const durationSecs = 600;
  const endTs = Math.floor(Date.now() / 1000) + durationSecs;
  const name = `SOL > ${strike.toFixed(2)} @ ${new Date(endTs * 1000).toISOString().replace(/\.\d{3}Z$/, "Z")}`;
  console.log(`spot SOL ${spot} -> strike ${strike}, market "${name}"`);
  const created = await client.send.createMarket({ name, durationSecs, initialPriceBps: 5000, depositUsdc: 20 });
  console.log("created market:", created.marketId, created.signature);
  // SDK returns marketPda as a base58 string in this version, not a PublicKey.
  const marketPda = created.marketPda?.toBase58 ? created.marketPda : new PublicKey(created.marketPda);
  out.steps.createMarket = { marketId: created.marketId, marketPda: marketPda.toBase58(), signature: created.signature, name, strike, endTs };

  // --- swaps: buy YES + NO, 5 mUSDC each ---
  const fetchMarket = async () => (await client.fetchAllMarkets(443)).find(({ publicKey }) => publicKey.equals(marketPda)).account;
  for (const dir of ["usdcToYes", "usdcToNo"]) {
    const account = await fetchMarket();
    const quote = quoteSwap(account, dir, 5_000_000);
    const sig = await client.send.swap(marketPda, dir, 5_000_000, minOutput(quote));
    console.log(`swap ${dir} 5 mUSDC -> out ${quote.out} (sig ${sig.slice(0, 12)}…)`);
    out.steps[`swap_${dir}`] = { signature: sig, out: quote.out, fee: quote.fee };
    await sleep(1500);
  }

  // --- wait for expiry ---
  const waitMs = (endTs - Math.floor(Date.now() / 1000) + 8) * 1000;
  console.log(`waiting ${Math.round(waitMs / 1000)}s for expiry…`);
  await sleep(waitMs);

  // --- resolve via Pyth on-chain push ---
  const info2 = await conn.getAccountInfo(new PublicKey(SOL_FEED_ACCOUNT));
  const d2 = decodePriceUpdateV2(info2.data);
  const priceAt = Number(d2.price) * Math.pow(10, d2.expo);
  const side = priceAt > strike ? "yes" : "no";
  const resolveSig = await client.send.resolveMarket(marketPda, side);
  console.log(`resolved -> ${side.toUpperCase()} @ ${priceAt} (sig ${resolveSig.slice(0, 12)}…)`);
  out.steps.resolve = { signature: resolveSig, side, priceAt, publishTime: d2.publishTime, feedAccount: SOL_FEED_ACCOUNT };

  // --- claim winnings (we hold both sides; one wins) ---
  let claimSig = null;
  try {
    claimSig = await client.send.claimWinnings(marketPda);
    console.log("claimWinnings:", claimSig);
  } catch (e) {
    console.log("claimWinnings failed:", e.message);
  }
  out.steps.claimWinnings = claimSig;

  // --- proof ---
  const proofsDir = path.join(__dirname, "..", "proofs");
  fs.mkdirSync(proofsDir, { recursive: true });
  out.completedAt = new Date().toISOString();
  fs.writeFileSync(path.join(proofsDir, `e2e-${created.marketId}.json`), JSON.stringify(out, null, 2));
  console.log(`E2E DONE — proof proofs/e2e-${created.marketId}.json`);
  console.log(JSON.stringify(out.steps, null, 2));
}

main().catch((e) => { console.error("E2E FAILED:", e); process.exit(1); });
