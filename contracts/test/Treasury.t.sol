// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {Treasury} from "../src/Treasury.sol";
import {TreasuryFactory} from "../src/TreasuryFactory.sol";
import {DemoUSDC} from "../src/demo/DemoUSDC.sol";
import {DemoVault} from "../src/demo/DemoVault.sol";

/// Tries to re-enter the treasury while a deposit is running.
contract ReentrantVault is DemoVault {
    Treasury public target;

    constructor(IERC20 a) DemoVault(a, "Bad", "BAD", msg.sender, 0) {}

    function aim(Treasury t) external {
        target = t;
    }

    function deposit(uint256 assets, address to) public override returns (uint256) {
        target.pull(address(this), 1, type(uint256).max);
        return super.deposit(assets, to);
    }
}

contract TreasuryTest is Test {
    address owner = makeAddr("owner");
    address agent = makeAddr("agent");
    address stranger = makeAddr("stranger");

    DemoUSDC usdc;
    DemoVault a;
    DemoVault b;
    TreasuryFactory factory;
    Treasury t;

    function setUp() public {
        usdc = new DemoUSDC();
        a = new DemoVault(usdc, "A", "A", address(this), 0);
        b = new DemoVault(usdc, "B", "B", address(this), 0);
        factory = new TreasuryFactory(usdc);
        vm.startPrank(owner);
        t = Treasury(factory.create(agent, Treasury.Limits(2_000, 100, 10), _caps(address(a), address(b))));
        vm.stopPrank();
        usdc.mint(address(t), 10_000e6);
    }

    function _caps(address x, address y) internal pure returns (Treasury.VaultCap[] memory caps) {
        caps = new Treasury.VaultCap[](2);
        caps[0] = Treasury.VaultCap(x, 5_000);
        caps[1] = Treasury.VaultCap(y, 3_000);
    }

    function _deposit(DemoVault v, uint256 amount) internal {
        vm.prank(agent);
        t.deposit(address(v), amount, 0);
    }

    function test_factoryRecordsAndOwns() public view {
        assertEq(factory.createdBy(owner)[0], address(t));
        assertEq(t.owner(), owner);
        assertEq(t.agent(), agent);
    }

    function test_opensReadyWithVaultsInOneCall() public view {
        address[] memory v = t.vaults();
        assertEq(v.length, 2);
        assertEq(v[0], address(a));
        (bool allowed, uint16 maxBps, uint232 peak,) = t.rules(address(b));
        assertTrue(allowed);
        assertEq(maxBps, 3_000);
        assertGt(peak, 0);
    }

    function test_openingRefusesBadVaults() public {
        DemoUSDC other = new DemoUSDC();
        DemoVault wrong = new DemoVault(other, "W", "W", address(this), 0);
        vm.expectRevert(Treasury.BadVault.selector);
        factory.create(agent, Treasury.Limits(2_000, 100, 10), _caps(address(a), address(wrong)));
        vm.expectRevert(Treasury.BadVault.selector);
        factory.create(agent, Treasury.Limits(2_000, 100, 10), _caps(address(a), stranger));
    }

    function test_factoryListsEveryTreasuryInPages() public {
        vm.prank(stranger);
        address second = factory.create(address(0), Treasury.Limits(0, 0, 0), new Treasury.VaultCap[](0));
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
        vm.prank(agent);
        vm.expectPartialRevert(Treasury.OverVaultCap.selector);
        t.deposit(address(a), 5_001e6, 0);
        vm.prank(owner);
        vm.expectPartialRevert(Treasury.OverVaultCap.selector);
        t.deposit(address(a), 5_001e6, 0);
    }

    function test_cashReserveBlocksDeposit() public {
        vm.prank(owner);
        t.setLimits(Treasury.Limits(4_000, 100, 10));
        _deposit(a, 5_000e6);
        vm.prank(agent);
        vm.expectPartialRevert(Treasury.CashTooLow.selector);
        t.deposit(address(b), 1_500e6, 0);
    }

    function test_unknownVaultRejected() public {
        DemoVault c = new DemoVault(usdc, "C", "C", address(this), 0);
        vm.startPrank(agent);
        vm.expectRevert(Treasury.VaultNotAllowed.selector);
        t.deposit(address(c), 1e6, 0);
        vm.expectRevert(Treasury.VaultNotAllowed.selector);
        t.pull(address(c), 1e6, type(uint256).max);
        vm.expectRevert(Treasury.VaultNotAllowed.selector);
        t.pullShares(address(c), 1, 0);
    }

    function test_agentHasNoOwnerPowers() public {
        vm.startPrank(agent);
        vm.expectRevert(Treasury.NotOwner.selector);
        t.withdraw(usdc, agent, 1);
        vm.expectRevert(Treasury.NotOwner.selector);
        t.withdraw(IERC20(address(a)), agent, 1);
        vm.expectRevert(Treasury.NotOwner.selector);
        t.setAgent(agent);
        vm.expectRevert(Treasury.NotOwner.selector);
        t.setLimits(Treasury.Limits(0, 10_000, 10_000));
        vm.expectRevert(Treasury.NotOwner.selector);
        t.setVault(address(a), 10_000);
        vm.expectRevert(Treasury.NotOwner.selector);
        t.removeVault(address(a));
        vm.expectRevert(Treasury.NotOwner.selector);
        t.resetPeak(address(a));
        vm.expectRevert(Treasury.NotOwner.selector);
        t.offerOwnership(agent);
        vm.expectRevert(Treasury.NotOwner.selector);
        t.acceptOwnership();
    }

    function test_strangerAndRemovedAgentBlocked() public {
        vm.prank(stranger);
        vm.expectRevert(Treasury.NotOperator.selector);
        t.deposit(address(a), 1e6, 0);
        vm.prank(owner);
        t.setAgent(address(0));
        vm.prank(agent);
        vm.expectRevert(Treasury.NotOperator.selector);
        t.deposit(address(a), 1e6, 0);
        vm.prank(address(0));
        vm.expectRevert(Treasury.NotOperator.selector);
        t.deposit(address(a), 1e6, 0);
    }

    function test_lossLimitStopsDepositsButNotExit() public {
        _deposit(a, 4_000e6);
        a.lend(1_000e6);
        a.writeOff(1_000e6);
        vm.prank(agent);
        vm.expectPartialRevert(Treasury.LossLimitHit.selector);
        t.deposit(address(a), 1e6, 0);

        vm.startPrank(agent);
        uint256 got = t.pullShares(address(a), a.balanceOf(address(t)), 2_999e6);
        vm.stopPrank();
        assertApproxEqAbs(got, 3_000e6, 2);

        vm.prank(owner);
        t.resetPeak(address(a));
        _deposit(a, 1e6);
    }

    function test_illiquidVaultPartialPullAndShareExit() public {
        _deposit(a, 4_000e6);
        a.lend(3_500e6);
        vm.startPrank(agent);
        vm.expectRevert();
        t.pull(address(a), 1_000e6, type(uint256).max);
        t.pull(address(a), 500e6, type(uint256).max);
        vm.stopPrank();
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
        vm.startPrank(agent);
        vm.expectRevert(Treasury.Slippage.selector);
        t.deposit(address(a), 1_000e6, type(uint256).max);
        t.deposit(address(a), 1_000e6, 0);
        vm.expectRevert(Treasury.Slippage.selector);
        t.pull(address(a), 100e6, 1);
        vm.expectRevert(Treasury.Slippage.selector);
        t.pullShares(address(a), 1e18, 2e6);
    }

    function test_badVaultAndBpsRejected() public {
        DemoUSDC other = new DemoUSDC();
        DemoVault wrong = new DemoVault(other, "W", "W", address(this), 0);
        vm.startPrank(owner);
        vm.expectRevert(Treasury.BadVault.selector);
        t.setVault(address(wrong), 1);
        vm.expectRevert(Treasury.BadVault.selector);
        t.setVault(stranger, 1);
        vm.expectRevert(Treasury.BadBps.selector);
        t.setVault(address(a), 10_001);
        vm.expectRevert(Treasury.BadBps.selector);
        t.setLimits(Treasury.Limits(10_001, 0, 0));
    }

    function test_reentrancyBlocked() public {
        ReentrantVault bad = new ReentrantVault(usdc);
        bad.aim(t);
        vm.startPrank(owner);
        t.setVault(address(bad), 5_000);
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
        vm.startPrank(agent);
        try t.deposit(address(a), bound(x, 0, 12_000e6), 0) {} catch {}
        try t.deposit(address(b), bound(y, 0, 12_000e6), 0) {} catch {}
        uint256 total = t.totalValue();
        assertLe(t.valueIn(address(a)), total / 2);
        assertLe(t.valueIn(address(b)), total * 3 / 10);
        assertGe(usdc.balanceOf(address(t)) * 10_000, total * 2_000);
    }
}

