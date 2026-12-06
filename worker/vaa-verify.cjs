// Verify a pda-vaa proof three ways (no Hermes key needed):
//  1. resolve tx on-chain: finalized, err null, log "resolved via PDA".
//  2. VAA payload decoded locally: feed id / price / publish time must
//     equal the proof's recorded fields (this IS the VAA match).
//  3. PriceUpdateV2 account on-chain: same price / publish time / feed.
const fs = require("fs");
const { Connection } = require("@solana/web3.js");
const pda = require("./pda.cjs");
const { parseAccumulatorUpdateData, parsePriceFeedMessage } = require("@pythnetwork/price-service-sdk");
(async () => {
  const conn = new Connection("https://api.devnet.solana.com", "confirmed");
  for (const mid of [133979170113749, 61008603765455]) {
    const d = JSON.parse(fs.readFileSync(`proofs/${mid}.json`, "utf8"));
    const p = d.pyth;
    console.log(`\n=== market #${mid} ===`);
    // 1. resolve tx
    const sig = d.resolveSignature;
    const st = await conn.getSignatureStatuses([sig], { searchTransactionHistory: true });
    const s = st.value[0];
    console.log("resolve tx:", s ? `${s.confirmationStatus} err=${JSON.stringify(s.err)} slot=${s.slot}` : "null", "| sig:", sig);
    const tx = await conn.getTransaction(sig, { maxSupportedTransactionVersion: 0 });
    const pdaLog = (tx.meta.logMessages || []).find((l) => l.includes("resolved via PDA"));
    console.log("on-chain log:", pdaLog || "(none)");
    // 2. decode the VAA
    const acc = parseAccumulatorUpdateData(Buffer.from(p.vaa, "base64"));
    const msg = parsePriceFeedMessage(acc.updates[0].message);
    const feedHex = Buffer.from(msg.feedId).toString("hex");
    const vaaPrice = Number(BigInt(msg.price.toString())) * Math.pow(10, msg.exponent);
    const vaaPublishTime = Number(msg.publishTime.toString());
    console.log("VAA feed==proof:", feedHex === p.feedId, "| VAA price:", vaaPrice, "== proof:", vaaPrice === p.price, "| VAA publishTime:", vaaPublishTime, "== proof:", vaaPublishTime === p.publishTime);
    // 3. on-chain PriceUpdateV2
    const info = await conn.getAccountInfo(new (require("@solana/web3.js").PublicKey)(p.account));
    if (!info) { console.log("PriceUpdateV2 account MISSING (closed?)"); continue; }
    const pu = pda.decodePriceUpdateV2(info.data);
    const chainPrice = Number(pu.price) * Math.pow(10, pu.expo);
    console.log("chain owner==receiver:", info.owner.toBase58() === "rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ", "| chain price:", chainPrice, "== proof:", chainPrice === p.price, "| chain publishTime:", Number(pu.publishTime), "== proof:", Number(pu.publishTime) === p.publishTime, "| chain feed==proof:", pu.feedId === p.feedId);
    const fullMatch = feedHex === p.feedId && vaaPrice === p.price && vaaPublishTime === p.publishTime && chainPrice === p.price && Number(pu.publishTime) === p.publishTime && pu.feedId === p.feedId && s && !s.err && !!pdaLog;
    console.log("FULL MATCH (price + publishTime + VAA, all three ways):", fullMatch);
  }
})().catch((e) => { console.error("FATAL", e); process.exit(1); });
