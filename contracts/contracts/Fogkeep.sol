// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, ebool, euint8, euint16, euint64, externalEuint8} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";

/// @title FOGKEEP
/// @notice King-of-the-hill siege over an encrypted Colonel Blotto duel.
/// The King hides 100 soldiers across 5 gates. Challengers send an encrypted split of 100.
/// Each gate is fought under encrypted random fog. Only one bit ("breached") is ever made
/// public per siege; the attacker privately learns how many gates fell. When a reign ends,
/// its full history can be unsealed for anyone to verify.
/// @dev War Chest: every siege pays an encrypted tribute in Crowns (ERC-7984) into the keep.
/// Only the King can see the chest; they may collect it, and a breach seizes the rest.
/// A siege whose tribute is not paid in full is invalid, and nobody learns why.
contract Fogkeep is ZamaEthereumConfig {
    uint8 public constant GATES = 5;
    uint8 public constant ARMY = 100;
    uint8 public constant GATES_TO_BREACH = 3;
    /// @dev Fog bonus per side per gate is uniform in [0, FOG_RANGE - 1]. Must be a power of two.
    uint8 public constant FOG_RANGE = 4;
    /// @dev King may reinforce once per this many repelled sieges.
    uint8 public constant REINFORCE_EVERY = 3;
    /// @dev Max total soldiers moved (sum of |new - old| over gates) in one reinforcement.
    uint16 public constant REINFORCE_MAX_SHIFT = 30;

    struct Siege {
        address attacker;
        uint64 reignId;
        uint64 timestamp;
        bool resolved;
        bool breached;
        euint8[5] attack;
        euint8[5] defence;
        euint8[5] fogAttack;
        euint8[5] fogDefence;
        euint8 gatesWon;
        ebool breachedEnc;
    }

    struct Reign {
        address king;
        uint64 startedAt;
        uint64 endedAt;
        uint32 repelled;
        uint32 firstSiege;
        uint32 siegeCount;
        uint32 unsealedUpTo;
        bool fallen;
    }

    euint8[5] private _garrison;
    Reign[] private _reigns;
    Siege[] private _sieges;

    bool public hasPendingSiege;
    uint256 public pendingSiegeId;
    uint32 public repelledSinceReinforce;

    /// @dev Last reinforcement verdict, readable by the King only.
    ebool private _lastReinforceAccepted;

    /// @notice Confidential currency (ERC-7984) used for siege tribute.
    IERC7984 public immutable crowns;
    /// @notice Tribute every siege pays into the war chest.
    uint64 public constant TRIBUTE = 10;
    /// @dev Encrypted Crowns held for the current King. Readable by the King only.
    euint64 private _warChest;

    event KeepClaimed(uint256 indexed reignId, address indexed king);
    event SiegeLaid(uint256 indexed siegeId, uint256 indexed reignId, address indexed attacker);
    event SiegeResolved(uint256 indexed siegeId, uint256 indexed reignId, address indexed attacker, bool breached);
    event ReignFallen(uint256 indexed reignId, address indexed king, address indexed conqueror, uint32 repelled);
    event DispatchShared(uint256 indexed siegeId, address indexed attacker, address indexed ally);
    event Reinforced(uint256 indexed reignId);
    event ChronicleUnsealed(uint256 indexed reignId, uint32 fromSiege, uint32 toSiege);
    event WarChestCollected(uint256 indexed reignId, address indexed king);
    event WarChestSeized(uint256 indexed reignId, address indexed conqueror);

    error KeepAlreadyHeld();
    error NoKing();
    error SiegeInProgress();
    error KingCannotBesiege();
    error UnknownSiege();
    error AlreadyResolved();
    error NotAttacker();
    error NotKing();
    error ReinforceNotReady();
    error ReignStillStanding();
    error InvalidAlly();

    constructor(IERC7984 crowns_) {
        crowns = crowns_;
        _warChest = FHE.asEuint64(0);
        FHE.allowThis(_warChest);
    }

    // ------------------------------------------------------------------
    // Genesis
    // ------------------------------------------------------------------

    /// @notice Claim the empty keep and set the first secret garrison.
    /// @dev An invalid split (sum != 100) silently falls back to 20 per gate.
    function claimEmptyKeep(externalEuint8[5] calldata split, bytes calldata proof) external {
        if (_reigns.length != 0) revert KeepAlreadyHeld();

        euint8[5] memory g = _readSplit(split, proof);
        ebool ok = _sumIs100(g);
        euint8 fallback20 = FHE.asEuint8(20);
        for (uint8 i = 0; i < GATES; i++) {
            _garrison[i] = FHE.select(ok, g[i], fallback20);
        }
        _startReign(msg.sender);
    }

    // ------------------------------------------------------------------
    // Siege
    // ------------------------------------------------------------------

    /// @notice Lay siege with an encrypted split of 100 soldiers across 5 gates.
    /// @dev An invalid split always fails, and nobody but the attacker can tell why.
    function laySiege(externalEuint8[5] calldata split, bytes calldata proof) external returns (uint256 siegeId) {
        if (_reigns.length == 0) revert NoKing();
        if (hasPendingSiege) revert SiegeInProgress();
        uint256 reignId = _reigns.length - 1;
        if (msg.sender == _reigns[reignId].king) revert KingCannotBesiege();

        euint8[5] memory a = _readSplit(split, proof);
        // Tribute: ERC-7984 transfers never revert on low balance, they move 0. A siege that
        // could not pay in full is invalid, so even "who was broke" stays confidential.
        ebool valid = FHE.and(_sumIs100(a), _payTribute());

        siegeId = _sieges.length;
        Siege storage s = _sieges.push();
        s.attacker = msg.sender;
        s.reignId = uint64(reignId);
        s.timestamp = uint64(block.timestamp);

        euint8 won = FHE.asEuint8(0);
        for (uint8 i = 0; i < GATES; i++) {
            euint8 fa = FHE.randEuint8(FOG_RANGE);
            euint8 fd = FHE.randEuint8(FOG_RANGE);
            // Values are <= 100 + 3, so euint8 cannot overflow.
            ebool gateFalls = FHE.gt(FHE.add(a[i], fa), FHE.add(_garrison[i], fd));
            won = FHE.add(won, FHE.asEuint8(gateFalls));

            s.attack[i] = a[i];
            s.defence[i] = _garrison[i];
            s.fogAttack[i] = fa;
            s.fogDefence[i] = fd;
            FHE.allowThis(a[i]);
            FHE.allow(a[i], msg.sender);
            FHE.allowThis(fa);
            FHE.allowThis(fd);
        }

        won = FHE.select(valid, won, FHE.asEuint8(0));
        ebool breached = FHE.ge(won, GATES_TO_BREACH);

        s.gatesWon = won;
        s.breachedEnc = breached;
        FHE.allowThis(won);
        FHE.allow(won, msg.sender);
        FHE.allowThis(breached);
        FHE.makePubliclyDecryptable(breached);

        _reigns[reignId].siegeCount += 1;
        hasPendingSiege = true;
        pendingSiegeId = siegeId;

        emit SiegeLaid(siegeId, reignId, msg.sender);
    }

    /// @notice Settle a siege with the public decryption of its "breached" bit.
    /// @dev Anyone may call. The KMS proof binds the cleartext to the siege's handle.
    function resolveSiege(
        uint256 siegeId,
        bytes calldata abiEncodedCleartexts,
        bytes calldata decryptionProof
    ) external {
        if (siegeId >= _sieges.length) revert UnknownSiege();
        Siege storage s = _sieges[siegeId];
        if (s.resolved) revert AlreadyResolved();

        bytes32[] memory handles = new bytes32[](1);
        handles[0] = FHE.toBytes32(s.breachedEnc);
        FHE.checkSignatures(handles, abiEncodedCleartexts, decryptionProof);
        bool breached = abi.decode(abiEncodedCleartexts, (bool));

        s.resolved = true;
        s.breached = breached;
        hasPendingSiege = false;

        uint256 reignId = s.reignId;
        Reign storage r = _reigns[reignId];
        emit SiegeResolved(siegeId, reignId, s.attacker, breached);

        if (!breached) {
            r.repelled += 1;
            repelledSinceReinforce += 1;
            return;
        }

        // The surviving army garrisons the keep, and seizes whatever the King left in the chest.
        r.fallen = true;
        r.endedAt = uint64(block.timestamp);
        emit ReignFallen(reignId, r.king, s.attacker, r.repelled);
        _payOutWarChest(s.attacker);
        emit WarChestSeized(reignId, s.attacker);

        for (uint8 i = 0; i < GATES; i++) {
            _garrison[i] = s.attack[i];
        }
        _startReign(s.attacker);
    }

    // ------------------------------------------------------------------
    // War Chest
    // ------------------------------------------------------------------

    /// @notice The King takes the accumulated tribute. The amount stays encrypted end to end.
    function collectWarChest() external {
        uint256 reignId = _currentReign();
        if (msg.sender != _reigns[reignId].king) revert NotKing();
        _payOutWarChest(msg.sender);
        emit WarChestCollected(reignId, msg.sender);
    }

    /// @notice Encrypted war chest handle. Only the current King can decrypt it.
    function warChest() external view returns (euint64) {
        return _warChest;
    }

    // ------------------------------------------------------------------
    // Intel
    // ------------------------------------------------------------------

    /// @notice Let an ally decrypt your private dispatch (gates won) for a siege.
    function shareDispatch(uint256 siegeId, address ally) external {
        if (siegeId >= _sieges.length) revert UnknownSiege();
        Siege storage s = _sieges[siegeId];
        if (s.attacker != msg.sender) revert NotAttacker();
        if (ally == address(0) || ally == msg.sender) revert InvalidAlly();
        FHE.allow(s.gatesWon, ally);
        emit DispatchShared(siegeId, msg.sender, ally);
    }

    // ------------------------------------------------------------------
    // Reinforce
    // ------------------------------------------------------------------

    /// @notice King secretly shifts at most 30 soldiers between gates.
    /// @dev Rejected silently (garrison unchanged) if the split is invalid. Only the King
    ///      can decrypt the verdict via lastReinforceAccepted().
    function reinforce(externalEuint8[5] calldata split, bytes calldata proof) external {
        uint256 reignId = _currentReign();
        if (msg.sender != _reigns[reignId].king) revert NotKing();
        if (hasPendingSiege) revert SiegeInProgress();
        if (repelledSinceReinforce < REINFORCE_EVERY) revert ReinforceNotReady();

        euint8[5] memory n = _readSplit(split, proof);
        euint16 shift = FHE.asEuint16(0);
        for (uint8 i = 0; i < GATES; i++) {
            euint16 newV = FHE.asEuint16(n[i]);
            euint16 oldV = FHE.asEuint16(_garrison[i]);
            euint16 diff = FHE.select(FHE.gt(newV, oldV), FHE.sub(newV, oldV), FHE.sub(oldV, newV));
            shift = FHE.add(shift, diff);
        }
        ebool ok = FHE.and(_sumIs100(n), FHE.le(shift, REINFORCE_MAX_SHIFT));

        for (uint8 i = 0; i < GATES; i++) {
            _garrison[i] = FHE.select(ok, n[i], _garrison[i]);
            FHE.allowThis(_garrison[i]);
            FHE.allow(_garrison[i], msg.sender);
        }
        _lastReinforceAccepted = ok;
        FHE.allowThis(ok);
        FHE.allow(ok, msg.sender);

        repelledSinceReinforce = 0;
        emit Reinforced(reignId);
    }

    // ------------------------------------------------------------------
    // Chronicle
    // ------------------------------------------------------------------

    /// @notice After a reign falls, make its sieges' full records publicly decryptable.
    /// @dev Paginated so gas stays bounded. Anyone may call.
    function unsealChronicle(uint256 reignId, uint32 maxSieges) external {
        if (reignId >= _reigns.length) revert UnknownSiege();
        Reign storage r = _reigns[reignId];
        if (!r.fallen) revert ReignStillStanding();

        uint32 from = r.unsealedUpTo;
        uint32 to = from + maxSieges;
        if (to > r.siegeCount) to = r.siegeCount;

        for (uint32 k = from; k < to; k++) {
            Siege storage s = _sieges[r.firstSiege + k];
            for (uint8 i = 0; i < GATES; i++) {
                FHE.makePubliclyDecryptable(s.attack[i]);
                FHE.makePubliclyDecryptable(s.defence[i]);
                FHE.makePubliclyDecryptable(s.fogAttack[i]);
                FHE.makePubliclyDecryptable(s.fogDefence[i]);
            }
            FHE.makePubliclyDecryptable(s.gatesWon);
        }
        r.unsealedUpTo = to;
        emit ChronicleUnsealed(reignId, from, to);
    }

    // ------------------------------------------------------------------
    // Views
    // ------------------------------------------------------------------

    function reignCount() external view returns (uint256) {
        return _reigns.length;
    }

    function siegeCount() external view returns (uint256) {
        return _sieges.length;
    }

    function getReign(uint256 reignId) external view returns (Reign memory) {
        return _reigns[reignId];
    }

    function currentKing() external view returns (address) {
        return _reigns.length == 0 ? address(0) : _reigns[_reigns.length - 1].king;
    }

    /// @notice Public siege header (no encrypted fields).
    function getSiege(
        uint256 siegeId
    ) external view returns (address attacker, uint64 reignId, uint64 timestamp, bool resolved, bool breached) {
        Siege storage s = _sieges[siegeId];
        return (s.attacker, s.reignId, s.timestamp, s.resolved, s.breached);
    }

    /// @notice Encrypted handles of a siege. Decryptable per ACL: gatesWon/attack by the attacker
    ///         (and allies for gatesWon), breached by everyone, the rest only after unsealChronicle.
    function getSiegeHandles(
        uint256 siegeId
    )
        external
        view
        returns (
            euint8[5] memory attack,
            euint8[5] memory defence,
            euint8[5] memory fogAttack,
            euint8[5] memory fogDefence,
            euint8 gatesWon,
            ebool breachedEnc
        )
    {
        Siege storage s = _sieges[siegeId];
        return (s.attack, s.defence, s.fogAttack, s.fogDefence, s.gatesWon, s.breachedEnc);
    }

    /// @notice Garrison handles. Only the current King can decrypt them.
    function getGarrison() external view returns (euint8[5] memory) {
        return _garrison;
    }

    function lastReinforceAccepted() external view returns (ebool) {
        return _lastReinforceAccepted;
    }

    // ------------------------------------------------------------------
    // Internal
    // ------------------------------------------------------------------

    function _readSplit(externalEuint8[5] calldata split, bytes calldata proof) private returns (euint8[5] memory out) {
        for (uint8 i = 0; i < GATES; i++) {
            out[i] = FHE.fromExternal(split[i], proof);
        }
    }

    /// @dev Sum in 16 bits so five values up to 255 cannot wrap around to 100.
    function _sumIs100(euint8[5] memory v) private returns (ebool) {
        euint16 sum = FHE.asEuint16(v[0]);
        for (uint8 i = 1; i < GATES; i++) {
            sum = FHE.add(sum, FHE.asEuint16(v[i]));
        }
        return FHE.eq(sum, uint16(ARMY));
    }

    /// @dev Pulls TRIBUTE Crowns from the attacker (this contract must be their ERC-7984 operator)
    /// into the war chest. Returns whether the full tribute arrived, as an encrypted bool.
    function _payTribute() private returns (ebool paidInFull) {
        euint64 due = FHE.asEuint64(TRIBUTE);
        FHE.allowTransient(due, address(crowns));
        euint64 paid = crowns.confidentialTransferFrom(msg.sender, address(this), due);
        paidInFull = FHE.eq(paid, TRIBUTE);
        _warChest = FHE.add(_warChest, paid);
        FHE.allowThis(_warChest);
        FHE.allow(_warChest, _reigns[_reigns.length - 1].king);
    }

    /// @dev Sends the whole encrypted war chest to `to` and empties it.
    function _payOutWarChest(address to) private {
        FHE.allowTransient(_warChest, address(crowns));
        crowns.confidentialTransfer(to, _warChest);
        _warChest = FHE.asEuint64(0);
        FHE.allowThis(_warChest);
    }

    function _currentReign() private view returns (uint256) {
        if (_reigns.length == 0) revert NoKing();
        return _reigns.length - 1;
    }

    function _startReign(address king) private {
        for (uint8 i = 0; i < GATES; i++) {
            FHE.allowThis(_garrison[i]);
            FHE.allow(_garrison[i], king);
        }
        FHE.allow(_warChest, king);
        _reigns.push(
            Reign({
                king: king,
                startedAt: uint64(block.timestamp),
                endedAt: 0,
                repelled: 0,
                firstSiege: uint32(_sieges.length),
                siegeCount: 0,
                unsealedUpTo: 0,
                fallen: false
            })
        );
        repelledSinceReinforce = 0;
        emit KeepClaimed(_reigns.length - 1, king);
    }
}