/// Drives the treasury as a hostile agent while vaults earn and lend.
contract AgentHandler is Test {
    Treasury t;
    DemoUSDC usdc;
    DemoVault[2] v;
    address agent;
    address manager;
    uint256 public moves;

    constructor(Treasury t_, DemoUSDC u, DemoVault a, DemoVault b, address agent_, address manager_) {
        (t, usdc, agent, manager) = (t_, u, agent_, manager_);
        v[0] = a;
        v[1] = b;
    }

    function deposit(uint256 i, uint256 amount) external {
        amount = bound(amount, 0, usdc.balanceOf(address(t)));
        vm.prank(agent);
        t.deposit(address(v[i % 2]), amount, 0);
        moves++;
    }

    function pull(uint256 i, uint256 amount) external {
        amount = bound(amount, 0, t.valueIn(address(v[i % 2])));
        vm.prank(agent);
        t.pull(address(v[i % 2]), amount, type(uint256).max);
        moves++;
    }

    function pullShares(uint256 i, uint256 shares) external {
        shares = bound(shares, 0, v[i % 2].balanceOf(address(t)));
        vm.prank(agent);
        t.pullShares(address(v[i % 2]), shares, 0);
        moves++;
    }

    function earn(uint256 i, uint256 amount) external {
        usdc.mint(address(v[i % 2]), bound(amount, 0, 100e6));
    }

    function lend(uint256 i, uint256 amount) external {
        DemoVault d = v[i % 2];
        amount = bound(amount, 0, d.freeLiquidity());
        vm.prank(manager);
        d.lend(amount);
    }
}

