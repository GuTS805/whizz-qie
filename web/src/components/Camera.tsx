"use client";

import { useEffect, useRef, useState } from "react";
import { bytesToHex, isAddress, parseUnits, zeroAddress, type Address } from "viem";

import { TOKENS, type Token } from "@/lib/chain";
import { encrypt } from "@/lib/crypto";
import { addressOfName, encryptionKeyOf, names } from "@/lib/data";
import { errorText, money } from "@/lib/format";
import { compressFile, compressImage, jpegUrl } from "@/lib/image";
import { useSession } from "@/lib/session";
import { ensureAllowance, send } from "@/lib/tx";
import { publicClient, WHIZZ_ADDRESS } from "@/lib/chain";
import { whizzAbi } from "@/lib/abi";

import { Button, Card, Input } from "./ui";

const DURATIONS = [
  { label: "2 min", sec: 120n },
  { label: "1 hour", sec: 3600n },
  { label: "24 hours", sec: 86400n },
];

export function Camera({ onSent }: { onSent: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [camError, setCamError] = useState<string | null>(null);
  const [photo, setPhoto] = useState<Uint8Array | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [facing, setFacing] = useState<"user" | "environment">("environment");

  useEffect(() => {
    if (photo) return;
    let stream: MediaStream | null = null;
    navigator.mediaDevices
      ?.getUserMedia({ video: { facingMode: facing }, audio: false })
      .then((st) => {
        stream = st;
        if (video.current) video.current.srcObject = st;
        setCamError(null);
      })
      .catch(() => setCamError("Camera not available. You can pick a photo instead."));
    return () => stream?.getTracks().forEach((t) => t.stop());
  }, [photo, facing]);

  async function shoot() {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    try {
      setPhoto(await compressImage(v, v.videoWidth, v.videoHeight));
    } catch (e) {
      setCamError(errorText(e));
    }
  }

  useEffect(() => {
    if (!photo) return;
    const url = jpegUrl(photo);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  if (photo && preview) {
    return <SendForm photo={photo} preview={preview} onBack={() => setPhoto(null)} onSent={onSent} />;
  }

  return (
    <div className="space-y-4">
      <div className="relative aspect-[3/4] overflow-hidden rounded-3xl bg-white/5">
        <video ref={video} autoPlay playsInline muted className="h-full w-full object-cover" />
        {camError && <p className="absolute inset-x-4 top-1/2 text-center text-white/70">{camError}</p>}
        <button
          onClick={() => setFacing((f) => (f === "user" ? "environment" : "user"))}
          className="absolute right-3 top-3 rounded-full bg-black/50 px-3 py-2 text-sm"
        >
          Flip
        </button>
      </div>
      <div className="flex items-center justify-center gap-6">
        <label className="cursor-pointer rounded-full bg-white/10 px-4 py-3 text-sm">
          Gallery
          <input
            type="file"
            accept="image/*"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              try {
                setPhoto(await compressFile(f));
              } catch (err) {
                setCamError(errorText(err));
              }
            }}
          />
        </label>
        <button
          onClick={shoot}
          aria-label="Take photo"
          className="h-20 w-20 rounded-full border-4 border-white bg-[var(--accent)] active:scale-95"
        />
        <div className="w-[76px]" />
      </div>
    </div>
  );
}

function SendForm({
  photo,
  preview,
  onBack,
  onSent,
}: {
  photo: Uint8Array;
  preview: string;
  onBack: () => void;
  onSent: () => void;
}) {
  const s = useSession();
  const [to, setTo] = useState("");
  const [friends, setFriends] = useState<{ address: Address; name: string }[]>([]);
  const [amount, setAmount] = useState("");
  const [token, setToken] = useState<Token>(TOKENS[0]);
  const [duration, setDuration] = useState(DURATIONS[1].sec);
  const [caption, setCaption] = useState("");
  const [isPrivate, setIsPrivate] = useState(true);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!s.address || !WHIZZ_ADDRESS) return;
    publicClient
      .readContract({ address: WHIZZ_ADDRESS, abi: whizzAbi, functionName: "friendsOf", args: [s.address] })
      .then(async (list) => {
        const n = await names([...list]);
        setFriends(list.map((a) => ({ address: a, name: n[a.toLowerCase()] })));
      })
      .catch(() => {});
  }, [s.address]);

  async function go() {
    if (!s.wallet) return;
    setBusy(true);
    setError(null);
    try {
      const recipient = isAddress(to) ? (to as Address) : await addressOfName(to);
      if (!recipient) throw new Error(`No one is called @${to.replace(/^@/, "")}`);
      const value = amount ? parseUnits(amount, token.decimals) : 0n;

      let image = photo;
      if (isPrivate) {
        const key = await encryptionKeyOf(recipient);
        if (!key) throw new Error("This person can't receive private snaps yet. Turn off Private.");
        image = await encrypt(photo, key);
      }
      if (image.length > 8192) throw new Error("Photo is too large");

      if (token.address !== zeroAddress && value > 0n) {
        setStatus(`Allowing Whizz to send your ${token.symbol}…`);
        await ensureAllowance(s.wallet, token.address, value);
      }
      setStatus("Sending on QIE…");
      await send(
        s.wallet,
        "sendSnap",
        [recipient, token.address, value, duration, caption.trim(), bytesToHex(image)],
        token.address === zeroAddress ? value : undefined,
      );
      s.toast(value > 0n ? `Snap sent with ${money(value, token)} ⚡` : "Snap sent ⚡");
      s.refresh();
      onSent();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
      setStatus(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="relative">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={preview} alt="your snap" className="max-h-[38dvh] w-full rounded-3xl object-contain bg-white/5" />
        <button onClick={onBack} className="absolute left-3 top-3 rounded-full bg-black/60 px-3 py-2 text-sm">
          Retake
        </button>
        <span className="absolute bottom-3 right-3 rounded-full bg-black/60 px-3 py-1 text-xs">
          {(photo.length / 1024).toFixed(1)} KB on-chain
        </span>
      </div>
      <Input placeholder="Caption (optional)" maxLength={140} value={caption} onChange={(e) => setCaption(e.target.value)} />
      <Card className="space-y-3">
        <Input placeholder="To: @username" value={to} onChange={(e) => setTo(e.target.value.trim())} />
        {friends.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {friends.map((f) => (
              <button
                key={f.address}
                onClick={() => setTo(f.name || f.address)}
                className={`rounded-full px-3 py-1 text-sm ${to === f.name ? "bg-white text-black" : "bg-white/10"}`}
              >
                @{f.name}
              </button>
            ))}
          </div>
        )}
      </Card>
      <Card className="space-y-3">
        <div className="flex gap-2">
          <Input
            inputMode="decimal"
            placeholder="Attach money (optional)"
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))}
          />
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
        <div className="flex gap-2">
          {DURATIONS.map((d) => (
            <button
              key={d.label}
              onClick={() => setDuration(d.sec)}
              className={`flex-1 rounded-full py-2 text-sm ${duration === d.sec ? "bg-white text-black" : "bg-white/10"}`}
            >
              {d.label}
            </button>
          ))}
        </div>
        <p className="text-xs text-white/50">If they don&apos;t open it in time, the money comes back to you.</p>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={isPrivate} onChange={(e) => setIsPrivate(e.target.checked)} />
          Private: only they can see the photo (end-to-end encrypted)
        </label>
      </Card>
      <Button className="w-full" onClick={go} busy={busy} disabled={!to}>
        Send snap
      </Button>
      {status && <p className="text-center text-white/70">{status}</p>}
      {error && <p className="text-center text-red-300">{error}</p>}
    </div>
  );
}
