// Deploys Whizz and writes the address for the web app.
// Mainnet: npm run deploy:mainnet   (needs QIE_PRIVATE_KEY in contracts/.env)
// Local:   npx hardhat node, then npm run deploy:local
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { network } from "hardhat";
import { formatEther } from "viem";

const target = process.env.WHIZZ_NETWORK ?? "qieMainnet";
const { viem } = await network.connect({ network: target });
const pc = await viem.getPublicClient();
const [deployer] = await viem.getWalletClients();

const chainId = await pc.getChainId();
const expected = target === "localhost" ? 31337 : 1990;
if (chainId !== expected) throw new Error(`Expected chain ${expected} for ${target}, got ${chainId}`);

const balance = await pc.getBalance({ address: deployer.account.address });
console.log(`Deployer ${deployer.account.address} has ${formatEther(balance)} QIE`);
if (balance === 0n) throw new Error("Deployer has no QIE for gas");

const { contract, deploymentTransaction } = await viem.sendDeploymentTransaction("Whizz");
console.log(`Deploy tx ${deploymentTransaction.hash}`);
const receipt = await pc.waitForTransactionReceipt({ hash: deploymentTransaction.hash });
if (receipt.status !== "success") throw new Error("Deploy transaction failed");

const code = await pc.getCode({ address: contract.address });
if (!code || code === "0x") throw new Error("No code at the deployed address");

const out = path.join(import.meta.dirname, "../../web/src/lib/deployment.json");
mkdirSync(path.dirname(out), { recursive: true });
writeFileSync(
  out,
  JSON.stringify({ address: contract.address, chainId, deployBlock: Number(receipt.blockNumber) }, null, 2) + "\n",
);
console.log(`Whizz deployed at ${contract.address} (block ${receipt.blockNumber}, gas ${receipt.gasUsed})`);
console.log(`Explorer: https://mainnet.qie.digital/address/${contract.address}`);
