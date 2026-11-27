"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Address } from "viem";

import { whizzAbi } from "@/lib/abi";
import { publicClient, WHIZZ_ADDRESS } from "@/lib/chain";
import { decryptEither, encryptForBoth } from "@/lib/crypto";
import { addressOfName, chatLines, encryptionKeyOf, names } from "@/lib/data";
import { errorText } from "@/lib/format";
import { useSession } from "@/lib/session";
import { send } from "@/lib/tx";
import { publicKey64 } from "@/lib/wallet";

import { Button, Card, Empty, Input, Title } from "./ui";

type Person = { address: Address; name: string };

export function Friends() {
  const s = useSession();
  const [people, setPeople] = useState<Person[] | null>(null);
  const [add, setAdd] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [chat, setChat] = useState<Person | null>(null);
  const [friendsOnly, setFriendsOnly] = useState(false);

  const load = useCallback(async () => {
    if (!s.address || !WHIZZ_ADDRESS) return;
    const c = { address: WHIZZ_ADDRESS, abi: whizzAbi } as const;
    const [friends, partners, fo] = await Promise.all([
      publicClient.readContract({ ...c, functionName: "friendsOf", args: [s.address] }),
      publicClient.readContract({ ...c, functionName: "chatPartners", args: [s.address] }),
      publicClient.readContract({ ...c, functionName: "friendsOnly", args: [s.address] }),
    ]);
    const all = [...new Map([...friends, ...partners].map((a) => [a.toLowerCase(), a])).values()];
    const n = await names(all);
    setPeople(all.map((a) => ({ address: a, name: n[a.toLowerCase()] })));
    setFriendsOnly(fo);
  }, [s.address]);

  useEffect(() => {
    load().catch((e) => setError(errorText(e)));
  }, [load]);

  async function addFriend() {
    if (!s.wallet) return;
    setBusy(true);
    setError(null);
    try {
      const a = await addressOfName(add);
      if (!a) throw new Error(`No one is called @${add.replace(/^@/, "")}`);
      await send(s.wallet, "addFriend", [a]);
      setAdd("");
      s.toast(`Added @${add.replace(/^@/, "")}`);
      await load();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function toggleFriendsOnly() {
    if (!s.wallet) return;
    try {
      await send(s.wallet, "setFriendsOnly", [!friendsOnly]);
      setFriendsOnly(!friendsOnly);
    } catch (e) {
      s.toast(errorText(e));
    }
  }

  if (chat) return <Chat other={chat} onBack={() => setChat(null)} />;

  return (
    <div className="space-y-4">
      <Title>Friends</Title>
      <Card className="flex gap-2">
        <Input placeholder="@username" value={add} onChange={(e) => setAdd(e.target.value.trim().toLowerCase())} />
        <Button onClick={addFriend} busy={busy} disabled={add.length < 3}>
          Add
        </Button>
      </Card>
      {error && <p className="text-red-300">{error}</p>}
      {people === null ? (
        <Empty>Loading…</Empty>
      ) : people.length === 0 ? (
        <Empty>No friends yet. Add someone by their username.</Empty>
      ) : (
        <ul className="space-y-2">
          {people.map((p) => (
            <li key={p.address}>
              <Card className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--accent)] font-bold text-black">
                  {(p.name || "?")[0].toUpperCase()}
                </div>
                <p className="flex-1 font-semibold">@{p.name || p.address.slice(0, 8)}</p>
                <Button variant="ghost" className="px-3 py-2 text-sm" onClick={() => setChat(p)}>
                  Chat
                </Button>
              </Card>
            </li>
          ))}
        </ul>
      )}
      <label className="flex items-center gap-2 text-sm text-white/70">
        <input type="checkbox" checked={friendsOnly} onChange={toggleFriendsOnly} />
        Only friends can send me snaps and messages
      </label>
    </div>
  );
}

type Line = { mine: boolean; text: string; key: string };

function Chat({ other, onBack }: { other: Person; onBack: () => void }) {
  const s = useSession();
  const [lines, setLines] = useState<Line[] | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    if (!s.address || !s.key) return;
    const raw = await chatLines(s.address, other.address);
    const out = await Promise.all(
      raw.map(async (l) => ({
        mine: l.from.toLowerCase() === s.address!.toLowerCase(),
        text: (await decryptEither(l.data, s.key!)) ?? "🔒 (can't decrypt)",
        key: `${l.block}-${l.logIndex}`,
      })),
    );
    setLines(out);
  }, [s.address, s.key, other.address]);

  useEffect(() => {
    load().catch((e) => setError(errorText(e)));
    const t = setInterval(() => load().catch(() => {}), 5_000);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => bottom.current?.scrollIntoView({ behavior: "smooth" }), [lines?.length]);

  async function sendLine() {
    if (!s.wallet || !s.key || !text.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const theirKey = await encryptionKeyOf(other.address);
      if (!theirKey) throw new Error("They haven't set up encrypted chat yet");
      const data = await encryptForBoth(text.trim(), theirKey, publicKey64(s.key));
      await send(s.wallet, "sendMessage", [other.address, data]);
      setText("");
      await load();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex h-[calc(100dvh-10rem)] flex-col">
      <div className="mb-3 flex items-center gap-3">
        <button onClick={onBack} className="rounded-full bg-white/10 px-3 py-2 text-sm">
          ←
        </button>
        <p className="font-bold">@{other.name}</p>
        <span className="text-xs text-white/40">end-to-end encrypted · on QIE</span>
      </div>
      <div className="flex-1 space-y-2 overflow-y-auto">
        {lines === null ? (
          <Empty>Loading…</Empty>
        ) : lines.length === 0 ? (
          <Empty>Say hi 👋</Empty>
        ) : (
          lines.map((l) => (
            <div key={l.key} className={`flex ${l.mine ? "justify-end" : ""}`}>
              <p
                className={`max-w-[80%] rounded-2xl px-4 py-2 ${l.mine ? "bg-[var(--accent)] text-black" : "bg-white/10"}`}
              >
                {l.text}
              </p>
            </div>
          ))
        )}
        <div ref={bottom} />
      </div>
      {error && <p className="py-2 text-red-300">{error}</p>}
      <div className="mt-3 flex gap-2">
        <Input
          placeholder="Message"
          value={text}
          maxLength={500}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && sendLine()}
        />
        <Button onClick={sendLine} busy={busy} disabled={!text.trim()}>
          Send
        </Button>
      </div>
    </div>
  );
}
