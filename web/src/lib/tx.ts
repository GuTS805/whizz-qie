"use client";

import {
  createWalletClient,
  http,
  nonceManager,
  type Abi,
  type ContractFunctionArgs,
  type ContractFunctionName,
  type Hex,
  type TransactionReceipt,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";

import { whizzAbi } from "./abi";
import { publicClient, qie, WHIZZ_ADDRESS } from "./chain";

type WhizzAbi = typeof whizzAbi;
type WriteName = ContractFunctionName<WhizzAbi, "nonpayable" | "payable">;

export function walletFor(key: Hex) {
  return createWalletClient({
    account: privateKeyToAccount(key, { nonceManager }),
    chain: qie,
    transport: http(),
  });
}

export type Wallet = ReturnType<typeof walletFor>;

/**
 * Simulate first (so a revert shows its real reason before any gas is spent),
 * then send and wait for the receipt. Throws if the transaction fails.
 */
export async function send<N extends WriteName>(
  wallet: Wallet,
  functionName: N,
  args: ContractFunctionArgs<WhizzAbi, "nonpayable" | "payable", N>,
  value?: bigint,
): Promise<TransactionReceipt> {
  if (!WHIZZ_ADDRESS) throw new Error("Contract not deployed yet");
  const { request } = await publicClient.simulateContract({
    address: WHIZZ_ADDRESS,
    abi: whizzAbi as Abi,
    functionName,
    args: args as readonly unknown[],
    account: wallet.account,
    value,
  } as Parameters<typeof publicClient.simulateContract>[0]);
  const hash = await wallet.writeContract(request as Parameters<Wallet["writeContract"]>[0]);
  const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 90_000 });
  if (receipt.status !== "success") throw new Error(`Transaction failed: ${hash}`);
  return receipt;
}

const erc20 = [
  {
    type: "function",
    name: "approve",
    stateMutability: "nonpayable",
    inputs: [
      { name: "spender", type: "address" },
      { name: "amount", type: "uint256" },
    ],
    outputs: [{ type: "bool" }],
  },
  {
    type: "function",
    name: "allowance",
    stateMutability: "view",
    inputs: [
      { name: "owner", type: "address" },
      { name: "spender", type: "address" },
    ],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [{ name: "a", type: "address" }],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function",
    name: "transfer",
    stateMutability: "nonpayable",
    inputs: [
      { name: "to", type: "address" },
      { name: "amount", type: "uint256" },
    ],
    outputs: [{ type: "bool" }],
  },
] as const;

export const erc20Abi = erc20;

/** Makes sure Whizz may pull `amount` of `token`; sends an approve only when needed. */
export async function ensureAllowance(wallet: Wallet, token: Hex, amount: bigint) {
  if (!WHIZZ_ADDRESS) throw new Error("Contract not deployed yet");
  const owner = wallet.account.address;
  const current = await publicClient.readContract({
    address: token,
    abi: erc20,
    functionName: "allowance",
    args: [owner, WHIZZ_ADDRESS],
  });
  if (current >= amount) return;
  const hash = await wallet.writeContract({
    address: token,
    abi: erc20,
    functionName: "approve",
    args: [WHIZZ_ADDRESS, amount],
  });
  const r = await publicClient.waitForTransactionReceipt({ hash, timeout: 90_000 });
  if (r.status !== "success") throw new Error("Approval failed");
}
