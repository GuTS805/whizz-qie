"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Address, Hex } from "viem";

import { publicClient, STABLE, WHIZZ_ADDRESS } from "./chain";
import { nameOf } from "./data";
import { erc20Abi, walletFor, type Wallet } from "./tx";
import { accountOf, loadKey } from "./wallet";

type Session = {
  key: Hex | null;
  address: Address | null;
  wallet: Wallet | null;
  name: string;
  balance: bigint;
  stableBalance: bigint;
  ready: boolean;
  setKey: (k: Hex | null) => void;
  refresh: () => Promise<void>;
  toast: (msg: string) => void;
  message: string | null;
};

const Ctx = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [key, setKey] = useState<Hex | null>(null);
  const [ready, setReady] = useState(false);
  const [name, setName] = useState("");
  const [balance, setBalance] = useState(0n);
  const [stableBalance, setStableBalance] = useState(0n);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    setKey(loadKey());
    setReady(true);
  }, []);

  const address = useMemo(() => (key ? accountOf(key).address : null), [key]);
  const wallet = useMemo(() => (key ? walletFor(key) : null), [key]);

  const refresh = useCallback(async () => {
    if (!address) return;
    const [b, n, s] = await Promise.all([
      publicClient.getBalance({ address }),
      WHIZZ_ADDRESS ? nameOf(address) : Promise.resolve(""),
      STABLE
        ? publicClient.readContract({ address: STABLE.address, abi: erc20Abi, functionName: "balanceOf", args: [address] })
        : Promise.resolve(0n),
    ]);
    setBalance(b);
    setName(n);
    setStableBalance(s);
  }, [address]);

  useEffect(() => {
    if (!address) return;
    refresh().catch(() => {});
    const t = setInterval(() => refresh().catch(() => {}), 8_000);
    return () => clearInterval(t);
  }, [address, refresh]);

  const toast = useCallback((msg: string) => {
    setMessage(msg);
    setTimeout(() => setMessage((m) => (m === msg ? null : m)), 4_000);
  }, []);

  const value: Session = {
    key,
    address,
    wallet,
    name,
    balance,
    stableBalance,
    ready,
    setKey,
    refresh,
    toast,
    message,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession() {
  const s = useContext(Ctx);
  if (!s) throw new Error("useSession outside SessionProvider");
  return s;
}

/** Asks the server for free gas; quiet if not configured or not needed. */
export async function requestDrip(address: Address): Promise<string | null> {
  try {
    const r = await fetch("/api/drip", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ address }),
    });
    const j = await r.json();
    return j.error ?? null;
  } catch {
    return "Could not reach the gas service";
  }
}
