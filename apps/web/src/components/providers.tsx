"use client";

/**
 * StrikePulse wallet layer.
 *
 * Two ways in, both devnet-first:
 *  1. Burner wallet (1-tap): a keypair in localStorage, auto-funded by the
 *     pm-AMM faucet (1,000 mUSDC + devnet SOL). No extension needed.
 *  2. Phantom / Solflare via @solana/wallet-adapter (real wallet, same
 *     program ID — works on mainnet too when the cluster is switched).
 *
 * The burner is DEVNET ONLY — its secret lives in localStorage.
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { ConnectionProvider, WalletProvider, useWallet } from "@solana/wallet-adapter-react";
import { WalletModalProvider, WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { PhantomWalletAdapter, SolflareWalletAdapter } from "@solana/wallet-adapter-wallets";
import { Connection, Keypair } from "@solana/web3.js";
import { CLUSTER, RPC_URL } from "@/lib/config";
import {
  createBurnerClient,
  ensureFunded,
  getBalances,
  loadOrCreateBurner,
  resetBurner,
  type Balances,
} from "@/lib/burner";
import type { PmAmmClient } from "@pm-amm/sdk";

import "@solana/wallet-adapter-react-ui/styles.css";

interface BurnerState {
  keypair: Keypair | null;
  client: PmAmmClient | null;
  balances: Balances | null;
  funding: boolean;
  fundMessage: string | null;
  refresh: () => Promise<void>;
  reset: () => void;
}

const BurnerContext = createContext<BurnerState>({
  keypair: null,
  client: null,
  balances: null,
  funding: false,
  fundMessage: null,
  refresh: async () => {},
  reset: () => {},
});

export function useBurner(): BurnerState {
  return useContext(BurnerContext);
}

function BurnerProvider({ children }: { children: ReactNode }) {
  const [keypair, setKeypair] = useState<Keypair | null>(null);
  const [balances, setBalances] = useState<Balances | null>(null);
  const [funding, setFunding] = useState(false);
  const [fundMessage, setFundMessage] = useState<string | null>(null);

  const connection = useMemo(() => new Connection(RPC_URL, "confirmed"), []);
  const client = useMemo(
    () => (keypair ? createBurnerClient(connection, keypair) : null),
    [connection, keypair],
  );

  const refresh = useCallback(async () => {
    if (!keypair) return;
    const b = await getBalances(connection, keypair.publicKey);
    setBalances(b);
  }, [connection, keypair]);

  const fund = useCallback(async () => {
    if (!keypair || funding) return;
    setFunding(true);
    setFundMessage(null);
    try {
      const { fund: res } = await ensureFunded(connection, keypair.publicKey);
      if (res?.funded) {
        setFundMessage(`Funded: +${res.usdc} mUSDC + ${res.sol} SOL (tx ${res.signature.slice(0, 8)}…)`);
      } else if (res) {
        setFundMessage(`Faucet: ${res.reason}`);
      }
      await refresh();
    } finally {
      setFunding(false);
    }
  }, [connection, keypair, funding, refresh]);

  useEffect(() => {
    const kp = loadOrCreateBurner();
    setKeypair(kp);
  }, []);

  useEffect(() => {
    if (!keypair) return;
    void refresh();
    // Auto-fund once on first load if the burner is empty.
    void fund();
  }, [keypair]); // eslint-disable-line react-hooks/exhaustive-deps

  const reset = useCallback(() => {
    resetBurner();
    setKeypair(loadOrCreateBurner());
    setBalances(null);
  }, []);

  const value = useMemo<BurnerState>(
    () => ({ keypair, client, balances, funding, fundMessage, refresh, reset }),
    [keypair, client, balances, funding, fundMessage, refresh, reset],
  );
  return <BurnerContext.Provider value={value}>{children}</BurnerContext.Provider>;
}

export function SolanaProviders({ children }: { children: ReactNode }) {
  const endpoint = RPC_URL;
  const wallets = useMemo(
    () => [new PhantomWalletAdapter(), new SolflareWalletAdapter()],
    [],
  );
  return (
    <ConnectionProvider endpoint={endpoint}>
      <WalletProvider wallets={wallets} autoConnect>
        <WalletModalProvider>
          <BurnerProvider>{children}</BurnerProvider>
        </WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}

export function WalletButtons() {
  const { publicKey } = useWallet();
  return (
    <div className="flex items-center gap-2">
      <span className="rounded-full border border-zinc-700 px-3 py-1 text-xs text-zinc-400">
        {CLUSTER} · {publicKey ? `${publicKey.toBase58().slice(0, 4)}…${publicKey.toBase58().slice(-4)}` : "no wallet"}
      </span>
      <WalletMultiButton className="!bg-emerald-600 !h-9 !text-sm" />
    </div>
  );
}
