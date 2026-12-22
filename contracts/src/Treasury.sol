// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC4626} from "@openzeppelin/contracts/interfaces/IERC4626.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

/// @dev The part of Morpho Vault V2 that lets any holder free cash from a market the vault lends to.
interface IForceDeallocate {
    function forceDeallocate(address adapter, bytes calldata data, uint256 assets, address onBehalf)
        external
        returns (uint256 penaltyShares);
}

/// @title Treasury
/// @notice Holds one owner's cash and spreads it over ERC-4626 vaults the owner approved.
/// The agent can move cash between this contract and those vaults, inside the owner's limits.
/// No agent call can send cash or shares to any other address.
contract Treasury is ReentrancyGuardTransient {
    using SafeERC20 for IERC20;
    using Math for uint256;

    struct VaultRule {
        bool allowed;
        uint16 maxBps; // largest share of the treasury this vault may hold
        uint232 peakPrice; // highest share price seen, used by the loss limit
        int256 netIn; // cash put in minus cash taken out, so earnings can be read without an indexer
    }

    struct Limits {
        uint16 minCashBps; // smallest share kept as cash after a deposit
        uint16 maxLossBps; // a vault this far below its peak price takes no more deposits
        uint16 dailyCostBps; // most value the agent's moves may lose to fees and rounding per day
    }

    struct VaultCap {
        address vault;
        uint16 maxBps;
    }

    enum Kind {
        Deposit,
        Pull,
        ForcedPull,
        Withdraw
    }

    struct Move {
        address target; // the vault, or the receiver of a withdrawal
        uint40 time;
        Kind kind;
        bool byAgent;
        uint256 amount;
    }

    struct ForceStep {
        address adapter;
        bytes data;
        uint256 assets;
    }

    uint256 public constant BPS = 10_000;
    uint256 public constant MAX_VAULTS = 12;
    /// @dev Enough for a vault that lends to many markets, small enough that a broken one cannot eat a block.
    uint256 private constant READ_GAS = 1_500_000;

    IERC20 public immutable asset;

    address public owner;
    address public pendingOwner;
    address public agent;
    Limits public limits;

    mapping(address vault => VaultRule) public rules;
    address[] private _vaults;
    Move[] private _moves;

    uint256 private _cost;
    uint256 private _costTime;

    event OwnershipOffered(address indexed to);
    event OwnershipTransferred(address indexed from, address indexed to);
    event AgentSet(address indexed agent);
    event LimitsSet(uint16 minCashBps, uint16 maxLossBps, uint16 dailyCostBps);
    event VaultSet(address indexed vault, uint16 maxBps);
    event VaultRemoved(address indexed vault);
    event PeakSet(address indexed vault, uint256 price);
    event Moved(Kind indexed kind, address indexed target, address indexed by, uint256 amount);
    event Withdrawn(address indexed token, address indexed to, uint256 amount);

    error NotOwner();
    error NotOperator();
    error ZeroAddress();
    error BadBps();
    error BadVault();
    error VaultNotAllowed();
    error VaultStillHeld();
    error TooManyVaults();
    error OverVaultCap(uint256 held, uint256 cap);
    error CashTooLow(uint256 cash, uint256 required);
    error LossLimitHit(uint256 price, uint256 peak);
    error CostLimitHit(uint256 cost, uint256 limit);
    error Slippage();
    error NotEnoughGas();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyOperator() {
        if (msg.sender != owner && (msg.sender != agent || agent == address(0))) revert NotOperator();
        _;
    }

    constructor(IERC20 asset_, address owner_, address agent_, Limits memory limits_, VaultCap[] memory vaults_) {
        if (address(asset_) == address(0) || owner_ == address(0)) revert ZeroAddress();
        asset = asset_;
        owner = owner_;
        emit OwnershipTransferred(address(0), owner_);
        agent = agent_;
        emit AgentSet(agent_);
        _setLimits(limits_);
        for (uint256 i; i < vaults_.length; ++i) {
            _setVault(vaults_[i].vault, vaults_[i].maxBps);
        }
    }

    // ---------------------------------------------------------------- owner

    function offerOwnership(address to) external onlyOwner {
        pendingOwner = to;
        emit OwnershipOffered(to);
    }

    function acceptOwnership() external {
        if (msg.sender != pendingOwner) revert NotOwner();
        emit OwnershipTransferred(owner, msg.sender);
        owner = msg.sender;
        pendingOwner = address(0);
    }

    /// @notice Set the agent. The zero address turns the agent off.
    function setAgent(address agent_) external onlyOwner {
        agent = agent_;
        emit AgentSet(agent_);
    }

    function setLimits(Limits calldata limits_) external onlyOwner {
        _setLimits(limits_);
    }

    /// @notice Approve a vault or change its cap. A cap of zero stops new deposits.
    function setVault(address vault, uint16 maxBps) external onlyOwner {
        _setVault(vault, maxBps);
    }

    function _setVault(address vault, uint16 maxBps) private {
        if (maxBps > BPS) revert BadBps();
        VaultRule storage rule = rules[vault];
        if (!rule.allowed) {
            if (vault.code.length == 0 || IERC4626(vault).asset() != address(asset)) revert BadVault();
            if (_vaults.length == MAX_VAULTS) revert TooManyVaults();
            rule.allowed = true;
            _setPeak(vault, sharePrice(vault));
            _vaults.push(vault);
        }
        rule.maxBps = maxBps;
        emit VaultSet(vault, maxBps);
    }

    /// @notice Remove a vault. Its shares must be pulled or withdrawn first.
    function removeVault(address vault) external onlyOwner {
        if (!rules[vault].allowed) revert VaultNotAllowed();
        if (IERC20(vault).balanceOf(address(this)) != 0) revert VaultStillHeld();
        delete rules[vault];
        uint256 n = _vaults.length;
        for (uint256 i; i < n; ++i) {
            if (_vaults[i] == vault) {
                _vaults[i] = _vaults[n - 1];
                _vaults.pop();
                break;
            }
        }
        emit VaultRemoved(vault);
    }

    /// @notice Accept a vault's loss and measure the loss limit from today's price.
    function resetPeak(address vault) external onlyOwner {
        if (!rules[vault].allowed) revert VaultNotAllowed();
        _setPeak(vault, sharePrice(vault));
    }

    /// @notice Send any token out, vault shares included, so an illiquid vault never traps the owner.
    function withdraw(IERC20 token, address to, uint256 amount) external onlyOwner nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        if (token == asset) {
            _log(Kind.Withdraw, to, amount);
        } else if (rules[address(token)].allowed) {
            // Shares leaving count as cash taken out at today's price. A broken vault must not block this.
            (, uint256 value) = _tryAssets(address(token), amount);
            rules[address(token)].netIn -= int256(value);
        }
        token.safeTransfer(to, amount);
        emit Withdrawn(address(token), to, amount);
    }

    // ------------------------------------------------------- owner and agent

    /// @notice Record higher share prices, so the loss limit counts from a vault's true high.
    function checkpoint() external onlyOperator nonReentrant {
        uint256 n = _vaults.length;
        for (uint256 i; i < n; ++i) {
            (bool ok, uint256 price) = _tryAssets(_vaults[i], 1e18);
            if (ok) _raisePeak(_vaults[i], price);
        }
    }

    /// @notice Move cash into an approved vault. The limits bind the owner here too.
    function deposit(address vault, uint256 assets, uint256 minShares)
        external
        onlyOperator
        nonReentrant
        returns (uint256 shares)
    {
        VaultRule storage rule = rules[vault];
        if (!rule.allowed) revert VaultNotAllowed();

        uint256 price = sharePrice(vault);
        uint256 peak = _raisePeak(vault, price);
        if (price < peak.mulDiv(BPS - limits.maxLossBps, BPS, Math.Rounding.Ceil)) revert LossLimitHit(price, peak);

        uint256 heldBefore = valueIn(vault);
        uint256 sharesBefore = IERC20(vault).balanceOf(address(this));
        asset.forceApprove(vault, assets);
        IERC4626(vault).deposit(assets, address(this));
        asset.forceApprove(vault, 0);
        shares = IERC20(vault).balanceOf(address(this)) - sharesBefore;
        if (shares < minShares) revert Slippage();

        uint256 total = totalValue();
        uint256 held = valueIn(vault);
        uint256 cap = total.mulDiv(rule.maxBps, BPS);
        if (held > cap) revert OverVaultCap(held, cap);
        uint256 cash = asset.balanceOf(address(this));
        uint256 required = total.mulDiv(limits.minCashBps, BPS, Math.Rounding.Ceil);
        if (cash < required) revert CashTooLow(cash, required);
        _charge(assets, held > heldBefore ? held - heldBefore : 0, total, true);

        rule.netIn += int256(assets);
        _log(Kind.Deposit, vault, assets);
    }

    /// @notice Bring cash back from a vault. No limit blocks this.
    function pull(address vault, uint256 assets, uint256 maxShares)
        external
        onlyOperator
        nonReentrant
        returns (uint256 shares)
    {
        shares = _pull(vault, assets, maxShares);
        _log(Kind.Pull, vault, assets);
    }

    /// @notice Redeem shares, for closing a position without leaving dust.
    function pullShares(address vault, uint256 shares, uint256 minAssets)
        external
        onlyOperator
        nonReentrant
        returns (uint256 assets)
    {
        if (!rules[vault].allowed) revert VaultNotAllowed();
        (bool ok, uint256 worth) = _tryAssets(vault, shares);
        uint256 cashBefore = asset.balanceOf(address(this));
        IERC4626(vault).redeem(shares, address(this), address(this));
        assets = asset.balanceOf(address(this)) - cashBefore;
        if (assets < minAssets) revert Slippage();
        if (ok) _charge(worth, assets, totalValue(), false);
        rules[vault].netIn -= int256(assets);
        _log(Kind.Pull, vault, assets);
    }

    /// @notice Free cash from a Morpho vault's other markets, then withdraw it in the same transaction.
    /// The vault may charge a penalty in shares. The agent's penalty must fit the daily cost limit.
    function forcePull(address vault, ForceStep[] calldata steps, uint256 assets, uint256 maxShares)
        external
        onlyOperator
        nonReentrant
        returns (uint256 shares)
    {
        if (!rules[vault].allowed) revert VaultNotAllowed();
        uint256 before = IERC20(vault).balanceOf(address(this));
        for (uint256 i; i < steps.length; ++i) {
            IForceDeallocate(vault).forceDeallocate(steps[i].adapter, steps[i].data, steps[i].assets, address(this));
        }
        uint256 penalty = before - IERC20(vault).balanceOf(address(this));
        if (penalty != 0) {
            (bool ok, uint256 worth) = _tryAssets(vault, penalty);
            _charge(ok ? worth : type(uint128).max, 0, totalValue(), true);
        }
        shares = _pull(vault, assets, maxShares) + penalty;
        if (shares > maxShares) revert Slippage();
        _log(Kind.ForcedPull, vault, assets);
    }

    // ---------------------------------------------------------------- views

    function vaults() external view returns (address[] memory) {
        return _vaults;
    }

    function moveCount() external view returns (uint256) {
        return _moves.length;
    }

    /// @notice The latest moves, newest first. Kept on chain because Pharos nodes only search 1,000 blocks of logs.
    function lastMoves(uint256 count) external view returns (Move[] memory list) {
        uint256 n = _moves.length;
        if (count > n) count = n;
        list = new Move[](count);
        for (uint256 i; i < count; ++i) {
            list[i] = _moves[n - 1 - i];
        }
    }

    /// @notice Assets for 1e18 share units. Compared only with itself over time.
    function sharePrice(address vault) public view returns (uint256) {
        return IERC4626(vault).convertToAssets(1e18);
    }

    function valueIn(address vault) public view returns (uint256) {
        return IERC4626(vault).convertToAssets(IERC20(vault).balanceOf(address(this)));
    }

    /// @notice Cash plus vault positions at the vaults' own prices. Not a promise of instant exit.
    /// A vault that cannot report its price counts as zero, so it cannot freeze the others.
    function totalValue() public view returns (uint256 total) {
        total = asset.balanceOf(address(this));
        uint256 n = _vaults.length;
        for (uint256 i; i < n; ++i) {
            uint256 held = IERC20(_vaults[i]).balanceOf(address(this));
            if (held == 0) continue;
            (, uint256 value) = _tryAssets(_vaults[i], held);
            total += value;
        }
    }

    /// @notice Value the agent may still lose to fees and rounding right now. Refills over a day.
    function costLeft() external view returns (uint256) {
        uint256 limit = totalValue().mulDiv(limits.dailyCostBps, BPS);
        uint256 used = _costNow(limit);
        return used < limit ? limit - used : 0;
    }

    // ------------------------------------------------------------- internal

    function _pull(address vault, uint256 assets, uint256 maxShares) private returns (uint256 shares) {
        if (!rules[vault].allowed) revert VaultNotAllowed();
        uint256 sharesBefore = IERC20(vault).balanceOf(address(this));
        uint256 cashBefore = asset.balanceOf(address(this));
        (bool ok, uint256 heldBefore) = _tryAssets(vault, sharesBefore);
        IERC4626(vault).withdraw(assets, address(this), address(this));
        uint256 sharesAfter = IERC20(vault).balanceOf(address(this));
        shares = sharesBefore - sharesAfter;
        if (shares > maxShares || asset.balanceOf(address(this)) - cashBefore < assets) revert Slippage();
        if (ok) {
            (bool still, uint256 heldAfter) = _tryAssets(vault, sharesAfter);
            if (still && heldBefore > heldAfter) _charge(heldBefore - heldAfter, assets, totalValue(), false);
        }
        rules[vault].netIn -= int256(assets);
    }

    /// @dev Adds what an agent's move lost to the day's cost. Exits are counted but never blocked.
    function _charge(uint256 given, uint256 got, uint256 total, bool block_) private {
        if (msg.sender == owner) return;
        uint256 limit = total.mulDiv(limits.dailyCostBps, BPS);
        uint256 used = _costNow(limit) + (given > got ? given - got : 0);
        if (block_ && used > limit) revert CostLimitHit(used, limit);
        _cost = used;
        _costTime = block.timestamp;
    }

    function _costNow(uint256 limit) private view returns (uint256) {
        uint256 back = limit.mulDiv(block.timestamp - _costTime, 1 days);
        return _cost > back ? _cost - back : 0;
    }

    function _raisePeak(address vault, uint256 price) private returns (uint256 peak) {
        peak = rules[vault].peakPrice;
        if (price > peak) {
            _setPeak(vault, price);
            peak = price;
        }
    }

    function _setPeak(address vault, uint256 price) private {
        if (price > type(uint232).max) revert BadVault();
        rules[vault].peakPrice = uint232(price);
        emit PeakSet(vault, price);
    }

    /// @dev Reads a vault without letting it revert this contract. A caller who supplies too little gas
    /// on purpose, to make a healthy vault look broken, is refused.
    function _tryAssets(address vault, uint256 shares) private view returns (bool ok, uint256 assets) {
        bytes memory data = abi.encodeCall(IERC4626.convertToAssets, (shares));
        uint256 gasBefore = gasleft();
        assembly ("memory-safe") {
            ok := staticcall(READ_GAS, vault, add(data, 32), mload(data), 0, 32)
            ok := and(ok, gt(returndatasize(), 31))
            if ok { assets := mload(0) }
        }
        if (!ok && gasBefore - gasBefore / 64 < READ_GAS + 5_000) revert NotEnoughGas();
        if (assets > type(uint128).max) return (false, 0);
    }

    function _log(Kind kind, address target, uint256 amount) private {
        _moves.push(Move(target, uint40(block.timestamp), kind, msg.sender != owner, amount));
        emit Moved(kind, target, msg.sender, amount);
    }

    function _setLimits(Limits memory l) private {
        if (l.minCashBps > BPS || l.maxLossBps > BPS || l.dailyCostBps > BPS) revert BadBps();
        limits = l;
        emit LimitsSet(l.minCashBps, l.maxLossBps, l.dailyCostBps);
    }
}
