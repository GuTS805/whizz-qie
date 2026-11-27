// Deploys to a local `npx hardhat node` (chain 31337) for testing the web app.
process.env.WHIZZ_NETWORK = "localhost";
await import("./deploy.ts");
