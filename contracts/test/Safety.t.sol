// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Treasury} from "../src/Treasury.sol";
import {DemoUSDC} from "../src/demo/DemoUSDC.sol";
import {DemoVault} from "../src/demo/DemoVault.sol";

/// Keeps 0.1% of every deposit for its other holders.
contract FeeVault is DemoVault {
    constructor(IERC20 a) DemoVault(a, "Fee", "FEE", msg.sender, 0) {}

    function previewDeposit(uint256 x) public view override returns (uint256) {
        return super.previewDeposit(x - x / 1_000);
    }
}

/// Can stop reporting its price, or burn all the gas it is given.
contract BrokenVault is DemoVault {
    uint256 public mode;

    constructor(IERC20 a) DemoVault(a, "Broken", "BRK", msg.sender, 0) {}

    function set(uint256 m) external {
        mode = m;
    }

    function convertToAssets(uint256 s) public view override returns (uint256) {
        require(mode != 1, "no price");
        if (mode == 2) while (true) {}
        return super.convertToAssets(s);
    }
}

/// Frees lent cash on demand for a penalty in shares, like Morpho Vault V2.
contract ForceVault is DemoVault {
    uint256 public penaltyBps;

    constructor(IERC20 a, uint256 p) DemoVault(a, "Force", "FRC", address(this), 0) {
        penaltyBps = p;
    }

    function lendOut(uint256 amount) external {
        this.lend(amount);
        IERC20(asset()).transfer(address(1), amount);
    }

    function forceDeallocate(address, bytes calldata, uint256 assets, address onBehalf) external returns (uint256 s) {
        s = convertToShares(assets * penaltyBps / 10_000);
        if (s != 0) {
            if (msg.sender != onBehalf) _spendAllowance(onBehalf, msg.sender, s);
            _burn(onBehalf, s);
        }
        IERC20(asset()).transferFrom(address(1), address(this), assets);
        this.writeOff(assets);
    }
}

