"use client";

import { QRCodeSVG } from "qrcode.react";
import { useState } from "react";
import { isAddress, parseUnits, zeroAddress, type Address } from "viem";

import { explorerAddress, NATIVE, STABLE, TOKENS, type Token } from "@/lib/chain";
import { errorText, money } from "@/lib/format";
import { requestDrip, useSession } from "@/lib/session";
import { erc20Abi } from "@/lib/tx";
import { publicClient } from "@/lib/chain";
import { forgetKey } from "@/lib/wallet";

import { Button, Card, Input, Title } from "./ui";

export function Wallet() {
  const s = useSession();
  const [showKey, setShowKey] = useState(false);
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const [token, setToken] = useState<Token>(NATIVE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!s.address || !s.key) return null;

  async function withdraw() {
    if (!s.wallet) return;
    setBusy(true);
    setError(null);
    try {
      if (!isAddress(to)) throw new Error("Enter a valid 0x address on QIE mainnet");
      const value = parseUnits(amount, token.decimals);
      const hash =
        token.address === zeroAddress
          ? await s.wallet.sendTransaction({ to: to as Address, value })
          : await s.wallet.writeContract({
              address: token.address,
              abi: erc20Abi,
              functionName: "transfer",
              args: [to as Address, value],
            });
      const r = await publicClient.waitForTransactionReceipt({ hash });
      if (r.status !== "success") throw new Error("Transfer failed");
      s.toast(`Sent ${money(value, token)}`);
      setAmount("");
      s.refresh();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <Title>Wallet</Title>
      <Card className="text-center">
        <p className="text-sm text-white/60">@{s.name}</p>
        <p className="text-3xl font-black">{money(s.balance, NATIVE)}</p>
        {STABLE && <p className="text-xl font-bold text-white/80">{money(s.stableBalance, STABLE)}</p>}
      </Card>

      <Card className="space-y-3 text-center">
        <p className="font-semibold">Receive (QIE mainnet only)</p>
        <div className="mx-auto w-fit rounded-2xl bg-white p-3">
          <QRCodeSVG value={s.address} size={150} />
        </div>
        <button
          className="break-all text-sm text-white/70 underline"
          onClick={() => navigator.clipboard?.writeText(s.address!).then(() => s.toast("Address copied"))}
        >
          {s.address}
        </button>
        <div className="flex gap-2">
          <a className="flex-1 rounded-2xl bg-white/10 py-2 text-sm" href={explorerAddress(s.address)} target="_blank">
            Explorer
          </a>
          <button
            className="flex-1 rounded-2xl bg-white/10 py-2 text-sm"
            onClick={async () => s.toast((await requestDrip(s.address!)) ?? "Gas requested")}
          >
            Get free gas
          </button>
        </div>
      </Card>

      <Card className="space-y-3">
        <p className="font-semibold">Send out</p>
        <Input placeholder="0x address" value={to} onChange={(e) => setTo(e.target.value.trim())} />
        <div className="flex gap-2">
          <Input
            inputMode="decimal"
            placeholder="Amount"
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
        <Button variant="ghost" className="w-full" busy={busy} disabled={!to || !amount} onClick={withdraw}>
          Send
        </Button>
        {error && <p className="text-red-300">{error}</p>}
      </Card>

      <Card className="space-y-3">
        <p className="font-semibold">Backup</p>
        <p className="text-sm text-white/60">
          This key is your wallet. Anyone who has it can take your money. Save it somewhere private; never share it.
        </p>
        {showKey ? (
          <p className="select-all break-all rounded-2xl bg-black p-3 font-mono text-xs">{s.key}</p>
        ) : (
          <Button variant="ghost" className="w-full" onClick={() => setShowKey(true)}>
            Show backup key
          </Button>
        )}
        <Button
          variant="danger"
          className="w-full"
          onClick={() => {
            if (confirm("Remove this wallet from this browser? Without your backup key the money is gone.")) {
              forgetKey();
              s.setKey(null);
            }
          }}
        >
          Log out
        </Button>
      </Card>
    </div>
  );
}
