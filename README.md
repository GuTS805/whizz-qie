# Whizz ⚡ on QIE

**Send money like a snap.** Take a photo, attach QIE (or a stablecoin), send it to a friend.
They hold to open it and the money is theirs. If they don't open it in time, it goes back to you.

Built for **QIE Hackathon 3.0**, track **Consumer Apps & Social**.

| | |
| --- | --- |
| Status | Contract and app complete and tested locally. **QIE mainnet deployment pending** (this table is updated when it is live). |
| Network | QIE Mainnet, chain ID `1990` |
| Contract | not deployed yet |
| Live app | https://whizz-qie.vercel.app (waiting for the mainnet contract) |

## What it does

- **One-tap start.** A wallet is created in the browser and the user picks a `@username`.
  No extension, no seed phrase screen. A small gas drip lets new users make their first transactions.
- **Snaps with money.** Camera or gallery photo, compressed to about 4–7 KB and stored on-chain
  (in the transaction's event log rather than contract storage, which costs far less gas per byte).
  Attach QIE or an ERC-20 stablecoin and pick a timer: 2 minutes, 1 hour or 24 hours.
- **Hold to open.** The recipient holds a button to claim the money in one transaction.
  After the timer, anyone can trigger the refund, and the money only ever goes back to the sender.
- **Private snaps and chat.** Photos and messages can be end-to-end encrypted to the recipient's
  wallet key (secp256k1 ECDH → HKDF-SHA256 → AES-256-GCM). The contract checks that a published
  encryption key really belongs to the wallet that publishes it.
- **Whizz Rain.** Split a pot into equal drops; everyone in the room scans a QR code and catches one.
  Catching needs a username, which slows down one person grabbing every drop with fresh wallets.
  Uncaught drops go back to the sender.
- **Reactions with tips.** 🔥 0.01, 😂 0.02, 🫶 0.05 QIE go straight to the other person.
- **Friends and safety.** Add by username, friends-only mode, blocking.

## Why on QIE

Every action is a real on-chain transaction, so the app only works where transactions are cheap.
Measured costs per action (gas from `contracts/scripts/gas.ts`, price from QIE mainnet `eth_gasPrice`
= 1.125 gwei on 27 Nov 2026):

| Action | Gas | Cost in QIE |
| --- | ---: | ---: |
| Deploy contract (once) | 2,894,030 | 0.0033 |
| Pick username | 71,551 | 0.00008 |
| Add friend | 95,155 | 0.00011 |
| Send snap with 5 KB photo + money | 337,918 | 0.00038 |
| Open snap | 45,160 | 0.00005 |
| Reaction | 40,619 | 0.00005 |
| First chat message (300 B) | 170,971 | 0.00019 |
| Start rain (10 drops) | 120,376 | 0.00014 |
| Catch a drop | 68,475 | 0.00008 |

A user who signs up, adds two friends and sends a handful of snaps spends roughly 0.004 QIE in gas.

## Built for QIE's real network

These were measured against `rpc1mainnet.qie.digital` before writing code, and the design follows them:

| What we found | What we did |
| --- | --- |
| PUSH0 works; MCOPY and TSTORE (Cancun) fail with "invalid opcode" | Compile for `evmVersion: "shanghai"`; re-entrancy lock uses a normal storage slot |
| Blocks are ~3.6 s apart (100 blocks in 362 s) | Opening a snap is one transaction, not a per-block stream |
| `eth_getLogs` is capped at 10,000 blocks | The contract stores the block number of every snap, rain and chat message, so the app fetches each photo or message from exactly one block |
| `eth_sendRawTransactionSync` is not available | Plain `eth_sendRawTransaction` + receipt polling |
| JSON-RPC batching and browser CORS work | The app batches reads into one HTTP request |

## How it is built

```
contracts/   Whizz.sol (escrow, rain, friends, chat), tests, deploy and gas scripts (Hardhat 3, viem)
web/         Next.js mobile web app (viem, Tailwind) and the /api/drip gas endpoint
```

**Contract** ([contracts/contracts/Whizz.sol](contracts/contracts/Whizz.sol))
- `token == address(0)` means native QIE; any other address is an ERC-20. The contract records the
  amount that actually arrived, so fee-on-transfer tokens can't leave a snap underfunded.
- Checks-effects-interactions plus a re-entrancy guard on every function that moves money.
- A recipient that refuses payment can't lock funds: the sender can still reclaim after expiry.

**App** ([web/src](web/src))
- `lib/wallet.ts` creates and stores the key in the browser; `Wallet` tab shows the backup key.
- `lib/crypto.ts` encrypts snaps and chat; chat messages are encrypted twice (for the recipient and
  for the sender) so both sides can read the history.
- `lib/tx.ts` simulates every call first, so a revert shows its reason before any gas is spent.
- `app/api/drip/route.ts` sends new users a small amount of QIE for gas, with per-wallet and
  per-IP limits and a floor below which it stops.

## Tests

```bash
cd contracts && npm install && npm test
```

18 tests cover names and encryption keys, native and stablecoin snaps (open, expiry refund,
fee-on-transfer tokens), reactions, rain, friends and blocking, chat ids and block records,
and a recipient that rejects payment.

The full app flow (sign-up, private snap, open, chat, rain) was also run against a local chain in a
headless browser with two users.

## Run it

Requirements: Node.js 22+.

```bash
# Contracts
cd contracts
npm install
npm test
cp .env.example .env            # put QIE_PRIVATE_KEY of a wallet with a little mainnet QIE
npm run deploy:mainnet          # writes web/src/lib/deployment.json
npm run export-abi

# Web app
cd ../web
npm install
cp .env.example .env.local      # FAUCET_PRIVATE_KEY for the gas drip (optional)
npm run dev                     # http://localhost:3000
```

Local testing without mainnet QIE: run `npx hardhat node` in `contracts/`, then `npm run deploy:local`.
The app switches to the local chain automatically and shows a banner.

To offer a stablecoin next to QIE, set `NEXT_PUBLIC_STABLE_TOKEN` (and symbol/decimals) in `web/.env.local`.

Phones only allow camera access over HTTPS, so use the deployed URL on a phone.

## Limits and honest notes

- The wallet key lives in the browser. If someone clears site data without a backup, the wallet is
  gone. The app tells users to back up the key from the Wallet tab.
- Photos are on-chain and public unless sent as private. Private snaps hide the photo, but the
  sender, recipient, amount and caption are visible on-chain.
- The gas drip's limits are kept in server memory and reset when the server restarts.
- Origin: the snap-money idea comes from a prototype the author built on another chain earlier in
  November 2026. This repository is a new implementation written for QIE: new contract
  (stablecoins, single-transaction open, block records, Shanghai target), new app and new tests.

## License

MIT
