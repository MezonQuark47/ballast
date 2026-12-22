// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Treasury} from "../src/Treasury.sol";

/// Runs the treasury against the live USDC vaults on Pharos mainnet, on a local fork.
contract ForkTest is Test {
    IERC20 constant USDC = IERC20(0xC879C018dB60520F4355C26eD1a6D572cdAC1815);
    address constant ROX_USDC = 0x047cD0a91E9B92ED979189a6C8A120bf280f02E5;
    address constant ROX_RESERVOIR = 0x1275671CcbFf43D9A0676F70c22d99A9328a5842;

    address agent = makeAddr("agent");
    Treasury t;

    function setUp() public {
        vm.createSelectFork(vm.envOr("PHAROS_RPC", string("https://rpc.pharos.xyz")));
        t = new Treasury(USDC, address(this), agent, 1_000, 50);
        t.setVault(ROX_USDC, 5_000);
        t.setVault(ROX_RESERVOIR, 4_000);
        deal(address(USDC), address(t), 100_000e6);
    }

    function test_roundTripThroughLiveVaults() public {
        vm.startPrank(agent);
        t.deposit(ROX_USDC, 40_000e6, 1);
        t.deposit(ROX_RESERVOIR, 30_000e6, 1);
        assertApproxEqAbs(t.totalValue(), 100_000e6, 5);

        t.pull(ROX_USDC, 10_000e6, type(uint256).max);
        t.pullShares(ROX_USDC, IERC20(ROX_USDC).balanceOf(address(t)), 0);
        t.pullShares(ROX_RESERVOIR, IERC20(ROX_RESERVOIR).balanceOf(address(t)), 0);
        vm.stopPrank();

        assertApproxEqAbs(USDC.balanceOf(address(t)), 100_000e6, 10);
        t.withdraw(USDC, address(this), USDC.balanceOf(address(t)));
    }
}
