import * as dotenv from 'dotenv';
import { ethers } from 'ethers';
import * as fs from 'fs';
import * as path from 'path';

// Завантажити змінні оточення з .env
dotenv.config({ path: path.join(__dirname, '../.env') });

// USDC адреси на різних мережах
const USDC_ADDRESSES = {
  baseSepolia: "0x98fbf25248ca37c195b3fd68f178b2920b1e1ed1", // USDC на Base Sepolia testnet
};

const RPC_URLS = {
  baseSepolia: "https://sepolia.base.org",
};

async function main() {
  const networkName = process.env.HARDHAT_NETWORK || "baseSepolia";
  
  if (networkName !== "baseSepolia" && networkName !== "localhost") {
    throw new Error(`❌ Unsupported network: ${networkName}`);
  }

  const rpcUrl = networkName === "baseSepolia" 
    ? (process.env.BASE_SEPOLIA_RPC_URL || RPC_URLS.baseSepolia)
    : "http://127.0.0.1:8545";

  console.log(`\n🚀 Deploying DreamChain to network: ${networkName}`);
  console.log(`📡 RPC URL: ${rpcUrl}`);

  // Підключитися до мережі
  const provider = new ethers.JsonRpcProvider(rpcUrl);
  
  // Отримати сигнера
  const privateKey = process.env.PRIVATE_KEY;
  if (!privateKey) {
    throw new Error("❌ PRIVATE_KEY is not set in environment variables");
  }
  const signer = new ethers.Wallet(privateKey, provider);
  console.log(`\n👤 Deploying from account: ${signer.address}`);

  // Отримати інформацію про мережу
  const network = await provider.getNetwork();
  const balance = await provider.getBalance(signer.address);
  console.log(`💰 Account balance: ${ethers.formatEther(balance)} ETH`);

  // Визначити адресу USDC
  let usdcAddress: string;
  if (networkName === "baseSepolia" || network.chainId === 84532) {
    usdcAddress = USDC_ADDRESSES.baseSepolia;
    console.log("📍 Using Base Sepolia USDC address:", usdcAddress);
  } else {
    throw new Error(`❌ Unsupported network: ${networkName}`);
  }

  // Прочитати ABI та bytecode з артефакту
  const artifactPath = path.join(__dirname, "../artifacts/contracts/DreamChain.sol/DreamChain.json");
  if (!fs.existsSync(artifactPath)) {
    throw new Error(`❌ Contract artifact not found at ${artifactPath}`);
  }

  const artifact = JSON.parse(fs.readFileSync(artifactPath, "utf-8"));
  const abi = artifact.abi;
  const bytecode = artifact.bytecode;

  // Деплой контракту
  console.log("\n⏳ Deploying DreamChain contract...");
  const factory = new ethers.ContractFactory(abi, bytecode, signer);
  const contract = await factory.deploy(usdcAddress);
  
  const deploymentTx = await contract.deploymentTransaction();
  if (!deploymentTx) {
    throw new Error("Could not get deployment transaction");
  }
  
  const receipt = await deploymentTx.wait();
  if (!receipt) {
    throw new Error("Deployment receipt not received");
  }

  const contractAddress = await contract.getAddress();
  console.log("✅ DreamChain contract deployed!");
  console.log("📋 Contract address:", contractAddress);
  console.log("🔗 Transaction hash:", receipt.hash);

  // Отримати блок інформацію
  const blockNumber = receipt.blockNumber;
  const block = await provider.getBlock(blockNumber);

  const deploymentInfo = {
    network: networkName,
    chainId: Number(network.chainId),
    contractAddress: contractAddress,
    usdcAddress: usdcAddress,
    deploymentBlock: blockNumber.toString(),
    deploymentHash: receipt.hash,
    timestamp: block != null ? Number(block.timestamp) : 0,
    deployedAt: new Date(block != null ? Number(block.timestamp) * 1000 : 0).toISOString(),
  };

  console.log("\n📊 Deployment Info:");
  console.log(JSON.stringify(deploymentInfo, null, 2));

  // Зберегти інформацію
  const deploymentFile = path.join(__dirname, `../deployments/${networkName}.json`);
  const dir = path.dirname(deploymentFile);

  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  fs.writeFileSync(deploymentFile, JSON.stringify(deploymentInfo, null, 2));
  console.log(`\n💾 Deployment info saved to: ${deploymentFile}`);
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("❌ Deployment error:", error);
    process.exit(1);
  });
