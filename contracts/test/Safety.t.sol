// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Treasury} from "../src/Treasury.sol";
import {DemoVault} from "../src/demo/DemoVault.sol";
import {Base} from "./Base.t.sol";

/// Keeps 0.1% of every deposit for its other holders.
contract FeeVault is DemoVault {
    constructor(IERC20 a) DemoVault(a, "Fee", "FEE", msg.sender, 0) {}

    function previewDeposit(uint256 x) public view override returns (uint256) {
        return super.previewDeposit(x - x / 1_000);
    }
}

/// Can stop reporting its price, stop reporting balances, or burn all the gas it is given.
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

contract SafetyTest is Base {
    function _allow(DemoVault v, uint16 maxBps) internal {
        vm.prank(owner);
        t.setVault(address(v), maxBps, 0);
    }

    function _force(DemoVault v, uint256 assets) internal pure returns (bytes memory) {
        Treasury.ForceStep[] memory s = new Treasury.ForceStep[](1);
        s[0].assets = assets;
        return abi.encodeCall(Treasury.pull, (address(v), assets, ALL, s));
    }

    function test_lossLimitCountsFromTrueHigh() public {
        _deposit(a, 3_000e6);
        usdc.mint(address(a), 300e6);
        vm.prank(agent);
        t.checkpoint();
        a.lend(270e6);
        a.writeOff(270e6);
        vm.expectPartialRevert(Treasury.LossLimitHit.selector);
        _deposit(a, 1e6);
    }

    function _feeVault() internal returns (FeeVault f) {
        f = new FeeVault(usdc);
        _allow(f, 5_000);
        deal(address(usdc), address(this), 1_000_000e6);
        usdc.approve(address(f), type(uint256).max);
        f.deposit(1_000_000e6, address(this));
    }

    function depositAsAgent(DemoVault v, uint256 amount) external {
        _deposit(v, amount);
    }

    function test_rogueAgentCannotChurnMoneyAway() public {
        FeeVault f = _feeVault();
        for (uint256 i; i < 200; ++i) {
            try this.depositAsAgent(f, usdc.balanceOf(address(t)) * 45 / 100) {} catch {}
            if (f.balanceOf(address(t)) != 0) _pull(f, ALL);
        }
        assertGe(t.totalValue(), 9_989e6);
    }

    function test_costLimitRefillsOverADay() public {
        FeeVault f = _feeVault();
        for (uint256 i; i < 2; ++i) {
            _deposit(f, 4_500e6);
            _pull(f, ALL);
        }
        vm.expectPartialRevert(Treasury.CostLimitHit.selector);
        _deposit(f, 4_500e6);
        assertLt(t.costLeft(), 2e6);
        skip(1 days);
        assertApproxEqAbs(t.costLeft(), 9.99e6, 0.01e6);
        _deposit(f, 4_500e6);
    }

    function test_ownerIsNotBoundByCostLimit() public {
        FeeVault f = _feeVault();
        vm.startPrank(owner);
        for (uint256 i; i < 5; ++i) {
            t.deposit(address(f), 4_500e6, 0);
            t.pull(address(f), ALL, 0, new Treasury.ForceStep[](0));
        }
    }

    function test_brokenVaultDoesNotFreezeTheRest() public {
        BrokenVault x = new BrokenVault(usdc);
        _allow(x, 2_000);
        _deposit(x, 1_000e6);
        for (uint256 mode = 1; mode < 3; ++mode) {
            x.set(mode);
            _deposit(a, 1_000e6);
            vm.prank(agent);
            t.checkpoint();
            _pull(a, 500e6);
            assertApproxEqAbs(t.totalValue(), 9_000e6, 3);
            vm.expectRevert();
            _deposit(x, 1e6);
        }
        uint256 shares = x.balanceOf(address(t));
        vm.startPrank(owner);
        t.withdraw(IERC20(address(x)), owner, shares);
        t.removeVault(address(x));
    }

    /// Hiding a healthy vault by sending too little gas would shrink the reserve the agent must keep.
    function testFuzz_gasCannotHideAVault(uint256 gas_) public {
        _allow(b, 4_000);
        _deposit(a, 4_900e6);
        bytes[] memory calls = _one(_depositCall(b, 3_500e6));
        uint40 seen = uint40(block.number);
        vm.prank(agent);
        try t.act{gas: bound(gas_, 30_000, 2_500_000)}(seen, 0, "Testing.", calls) {
            fail();
        } catch {}
        assertEq(b.balanceOf(address(t)), 0);
    }

    function _forceVault(uint256 penaltyBps) internal returns (ForceVault f) {
        f = new ForceVault(usdc, penaltyBps);
        _allow(f, 5_000);
        _deposit(f, 4_000e6);
        f.lendOut(4_000e6);
        vm.prank(address(1));
        usdc.approve(address(f), type(uint256).max);
    }

    function test_forcedPullFreesLentCash() public {
        ForceVault f = _forceVault(0);
        vm.expectRevert();
        _pull(f, 1_000e6);
        _asAgent(_force(f, 1_000e6));
        assertEq(usdc.balanceOf(address(t)), 7_000e6);
        assertEq(uint256(_move(0).kind), uint256(Treasury.Kind.ForcedPull));
    }

    function test_agentPenaltyMustFitCostLimit() public {
        ForceVault f = _forceVault(200);
        vm.expectPartialRevert(Treasury.CostLimitHit.selector);
        _asAgent(_force(f, 1_000e6));
        vm.prank(owner);
        (bool ok,) = address(t).call(_force(f, 1_000e6)); // the owner may accept it
        assertTrue(ok);
    }

    function test_movesAndEarningsAreReadable() public {
        _deposit(a, 2_000e6);
        usdc.mint(address(a), 100e6);
        vm.startPrank(owner);
        t.pull(address(a), 500e6, ALL, new Treasury.ForceStep[](0));
        t.withdraw(usdc, address(7), 50e6);
        vm.stopPrank();
        (,,,,,, int256 netIn) = t.rules(address(a));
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
        _allow(v, 5_000);
        _deposit(v, 4_000e6);
        v.lend(2_000e6);
        skip(365 days);
        assertApproxEqAbs(t.valueIn(address(v)), 4_100e6, 2);
        assertEq(v.freeLiquidity(), 2_000e6);
    }
}
