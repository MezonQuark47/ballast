// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Treasury} from "../src/Treasury.sol";
import {DemoUSDC} from "../src/demo/DemoUSDC.sol";
import {DemoVault} from "../src/demo/DemoVault.sol";
import {DemoTermVault} from "../src/demo/DemoTermVault.sol";
import {Base} from "./Base.t.sol";

/// Drives the treasury as a hostile agent while vaults earn and lend, bills fall due and paydays pass.
contract AgentHandler is Test {
    Treasury t;
    DemoUSDC usdc;
    DemoVault[3] v;
    address agent;
    address manager;
    uint256 public moves;
    uint256 public paid;
    bool public brokeALimit;

    constructor(Treasury t_, DemoUSDC u, DemoVault[3] memory v_, address agent_, address manager_) {
        (t, usdc, agent, manager) = (t_, u, agent_, manager_);
        v = v_;
    }

    function _act(bytes memory call) internal {
        bytes[] memory calls = new bytes[](1);
        calls[0] = call;
        uint40 seen = uint40(block.number);
        vm.prank(agent);
        t.act(seen, 0, "Because.", calls);
        moves++;
    }

    function deposit(uint256 i, uint256 amount) external {
        i = i % 3;
        amount = bound(amount, 1, usdc.balanceOf(address(t)));
        _act(abi.encodeCall(Treasury.deposit, (address(v[i]), amount, 0)));
        uint256 total = t.totalValue();
        uint256[3] memory caps = [uint256(5_000), 3_000, 2_500];
        if (t.valueIn(address(v[i])) * 10_000 > total * caps[i]) brokeALimit = true;
        if (usdc.balanceOf(address(t)) < total / 5 + t.billsDue(block.timestamp + 7 days)) brokeALimit = true;
        if ((t.valueIn(address(v[1])) + t.valueIn(address(v[2]))) * 10_000 > total * 4_000 && i != 0) brokeALimit = true;
    }

    function pull(uint256 i, uint256 amount) external {
        i = i % 2;
        amount = bound(amount, 1, t.valueIn(address(v[i])));
        _act(abi.encodeCall(Treasury.pull, (address(v[i]), amount, type(uint256).max, new Treasury.ForceStep[](0))));
    }

    function close(uint256 i) external {
        _act(
            abi.encodeCall(Treasury.pull, (address(v[i % 2]), type(uint256).max, 0, new Treasury.ForceStep[](0)))
        );
    }

    function askExit(uint256 shares) external {
        shares = bound(shares, 1, v[2].balanceOf(address(t)));
        _act(abi.encodeCall(Treasury.askExit, (address(v[2]), shares)));
    }

    function collectExit(uint256 i) external {
        Treasury.Exit[] memory e = t.exits();
        _act(abi.encodeCall(Treasury.collectExit, (address(v[2]), e[i % e.length].id)));
    }

    function cancelExit(uint256 i) external {
        Treasury.Exit[] memory e = t.exits();
        _act(abi.encodeCall(Treasury.cancelExit, (address(v[2]), e[i % e.length].id)));
    }

    function payBill(uint256 i) external {
        Treasury.Bill[] memory all = t.bills();
        Treasury.Bill memory x = all[i % all.length];
        _act(abi.encodeCall(Treasury.payBill, (x.id)));
        paid += x.amount;
    }

    function wait_(uint256 time) external {
        skip(bound(time, 1 hours, 4 days));
    }

    function earn(uint256 i, uint256 amount) external {
        usdc.mint(address(v[i % 3]), bound(amount, 0, 100e6));
    }

    function lend(uint256 i, uint256 amount) external {
        DemoVault d = v[i % 3];
        amount = bound(amount, 0, d.freeLiquidity());
        vm.prank(manager);
        d.lend(amount);
    }
}

contract InvariantTest is Base {
    AgentHandler h;
    address staff = makeAddr("staff");
    uint256 start;

    function setUp() public override {
        super.setUp();
        DemoVault term =
            new DemoTermVault(usdc, "Term", "TRM", address(this), 0, block.timestamp + 5 days);
        vm.startPrank(owner);
        t.setGroupCap(1, 4_000);
        t.setVault(address(b), 3_000, 1);
        t.setVault(address(term), 2_500, 1);
        t.addBill(Treasury.NewBill(staff, 50e6, uint40(block.timestamp + 1 days), Treasury.Repeat.Weekly, "Cleaning"));
        t.addBill(Treasury.NewBill(staff, 200e6, uint40(block.timestamp + 9 days), Treasury.Repeat.Monthly, "Rent"));
        vm.stopPrank();
        start = block.timestamp;
        h = new AgentHandler(t, usdc, [a, b, term], agent, address(this));
        targetContract(address(h));
    }

    /// With no vault losses, nothing an agent does may cost more than the bills and rounding dust.
    function invariant_agentCannotDrain() public view {
        assertGe(t.totalValue() + h.paid() + 2 * h.moves() + 2, 10_000e6);
    }

    function invariant_moneyOnlyGoesToVaultsAndPayees() public view {
        assertEq(usdc.balanceOf(agent), 0);
        address[] memory vs = t.vaults();
        for (uint256 i; i < vs.length; ++i) {
            assertEq(IERC20(vs[i]).balanceOf(agent), 0);
        }
        assertEq(usdc.balanceOf(staff), h.paid());
    }

    /// Never more than what has fallen due, whatever the agent tries.
    function invariant_billsAreNotPaidEarly() public view {
        uint256 passed = block.timestamp - start;
        uint256 weeks_ = passed < 1 days ? 0 : (passed - 1 days) / 7 days + 1;
        uint256 months_ = passed < 9 days ? 0 : (passed - 9 days) / 28 days + 1;
        assertLe(h.paid(), weeks_ * 50e6 + months_ * 200e6);
    }

    function invariant_depositsKeepEveryLimit() public view {
        assertFalse(h.brokeALimit());
    }
}
