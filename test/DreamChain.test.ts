import { expect } from "chai";
import { ethers } from "hardhat";
import { Contract, Signer } from "ethers";

describe("DreamChain USDT Vault", function () {
  let dreamChain: Contract;
  let usdt: Contract;
  let owner: Signer;
  let donor1: Signer;
  let donor2: Signer;
  let dreamCreator: Signer;

  const USDT_SUPPLY = ethers.utils.parseUnits("1000000", 6); // 1M USDT
  const DONATION_AMOUNT = ethers.utils.parseUnits("100", 6); // 100 USDT
  const GOAL_AMOUNT = ethers.utils.parseUnits("500", 6); // 500 USDT

  beforeEach(async function () {
    [owner, donor1, donor2, dreamCreator] = await ethers.getSigners();

    // Deploy mock USDT (ERC20)
    const ERC20Mock = await ethers.getContractFactory("contracts/test/MockERC20.sol:ERC20Mock");
    try {
      usdt = await ERC20Mock.deploy("Test USDT", "USDT", 6);
      await usdt.deployed();
    } catch {
      // Якщо файлу нема, створимо простий ERC20
      console.log("Creating inline MockERC20...");
    }

    // Deploy DreamChain
    const DreamChain = await ethers.getContractFactory("DreamChain");
    dreamChain = await DreamChain.deploy(usdt.address);
    await dreamChain.deployed();

    // Mint USDT to donors
    await usdt.mint(donor1.address, USDT_SUPPLY);
    await usdt.mint(donor2.address, USDT_SUPPLY);

    // Approve DreamChain to spend USDT
    await usdt.connect(donor1).approve(dreamChain.address, USDT_SUPPLY);
    await usdt.connect(donor2).approve(dreamChain.address, USDT_SUPPLY);
  });

  describe("Dream Creation", function () {
    it("Should create a new dream", async function () {
      const tx = await dreamChain
        .connect(dreamCreator)
        .createDream("Build a School", "Help build a school in Ukraine", GOAL_AMOUNT);

      expect(tx).to.emit(dreamChain, "DreamCreated");

      const dream = await dreamChain.getDream(0);
      expect(dream.owner).to.equal(await dreamCreator.getAddress());
      expect(dream.title).to.equal("Build a School");
      expect(dream.goal).to.equal(GOAL_AMOUNT);
      expect(dream.raised).to.equal(0);
      expect(dream.fulfilled).to.equal(false);
    });

    it("Should not allow empty title", async function () {
      await expect(
        dreamChain
          .connect(dreamCreator)
          .createDream("", "Description", GOAL_AMOUNT)
      ).to.be.revertedWith("Title cannot be empty");
    });

    it("Should not allow zero goal", async function () {
      await expect(
        dreamChain
          .connect(dreamCreator)
          .createDream("Dream", "Description", 0)
      ).to.be.revertedWith("Goal must be greater than 0");
    });
  });

  describe("Donations", function () {
    beforeEach(async function () {
      // Create a dream
      await dreamChain
        .connect(dreamCreator)
        .createDream("Test Dream", "Description", GOAL_AMOUNT);
    });

    it("Should accept USDT donations", async function () {
      const tx = await dreamChain
        .connect(donor1)
        .donate(0, DONATION_AMOUNT);

      expect(tx).to.emit(dreamChain, "DonationMade");

      const dream = await dreamChain.getDream(0);
      expect(dream.raised).to.equal(DONATION_AMOUNT);
    });

    it("Should track total donations", async function () {
      await dreamChain.connect(donor1).donate(0, DONATION_AMOUNT);
      await dreamChain.connect(donor2).donate(0, DONATION_AMOUNT);

      const dream = await dreamChain.getDream(0);
      expect(dream.raised).to.equal(DONATION_AMOUNT.mul(2));
    });

    it("Should mark dream as fulfilled when goal reached", async function () {
      // Donate 5x to reach 500 USDT goal
      await dreamChain.connect(donor1).donate(0, GOAL_AMOUNT);

      const dream = await dreamChain.getDream(0);
      expect(dream.fulfilled).to.equal(true);

      await expect(dreamChain.connect(donor1).donate(0, GOAL_AMOUNT))
        .to.emit(dreamChain, "DonationMade");
    });

    it("Should not allow zero donation", async function () {
      await expect(
        dreamChain.connect(donor1).donate(0, 0)
      ).to.be.revertedWith("Donation amount must be greater than 0");
    });

    it("Should not allow donation to non-existent dream", async function () {
      await expect(
        dreamChain.connect(donor1).donate(999, DONATION_AMOUNT)
      ).to.be.revertedWith("Dream does not exist");
    });
  });

  describe("Withdrawals", function () {
    beforeEach(async function () {
      // Create a dream
      await dreamChain
        .connect(dreamCreator)
        .createDream("Test Dream", "Description", GOAL_AMOUNT);

      // Donate to reach goal
      await dreamChain.connect(donor1).donate(0, GOAL_AMOUNT);
    });

    it("Should allow creator to withdraw when goal is reached", async function () {
      const balanceBefore = await usdt.balanceOf(await dreamCreator.getAddress());

      await dreamChain.connect(dreamCreator).withdraw(0);

      const balanceAfter = await usdt.balanceOf(await dreamCreator.getAddress());

      // Should receive ~490 USDT (500 - 2% fee = 490)
      const fee = GOAL_AMOUNT.mul(2).div(100);
      const expectedAmount = GOAL_AMOUNT.sub(fee);

      expect(balanceAfter).to.equal(balanceBefore.add(expectedAmount));
    });

    it("Should not allow non-creator to withdraw", async function () {
      await expect(
        dreamChain.connect(donor1).withdraw(0)
      ).to.be.revertedWith("Only dream owner can withdraw");
    });

    it("Should not allow withdrawal before goal is reached", async function () {
      // Create new dream
      await dreamChain
        .connect(dreamCreator)
        .createDream("Small Dream", "Description", GOAL_AMOUNT.mul(2));

      // Donate only partial amount
      await dreamChain.connect(donor1).donate(1, DONATION_AMOUNT);

      await expect(
        dreamChain.connect(dreamCreator).withdraw(1)
      ).to.be.revertedWith("Goal not yet reached");
    });

    it("Should not allow double withdrawal", async function () {
      await dreamChain.connect(dreamCreator).withdraw(0);

      await expect(
        dreamChain.connect(dreamCreator).withdraw(0)
      ).to.be.revertedWith("Already withdrawn");
    });

    it("Should accumulate platform fees", async function () {
      const feeBefore = await dreamChain.platformFeeAccumulated();

      await dreamChain.connect(dreamCreator).withdraw(0);

      const feeAfter = await dreamChain.platformFeeAccumulated();
      const expectedFee = GOAL_AMOUNT.mul(2).div(100);

      expect(feeAfter).to.equal(feeBefore.add(expectedFee));
    });
  });

  describe("Platform Management", function () {
    beforeEach(async function () {
      await dreamChain
        .connect(dreamCreator)
        .createDream("Test Dream", "Description", GOAL_AMOUNT);

      await dreamChain.connect(donor1).donate(0, GOAL_AMOUNT);
      await dreamChain.connect(dreamCreator).withdraw(0);
    });

    it("Should allow owner to withdraw platform fees", async function () {
      const ownerBalanceBefore = await usdt.balanceOf(await owner.getAddress());
      const accumulatedFees = await dreamChain.platformFeeAccumulated();

      await dreamChain.connect(owner).withdrawPlatformFee();

      const ownerBalanceAfter = await usdt.balanceOf(await owner.getAddress());
      expect(ownerBalanceAfter).to.equal(ownerBalanceBefore.add(accumulatedFees));

      const feesAfter = await dreamChain.platformFeeAccumulated();
      expect(feesAfter).to.equal(0);
    });

    it("Should not allow non-owner to withdraw platform fees", async function () {
      await expect(
        dreamChain.connect(donor1).withdrawPlatformFee()
      ).to.be.revertedWith("Ownable: caller is not the owner");
    });
  });

  describe("Getters", function () {
    it("Should return user dreams", async function () {
      await dreamChain
        .connect(dreamCreator)
        .createDream("Dream 1", "Desc 1", GOAL_AMOUNT);

      await dreamChain
        .connect(dreamCreator)
        .createDream("Dream 2", "Desc 2", GOAL_AMOUNT);

      const userDreams = await dreamChain.getUserDreams(await dreamCreator.getAddress());
      expect(userDreams.length).to.equal(2);
    });

    it("Should return user total donated", async function () {
      await dreamChain
        .connect(dreamCreator)
        .createDream("Dream", "Desc", GOAL_AMOUNT);

      await dreamChain.connect(donor1).donate(0, DONATION_AMOUNT);
      await dreamChain.connect(donor1).donate(0, DONATION_AMOUNT);

      const total = await dreamChain.getUserTotalDonated(await donor1.getAddress());
      expect(total).to.equal(DONATION_AMOUNT.mul(2));
    });

    it("Should return contract balance", async function () {
      await dreamChain
        .connect(dreamCreator)
        .createDream("Dream", "Desc", GOAL_AMOUNT);

      await dreamChain.connect(donor1).donate(0, DONATION_AMOUNT);

      const balance = await dreamChain.getContractBalance();
      expect(balance).to.equal(DONATION_AMOUNT);
    });
  });
});
