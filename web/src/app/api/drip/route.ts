import { NextResponse } from "next/server";
import { createPublicClient, createWalletClient, formatEther, http, isAddress, parseEther, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";

import { chain as qie } from "@/lib/chain";

/**
 * Gives a new Whizz wallet a little QIE for gas, so people can start without
 * buying crypto first. Mainnet QIE is real money, so it is limited:
 * - only wallets that are low (below half a drip) get one,
 * - each wallet at most MAX_PER_WALLET drips, each IP at most MAX_PER_IP per day,
 * - the faucet stops when it falls under FAUCET_FLOOR.
 * Counters are in memory, so a server restart resets them (best effort).
 */
const DRIP = parseEther(process.env.DRIP_AMOUNT ?? "0.005");
const FAUCET_FLOOR = parseEther(process.env.FAUCET_FLOOR ?? "0.05");
const MAX_PER_WALLET = 3;
const MAX_PER_IP = 5;
const DAY = 24 * 3600 * 1000;

const perWallet = new Map<string, number>();
const perIp = new Map<string, { count: number; since: number }>();

const pc = createPublicClient({ chain: qie, transport: http() });

export async function POST(req: Request) {
  const key = process.env.FAUCET_PRIVATE_KEY;
  if (!key) return NextResponse.json({ error: "Gas drip is not configured" }, { status: 503 });

  let address: string | undefined;
  try {
    ({ address } = await req.json());
  } catch {
    return NextResponse.json({ error: "Bad request" }, { status: 400 });
  }
  if (!address || !isAddress(address)) return NextResponse.json({ error: "Bad address" }, { status: 400 });
  const to = address.toLowerCase() as Address;

  const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "unknown";
  const now = Date.now();
  const ipRec = perIp.get(ip);
  const ipCount = ipRec && now - ipRec.since < DAY ? ipRec.count : 0;
  if (ipCount >= MAX_PER_IP) return NextResponse.json({ error: "Daily gas limit reached for this network" }, { status: 429 });
  if ((perWallet.get(to) ?? 0) >= MAX_PER_WALLET) {
    return NextResponse.json({ error: "This wallet already got its free gas" }, { status: 429 });
  }

  const balance = await pc.getBalance({ address: to });
  if (balance >= DRIP / 2n) return NextResponse.json({ skipped: true, balance: formatEther(balance) });

  const faucet = privateKeyToAccount(key.startsWith("0x") ? (key as `0x${string}`) : `0x${key}`);
  const faucetBalance = await pc.getBalance({ address: faucet.address });
  if (faucetBalance < FAUCET_FLOOR + DRIP) {
    return NextResponse.json({ error: "Free gas has run out for now" }, { status: 503 });
  }

  // Count before sending, so parallel requests can't double-dip.
  perWallet.set(to, (perWallet.get(to) ?? 0) + 1);
  perIp.set(ip, { count: ipCount + 1, since: ipRec && now - ipRec.since < DAY ? ipRec.since : now });

  try {
    const wallet = createWalletClient({ account: faucet, chain: qie, transport: http() });
    const hash = await wallet.sendTransaction({ to, value: DRIP });
    const receipt = await pc.waitForTransactionReceipt({ hash, timeout: 60_000 });
    if (receipt.status !== "success") throw new Error("Drip transaction failed");
    return NextResponse.json({ hash, amount: formatEther(DRIP) });
  } catch (e) {
    perWallet.set(to, (perWallet.get(to) ?? 1) - 1);
    const msg = e instanceof Error ? e.message.split("\n")[0] : String(e);
    return NextResponse.json({ error: `Could not send gas: ${msg}` }, { status: 502 });
  }
}
