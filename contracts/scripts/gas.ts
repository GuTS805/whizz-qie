// Measures gas for each Whizz action on a local simulated chain.
// Usage: npx hardhat run scripts/gas.ts
import { network } from "hardhat";
import { parseEther, toHex, zeroAddress, type Hex } from "viem";

const { viem } = await network.create();
const pc = await viem.getPublicClient();
const [a, b] = await viem.getWalletClients();

const rows: [string, bigint][] = [];
async function measure(label: string, hash: Hex) {
  const r = await pc.waitForTransactionReceipt({ hash });
  if (r.status !== "success") throw new Error(`${label} failed`);
  rows.push([label, r.gasUsed]);
}

const { contract: w, deploymentTransaction } = await viem.sendDeploymentTransaction("Whizz");
await measure("deploy", deploymentTransaction.hash);
const asB = await viem.getContractAt("Whizz", w.address, { client: { wallet: b } });

await measure("setName", await w.write.setName(["alice"]));
await asB.write.setName(["bob"]);
await measure("addFriend", await w.write.addFriend([b.account.address]));
const photo = toHex(new Uint8Array(5000).map((_, i) => (i * 37) % 256)); // ~5 KB, a typical compressed snap
await measure("sendSnap (5 KB photo + QIE)", await w.write.sendSnap([b.account.address, zeroAddress, parseEther("1"), 3600n, "hi", photo], { value: parseEther("1") }));
await measure("openSnap", await asB.write.openSnap([1n]));
await measure("react", await asB.write.react([1n, 1], { value: parseEther("0.01") }));
await measure("sendMessage (300 B)", await w.write.sendMessage([b.account.address, toHex(new Uint8Array(300).fill(7))]));
await measure("startRain (10 drops)", await w.write.startRain([zeroAddress, parseEther("0.1"), 10, 3600n, "party"], { value: parseEther("1") }));
await measure("catchDrop", await asB.write.catchDrop([1n]));

for (const [label, gas] of rows) console.log(`${label.padEnd(30)} ${gas.toString().padStart(9)}`);
