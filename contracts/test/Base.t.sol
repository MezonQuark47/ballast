// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Treasury} from "../src/Treasury.sol";
import {TreasuryFactory} from "../src/TreasuryFactory.sol";
import {DemoUSDC} from "../src/demo/DemoUSDC.sol";
import {DemoVault} from "../src/demo/DemoVault.sol";

/// Opens a treasury with $10,000 and two vaults, and gives the agent short helpers.
abstract contract Base is Test {
    uint256 constant ALL = type(uint256).max;

    address owner = makeAddr("owner");
    address agent = makeAddr("agent");
    address stranger = makeAddr("stranger");

    DemoUSDC usdc;
    DemoVault a;
    DemoVault b;
    TreasuryFactory factory;
    Treasury t;

    function setUp() public virtual {
        vm.warp(1_798_000_000); // 22 December 2026
        usdc = new DemoUSDC();
        a = new DemoVault(usdc, "A", "A", address(this), 0);
        b = new DemoVault(usdc, "B", "B", address(this), 0);
        factory = new TreasuryFactory(usdc);
        t = _open(_setup());
        usdc.mint(address(t), 10_000e6);
    }

    function _limits() internal pure returns (Treasury.Limits memory) {
        return Treasury.Limits({minCashBps: 2_000, maxLossBps: 100, dailyCostBps: 10, maxTermBps: 3_000, billDays: 7});
    }

    function _setup() internal view returns (Treasury.Setup memory s) {
        s.agent = agent;
        s.limits = _limits();
        s.vaults = new Treasury.VaultCap[](2);
        s.vaults[0] = Treasury.VaultCap(address(a), 5_000, 0);
        s.vaults[1] = Treasury.VaultCap(address(b), 3_000, 0);
        s.mandate = "Keep it safe.";
    }

    function _open(Treasury.Setup memory s) internal returns (Treasury) {
        vm.prank(owner);
        return Treasury(factory.create(s));
    }

    function _one(bytes memory call) internal pure returns (bytes[] memory calls) {
        calls = new bytes[](1);
        calls[0] = call;
    }

    /// Runs one call the only way the agent can: with a reason.
    function _asAgent(bytes memory call) internal {
        uint40 seen = uint40(block.number);
        vm.prank(agent);
        t.act(seen, 0, "Testing.", _one(call));
    }

    function _depositCall(DemoVault v, uint256 amount) internal pure returns (bytes memory) {
        return abi.encodeCall(Treasury.deposit, (address(v), amount, 0));
    }

    function _pullCall(DemoVault v, uint256 amount, uint256 bound) internal pure returns (bytes memory) {
        return abi.encodeCall(Treasury.pull, (address(v), amount, bound, new Treasury.ForceStep[](0)));
    }

    function _deposit(DemoVault v, uint256 amount) internal {
        _asAgent(_depositCall(v, amount));
    }

    function _pull(DemoVault v, uint256 amount) internal {
        _asAgent(_pullCall(v, amount, amount == ALL ? 0 : ALL));
    }

    function _move(uint256 back) internal view returns (Treasury.Move memory) {
        return t.lastMoves(back + 1)[back];
    }
}
