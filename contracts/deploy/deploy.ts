import { DeployFunction } from "hardhat-deploy/types";
import { HardhatRuntimeEnvironment } from "hardhat/types";

/** Deploys the Crowns ERC-7984 token, then the keep wired to it for siege tribute. */
const func: DeployFunction = async function (hre: HardhatRuntimeEnvironment) {
  const { deployer } = await hre.getNamedAccounts();
  const { deploy } = hre.deployments;

  const crowns = await deploy("Crowns", { from: deployer, log: true });
  const keep = await deploy("Fogkeep", { from: deployer, args: [crowns.address], log: true });

  console.log(`Crowns contract:  ${crowns.address}`);
  console.log(`Fogkeep contract: ${keep.address}`);
};
export default func;
func.id = "deploy_fogkeep_v2";
func.tags = ["Fogkeep"];