contract TreasuryInvariantTest is Test {
    Treasury t;
    DemoUSDC usdc;
    AgentHandler h;
    address agent = makeAddr("agent");
    uint256 constant START = 10_000e6;

    function setUp() public {
        usdc = new DemoUSDC();
        DemoVault a = new DemoVault(usdc, "A", "A", address(this), 0);
        DemoVault b = new DemoVault(usdc, "B", "B", address(this), 0);
        t = new Treasury(usdc, address(this), agent, Treasury.Limits(2_000, 100, 10), new Treasury.VaultCap[](0));
        t.setVault(address(a), 5_000);
        t.setVault(address(b), 3_000);
        usdc.mint(address(t), START);
        h = new AgentHandler(t, usdc, a, b, agent, address(this));
        targetContract(address(h));
    }

    /// With no vault losses, nothing an agent does may cost more than rounding dust.
    function invariant_agentCannotDrain() public view {
        assertGe(t.totalValue() + 2 * h.moves() + 2, START);
    }

    function invariant_agentHoldsNothing() public view {
        assertEq(usdc.balanceOf(agent), 0);
        address[] memory vs = t.vaults();
        for (uint256 i; i < vs.length; ++i) {
            assertEq(IERC20(vs[i]).balanceOf(agent), 0);
        }
    }
}
