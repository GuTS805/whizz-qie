"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Address } from "viem";

import { explorerTx, tokenOf } from "@/lib/chain";
import { decrypt } from "@/lib/crypto";
import { names, snapContent, snapList, type Snap } from "@/lib/data";
import { errorText, money, timeLeft } from "@/lib/format";
import { jpegUrl } from "@/lib/image";
import { useSession } from "@/lib/session";
import { send } from "@/lib/tx";

import { Button, Card, Empty, Title } from "./ui";

const REACTIONS = [
  { id: 1, emoji: "🔥", tip: "0.01" },
  { id: 2, emoji: "😂", tip: "0.02" },
  { id: 3, emoji: "🫶", tip: "0.05" },
] as const;

export function Snaps() {
  const s = useSession();
  const [tab, setTab] = useState<"inbox" | "outbox">("inbox");
  const [list, setList] = useState<Snap[] | null>(null);
  const [who, setWho] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<Snap | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));

  const load = useCallback(async () => {
    if (!s.address) return;
    try {
      const l = await snapList(s.address, tab);
      setList(l);
      setWho(await names(l.flatMap((x) => [x.from, x.to])));
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, [s.address, tab]);

  useEffect(() => {
    setList(null);
    load();
    const t = setInterval(load, 6_000);
    const c = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1_000);
    return () => {
      clearInterval(t);
      clearInterval(c);
    };
  }, [load]);

  const nameFor = (a: Address) => (who[a.toLowerCase()] ? `@${who[a.toLowerCase()]}` : `${a.slice(0, 8)}…`);

  if (open) return <SnapViewer snap={open} fromName={nameFor(open.from)} onClose={() => { setOpen(null); load(); }} />;

  return (
    <div>
      <Title>Snaps</Title>
      <div className="mb-4 flex gap-2">
        {(["inbox", "outbox"] as const).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`rounded-full px-4 py-2 text-sm font-semibold ${tab === t ? "bg-white text-black" : "bg-white/10"}`}
          >
            {t === "inbox" ? "Received" : "Sent"}
          </button>
        ))}
      </div>
      {error && <p className="mb-3 text-red-300">{error}</p>}
      {list === null ? (
        <Empty>Loading…</Empty>
      ) : list.length === 0 ? (
        <Empty>{tab === "inbox" ? "No snaps yet. Share your username with a friend." : "You haven't sent a snap yet."}</Empty>
      ) : (
        <ul className="space-y-2">
          {list.map((snap) => (
            <SnapRow
              key={snap.id.toString()}
              snap={snap}
              tab={tab}
              now={now}
              label={tab === "inbox" ? nameFor(snap.from) : nameFor(snap.to)}
              onOpen={() => setOpen(snap)}
              onChanged={load}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function SnapRow({
  snap,
  tab,
  now,
  label,
  onOpen,
  onChanged,
}: {
  snap: Snap;
  tab: "inbox" | "outbox";
  now: number;
  label: string;
  onOpen: () => void;
  onChanged: () => void;
}) {
  const s = useSession();
  const [busy, setBusy] = useState(false);
  const expired = Number(snap.expiresAt) <= now;
  const token = tokenOf(snap.token);
  const status = snap.settled ? (expired && tab === "outbox" ? "done" : "opened") : expired ? "expired" : timeLeft(snap.expiresAt, now);

  async function reclaim() {
    if (!s.wallet) return;
    setBusy(true);
    try {
      await send(s.wallet, "reclaimSnap", [snap.id]);
      s.toast(`${money(snap.amount, token)} came back to you`);
      onChanged();
      s.refresh();
    } catch (e) {
      s.toast(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <li>
      <Card className="flex items-center gap-3">
        <div
          className={`h-11 w-11 shrink-0 rounded-xl ${
            snap.settled ? "border-2 border-white/30" : expired ? "bg-white/20" : "bg-[var(--accent)]"
          }`}
        />
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{label}</p>
          <p className="text-sm text-white/60">
            {snap.amount > 0n ? `${money(snap.amount, token)} · ` : ""}
            {status}
          </p>
        </div>
        {tab === "inbox" && (
          <Button variant={snap.settled || expired ? "ghost" : "primary"} className="px-3 py-2 text-sm" onClick={onOpen}>
            View
          </Button>
        )}
        {tab === "outbox" && !snap.settled && expired && snap.amount > 0n && (
          <Button variant="ghost" className="px-3 py-2 text-sm" busy={busy} onClick={reclaim}>
            Take back
          </Button>
        )}
      </Card>
    </li>
  );
}

/** Shows the photo and lets the recipient hold to open the money. */
function SnapViewer({ snap, fromName, onClose }: { snap: Snap; fromName: string; onClose: () => void }) {
  const s = useSession();
  const [img, setImg] = useState<string | null>(null);
  const [caption, setCaption] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [settled, setSettled] = useState(snap.settled);
  const [progress, setProgress] = useState(0);
  const [opening, setOpening] = useState(false);
  const [txHash, setTxHash] = useState<string | null>(null);
  const holdTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const held = useRef(0);
  const fired = useRef(false);
  const token = tokenOf(snap.token);
  const expired = Number(snap.expiresAt) <= Date.now() / 1000;

  useEffect(() => {
    let url: string | null = null;
    (async () => {
      try {
        const { caption, image } = await snapContent(snap);
        setCaption(caption);
        let bytes: Uint8Array | null = image;
        // Private snaps are encrypted to the recipient (JPEGs start with FF D8).
        if (image[0] !== 0xff && s.key) bytes = await decrypt(image, s.key);
        if (!bytes) throw new Error("This private snap isn't for this wallet");
        url = jpegUrl(bytes);
        setImg(url);
      } catch (e) {
        setError(errorText(e));
      }
    })();
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [snap, s.key]);

  async function openMoney() {
    if (!s.wallet) return;
    setOpening(true);
    try {
      const r = await send(s.wallet, "openSnap", [snap.id]);
      setTxHash(r.transactionHash);
      setSettled(true);
      setProgress(100);
      s.toast(`+${money(snap.amount, token)} 💸`);
      s.refresh();
    } catch (e) {
      setError(errorText(e));
      setProgress(0);
    } finally {
      setOpening(false);
    }
  }

  // Hold for ~0.8 s to open; letting go early cancels.
  function startHold() {
    if (settled || opening || expired || snap.amount === 0n || fired.current) return;
    clearHold();
    held.current = 0;
    holdTimer.current = setInterval(() => {
      held.current = Math.min(held.current + 6, 100);
      setProgress(held.current);
      if (held.current >= 100 && !fired.current) {
        fired.current = true; // exactly one transaction per hold
        clearHold();
        openMoney().finally(() => {
          fired.current = false;
        });
      }
    }, 45);
  }
  function clearHold() {
    if (holdTimer.current) clearInterval(holdTimer.current);
    holdTimer.current = null;
  }
  function stopHold() {
    clearHold();
    if (!fired.current) {
      held.current = 0;
      setProgress(0);
    }
  }

  async function react(id: number) {
    if (!s.wallet) return;
    try {
      const tip = (await import("viem")).parseEther(REACTIONS.find((r) => r.id === id)!.tip);
      await send(s.wallet, "react", [snap.id, id], tip);
      s.toast("Reaction sent");
      s.refresh();
    } catch (e) {
      s.toast(errorText(e));
    }
  }

  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-black">
      <div className="flex items-center justify-between p-4">
        <p className="font-semibold">{fromName}</p>
        <button onClick={onClose} className="rounded-full bg-white/10 px-4 py-2">
          Close
        </button>
      </div>
      <div className="flex flex-1 items-center justify-center px-4">
        {img ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={img} alt="snap" className="max-h-[60dvh] w-full rounded-3xl object-contain" />
        ) : error ? (
          <p className="text-red-300">{error}</p>
        ) : (
          <p className="text-white/50">Loading photo from QIE…</p>
        )}
      </div>
      {caption && <p className="px-6 pt-3 text-center text-lg">{caption}</p>}
      <div className="space-y-3 p-6">
        {snap.amount > 0n && (
          <button
            onPointerDown={startHold}
            onPointerUp={stopHold}
            onPointerLeave={stopHold}
            disabled={settled || expired || opening}
            className="relative w-full overflow-hidden rounded-2xl bg-white/10 py-4 text-lg font-bold select-none"
          >
            <span
              className="absolute inset-y-0 left-0 bg-[var(--accent)] transition-[width]"
              style={{ width: `${settled ? 100 : progress}%` }}
            />
            <span className={`relative ${settled || progress > 50 ? "text-black" : ""}`}>
              {settled
                ? `Opened · ${money(snap.amount, token)}`
                : expired
                  ? "Expired: money went back"
                  : opening
                    ? "Confirming on QIE…"
                    : `Hold to open ${money(snap.amount, token)}`}
            </span>
          </button>
        )}
        {txHash && (
          <a className="block text-center text-sm text-white/50 underline" href={explorerTx(txHash)} target="_blank">
            View transaction
          </a>
        )}
        <div className="flex justify-center gap-3">
          {REACTIONS.map((r) => (
            <button key={r.id} onClick={() => react(r.id)} className="rounded-full bg-white/10 px-4 py-2 text-xl">
              {r.emoji} <span className="text-xs text-white/60">{r.tip}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
