"use client";

/**
 * Commitment Vaults — crowd-seeded custom strikes (PREDICT primitive).
 *
 * A vault collects YES/NO commitments for a custom strike idea during a
 * commit window (min 60 s, min commit 1 mUSDC). If the total reaches minTotal
 * and both sides are present, anyone can launch it as a real market; the
 * committers' stakes become the opening liquidity and they claim their share
 * after resolution. If it never launches, everyone refunds.
 */
import { useEffect, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { readOnlyClient, walletClient } from "@/lib/client";
import { useBurner } from "@/components/providers";
import { decodeName } from "@/lib/markets";
import type { CommitmentVaultAccount, Side } from "@pm-amm/sdk";

interface VaultRow {
  pda: string;
  account: CommitmentVaultAccount;
}

/**
 * BN u64 -> decimal string. BN.toNumber() THROWS above 2^53-1 — one devnet
 * vault id is 2332383304327506221, so the old render crashed the whole
 * /vaults page on that vault (verified live 8 Dec 2026, 62 vaults).
 * Never call .toNumber() on chain ids or totals.
 */
function bnToString(v: { toString(): string }): string {
  return v.toString();
}

/** BN micro-units (6 dp) -> human mUSDC, exact via BigInt (no float). */
function microToHuman(v: { toString(): string }): string {
  const raw = BigInt(v.toString());
  const million = BigInt(1_000_000);
  const whole = raw / million;
  const frac = raw % million;
  if (frac === BigInt(0)) return whole.toString();
  return `${whole}.${frac.toString().padStart(6, "0").replace(/0+$/, "")}`;
}

export default function VaultsPage() {
  const { connection } = useConnection();
  const { publicKey: walletPk, signTransaction, signAllTransactions } = useWallet();
  const burner = useBurner();
  const [vaults, setVaults] = useState<VaultRow[]>([]);
  const [name, setName] = useState("SOL > 250 by Friday — crowd strike");
  const [commitMins, setCommitMins] = useState("60");
  const [marketHours, setMarketHours] = useState("24");
  const [minTotal, setMinTotal] = useState("50");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [commitSide, setCommitSide] = useState<Side>("yes");
  const [commitAmount, setCommitAmount] = useState("5");

  const load = async () => {
    try {
      const client = readOnlyClient(connection);
      const all = await client.fetchAllVaults();
      setVaults(all.map(({ publicKey, account }) => ({ pda: publicKey.toBase58(), account })));
    } catch {
      // vault fetch fails when no vaults exist yet — fine.
    }
  };

  useEffect(() => {
    void load();
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, [connection]);

  const signer = walletPk ? "wallet" : burner.keypair ? "burner" : null;

  async function createVault() {
    const commitSecs = Number(commitMins) * 60;
    const marketSecs = Number(marketHours) * 3600;
    const min = Number(minTotal);
    if (!name || commitSecs < 60 || marketSecs < 300 || min < 1) {
      setMsg("Check the inputs: commit window ≥ 60 s, market ≥ 300 s, min total ≥ 1 mUSDC.");
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      let result: { vaultId: number; vaultPda: string; signature: string };
      if (signer === "wallet" && walletPk) {
        const client = walletClient(connection, {
          publicKey: walletPk,
          signTransaction,
          signAllTransactions,
        } as never);
        result = await client.send.createVault({
          name,
          commitDurationSecs: commitSecs,
          marketDurationSecs: marketSecs,
          minTotalUsdc: min,
        });
      } else if (burner.client) {
        result = await burner.client.send.createVault({
          name,
          commitDurationSecs: commitSecs,
          marketDurationSecs: marketSecs,
          minTotalUsdc: min,
        });
      } else {
        throw new Error("no signer");
      }
      setMsg(`Vault #${result.vaultId} created — ${result.vaultPda}. Commit window open ${commitMins} min.`);
      await load();
    } catch (e) {
      setMsg(`Create failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  async function launch(pda: string) {
    setBusy(true);
    setMsg(null);
    try {
      const vault = new PublicKey(pda);
      let result: { marketId: number; marketPda: string; signature: string };
      if (signer === "wallet" && walletPk) {
        const client = walletClient(connection, {
          publicKey: walletPk,
          signTransaction,
          signAllTransactions,
        } as never);
        result = await client.send.launchVaultMarket(vault);
      } else if (burner.client) {
        result = await burner.client.send.launchVaultMarket(vault);
      } else {
        throw new Error("no signer");
      }
      setMsg(`Launched market #${result.marketId} from the vault — /market/${result.marketId}`);
      await load();
    } catch (e) {
      setMsg(`Launch failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  async function commit(pda: string) {
    const amount = Number(commitAmount);
    if (!amount || amount < 1) {
      setMsg("Commit at least 1 mUSDC.");
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const vault = new PublicKey(pda);
      let sig: string;
      if (signer === "wallet" && walletPk) {
        const client = walletClient(connection, {
          publicKey: walletPk,
          signTransaction,
          signAllTransactions,
        } as never);
        sig = await client.send.vaultCommit(vault, commitSide, amount);
      } else if (burner.client) {
        sig = await burner.client.send.vaultCommit(vault, commitSide, amount);
      } else {
        throw new Error("no signer");
      }
      setMsg(`Committed ${amount} mUSDC ${commitSide.toUpperCase()} — ${sig.slice(0, 12)}…`);
      await load();
    } catch (e) {
      setMsg(`Commit failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen bg-zinc-950 text-zinc-100">
      <div className="mx-auto max-w-3xl px-6 py-10">
        <a href="/" className="text-sm text-zinc-400 underline">← All markets</a>
        <h1 className="mt-4 text-3xl font-bold">Commitment vaults</h1>
        <p className="mt-2 text-zinc-400">
          Propose a custom strike and crowd-fund its opening liquidity. If the vault reaches its
          minimum and both sides commit, anyone can launch it as a real market.
        </p>

        <div className="mt-6 space-y-4 rounded-2xl border border-zinc-800 bg-zinc-900 p-6">
          <label className="block text-sm text-zinc-400">
            Vault name (1–64 chars)
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1 w-full rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-3 text-white"
            />
          </label>
          <div className="grid grid-cols-3 gap-3">
            <label className="block text-sm text-zinc-400">
              Commit window (min)
              <input
                value={commitMins}
                onChange={(e) => setCommitMins(e.target.value.replace(/[^0-9]/g, ""))}
                className="mt-1 w-full rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-3 text-white"
              />
            </label>
            <label className="block text-sm text-zinc-400">
              Market duration (h)
              <input
                value={marketHours}
                onChange={(e) => setMarketHours(e.target.value.replace(/[^0-9]/g, ""))}
                className="mt-1 w-full rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-3 text-white"
              />
            </label>
            <label className="block text-sm text-zinc-400">
              Min total (mUSDC)
              <input
                value={minTotal}
                onChange={(e) => setMinTotal(e.target.value.replace(/[^0-9.]/g, ""))}
                className="mt-1 w-full rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-3 text-white"
              />
            </label>
          </div>
          <button
            onClick={createVault}
            disabled={busy || !signer}
            className="w-full rounded-xl bg-emerald-600 px-4 py-3 font-semibold text-white disabled:opacity-40"
          >
            {busy ? "Creating…" : "Create vault"}
          </button>
          {msg && <p className="break-all text-sm text-zinc-300">{msg}</p>}
        </div>

        <section className="mt-8">
          <h2 className="text-xl font-semibold">Open vaults</h2>
          {vaults.length === 0 && (
            <p className="mt-2 text-sm text-zinc-500">No vaults yet.</p>
          )}
          <div className="mt-4 space-y-3">
            {vaults.map(({ pda, account }) => (
              <div key={pda} className="rounded-2xl border border-zinc-800 bg-zinc-900 px-5 py-4">
                <p className="font-semibold">{decodeName(account.name)}</p>
                <p className="text-sm text-zinc-400">
                  Vault #{bnToString(account.vaultId)} · YES {microToHuman(account.yesTotal)} · NO{" "}
                  {microToHuman(account.noTotal)} · min {microToHuman(account.minTotal)} mUSDC ·{" "}
                  {account.launched ? "launched" : "committing"}
                </p>
                {!account.launched && (
                  <>
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <div className="flex gap-1">
                        <button
                          onClick={() => setCommitSide("yes")}
                          className={`rounded-lg px-3 py-2 text-sm font-semibold ${commitSide === "yes" ? "bg-emerald-600 text-white" : "bg-zinc-800 text-zinc-300"}`}
                        >
                          YES
                        </button>
                        <button
                          onClick={() => setCommitSide("no")}
                          className={`rounded-lg px-3 py-2 text-sm font-semibold ${commitSide === "no" ? "bg-rose-600 text-white" : "bg-zinc-800 text-zinc-300"}`}
                        >
                          NO
                        </button>
                      </div>
                      <input
                        value={commitAmount}
                        onChange={(e) => setCommitAmount(e.target.value.replace(/[^0-9.]/g, ""))}
                        inputMode="decimal"
                        aria-label="Commit amount (mUSDC)"
                        className="w-20 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
                      />
                      <span className="text-xs text-zinc-500">mUSDC</span>
                      <button
                        onClick={() => void commit(pda)}
                        disabled={busy || !signer}
                        className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40"
                      >
                        Commit {commitSide.toUpperCase()}
                      </button>
                    </div>
                    <button
                      onClick={() => void launch(pda)}
                      disabled={busy}
                      className="mt-3 rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40"
                    >
                      Launch market
                    </button>
                  </>
                )}
              </div>
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}