contract SafetyTest is Test {
    DemoUSDC usdc = new DemoUSDC();
    address agent = makeAddr("agent");
    Treasury t;
    DemoVault a;

    function setUp() public {
        t = new Treasury(usdc, address(this), agent, Treasury.Limits(2_000, 100, 10), new Treasury.VaultCap[](0));
        a = new DemoVault(usdc, "A", "A", address(this), 0);
        t.setVault(address(a), 5_000);
        usdc.mint(address(t), 10_000e6);
    }

    function _force(uint256 assets) internal pure returns (Treasury.ForceStep[] memory s) {
        s = new Treasury.ForceStep[](1);
        s[0].assets = assets;
    }

    function test_lossLimitCountsFromTrueHigh() public {
        vm.prank(agent);
        t.deposit(address(a), 3_000e6, 0);
        usdc.mint(address(a), 300e6);
        vm.prank(agent);
        t.checkpoint();
        a.lend(270e6);
        a.writeOff(270e6);
        vm.prank(agent);
        vm.expectPartialRevert(Treasury.LossLimitHit.selector);
        t.deposit(address(a), 1e6, 0);
    }

    function test_strangerCannotCheckpoint() public {
        vm.expectRevert(Treasury.NotOperator.selector);
        vm.prank(address(9));
        t.checkpoint();
    }

    function _feeVault() internal returns (FeeVault f) {
        f = new FeeVault(usdc);
        t.setVault(address(f), 5_000);
        deal(address(usdc), address(this), 1_000_000e6);
        usdc.approve(address(f), type(uint256).max);
        f.deposit(1_000_000e6, address(this));
    }

    function test_rogueAgentCannotChurnMoneyAway() public {
        FeeVault f = _feeVault();
        vm.startPrank(agent);
        for (uint256 i; i < 200; ++i) {
            try t.deposit(address(f), usdc.balanceOf(address(t)) * 45 / 100, 0) {} catch {}
            uint256 s = f.balanceOf(address(t));
            if (s != 0) t.pullShares(address(f), s, 0);
        }
        assertGe(t.totalValue(), 9_989e6);
    }

    function test_costLimitRefillsOverADay() public {
        FeeVault f = _feeVault();
        vm.startPrank(agent);
        t.deposit(address(f), 4_500e6, 0);
        t.pullShares(address(f), f.balanceOf(address(t)), 0);
        t.deposit(address(f), 4_500e6, 0);
        t.pullShares(address(f), f.balanceOf(address(t)), 0);
        vm.expectPartialRevert(Treasury.CostLimitHit.selector);
        t.deposit(address(f), 4_500e6, 0);
        assertLt(t.costLeft(), 2e6);
        skip(1 days);
        assertApproxEqAbs(t.costLeft(), 9.99e6, 0.01e6);
        t.deposit(address(f), 4_500e6, 0);
    }

    function test_ownerIsNotBoundByCostLimit() public {
        FeeVault f = _feeVault();
        for (uint256 i; i < 5; ++i) {
            t.deposit(address(f), 4_500e6, 0);
            t.pullShares(address(f), f.balanceOf(address(t)), 0);
        }
    }

    function test_brokenVaultDoesNotFreezeTheRest() public {
        BrokenVault b = new BrokenVault(usdc);
        t.setVault(address(b), 3_000);
        vm.startPrank(agent);
        t.deposit(address(b), 1_000e6, 0);
        for (uint256 mode = 1; mode < 3; ++mode) {
            b.set(mode);
            t.deposit(address(a), 1_000e6, 0);
            t.checkpoint();
            t.pull(address(a), 500e6, type(uint256).max);
            assertApproxEqAbs(t.totalValue(), 9_000e6, 3);
            vm.expectRevert();
            t.deposit(address(b), 1e6, 0);
        }
        vm.stopPrank();
        t.withdraw(IERC20(address(b)), address(this), b.balanceOf(address(t)));
        t.removeVault(address(b));
    }

    /// Hiding a healthy vault by sending too little gas would shrink the reserve the agent must keep.
    function testFuzz_gasCannotHideAVault(uint256 gas_) public {
        DemoVault b = new DemoVault(usdc, "B", "B", address(this), 0);
        t.setVault(address(b), 4_000);
        vm.startPrank(agent);
        t.deposit(address(a), 4_900e6, 0);
        try t.deposit{gas: bound(gas_, 30_000, 2_500_000)}(address(b), 3_500e6, 0) {
            fail();
        } catch {}
        assertEq(b.balanceOf(address(t)), 0);
    }

    function test_forcedPullFreesLentCash() public {
        ForceVault f = new ForceVault(usdc, 0);
        t.setVault(address(f), 5_000);
        vm.prank(agent);
        t.deposit(address(f), 4_000e6, 0);
        f.lendOut(4_000e6);
        _fundMarket(f);
        vm.startPrank(agent);
        vm.expectRevert();
        t.pull(address(f), 1_000e6, type(uint256).max);
        t.forcePull(address(f), _force(1_000e6), 1_000e6, type(uint256).max);
        assertEq(usdc.balanceOf(address(t)), 7_000e6);
        assertEq(uint256(t.lastMoves(1)[0].kind), uint256(Treasury.Kind.ForcedPull));
    }

    function test_agentPenaltyMustFitCostLimit() public {
        ForceVault f = new ForceVault(usdc, 200);
        t.setVault(address(f), 5_000);
        vm.prank(agent);
        t.deposit(address(f), 4_000e6, 0);
        f.lendOut(4_000e6);
        _fundMarket(f);
        vm.prank(agent);
        vm.expectPartialRevert(Treasury.CostLimitHit.selector);
        t.forcePull(address(f), _force(1_000e6), 1_000e6, type(uint256).max);
        t.forcePull(address(f), _force(1_000e6), 1_000e6, type(uint256).max); // the owner may accept it
    }

    function _fundMarket(ForceVault f) internal {
        vm.prank(address(1));
        usdc.approve(address(f), type(uint256).max);
    }

    function test_movesAndEarningsAreReadable() public {
        vm.prank(agent);
        t.deposit(address(a), 2_000e6, 0);
        usdc.mint(address(a), 100e6);
        t.pull(address(a), 500e6, type(uint256).max);
        t.withdraw(usdc, address(7), 50e6);
        (,,, int256 netIn) = t.rules(address(a));
        assertApproxEqAbs(int256(t.valueIn(address(a))) - netIn, int256(100e6), 2);
        Treasury.Move[] memory m = t.lastMoves(10);
        assertEq(m.length, 3);
        assertEq(m[0].target, address(7));
        assertFalse(m[0].byAgent);
        assertTrue(m[2].byAgent);
        assertEq(m[2].amount, 2_000e6);
    }

    function test_demoVaultEarnsOnLoans() public {
        DemoVault v = new DemoVault(usdc, "Y", "Y", address(this), 500);
        t.setVault(address(v), 5_000);
        t.deposit(address(v), 4_000e6, 0);
        v.lend(2_000e6);
        skip(365 days);
        assertApproxEqAbs(t.valueIn(address(v)), 4_100e6, 2);
        assertEq(v.freeLiquidity(), 2_000e6);
    }
}
