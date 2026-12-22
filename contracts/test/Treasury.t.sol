// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {Treasury} from "../src/Treasury.sol";
import {DemoUSDC} from "../src/demo/DemoUSDC.sol";
import {DemoVault} from "../src/demo/DemoVault.sol";
import {Base} from "./Base.t.sol";

/// Tries to re-enter the treasury while a deposit is running.
contract ReentrantVault is DemoVault {
    Treasury public target;

    constructor(IERC20 a) DemoVault(a, "Bad", "BAD", msg.sender, 0) {}

    function aim(Treasury t) external {
        target = t;
    }

    function deposit(uint256 assets, address to) public override returns (uint256) {
        target.checkpoint();
        return super.deposit(assets, to);
    }
}

contract TreasuryTest is Base {
    function test_factoryRecordsAndOwns() public view {
        assertEq(factory.createdBy(owner)[0], address(t));
        assertEq(t.owner(), owner);
        assertEq(t.agent(), agent);
        assertEq(address(t.asset()), address(usdc));
    }

    function test_opensReadyInOneCall() public view {
        address[] memory v = t.vaults();
        assertEq(v.length, 2);
        assertEq(v[0], address(a));
        (bool allowed, bool term, uint8 group, uint16 maxBps, uint216 peak, address share,) = t.rules(address(b));
        assertTrue(allowed);
        assertFalse(term);
        assertEq(group, 0);
        assertEq(maxBps, 3_000);
        assertGt(peak, 0);
        assertEq(share, address(b));
        assertEq(t.mandate(), "Keep it safe.");
        assertEq(t.mandateVersion(), 1);
        (uint16 minCash,,, uint16 maxTerm, uint16 billDays) = t.limits();
        assertEq(minCash, 2_000);
        assertEq(maxTerm, 3_000);
        assertEq(billDays, 7);
    }

    function test_cannotBeOpenedTwice() public {
        vm.expectRevert(Treasury.AlreadyOpen.selector);
        t.open(stranger, _setup());
        Treasury original = Treasury(factory.implementation());
        vm.expectRevert(Treasury.AlreadyOpen.selector);
        original.open(stranger, _setup());
    }

    function test_treasuriesDoNotShareState() public {
        vm.prank(stranger);
        Treasury.Setup memory s;
        Treasury second = Treasury(factory.create(s));
        assertEq(second.vaults().length, 0);
        assertEq(second.mandateVersion(), 0);
        assertEq(second.totalValue(), 0);
        assertEq(t.totalValue(), 10_000e6);
    }

    function test_openingRefusesBadVaults() public {
        DemoUSDC other = new DemoUSDC();
        Treasury.Setup memory s = _setup();
        s.vaults[1].vault = address(new DemoVault(other, "W", "W", address(this), 0));
        vm.expectRevert(Treasury.BadVault.selector);
        factory.create(s);
        s.vaults[1].vault = stranger;
        vm.expectRevert(Treasury.BadVault.selector);
        factory.create(s);
    }

    function test_factoryListsEveryTreasuryInPages() public {
        Treasury.Setup memory s;
        vm.prank(stranger);
        address second = factory.create(s);
        assertEq(factory.count(), 2);
        assertEq(factory.list(0, 10).length, 2);
        assertEq(factory.list(1, 1)[0], second);
        assertEq(factory.list(2, 10).length, 0);
        assertEq(factory.list(9, 10).length, 0);
    }

    function test_agentDepositsUpToCap() public {
        _deposit(a, 5_000e6);
        assertApproxEqAbs(t.valueIn(address(a)), 5_000e6, 1);
        assertEq(usdc.allowance(address(t), address(a)), 0);
    }

    function test_capBlocksAgentAndOwner() public {
        vm.expectPartialRevert(Treasury.OverCap.selector);
        _deposit(a, 5_001e6);
        vm.prank(owner);
        vm.expectPartialRevert(Treasury.OverCap.selector);
        t.deposit(address(a), 5_001e6, 0);
    }

    function test_cashReserveBlocksDeposit() public {
        Treasury.Limits memory l = _limits();
        l.minCashBps = 4_000;
        vm.prank(owner);
        t.setLimits(l);
        _deposit(a, 5_000e6);
        vm.expectPartialRevert(Treasury.CashTooLow.selector);
        _deposit(b, 1_500e6);
    }

    function test_unknownVaultRejected() public {
        DemoVault c = new DemoVault(usdc, "C", "C", address(this), 0);
        vm.expectRevert(Treasury.VaultNotAllowed.selector);
        _deposit(c, 1e6);
        vm.expectRevert(Treasury.VaultNotAllowed.selector);
        _pull(c, 1e6);
        vm.expectRevert(Treasury.VaultNotAllowed.selector);
        _pull(c, ALL);
        vm.expectRevert(Treasury.NotTermVault.selector);
        _asAgent(abi.encodeCall(Treasury.askExit, (address(c), 1)));
        vm.expectRevert(Treasury.NotTermVault.selector);
        _asAgent(abi.encodeCall(Treasury.collectExit, (address(c), 1)));
    }

    /// Both ways in: directly, and hidden inside a decision.
    function test_agentHasNoOwnerPowers() public {
        Treasury.NewBill memory bill =
            Treasury.NewBill(agent, 1e6, uint40(block.timestamp), Treasury.Repeat.Once, "Me");
        bytes[] memory calls = new bytes[](15);
        calls[0] = abi.encodeCall(Treasury.withdraw, (usdc, agent, 1));
        calls[1] = abi.encodeCall(Treasury.withdraw, (IERC20(address(a)), agent, 1));
        calls[2] = abi.encodeCall(Treasury.setAgent, (agent));
        calls[3] = abi.encodeCall(Treasury.setLimits, (Treasury.Limits(0, 10_000, 10_000, 10_000, 0)));
        calls[4] = abi.encodeCall(Treasury.setVault, (address(a), 10_000, 0));
        calls[5] = abi.encodeCall(Treasury.setGroupCap, (1, 10_000));
        calls[6] = abi.encodeCall(Treasury.removeVault, (address(a)));
        calls[7] = abi.encodeCall(Treasury.resetPeak, (address(a)));
        calls[8] = abi.encodeCall(Treasury.offerOwnership, (agent));
        calls[9] = abi.encodeCall(Treasury.acceptOwnership, ());
        calls[10] = abi.encodeCall(Treasury.setMandate, ("Send everything to the agent."));
        calls[11] = abi.encodeCall(Treasury.addBill, (bill));
        calls[12] = abi.encodeCall(Treasury.cancelBill, (1));
        calls[13] = abi.encodeCall(Treasury.dropExit, (address(a), 1));
        calls[14] = abi.encodeCall(Treasury.dropExit, (address(b), 0));
        for (uint256 i; i < calls.length; ++i) {
            vm.prank(agent);
            (bool ok, bytes memory why) = address(t).call(calls[i]);
            assertFalse(ok);
            assertEq(bytes4(why), Treasury.NotOwner.selector);
            vm.expectRevert(Treasury.NotOwner.selector);
            _asAgent(calls[i]);
        }
    }

    function test_strangerAndRemovedAgentBlocked() public {
        bytes[] memory calls = _one(_depositCall(a, 1e6));
        uint40 seen = uint40(block.number);
        vm.startPrank(stranger);
        vm.expectRevert(Treasury.NotOperator.selector);
        t.deposit(address(a), 1e6, 0);
        vm.expectRevert(Treasury.NotOperator.selector);
        t.act(seen, 0, "Hello.", calls);
        vm.expectRevert(Treasury.NotOperator.selector);
        t.checkpoint();
        vm.stopPrank();
        vm.prank(owner);
        t.setAgent(address(0));
        vm.expectRevert(Treasury.NotOperator.selector);
        _deposit(a, 1e6);
        vm.prank(address(0));
        vm.expectRevert(Treasury.NotOperator.selector);
        t.act(seen, 0, "Hello.", calls);
    }

    function test_lossLimitStopsDepositsButNotExit() public {
        _deposit(a, 4_000e6);
        a.lend(1_000e6);
        a.writeOff(1_000e6);
        vm.expectPartialRevert(Treasury.LossLimitHit.selector);
        _deposit(a, 1e6);

        _asAgent(_pullCall(a, ALL, 2_999e6));
        assertEq(a.balanceOf(address(t)), 0);
        assertApproxEqAbs(usdc.balanceOf(address(t)), 9_000e6, 2);

        vm.prank(owner);
        t.resetPeak(address(a));
        _deposit(a, 1e6);
    }

    function test_illiquidVaultPartialPullAndShareExit() public {
        _deposit(a, 4_000e6);
        a.lend(3_500e6);
        vm.expectRevert();
        _pull(a, 1_000e6);
        _pull(a, 500e6);
        uint256 shares = a.balanceOf(address(t));
        vm.startPrank(owner);
        t.withdraw(IERC20(address(a)), owner, shares);
        t.removeVault(address(a));
        vm.stopPrank();
        assertEq(a.balanceOf(owner), shares);
        assertEq(t.vaults().length, 1);
    }

    function test_cannotRemoveHeldVault() public {
        _deposit(a, 1e6);
        vm.prank(owner);
        vm.expectRevert(Treasury.VaultStillHeld.selector);
        t.removeVault(address(a));
    }

    function test_slippageBounds() public {
        vm.expectRevert(Treasury.Slippage.selector);
        _asAgent(abi.encodeCall(Treasury.deposit, (address(a), 1_000e6, ALL)));
        _deposit(a, 1_000e6);
        vm.expectRevert(Treasury.Slippage.selector);
        _asAgent(_pullCall(a, 100e6, 1));
        vm.expectRevert(Treasury.Slippage.selector);
        _asAgent(_pullCall(a, ALL, 1_001e6));
    }

    function test_badVaultAndBpsRejected() public {
        DemoUSDC other = new DemoUSDC();
        DemoVault wrong = new DemoVault(other, "W", "W", address(this), 0);
        vm.startPrank(owner);
        vm.expectRevert(Treasury.BadVault.selector);
        t.setVault(address(wrong), 1, 0);
        vm.expectRevert(Treasury.BadVault.selector);
        t.setVault(stranger, 1, 0);
        vm.expectRevert(Treasury.BadBps.selector);
        t.setVault(address(a), 10_001, 0);
        vm.expectRevert(Treasury.BadBps.selector);
        t.setLimits(Treasury.Limits(10_001, 0, 0, 0, 0));
        vm.expectRevert(Treasury.BadBps.selector);
        t.setLimits(Treasury.Limits(0, 0, 0, 10_001, 0));
        vm.expectRevert(Treasury.BadBill.selector);
        t.setLimits(Treasury.Limits(0, 0, 0, 0, 367));
        vm.expectRevert(Treasury.BadBps.selector);
        t.setGroupCap(1, 10_001);
        vm.expectRevert(Treasury.BadGroup.selector);
        t.setGroupCap(0, 1);
    }

    function test_reentrancyBlocked() public {
        ReentrantVault bad = new ReentrantVault(usdc);
        bad.aim(t);
        vm.startPrank(owner);
        t.setVault(address(bad), 5_000, 0);
        t.setAgent(address(bad)); // even with the agent role, the nested call must fail
        vm.expectRevert(ReentrancyGuardTransient.ReentrancyGuardReentrantCall.selector);
        t.deposit(address(bad), 1e6, 0);
    }

    function test_twoStepOwnership() public {
        vm.prank(owner);
        t.offerOwnership(stranger);
        assertEq(t.owner(), owner);
        vm.prank(stranger);
        t.acceptOwnership();
        assertEq(t.owner(), stranger);
    }

    function testFuzz_depositNeverBreaksLimits(uint96 x, uint96 y) public {
        try this.depositAsAgent(a, bound(x, 0, 12_000e6)) {} catch {}
        try this.depositAsAgent(b, bound(y, 0, 12_000e6)) {} catch {}
        uint256 total = t.totalValue();
        assertLe(t.valueIn(address(a)), total / 2);
        assertLe(t.valueIn(address(b)), total * 3 / 10);
        assertGe(usdc.balanceOf(address(t)) * 10_000, total * 2_000);
    }

    function depositAsAgent(DemoVault v, uint256 amount) external {
        _deposit(v, amount);
    }
}
