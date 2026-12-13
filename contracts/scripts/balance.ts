import { ethers } from "hardhat";

/** Prints the deployer address and its balance on the selected network. */
async function main() {
  const [deployer] = await ethers.getSigners();
  const network = await ethers.provider.getNetwork();
  const balance = await ethers.provider.getBalance(deployer.address);
  console.log(`chain ${network.chainId} deployer ${deployer.address} balance ${ethers.formatEther(balance)} ETH`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
