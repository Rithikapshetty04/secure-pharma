const { ethers } = require("ethers");
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../../.env") });
const PharmaSupplyChainABI = require("../config/pharmaContractAbi");
const bytecode = require("../config/pharmaContractBytecode");

async function main() {
  const rpcUrl = process.env.BLOCKCHAIN_RPC_URL || "http://127.0.0.1:8545";
  console.log(`Connecting to RPC: ${rpcUrl}...`);
  const provider = new ethers.JsonRpcProvider(rpcUrl);

  const network = await provider.getNetwork();
  console.log(`Connected to Network: ${network.name || "EVM"} (Chain ID: ${network.chainId})`);

  const privateKey = process.env.BLOCKCHAIN_SIGNER_PRIVATE_KEY;
  const signer = privateKey && privateKey.trim()
    ? new ethers.Wallet(privateKey.trim(), provider)
    : await provider.getSigner(0);

  const signerAddress = await signer.getAddress();
  console.log(`Deploying with account: ${signerAddress}`);

  const factory = new ethers.ContractFactory(PharmaSupplyChainABI, bytecode, signer);
  const contract = await factory.deploy();
  await contract.waitForDeployment();

  const contractAddress = await contract.getAddress();
  console.log(`\n==================================================`);
  console.log(`PharmaSupplyChain deployed successfully!`);
  console.log(`Contract Address: ${contractAddress}`);
  console.log(`==================================================\n`);
  return contractAddress;
}

if (require.main === module) {
  main().catch((err) => {
    console.error("Deployment failed:", err.message);
    process.exit(1);
  });
}

module.exports = main;

