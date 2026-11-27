"use client";

import { useEffect, useState } from "react";

import { IS_LOCAL, NATIVE, WHIZZ_ADDRESS } from "@/lib/chain";
import { money } from "@/lib/format";
import { SessionProvider, useSession } from "@/lib/session";

import { Camera } from "./Camera";
import { Friends } from "./Friends";
import { Onboarding } from "./Onboarding";
import { Rain } from "./Rain";
import { Snaps } from "./Snaps";
import { Wallet } from "./Wallet";

type Tab = "snaps" | "camera" | "rain" | "friends" | "wallet";
const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: "snaps", label: "Snaps", icon: "💬" },
  { id: "friends", label: "Friends", icon: "👥" },
  { id: "camera", label: "Snap", icon: "📸" },
  { id: "rain", label: "Rain", icon: "🌧️" },
  { id: "wallet", label: "Wallet", icon: "👛" },
];

export function WhizzApp() {
  return (
    <SessionProvider>
      <Shell />
    </SessionProvider>
  );
}

function Shell() {
  const s = useSession();
  const [tab, setTab] = useState<Tab>("camera");
  const [rainId, setRainId] = useState<bigint | null>(null);

  // A shared rain link (/?rain=12) opens straight into that rain.
  useEffect(() => {
    const r = new URLSearchParams(window.location.search).get("rain");
    if (r && /^\d+$/.test(r)) {
      setRainId(BigInt(r));
      setTab("rain");
    }
  }, []);

  if (!WHIZZ_ADDRESS) {
    return <p className="p-8 text-center text-white/70">Whizz isn&apos;t deployed yet. Check back soon.</p>;
  }
  if (!s.ready) return null;
  if (!s.key || !s.name) return <Onboarding />;

  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col">
      <header className="flex items-center justify-between px-4 pb-2 pt-[max(1rem,env(safe-area-inset-top))]">
        <p className="text-2xl font-black">
          Whizz <span className="text-[var(--accent)]">⚡</span>
        </p>
        <button onClick={() => setTab("wallet")} className="rounded-full bg-white/10 px-3 py-1 text-sm">
          {money(s.balance, NATIVE, 3)}
        </button>
      </header>
      {IS_LOCAL && <p className="bg-yellow-500/20 py-1 text-center text-xs">Local test chain, not QIE mainnet</p>}
      <main className="flex-1 overflow-y-auto px-4 pb-28">
        {tab === "snaps" && <Snaps />}
        {tab === "camera" && <Camera onSent={() => setTab("snaps")} />}
        {tab === "rain" && <Rain rainId={rainId} onRainId={setRainId} />}
        {tab === "friends" && <Friends />}
        {tab === "wallet" && <Wallet />}
      </main>
      <nav className="fixed inset-x-0 bottom-0 border-t border-white/10 bg-black/90 pb-[env(safe-area-inset-bottom)] backdrop-blur">
        <div className="mx-auto flex max-w-md">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`flex flex-1 flex-col items-center py-3 text-xs ${tab === t.id ? "text-[var(--accent)]" : "text-white/60"}`}
            >
              <span className="text-xl">{t.icon}</span>
              {t.label}
            </button>
          ))}
        </div>
      </nav>
      {s.message && (
        <div className="fixed inset-x-4 top-4 z-50 mx-auto max-w-md rounded-2xl bg-white px-4 py-3 text-center font-semibold text-black shadow-lg">
          {s.message}
        </div>
      )}
    </div>
  );
}
