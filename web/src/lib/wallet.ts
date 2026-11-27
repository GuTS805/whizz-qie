"use client";

import { secp256k1 } from "@noble/curves/secp256k1";
import { bytesToHex, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";

/**
 * Whizz makes a wallet in the browser so a new user can start in one tap,
 * without installing anything. The key stays on this device; the Wallet
 * screen lets people back it up and restore it.
 */
const KEY = "whizz-qie:key";

function read(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function loadKey(): Hex | null {
  const k = read();
  return k && /^0x[0-9a-fA-F]{64}$/.test(k) ? (k as Hex) : null;
}

export function saveKey(key: Hex) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error("Not a private key");
  localStorage.setItem(KEY, key); // throws if storage is blocked: the caller shows it
}

export function newKey(): Hex {
  const key = generatePrivateKey();
  saveKey(key);
  return key;
}

export function forgetKey() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* nothing stored */
  }
}

/** Accepts a key with or without 0x. */
export function parseKey(input: string): Hex {
  const t = input.trim();
  const k = (t.startsWith("0x") ? t : `0x${t}`) as Hex;
  if (!/^0x[0-9a-fA-F]{64}$/.test(k)) throw new Error("That is not a 64-character private key");
  privateKeyToAccount(k); // throws on an invalid curve point
  return k;
}

export const accountOf = (key: Hex): PrivateKeyAccount => privateKeyToAccount(key);

/** 64-byte public key (no 0x04 prefix), as the contract's register() expects. */
export function publicKey64(key: Hex): Hex {
  const full = secp256k1.getPublicKey(key.slice(2), false);
  return bytesToHex(full.slice(1));
}
