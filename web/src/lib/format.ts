import { BaseError, ContractFunctionRevertedError, formatUnits } from "viem";

import type { Token } from "./chain";

export function money(amount: bigint, token: Token, maxDecimals = 4): string {
  const n = Number(formatUnits(amount, token.decimals));
  const s = n.toLocaleString("en-US", { maximumFractionDigits: n !== 0 && n < 0.0001 ? 8 : maxDecimals });
  return `${s} ${token.symbol}`;
}

export const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

export function timeLeft(expiresAt: bigint, nowSec: number): string {
  const s = Number(expiresAt) - nowSec;
  if (s <= 0) return "expired";
  if (s < 60) return `${s}s left`;
  if (s < 3600) return `${Math.floor(s / 60)}m left`;
  if (s < 86400) return `${Math.floor(s / 3600)}h left`;
  return `${Math.floor(s / 86400)}d left`;
}

/** Turns viem/RPC errors into one readable line. */
export function errorText(e: unknown): string {
  const err = e as { shortMessage?: string; message?: string };
  const reverted = e instanceof BaseError ? e.walk((x) => x instanceof ContractFunctionRevertedError) : null;
  const name = reverted instanceof ContractFunctionRevertedError ? reverted.data?.errorName : undefined;
  const known: Record<string, string> = {
    NameTaken: "That username is taken",
    InvalidName: "Usernames are 3–20 characters: a–z, 0–9 and _",
    FriendsOnly: "This person only accepts snaps from friends",
    Blocked: "You can't contact this person",
    Expired: "This snap has expired",
    AlreadySettled: "Already opened or returned",
    AlreadyCaught: "You already caught a drop from this rain",
    RainOver: "This rain is over",
    NoName: "Pick a username first",
    AlreadyFriends: "Already friends",
    TooLarge: "Too large to send",
  };
  if (name && known[name]) return known[name];
  const msg = err?.shortMessage ?? err?.message ?? String(e);
  if (/insufficient funds/i.test(msg)) return "Not enough QIE for this (including gas)";
  return msg.split("\n")[0].slice(0, 160);
}
