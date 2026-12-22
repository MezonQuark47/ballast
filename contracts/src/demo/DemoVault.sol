// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC4626} from "@openzeppelin/contracts/token/ERC20/extensions/ERC4626.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

/// @notice Testnet stand-in for a lending vault. The manager can lend cash out, which makes
/// exits illiquid, and book losses. Loans earn simple interest. Never use it with real money.
contract DemoVault is ERC4626, Ownable {
    using SafeERC20 for IERC20;

    uint256 public immutable ratePerYearBps;
    uint256 private _lent;
    uint256 private _lentTime;

    error NotEnoughLent();

    constructor(IERC20 asset_, string memory name_, string memory symbol_, address manager, uint256 rateBps)
        ERC20(name_, symbol_)
        ERC4626(asset_)
        Ownable(manager)
    {
        ratePerYearBps = rateBps;
    }

    /// @notice Loans plus the interest owed on them.
    function lent() public view returns (uint256) {
        return _lent + _lent * ratePerYearBps * (block.timestamp - _lentTime) / (10_000 * 365 days);
    }

    function _book(uint256 amount) private {
        _lent = amount;
        _lentTime = block.timestamp;
    }

    function totalAssets() public view override returns (uint256) {
        return super.totalAssets() + lent();
    }

    /// @notice Cash that can leave right now.
    function freeLiquidity() public view returns (uint256) {
        return super.totalAssets();
    }

    function lend(uint256 amount) external onlyOwner {
        _book(lent() + amount);
        IERC20(asset()).safeTransfer(msg.sender, amount);
    }

    function repay(uint256 amount) external onlyOwner {
        if (amount > lent()) revert NotEnoughLent();
        _book(lent() - amount);
        IERC20(asset()).safeTransferFrom(msg.sender, address(this), amount);
    }

    /// @notice Books a default.
    function writeOff(uint256 amount) external onlyOwner {
        if (amount > lent()) revert NotEnoughLent();
        _book(lent() - amount);
    }

    function _decimalsOffset() internal pure override returns (uint8) {
        return 12;
    }
}
