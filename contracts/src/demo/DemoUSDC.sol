// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice Testnet play money. Anyone can mint a limited amount per call.
contract DemoUSDC is ERC20("Demo USDC", "dUSDC") {
    uint256 public constant MAX_MINT = 100_000e6;

    error MintTooLarge();

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        if (amount > MAX_MINT) revert MintTooLarge();
        _mint(to, amount);
    }
}
