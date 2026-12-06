import { headers } from "next/headers";
import HermesVerifyButton from "@/components/HermesVerifyButton";
import {
  buildVerifyUrl,
  type HermesComparison,
  type RecordedProofPrice,
} from "@/lib/verify-hermes";

/**
 * Proof page — the public, human-readable Pyth audit proof for one market.
 *
 * Server-rendered: the proof JSON is fetched server-side (same /api/proof
 * route the client used to poll) and rendered into the initial HTML, so a
 * reader — or a judge — sees the proof without running JavaScript and
 * without a "Loading proof…" flash. The Hermes live-verify button stays a
 * client component (it fetches Hermes in the browser).
 *
 * Ronde 4.1: the page ALSO runs the live Hermes verification server-side
 * at render time (same /api/proof/<id>/verify route, same API key) and
 * hands the verdict to the button as its initial result — so MATCH /
 * PARTIAL is visible on first paint, no click needed. If that server-side
 * check fails for any reason (Hermes down, no API key, timeout) the page
 * still renders the proof and the button starts idle, exactly as before:
 * a failed check is never rendered as a verdict.
 *
 * Shows the price, the sponsored push feed account + slot (on-chain proof)
 * or the Hermes VAA (ronde 4+ proofs record the base64 VAA), the resolve
 * transaction, and the exact steps anyone can follow to re-verify the proof
 * independently. If no proof exists yet the page says so honestly instead
 * of inventing one.
 */
export const dynamic = "force-dynamic";

interface PythProof {
  source: "hermes" | "onchain-push";
  asset: string;
  feedId: string;
  publishTime: number;
  price: number;
  rawPrice: string;
  expo: number;
  /** Confidence interval, human units. null when the proof did not record it (E2E proof). */
  conf: number | null;
  vaa?: string;
  vaaEncoding?: string;
  hermesUrl?: string;
  account?: string;
  slot?: number;
}

interface ProofDoc {
  marketId: number;
  marketPda: string;
  authority?: string;
  resolution?: "legacy" | "pda-vaa" | "pda-push";
  name: string;
  asset: string;
  strike: number;
  endTs: number;
  side: "yes" | "no";
  pyth: PythProof;
  resolveSignature: string;
  resolveSignatures?: string[];
  resolvedAt: string;
  verify: string;
}

function fmtTs(ts: number): string {
  return new Date(ts * 1000).toISOString().replace("T", " ").replace("Z", " UTC");
}

function short(s: string, n = 24): string {
  return s.length > n * 2 ? `${s.slice(0, n)}…${s.slice(-n)}` : s;
}

function siteBase(): string {
  const host = headers().get("host");
  const site = process.env.NEXT_PUBLIC_SITE_URL;
  return (
    site ??
    (host
      ? `${host.includes("localhost") || host.includes("127.0.0.1") ? "http" : "https"}://${host}`
      : "https://strikepulse.vercel.app")
  );
}

