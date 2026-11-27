import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { network } from "hardhat";
import { encodeFunctionData, getAddress, hashMessage, parseEther, recoverPublicKey, toHex, zeroAddress } from "viem";

describe("Whizz (QIE)", async function () {
  const { viem, networkHelpers } = await network.create();
  const pc = await viem.getPublicClient();
  const [alice, bob, carol] = await viem.getWalletClients();
  const IMAGE = toHex("jpeg-bytes");
  const HOUR = 3600n;
  const USD = (n: number) => BigInt(n) * 1_000_000n;

  async function deploy() {
    const whizz = await viem.deployContract("Whizz");
    const as = (w: typeof alice) => viem.getContractAt("Whizz", whizz.address, { client: { wallet: w } });
    const asBob = await as(bob);
    const asCarol = await as(carol);
    await whizz.write.setName(["alice"]);
    await asBob.write.setName(["bob"]);
    await asCarol.write.setName(["carol"]);
    return { whizz, asBob, asCarol };
  }

  async function usd(whizzAddress: `0x${string}`, kind: "MockUSD" | "FeeToken" = "MockUSD") {
    const token = await viem.deployContract(kind);
    for (const w of [alice, bob, carol]) {
      await token.write.mint([w.account.address, USD(1000)]);
      const t = await viem.getContractAt(kind, token.address, { client: { wallet: w } });
      await t.write.approve([whizzAddress, USD(1000)]);
    }
    return token;
  }

  const bal = (a: `0x${string}`) => pc.getBalance({ address: a });

  // Gas-exact native balance change for a transaction sent by `who`.
  async function nativeDelta(who: `0x${string}`, send: () => Promise<`0x${string}`>) {
    const before = await bal(who);
    const r = await pc.waitForTransactionReceipt({ hash: await send() });
    return (await bal(who)) - before + r.gasUsed * r.effectiveGasPrice;
  }

  describe("profile", function () {
    it("validates names and frees the old one on rename", async function () {
      const { whizz, asBob } = await deploy();
      for (const bad of ["ab", "Alice", "a b", "x".repeat(21), "é_é"]) {
        await viem.assertions.revertWithCustomError(whizz.write.setName([bad]), whizz, "InvalidName");
      }
      await viem.assertions.revertWithCustomError(asBob.write.setName(["alice"]), whizz, "NameTaken");
      await whizz.write.setName(["alice_2"]);
      await asBob.write.setName(["alice"]);
      assert.equal(await whizz.read.nameOf([bob.account.address]), "alice");
    });

    it("register accepts only the sender's own public key", async function () {
      const { whizz, asBob } = await deploy();
      const msg = "whizz";
      const pub = await recoverPublicKey({ hash: hashMessage(msg), signature: await alice.signMessage({ message: msg }) });
      const key = `0x${pub.slice(4)}` as `0x${string}`; // drop 0x04 prefix
      await whizz.write.register(["alice_k", key]);
      assert.equal(await whizz.read.encryptionKey([alice.account.address]), key);
      await viem.assertions.revertWithCustomError(asBob.write.register(["bobby", key]), whizz, "BadEncryptionKey");
      await viem.assertions.revertWithCustomError(asBob.write.register(["bobby", "0x1234"]), whizz, "BadEncryptionKey");
      assert.equal(await whizz.read.nameOf([bob.account.address]), "bob"); // reverted fully
    });
  });

  describe("native QIE snaps", function () {
    it("recipient opens and receives the money once", async function () {
      const { whizz, asBob } = await deploy();
      await whizz.write.sendSnap([bob.account.address, zeroAddress, parseEther("1"), HOUR, "hi", IMAGE], {
        value: parseEther("1"),
      });
      const got = await nativeDelta(bob.account.address, () => asBob.write.openSnap([1n]));
      assert.equal(got, parseEther("1"));
      await viem.assertions.revertWithCustomError(asBob.write.openSnap([1n]), whizz, "AlreadySettled");
      await viem.assertions.revertWithCustomError(whizz.write.reclaimSnap([1n]), whizz, "AlreadySettled");
      assert.equal(await bal(whizz.address), 0n);
    });

    it("money goes back to the sender if never opened", async function () {
      const { whizz, asBob, asCarol } = await deploy();
      await whizz.write.sendSnap([bob.account.address, zeroAddress, parseEther("2"), 60n, "", IMAGE], {
        value: parseEther("2"),
      });
      await viem.assertions.revertWithCustomError(whizz.write.reclaimSnap([1n]), whizz, "NotExpired");
      await networkHelpers.time.increase(61);
      await viem.assertions.revertWithCustomError(asBob.write.openSnap([1n]), whizz, "Expired");
      // Anyone can trigger the refund, but it always goes to the sender.
      const before = await bal(alice.account.address);
      await asCarol.write.reclaimSnap([1n]);
      assert.equal((await bal(alice.account.address)) - before, parseEther("2"));
    });

    it("rejects wrong value, bad duration, oversized image and strangers", async function () {
      const { whizz, asCarol } = await deploy();
      const b = bob.account.address;
      await viem.assertions.revertWithCustomError(
        whizz.write.sendSnap([b, zeroAddress, parseEther("1"), HOUR, "", IMAGE], { value: parseEther("0.5") }),
        whizz,
        "BadAmount",
      );
      await viem.assertions.revertWithCustomError(whizz.write.sendSnap([b, zeroAddress, 0n, 10n, "", IMAGE]), whizz, "InvalidDuration");
      await viem.assertions.revertWithCustomError(
        whizz.write.sendSnap([b, zeroAddress, 0n, HOUR, "", toHex(new Uint8Array(8193))]),
        whizz,
        "TooLarge",
      );
      await viem.assertions.revertWithCustomError(
        whizz.write.sendSnap([alice.account.address, zeroAddress, 0n, HOUR, "", IMAGE]),
        whizz,
        "InvalidRecipient",
      );
      await whizz.write.sendSnap([b, zeroAddress, 0n, HOUR, "", IMAGE]);
      await viem.assertions.revertWithCustomError(asCarol.write.openSnap([1n]), whizz, "NotRecipient");
      await viem.assertions.revertWithCustomError(asCarol.write.openSnap([9n]), whizz, "UnknownSnap");
    });

    it("records the block of the photo log so the app can fetch it directly", async function () {
      const { whizz } = await deploy();
      await networkHelpers.mine(20_000); // further back than one getLogs range on QIE
      const hash = await whizz.write.sendSnap([bob.account.address, zeroAddress, 0n, HOUR, "", IMAGE]);
      const { blockNumber } = await pc.waitForTransactionReceipt({ hash });
      const sentBlock = (await whizz.read.snaps([1n]))[4];
      assert.equal(sentBlock, blockNumber);
      const logs = await whizz.getEvents.SnapSent({ id: 1n }, { fromBlock: sentBlock, toBlock: sentBlock });
      assert.equal(logs[0].args.image, IMAGE);
    });

    it("lists inbox and outbox newest first", async function () {
      const { whizz } = await deploy();
      for (let i = 0; i < 3; i++) await whizz.write.sendSnap([bob.account.address, zeroAddress, 0n, HOUR, "", IMAGE]);
      assert.deepEqual(await whizz.read.inbox([bob.account.address, 0n, 10n]), [3n, 2n, 1n]);
      assert.deepEqual(await whizz.read.inbox([bob.account.address, 1n, 1n]), [2n]);
      assert.deepEqual(await whizz.read.outbox([alice.account.address, 5n, 10n]), []);
      assert.equal(await whizz.read.inboxLength([bob.account.address]), 3n);
    });
  });

  describe("stablecoin snaps", function () {
    it("moves ERC-20 money on open and on reclaim", async function () {
      const { whizz, asBob } = await deploy();
      const token = await usd(whizz.address);
      await whizz.write.sendSnap([bob.account.address, token.address, USD(5), HOUR, "lunch", IMAGE]);
      await whizz.write.sendSnap([bob.account.address, token.address, USD(3), 60n, "", IMAGE]);
      assert.equal(await token.read.balanceOf([whizz.address]), USD(8));

      await asBob.write.openSnap([1n]);
      assert.equal(await token.read.balanceOf([bob.account.address]), USD(1005));

      await networkHelpers.time.increase(61);
      await whizz.write.reclaimSnap([2n]);
      assert.equal(await token.read.balanceOf([alice.account.address]), USD(995));
      assert.equal(await token.read.balanceOf([whizz.address]), 0n);
    });

    it("records what actually arrived for fee-on-transfer tokens", async function () {
      const { whizz, asBob } = await deploy();
      const token = await usd(whizz.address, "FeeToken");
      await whizz.write.sendSnap([bob.account.address, token.address, USD(100), HOUR, "", IMAGE]);
      const snap = await whizz.read.snaps([1n]);
      assert.equal(snap[6], USD(99));
      await asBob.write.openSnap([1n]); // must not fail for lack of funds
    });

    it("rejects native value with a token, and non-contract tokens", async function () {
      const { whizz } = await deploy();
      const token = await usd(whizz.address);
      await viem.assertions.revertWithCustomError(
        whizz.write.sendSnap([bob.account.address, token.address, USD(1), HOUR, "", IMAGE], { value: 1n }),
        whizz,
        "BadAmount",
      );
      await viem.assertions.revertWithCustomError(
        whizz.write.sendSnap([bob.account.address, carol.account.address, USD(1), HOUR, "", IMAGE]),
        whizz,
        "TransferFailed",
      );
    });
  });

  describe("reactions", function () {
    it("pays the other person in the snap the exact tip", async function () {
      const { whizz, asBob, asCarol } = await deploy();
      await whizz.write.sendSnap([bob.account.address, zeroAddress, 0n, HOUR, "", IMAGE]);
      const tip = await whizz.read.reactionTip([3]);
      const before = await bal(alice.account.address);
      await asBob.write.react([1n, 3], { value: tip });
      assert.equal((await bal(alice.account.address)) - before, tip);
      await viem.assertions.revertWithCustomError(asBob.write.react([1n, 1], { value: tip }), whizz, "BadAmount");
      await viem.assertions.revertWithCustomError(asBob.write.react([1n, 9], { value: tip }), whizz, "InvalidReaction");
      await viem.assertions.revertWithCustomError(asCarol.write.react([1n, 1], { value: parseEther("0.01") }), whizz, "NotRecipient");
    });
  });

  describe("rain", function () {
    it("splits the pot, one drop per named wallet, refunds the rest", async function () {
      const { whizz, asBob, asCarol } = await deploy();
      await whizz.write.startRain([zeroAddress, parseEther("0.1"), 3, 60n, "party"], { value: parseEther("0.3") });
      await asBob.write.catchDrop([1n]);
      await viem.assertions.revertWithCustomError(asBob.write.catchDrop([1n]), whizz, "AlreadyCaught");
      await asCarol.write.catchDrop([1n]);

      await viem.assertions.revertWithCustomError(asBob.write.endRain([1n]), whizz, "RainStillOpen");
      await networkHelpers.time.increase(61);
      await viem.assertions.revertWithCustomError(whizz.write.catchDrop([1n]), whizz, "RainOver");
      const before = await bal(alice.account.address);
      await asBob.write.endRain([1n]);
      assert.equal((await bal(alice.account.address)) - before, parseEther("0.1"));
      assert.equal(await bal(whizz.address), 0n);
      await viem.assertions.revertWithCustomError(asBob.write.endRain([1n]), whizz, "RainOver");
    });

    it("needs a username to catch, and exact funding", async function () {
      const { whizz } = await deploy();
      const [, , , dave] = await viem.getWalletClients();
      const asDave = await viem.getContractAt("Whizz", whizz.address, { client: { wallet: dave } });
      await viem.assertions.revertWithCustomError(
        whizz.write.startRain([zeroAddress, parseEther("0.1"), 3, 60n, ""], { value: parseEther("0.2") }),
        whizz,
        "BadAmount",
      );
      await whizz.write.startRain([zeroAddress, 1n, 1, 60n, ""], { value: 1n });
      await viem.assertions.revertWithCustomError(asDave.write.catchDrop([1n]), whizz, "NoName");
    });

    it("works with a stablecoin and the sender can end it early", async function () {
      const { whizz, asBob } = await deploy();
      const token = await usd(whizz.address);
      await whizz.write.startRain([token.address, USD(2), 5, HOUR, ""]);
      await asBob.write.catchDrop([1n]);
      await whizz.write.endRain([1n]);
      assert.equal(await token.read.balanceOf([alice.account.address]), USD(1000 - 2));
      assert.equal(await token.read.balanceOf([bob.account.address]), USD(1002));
    });
  });

  describe("friends, blocking and chat", function () {
    it("adds and removes friends (swap-and-pop)", async function () {
      const { whizz } = await deploy();
      const [b, c] = [getAddress(bob.account.address), getAddress(carol.account.address)];
      await whizz.write.addFriend([b]);
      await whizz.write.addFriend([c]);
      await viem.assertions.revertWithCustomError(whizz.write.addFriend([b]), whizz, "AlreadyFriends");
      await whizz.write.removeFriend([b]);
      assert.deepEqual(await whizz.read.friendsOf([alice.account.address]), [c]);
      assert.equal(await whizz.read.isFriend([alice.account.address, c]), true);
      await whizz.write.removeFriend([c]);
      assert.deepEqual(await whizz.read.friendsOf([alice.account.address]), []);
      await viem.assertions.revertWithCustomError(whizz.write.removeFriend([c]), whizz, "NotFriends");
    });

    it("friends-only and block stop snaps and messages", async function () {
      const { whizz, asBob, asCarol } = await deploy();
      await asBob.write.setFriendsOnly([true]);
      await viem.assertions.revertWithCustomError(
        whizz.write.sendSnap([bob.account.address, zeroAddress, 0n, HOUR, "", IMAGE]),
        whizz,
        "FriendsOnly",
      );
      await asBob.write.addFriend([alice.account.address]);
      await whizz.write.sendSnap([bob.account.address, zeroAddress, 0n, HOUR, "", IMAGE]);

      await asBob.write.setBlocked([carol.account.address, true]);
      await viem.assertions.revertWithCustomError(asCarol.write.sendMessage([bob.account.address, "0x01"]), whizz, "Blocked");
      await viem.assertions.revertWithCustomError(asCarol.write.addFriend([bob.account.address]), whizz, "Blocked");
    });

    it("emits messages under one chat id for both people", async function () {
      const { whizz, asBob } = await deploy();
      const id = await whizz.read.chatId([alice.account.address, bob.account.address]);
      assert.equal(id, await whizz.read.chatId([bob.account.address, alice.account.address]));
      await whizz.write.sendMessage([bob.account.address, "0xaa"]);
      await asBob.write.sendMessage([alice.account.address, "0xbb"]);
      const logs = await whizz.getEvents.MessageSent({ chatId: id }, { fromBlock: 0n });
      assert.deepEqual(logs.map((l) => l.args.data), ["0xaa", "0xbb"]);

      // Each message block is recorded once; partners are listed once for both people.
      const blocks = await whizz.read.chatBlocks([id]);
      assert.equal(blocks.length, 2);
      assert.ok(blocks[1] > blocks[0]);
      assert.deepEqual(await whizz.read.chatPartners([alice.account.address]), [getAddress(bob.account.address)]);
      assert.deepEqual(await whizz.read.chatPartners([bob.account.address]), [getAddress(alice.account.address)]);
      await viem.assertions.revertWithCustomError(whizz.write.sendMessage([bob.account.address, "0x"]), whizz, "TooLarge");
    });
  });

  describe("payout failures", function () {
    it("a recipient that rejects QIE can't open, and the money stays safe", async function () {
      const { whizz } = await deploy();
      const rejecter = await viem.deployContract("RejectsQIE");
      await whizz.write.sendSnap([rejecter.address, zeroAddress, parseEther("1"), 60n, "", IMAGE], {
        value: parseEther("1"),
      });
      const open = encodeFunctionData({ abi: whizz.abi, functionName: "openSnap", args: [1n] });
      await viem.assertions.revertWithCustomError(rejecter.write.call([whizz.address, open]), whizz, "TransferFailed");
      await networkHelpers.time.increase(61);
      await whizz.write.reclaimSnap([1n]); // sender still gets it back
      assert.equal(await bal(whizz.address), 0n);
    });
  });
});
