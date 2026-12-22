// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC4626} from "@openzeppelin/contracts/interfaces/IERC4626.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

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
        uint256 peakPrice; // highest share price seen, used by the loss limit
    }

    uint256 public constant BPS = 10_000;
    uint256 public constant MAX_VAULTS = 12;

    IERC20 public immutable asset;

    address public owner;
    address public pendingOwner;
    address public agent;

    /// @notice Smallest share of the treasury that must stay as cash after an agent deposit.
    uint16 public minCashBps;
    /// @notice A vault this far below its peak share price takes no more agent deposits.
    uint16 public maxLossBps;

    mapping(address vault => VaultRule) public rules;
    address[] private _vaults;

    event OwnershipOffered(address indexed to);
    event OwnershipTransferred(address indexed from, address indexed to);
    event AgentSet(address indexed agent);
    event LimitsSet(uint16 minCashBps, uint16 maxLossBps);
    event VaultSet(address indexed vault, uint16 maxBps);
    event VaultRemoved(address indexed vault);
    event PeakReset(address indexed vault, uint256 price);
    event Deposited(address indexed vault, address indexed by, uint256 assets, uint256 shares);
    event Pulled(address indexed vault, address indexed by, uint256 assets, uint256 shares);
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
    error Slippage();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyOperator() {
        if (msg.sender != owner && (msg.sender != agent || agent == address(0))) revert NotOperator();
        _;
    }

    constructor(IERC20 asset_, address owner_, address agent_, uint16 minCashBps_, uint16 maxLossBps_) {
        if (address(asset_) == address(0) || owner_ == address(0)) revert ZeroAddress();
        asset = asset_;
        owner = owner_;
        emit OwnershipTransferred(address(0), owner_);
        agent = agent_;
        emit AgentSet(agent_);
        _setLimits(minCashBps_, maxLossBps_);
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

    function setLimits(uint16 minCashBps_, uint16 maxLossBps_) external onlyOwner {
        _setLimits(minCashBps_, maxLossBps_);
    }

    /// @notice Approve a vault or change its cap. A cap of zero stops new deposits.
    function setVault(address vault, uint16 maxBps) external onlyOwner {
        if (maxBps > BPS) revert BadBps();
        VaultRule storage rule = rules[vault];
        if (!rule.allowed) {
            if (vault.code.length == 0 || IERC4626(vault).asset() != address(asset)) revert BadVault();
            if (_vaults.length == MAX_VAULTS) revert TooManyVaults();
            rule.allowed = true;
            rule.peakPrice = sharePrice(vault);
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
        uint256 price = sharePrice(vault);
        rules[vault].peakPrice = price;
        emit PeakReset(vault, price);
    }

    /// @notice Send any token out, vault shares included, so an illiquid vault never traps the owner.
    function withdraw(IERC20 token, address to, uint256 amount) external onlyOwner nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        token.safeTransfer(to, amount);
        emit Withdrawn(address(token), to, amount);
    }

    // ------------------------------------------------------- owner and agent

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
        uint256 peak = rule.peakPrice;
        if (price > peak) {
            rule.peakPrice = price;
        } else if (price < peak.mulDiv(BPS - maxLossBps, BPS, Math.Rounding.Ceil)) {
            revert LossLimitHit(price, peak);
        }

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
        uint256 required = total.mulDiv(minCashBps, BPS, Math.Rounding.Ceil);
        if (cash < required) revert CashTooLow(cash, required);

        emit Deposited(vault, msg.sender, assets, shares);
    }

    /// @notice Bring cash back from a vault. Never blocked by the caps or the loss limit.
    function pull(address vault, uint256 assets, uint256 maxShares)
        external
        onlyOperator
        nonReentrant
        returns (uint256 shares)
    {
        if (!rules[vault].allowed) revert VaultNotAllowed();
        uint256 sharesBefore = IERC20(vault).balanceOf(address(this));
        uint256 cashBefore = asset.balanceOf(address(this));
        IERC4626(vault).withdraw(assets, address(this), address(this));
        shares = sharesBefore - IERC20(vault).balanceOf(address(this));
        if (shares > maxShares || asset.balanceOf(address(this)) - cashBefore < assets) revert Slippage();
        emit Pulled(vault, msg.sender, assets, shares);
    }

    /// @notice Redeem shares, for closing a position without leaving dust.
    function pullShares(address vault, uint256 shares, uint256 minAssets)
        external
        onlyOperator
        nonReentrant
        returns (uint256 assets)
    {
        if (!rules[vault].allowed) revert VaultNotAllowed();
        uint256 cashBefore = asset.balanceOf(address(this));
        IERC4626(vault).redeem(shares, address(this), address(this));
        assets = asset.balanceOf(address(this)) - cashBefore;
        if (assets < minAssets) revert Slippage();
        emit Pulled(vault, msg.sender, assets, shares);
    }

    // ---------------------------------------------------------------- views

    function vaults() external view returns (address[] memory) {
        return _vaults;
    }

    /// @notice Assets for 1e18 share units. Compared only with itself over time.
    function sharePrice(address vault) public view returns (uint256) {
        return IERC4626(vault).convertToAssets(1e18);
    }

    function valueIn(address vault) public view returns (uint256) {
        return IERC4626(vault).convertToAssets(IERC20(vault).balanceOf(address(this)));
    }

    /// @notice Cash plus vault positions at the vaults' own prices. Not a promise of instant exit.
    function totalValue() public view returns (uint256 total) {
        total = asset.balanceOf(address(this));
        uint256 n = _vaults.length;
        for (uint256 i; i < n; ++i) {
            total += valueIn(_vaults[i]);
        }
    }

    function _setLimits(uint16 minCashBps_, uint16 maxLossBps_) private {
        if (minCashBps_ > BPS || maxLossBps_ > BPS) revert BadBps();
        minCashBps = minCashBps_;
        maxLossBps = maxLossBps_;
        emit LimitsSet(minCashBps_, maxLossBps_);
    }
}