async function loadProofServerSide(id: number): Promise<{ proof: ProofDoc | null; error: string | null }> {
  try {
    const base = siteBase();
    const res = await fetch(`${base}/api/proof/${id}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
    if (res.status === 404) return { proof: null, error: null };
    if (!res.ok) return { proof: null, error: `proof request failed: ${res.status}` };
    return { proof: (await res.json()) as ProofDoc, error: null };
  } catch (e) {
    return { proof: null, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Server-side live Hermes verification at render time (ronde 4.1). Calls
 * the same /api/proof/<id>/verify route the button uses, so the verdict
 * logic and honesty rules are identical — this only moves the first check
 * to first paint. Returns null on ANY failure (route error, timeout,
 * malformed body): the caller then renders the button idle, never a
 * verdict that was not actually verified.
 */
async function loadVerifyServerSide(
  base: string,
  id: number,
  p: PythProof,
): Promise<HermesComparison | null> {
  try {
    const recorded: RecordedProofPrice = {
      feedId: p.feedId,
      publishTime: p.publishTime,
      rawPrice: p.rawPrice,
      expo: p.expo,
      vaa: p.vaa,
    };
    const res = await fetch(buildVerifyUrl(base, id, recorded), {
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as HermesComparison;
    if (
      !body ||
      typeof body.verdict !== "string" ||
      !Array.isArray(body.fields)
    ) {
      return null;
    }
    return body;
  } catch {
    return null;
  }
}

export default async function ProofPage({ params }: { params: { id: string } }) {
  const id = Number(params.id);
  const { proof, error } = await loadProofServerSide(id);

  if (error) {
    return <main className="mx-auto max-w-5xl px-6 py-10 text-rose-400">{error}</main>;
  }
  if (!proof) {
    return (
      <main className="min-h-screen bg-zinc-950 text-zinc-100">
        <div className="mx-auto max-w-5xl px-6 py-10">
          <a href="/" className="text-sm text-zinc-400 underline">← All markets</a>
          <h1 className="mt-4 text-3xl font-bold">Proof for market #{id}</h1>
          <p className="mt-3 text-zinc-400">
            No proof exists for this market yet. A proof is published only after
            the market expires and the resolver resolves it from the official
            Pyth price at its end time. Unresolved markets have no proof —
            that is by design, not a missing file.
          </p>
          <p className="mt-2 text-sm text-zinc-500">
            Market detail: <a className="underline" href={`/market/${id}`}>/market/{id}</a>
          </p>
        </div>
      </main>
    );
  }

  const p = proof.pyth;
  // First-paint verdict (ronde 4.1): verify server-side now; a null result
  // only means "could not verify at render" — the button stays clickable.
  const initialVerify = await loadVerifyServerSide(siteBase(), proof.marketId, p);
  const resolutionLabel =
    proof.resolution === "pda-vaa"
      ? "PDA program — VAA posted + consumed on-chain"
      : proof.resolution === "pda-push"
        ? "PDA program — on-chain push price update"
        : "Builder authority (legacy)";
  return (
    <main className="min-h-screen bg-zinc-950 text-zinc-100">
      <div className="mx-auto max-w-5xl px-6 py-10">
        <a href="/" className="text-sm text-zinc-400 underline">← All markets</a>
        <h1 className="mt-4 text-3xl font-bold">Proof — market #{proof.marketId}</h1>
        <p className="mt-1 text-zinc-400">{proof.name}</p>

        <section className="mt-6 rounded-2xl border border-zinc-800 bg-zinc-900 p-6">
          <h2 className="text-lg font-semibold">Outcome</h2>
          <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
            <div><dt className="text-zinc-500">Side resolved</dt><dd className="font-mono text-lg font-bold">{proof.side.toUpperCase()}</dd></div>
            <div><dt className="text-zinc-500">Strike</dt><dd className="font-mono">${proof.strike.toFixed(2)} {proof.asset}</dd></div>
            <div><dt className="text-zinc-500">Pyth price at expiry</dt><dd className="font-mono">${p.price} {proof.asset}</dd></div>
            <div><dt className="text-zinc-500">Confidence interval</dt><dd className="font-mono">{p.conf == null ? "— (not recorded in this proof)" : `±$${p.conf} (${((p.conf / p.price) * 100).toFixed(2)}% of price)`}</dd></div>
            <div><dt className="text-zinc-500">Market end time</dt><dd className="font-mono">{fmtTs(proof.endTs)}</dd></div>
            <div><dt className="text-zinc-500">Price publish time</dt><dd className="font-mono">{fmtTs(p.publishTime)}</dd></div>
            <div><dt className="text-zinc-500">Resolved at</dt><dd className="font-mono">{proof.resolvedAt}</dd></div>
            <div><dt className="text-zinc-500">Resolve transaction</dt><dd><a className="font-mono underline" href={`https://solscan.io/tx/${proof.resolveSignature}?cluster=devnet`} target="_blank" rel="noreferrer">{short(proof.resolveSignature, 16)}</a></dd></div>
            <div><dt className="text-zinc-500">Resolution</dt><dd className="font-mono">{resolutionLabel}</dd></div>
            {proof.authority && (
              <div><dt className="text-zinc-500">Market authority</dt><dd><a className="font-mono text-xs underline" href={`https://solscan.io/account/${proof.authority}?cluster=devnet`} target="_blank" rel="noreferrer">{short(proof.authority, 16)}</a></dd></div>
            )}
          </dl>
          {proof.resolveSignatures && proof.resolveSignatures.length > 1 && (
            <p className="mt-3 text-sm text-zinc-500">
              VAA-post + resolve transactions:{" "}
              {proof.resolveSignatures.map((s, i) => (
                <span key={s}>
                  {i > 0 && " · "}
                  <a className="font-mono underline" href={`https://solscan.io/tx/${s}?cluster=devnet`} target="_blank" rel="noreferrer">{short(s, 12)}</a>
                </span>
              ))}
            </p>
          )}
        </section>

        <section className="mt-6 rounded-2xl border border-zinc-800 bg-zinc-900 p-6">
          <h2 className="text-lg font-semibold">Pyth price source</h2>
          <p className="mt-2 text-sm text-zinc-300">
            Source: <span className="font-mono font-bold">{p.source === "hermes" ? "Hermes — exact price at expiry + VAA" : "On-chain sponsored push feed (latest published price)"}</span>
          </p>
          <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
            <div><dt className="text-zinc-500">Feed ID</dt><dd className="break-all font-mono text-xs">{p.feedId}</dd></div>
            <div><dt className="text-zinc-500">Raw price / exponent</dt><dd className="font-mono">{p.rawPrice} × 10^{p.expo}</dd></div>
            {p.vaa && (
              <div className="sm:col-span-2"><dt className="text-zinc-500">VAA (Wormhole attestation)</dt><dd className="break-all font-mono text-xs">{p.vaa}</dd></div>
            )}
            {p.hermesUrl && (
              <div className="sm:col-span-2"><dt className="text-zinc-500">Hermes URL (re-fetch the update)</dt><dd><a className="break-all font-mono text-xs underline" href={p.hermesUrl} target="_blank" rel="noreferrer">{p.hermesUrl}</a></dd></div>
            )}
            {p.account && (
              <div><dt className="text-zinc-500">Sponsored push account</dt><dd><a className="font-mono text-xs underline" href={`https://solscan.io/account/${p.account}?cluster=devnet`} target="_blank" rel="noreferrer">{short(p.account, 16)}</a></dd></div>
            )}
            {p.slot !== undefined && (
              <div><dt className="text-zinc-500">Slot read at</dt><dd className="font-mono">{p.slot}</dd></div>
            )}
          </dl>
          <HermesVerifyButton
            marketId={proof.marketId}
            feedId={p.feedId}
            publishTime={p.publishTime}
            rawPrice={p.rawPrice}
            expo={p.expo}
            vaa={p.vaa}
            initialResult={initialVerify}
          />
          {p.source === "onchain-push" && (
            <p className="mt-3 text-sm text-amber-300">
              Note: this proof uses the latest sponsored push update, not necessarily
              the price at the exact expiry second (devnet SOL/BTC update ~every
              minute; ETH can lag hours). The publish time above makes that lag
              transparent. A Pyth API key upgrades future proofs to exact
              price-at-timestamp Hermes proofs with VAA.
            </p>
          )}
        </section>

        <section className="mt-6 rounded-2xl border border-zinc-800 bg-zinc-900 p-6">
          <h2 className="text-lg font-semibold">Re-verify this proof yourself</h2>
          <p className="mt-2 text-sm text-zinc-300">{proof.verify}</p>
          <p className="mt-3 text-sm text-zinc-500">
            Raw proof JSON: <a className="underline" href={`/api/proof/${proof.marketId}`} target="_blank" rel="noreferrer">/api/proof/{proof.marketId}</a>
            {" · "}Market: <a className="underline" href={`/market/${proof.marketId}`}>/market/{proof.marketId}</a>
            {" · "}Market account: <a className="underline" href={`https://solscan.io/account/${proof.marketPda}?cluster=devnet`} target="_blank" rel="noreferrer">Solscan</a>
          </p>
        </section>
      </div>
    </main>
  );
}
