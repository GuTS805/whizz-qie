import hardhatToolboxViemPlugin from "@nomicfoundation/hardhat-toolbox-viem";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { configVariable, defineConfig } from "hardhat/config";

// Secrets live in contracts/.env (git-ignored).
const envFile = path.join(import.meta.dirname, ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

// Use the solc bundled in the `solc` npm package (no compiler download).
const solcPath = createRequire(import.meta.url).resolve("solc/soljson.js");

export default defineConfig({
  plugins: [hardhatToolboxViemPlugin],
  solidity: {
    profiles: {
      default: {
        version: "0.8.34",
        path: solcPath,
        settings: {
          optimizer: { enabled: true, runs: 200 },
          // QIE mainnet supports PUSH0 but not Cancun opcodes (MCOPY, TSTORE):
          // checked against rpc1mainnet.qie.digital on 28 Nov 2026.
          evmVersion: "shanghai",
        },
      },
    },
  },
  networks: {
    hardhatMainnet: { type: "edr-simulated", chainType: "l1", hardfork: "shanghai" },
    // `npx hardhat node` in another terminal, for testing the web app locally.
    localhost: { type: "http", chainType: "l1", url: "http://127.0.0.1:8545" },
    qieMainnet: {
      type: "http",
      chainType: "l1",
      chainId: 1990,
      url: process.env.QIE_RPC_URL ?? "https://rpc1mainnet.qie.digital/",
      accounts: [configVariable("QIE_PRIVATE_KEY")],
    },
  },
});
