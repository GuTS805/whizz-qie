import { createPublicClient, defineChain, http, zeroAddress, type Address } from "viem";

import deployment from "./deployment.json";

/** QIE mainnet. Values checked against rpc1mainnet.qie.digital and docs.qie.digital (28 Nov 2026). */
export const qie = defineChain({
  id: 1990,
  name: "QIE Mainnet",
  nativeCurrency: { name: "QIE", symbol: "QIE", decimals: 18 },
  rpcUrls: {
    default: { http: [process.env.NEXT_PUBLIC_QIE_RPC_URL ?? "https://rpc1mainnet.qie.digital/"] },
  },
  blockExplorers: { default: { name: "QIE Explorer", url: "https://mainnet.qie.digital" } },
});

export const publicClient = createPublicClient({
  chain: qie,
  transport: http(undefined, { batch: true }),
  pollingInterval: 1_500, // blocks are ~3.6 s apart
});

export const WHIZZ_ADDRESS = (deployment.address || null) as Address | null;
export const DEPLOY_BLOCK = BigInt(deployment.deployBlock);

/** QIE's RPC rejects getLogs ranges wider than this. */
export const MAX_LOG_RANGE = 9_999n;

export type Token = { address: Address; symbol: string; decimals: number };
export const NATIVE: Token = { address: zeroAddress, symbol: "QIE", decimals: 18 };

/** Optional stablecoin, e.g. QUSD. Set NEXT_PUBLIC_STABLE_TOKEN (+ symbol/decimals) to enable. */
const stable = process.env.NEXT_PUBLIC_STABLE_TOKEN as Address | undefined;
export const STABLE: Token | null = stable
  ? {
      address: stable,
      symbol: process.env.NEXT_PUBLIC_STABLE_SYMBOL ?? "QUSD",
      decimals: Number(process.env.NEXT_PUBLIC_STABLE_DECIMALS ?? 18),
    }
  : null;

export const TOKENS: Token[] = STABLE ? [STABLE, NATIVE] : [NATIVE];
export const tokenOf = (address: Address): Token =>
  TOKENS.find((t) => t.address.toLowerCase() === address.toLowerCase()) ?? { address, symbol: "TOKEN", decimals: 18 };

export const explorerTx = (hash: string) => `${qie.blockExplorers.default.url}/tx/${hash}`;
export const explorerAddress = (a: string) => `${qie.blockExplorers.default.url}/address/${a}`;
