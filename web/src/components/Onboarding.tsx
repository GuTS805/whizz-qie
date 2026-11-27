"use client";

import { useState } from "react";

import { publicClient } from "@/lib/chain";
import { errorText, money } from "@/lib/format";
import { NATIVE } from "@/lib/chain";
import { requestDrip, useSession } from "@/lib/session";
import { send } from "@/lib/tx";
import { newKey, parseKey, publicKey64, saveKey } from "@/lib/wallet";

import { Button, Card, Input } from "./ui";

/** Step 1: get a wallet (new or restored). Step 2: claim a username. */
export function Onboarding() {
  const s = useSession();
  const [restore, setRestore] = useState("");
  const [showRestore, setShowRestore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!s.key) {
    return (
      <div className="flex min-h-dvh flex-col justify-center gap-6 px-6">
        <div>
          <h1 className="text-5xl font-black tracking-tight">
            Whizz <span className="text-[var(--accent)]">⚡</span>
          </h1>
          <p className="mt-3 text-lg text-white/70">
            Snap money to friends on QIE. If they don&apos;t open it in time, it comes back to you.
          </p>
        </div>
        <Button
          onClick={() => {
            try {
              s.setKey(newKey());
            } catch (e) {
              setError(`Your browser blocked storage: ${errorText(e)}`);
            }
          }}
        >
          Start: make my wallet
        </Button>
        {showRestore ? (
          <Card className="space-y-3">
            <Input placeholder="Paste your backup key" value={restore} onChange={(e) => setRestore(e.target.value)} />
            <Button
              variant="ghost"
              className="w-full"
              onClick={() => {
                try {
                  const k = parseKey(restore);
                  saveKey(k);
                  s.setKey(k);
                } catch (e) {
                  setError(errorText(e));
                }
              }}
            >
              Restore
            </Button>
          </Card>
        ) : (
          <button className="text-white/60 underline" onClick={() => setShowRestore(true)}>
            I have a backup key
          </button>
        )}
        {error && <p className="text-red-300">{error}</p>}
        <p className="text-xs text-white/40">
          Your wallet key is stored only in this browser. Back it up from the Wallet tab.
        </p>
      </div>
    );
  }

  return <PickName />;
}

function PickName() {
  const s = useSession();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function go() {
    if (!s.wallet || !s.key || !s.address) return;
    setBusy(true);
    setError(null);
    try {
      let bal = await publicClient.getBalance({ address: s.address });
      if (bal === 0n) {
        setStatus("Getting you free gas…");
        const dripError = await requestDrip(s.address);
        bal = await publicClient.getBalance({ address: s.address });
        if (bal === 0n) throw new Error(dripError ?? "No QIE for gas yet. Add some from the Wallet tab.");
      }
      setStatus("Claiming your username on QIE…");
      await send(s.wallet, "register", [name.trim().toLowerCase(), publicKey64(s.key)]);
      await s.refresh();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
      setStatus(null);
    }
  }

  return (
    <div className="flex min-h-dvh flex-col justify-center gap-5 px-6">
      <h1 className="text-3xl font-black">Pick a username</h1>
      <p className="text-white/60">Friends find you by it. 3–20 characters: a–z, 0–9 and _.</p>
      <Input
        autoFocus
        placeholder="e.g. alok_05"
        value={name}
        maxLength={20}
        onChange={(e) => setName(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ""))}
      />
      <Button onClick={go} busy={busy} disabled={name.length < 3}>
        Continue
      </Button>
      {status && <p className="text-white/70">{status}</p>}
      {error && <p className="text-red-300">{error}</p>}
      <p className="text-xs text-white/40">
        Balance: {money(s.balance, NATIVE)} · {s.address}
      </p>
    </div>
  );
}
