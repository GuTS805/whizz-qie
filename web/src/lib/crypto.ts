import { secp256k1 } from "@noble/curves/secp256k1";
import { hkdf } from "@noble/hashes/hkdf";
import { sha256 } from "@noble/hashes/sha2";
import { bytesToHex, hexToBytes, type Hex } from "viem";

/**
 * End-to-end encryption for private snaps and chat.
 * Format: 0x01 | ephemeral pubkey (33) | iv (12) | AES-256-GCM ciphertext.
 * Only the holder of the recipient's wallet key can read it; the sender keeps
 * a copy readable by encrypting a second time to themselves (see encryptForBoth).
 */
const VERSION = 1;

async function aesKey(shared: Uint8Array) {
  const raw = hkdf(sha256, shared.slice(1), undefined, "whizz-qie-v1", 32);
  return crypto.subtle.importKey("raw", new Uint8Array(raw), "AES-GCM", false, ["encrypt", "decrypt"]);
}

/** @param recipientKey64 the 64-byte key from the contract's encryptionKey(). */
export async function encrypt(plain: Uint8Array, recipientKey64: Hex): Promise<Uint8Array> {
  const recipient = new Uint8Array(65);
  recipient[0] = 4;
  recipient.set(hexToBytes(recipientKey64), 1);
  const eph = secp256k1.utils.randomPrivateKey();
  const key = await aesKey(secp256k1.getSharedSecret(eph, recipient, true));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new Uint8Array(plain)));
  const out = new Uint8Array(1 + 33 + 12 + ct.length);
  out[0] = VERSION;
  out.set(secp256k1.getPublicKey(eph, true), 1);
  out.set(iv, 34);
  out.set(ct, 46);
  return out;
}

/** Returns null if this wallet can't read it (not for us, or tampered). */
export async function decrypt(box: Uint8Array, privateKey: Hex): Promise<Uint8Array | null> {
  if (box.length < 47 || box[0] !== VERSION) return null;
  try {
    const key = await aesKey(secp256k1.getSharedSecret(privateKey.slice(2), box.slice(1, 34), true));
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: box.slice(34, 46) }, key, box.slice(46));
    return new Uint8Array(plain);
  } catch {
    return null;
  }
}

/** Chat payload: two boxes (recipient's and sender's own copy), length-prefixed. */
export async function encryptForBoth(text: string, theirKey: Hex, myKey: Hex): Promise<Hex> {
  const plain = new Uint8Array(new TextEncoder().encode(text));
  const a = await encrypt(plain, theirKey);
  const b = await encrypt(plain, myKey);
  const out = new Uint8Array(2 + a.length + b.length);
  out[0] = a.length >> 8;
  out[1] = a.length & 0xff;
  out.set(a, 2);
  out.set(b, 2 + a.length);
  return bytesToHex(out);
}

export async function decryptEither(data: Hex, privateKey: Hex): Promise<string | null> {
  const bytes = hexToBytes(data);
  if (bytes.length < 2) return null;
  const n = (bytes[0] << 8) | bytes[1];
  for (const box of [bytes.slice(2, 2 + n), bytes.slice(2 + n)]) {
    const plain = await decrypt(box, privateKey);
    if (plain) return new TextDecoder().decode(plain);
  }
  return null;
}
