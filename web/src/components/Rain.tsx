"use client";

import { QRCodeSVG } from "qrcode.react";
import { useCallback, useEffect, useState } from "react";
import { parseEventLogs, parseUnits, zeroAddress } from "viem";

import { TOKENS, tokenOf, type Token } from "@/lib/chain";
import { nameOf, rainCaption, readRain, type Rain as RainT } from "@/lib/data";
import { errorText, money, timeLeft } from "@/lib/format";
import { useSession } from "@/lib/session";
import { ensureAllowance, send } from "@/lib/tx";
import { publicClient, WHIZZ_ADDRESS } from "@/lib/chain";
import { whizzAbi } from "@/lib/abi";

import { Button, Card, Input, Title } from "./ui";

/** Whizz Rain: split a pot into drops a whole room catches by scanning a QR code. */
export function Rain({ rainId, onRainId }: { rainId: bigint | null; onRainId: (id: bigint | null) => void }) {
  if (rainId) return <RainView id={rainId} onBack={() => onRainId(null)} />;
  return <StartRain onStarted={onRainId} />;
}

function StartRain({ onStarted }: { onStarted: (id: bigint) => void }) {
  const s = useSession();
  const [perDrop, setPerDrop] = useState("0.05");
  const [drops, setDrops] = useState("10");
  const [caption, setCaption] = useState("");
  const [token, setToken] = useState<Token>(TOKENS[0]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const per = (() => {
    try {
      return perDrop ? parseUnits(perDrop, token.decimals) : 0n;
    } catch {
      return 0n;
    }
  })();
  const n = Math.max(0, Math.min(500, Number(drops) || 0));
  const total = per * BigInt(n);

  async function go() {
    if (!s.wallet) return;
    setBusy(true);
    setError(null);
    try {
      if (token.address !== zeroAddress) await ensureAllowance(s.wallet, token.address, total);
      const r = await send(
        s.wallet,
        "startRain",
        [token.address, per, n, 3600n, caption.trim()],
        token.address === zeroAddress ? total : undefined,
      );
      const [started] = parseEventLogs({ abi: whizzAbi, logs: r.logs, eventName: "RainStarted" });
      if (!started) throw new Error("Rain started but its id was not found in the receipt");
      onStarted(started.args.id);
      s.refresh();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <Title>Make it rain 🌧️</Title>
      <p className="text-white/60">
        Split money into drops. Everyone in the room scans the QR code and catches one. Uncaught drops come back to you
        after an hour.
      </p>
      <Card className="space-y-3">
        <div className="flex gap-2">
          <Input inputMode="decimal" value={perDrop} onChange={(e) => setPerDrop(e.target.value.replace(/[^0-9.]/g, ""))} />
          <select
            value={token.address}
            onChange={(e) => setToken(TOKENS.find((t) => t.address === e.target.value)!)}
            className="rounded-2xl bg-white/10 px-3"
          >
            {TOKENS.map((t) => (
              <option key={t.address} value={t.address} className="text-black">
                {t.symbol}
              </option>
            ))}
          </select>
        </div>
        <label className="block text-sm text-white/60">
          per drop ×
          <Input inputMode="numeric" value={drops} onChange={(e) => setDrops(e.target.value.replace(/\D/g, ""))} />
        </label>
        <Input placeholder="Caption (optional)" maxLength={140} value={caption} onChange={(e) => setCaption(e.target.value)} />
        <p className="font-semibold">Total: {money(total, token)}</p>
      </Card>
      <Button className="w-full" onClick={go} busy={busy} disabled={total === 0n || n === 0}>
        Start rain
      </Button>
      {error && <p className="text-center text-red-300">{error}</p>}
    </div>
  );
}

function RainView({ id, onBack }: { id: bigint; onBack: () => void }) {
  const s = useSession();
  const [rain, setRain] = useState<RainT | null>(null);
  const [caption, setCaption] = useState("");
  const [host, setHost] = useState("");
  const [caught, setCaught] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));

  const load = useCallback(async () => {
    try {
      const r = await readRain(id);
      setRain(r);
      if (s.address) {
        setCaught(
          await publicClient.readContract({
            address: WHIZZ_ADDRESS!,
            abi: whizzAbi,
            functionName: "caughtDrop",
            args: [id, s.address],
          }),
        );
      }
    } catch (e) {
      setError(errorText(e));
    }
  }, [id, s.address]);

  useEffect(() => {
    load();
    const t = setInterval(load, 4_000);
    const c = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1_000);
    return () => {
      clearInterval(t);
      clearInterval(c);
    };
  }, [load]);

  useEffect(() => {
    if (!rain) return;
    rainCaption(rain).then(setCaption).catch(() => {});
    nameOf(rain.from).then(setHost).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rain?.id]);

  if (!rain) return <p className="text-center text-white/60">{error ?? "Loading rain…"}</p>;

  const token = tokenOf(rain.token);
  const mine = s.address?.toLowerCase() === rain.from.toLowerCase();
  const over = rain.ended || rain.caught >= rain.drops || Number(rain.expiresAt) <= now;
  const link = typeof window !== "undefined" ? `${window.location.origin}/?rain=${id}` : "";

  async function act(fn: "catchDrop" | "endRain") {
    if (!s.wallet) return;
    setBusy(true);
    setError(null);
    try {
      await send(s.wallet, fn, [id]);
      s.toast(fn === "catchDrop" ? `Caught ${money(rain!.perDrop, token)} 💧` : "Rain ended, leftovers returned");
      await load();
      s.refresh();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4 text-center">
      <button onClick={onBack} className="text-sm text-white/60 underline">
        ← New rain
      </button>
      <h2 className="text-2xl font-black">{host ? `@${host}` : "Someone"} is making it rain</h2>
      {caption && <p className="text-lg">{caption}</p>}
      <div className="text-5xl font-black text-[var(--accent)]">
        {rain.drops - rain.caught}
        <span className="text-xl text-white/60"> / {rain.drops} drops left</span>
      </div>
      <p className="text-white/60">
        {money(rain.perDrop, token)} each · {over ? "over" : timeLeft(rain.expiresAt, now)}
      </p>
      <div className="h-3 overflow-hidden rounded-full bg-white/10">
        <div className="h-full bg-[var(--accent)] transition-all" style={{ width: `${(rain.caught / rain.drops) * 100}%` }} />
      </div>
      {mine ? (
        <>
          {!over && (
            <div className="mx-auto w-fit rounded-3xl bg-white p-4">
              <QRCodeSVG value={link} size={200} />
            </div>
          )}
          <p className="break-all text-xs text-white/40">{link}</p>
          {!rain.ended && (
            <Button variant="ghost" className="w-full" busy={busy} onClick={() => act("endRain")}>
              End rain &amp; take back leftovers
            </Button>
          )}
        </>
      ) : (
        <Button className="w-full text-lg" busy={busy} disabled={over || caught} onClick={() => act("catchDrop")}>
          {caught ? "You caught one 💧" : over ? "Rain is over" : "Catch a drop"}
        </Button>
      )}
      {error && <p className="text-red-300">{error}</p>}
    </div>
  );
}
