"use client";

import { hexToBytes, type Address, type Hex } from "viem";

import { whizzAbi } from "./abi";
import { publicClient, WHIZZ_ADDRESS } from "./chain";

export type Snap = {
  id: bigint;
  from: Address;
  to: Address;
  expiresAt: bigint;
  settled: boolean;
  sentBlock: bigint;
  token: Address;
  amount: bigint;
};

export type Rain = {
  id: bigint;
  from: Address;
  expiresAt: bigint;
  drops: number;
  caught: number;
  ended: boolean;
  startBlock: bigint;
  token: Address;
  perDrop: bigint;
};

const c = () => {
  if (!WHIZZ_ADDRESS) throw new Error("Contract not deployed yet");
  return { address: WHIZZ_ADDRESS, abi: whizzAbi } as const;
};

export async function readSnap(id: bigint): Promise<Snap> {
  const [from, expiresAt, settled, to, sentBlock, token, amount] = await publicClient.readContract({
    ...c(),
    functionName: "snaps",
    args: [id],
  });
  return { id, from, to, expiresAt, settled, sentBlock, token, amount };
}

export async function snapList(user: Address, box: "inbox" | "outbox", limit = 30n): Promise<Snap[]> {
  const ids = await publicClient.readContract({ ...c(), functionName: box, args: [user, 0n, limit] });
  return Promise.all(ids.map(readSnap));
}

/** Photo + caption live in the SnapSent log, at the block the contract recorded. */
export async function snapContent(snap: Snap): Promise<{ caption: string; image: Uint8Array }> {
  const logs = await publicClient.getContractEvents({
    ...c(),
    eventName: "SnapSent",
    args: { id: snap.id },
    fromBlock: snap.sentBlock,
    toBlock: snap.sentBlock,
  });
  const log = logs[0];
  if (!log?.args.image) throw new Error(`Photo for snap ${snap.id} not found`);
  return { caption: log.args.caption ?? "", image: hexToBytes(log.args.image) };
}

export async function readRain(id: bigint): Promise<Rain> {
  const [from, expiresAt, drops, caught, ended, startBlock, token, perDrop] = await publicClient.readContract({
    ...c(),
    functionName: "rains",
    args: [id],
  });
  if (from === "0x0000000000000000000000000000000000000000") throw new Error("Rain not found");
  return { id, from, expiresAt, drops, caught, ended, startBlock: BigInt(startBlock), token, perDrop };
}

export async function rainCaption(rain: Rain): Promise<string> {
  const logs = await publicClient.getContractEvents({
    ...c(),
    eventName: "RainStarted",
    args: { id: rain.id },
    fromBlock: rain.startBlock,
    toBlock: rain.startBlock,
  });
  return logs[0]?.args.caption ?? "";
}

export async function nameOf(user: Address): Promise<string> {
  return publicClient.readContract({ ...c(), functionName: "nameOf", args: [user] });
}

export async function names(users: Address[]): Promise<Record<string, string>> {
  const unique = [...new Set(users.map((u) => u.toLowerCase() as Address))];
  const found = await Promise.all(unique.map(nameOf));
  return Object.fromEntries(unique.map((u, i) => [u, found[i]]));
}

export async function addressOfName(name: string): Promise<Address | null> {
  const { keccak256, toBytes } = await import("viem");
  const a = await publicClient.readContract({
    ...c(),
    functionName: "ownerOfName",
    args: [keccak256(toBytes(name.trim().toLowerCase().replace(/^@/, "")))],
  });
  return a === "0x0000000000000000000000000000000000000000" ? null : a;
}

export async function encryptionKeyOf(user: Address): Promise<Hex | null> {
  const k = await publicClient.readContract({ ...c(), functionName: "encryptionKey", args: [user] });
  return k && k !== "0x" ? k : null;
}

export type ChatLine = { from: Address; to: Address; data: Hex; block: bigint; logIndex: number };

/** Whole conversation: one log query per recorded block (batched into one HTTP request). */
export async function chatLines(me: Address, other: Address): Promise<ChatLine[]> {
  const id = await publicClient.readContract({ ...c(), functionName: "chatId", args: [me, other] });
  const blocks = await publicClient.readContract({ ...c(), functionName: "chatBlocks", args: [id] });
  const recent = blocks.slice(-60);
  const logs = await Promise.all(
    recent.map((b) =>
      publicClient.getContractEvents({ ...c(), eventName: "MessageSent", args: { chatId: id }, fromBlock: b, toBlock: b }),
    ),
  );
  return logs
    .flat()
    .map((l) => ({
      from: l.args.from!,
      to: l.args.to!,
      data: l.args.data!,
      block: l.blockNumber,
      logIndex: l.logIndex,
    }))
    .sort((a, b) => (a.block === b.block ? a.logIndex - b.logIndex : a.block < b.block ? -1 : 1));
}
