// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {ERC7984} from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";

/// @title Crowns
/// @notice The confidential currency of FOGKEEP (ERC-7984). Every balance and transfer is
/// encrypted; only the holder (and contracts they authorise as operators) can use it.
/// Each address may claim a free starting purse once. Testnet game currency, no value.
contract Crowns is ERC7984, ZamaEthereumConfig {
    uint64 public constant STARTING_PURSE = 100;

    mapping(address account => bool) public hasClaimed;

    event PurseClaimed(address indexed account);

    error AlreadyClaimed();

    constructor() ERC7984("FOGKEEP Crowns", "CRWN", "") {}

    /// @notice Claim the one-time starting purse of 100 Crowns (minted encrypted).
    function claimPurse() external {
        if (hasClaimed[msg.sender]) revert AlreadyClaimed();
        hasClaimed[msg.sender] = true;
        _mint(msg.sender, FHE.asEuint64(STARTING_PURSE));
        emit PurseClaimed(msg.sender);
    }
}
