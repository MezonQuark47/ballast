// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Vm} from "forge-std/Vm.sol";
import {Treasury} from "../src/Treasury.sol";
import {Base} from "./Base.t.sol";

contract DecisionsTest is Base {
    function _act(bytes[] memory calls, string memory reason) internal returns (uint256) {
        uint40 seen = uint40(block.number);
        vm.prank(agent);
        return t.act(seen, bytes32("facts"), reason, calls);
    }

    function test_agentMustGiveAReason() public {
        vm.startPrank(agent);
        vm.expectRevert(Treasury.NoReasonGiven.selector);
        t.deposit(address(a), 1e6, 0);
        vm.expectRevert(Treasury.NoReasonGiven.selector);
        t.pull(address(a), 1e6, ALL, new Treasury.ForceStep[](0));
        vm.expectRevert(Treasury.NoReasonGiven.selector);
        t.askExit(address(a), 1);
        vm.expectRevert(Treasury.NoReasonGiven.selector);
        t.collectExit(address(a), 1);
        vm.expectRevert(Treasury.NoReasonGiven.selector);
        t.cancelExit(address(a), 1);
        vm.stopPrank();
        bytes[] memory calls = _one(_depositCall(a, 1e6));
        vm.expectRevert(Treasury.BadText.selector);
        _act(calls, "");
        vm.expectRevert(Treasury.BadText.selector);
        _act(calls, string(new bytes(1_201)));
    }

    function test_decisionLinksReasonMandateAndMoves() public {
        vm.prank(owner);
        t.setMandate("Payroll comes first.");
        bytes[] memory calls = new bytes[](2);
        calls[0] = _depositCall(a, 1_000e6);
        calls[1] = _depositCall(b, 2_000e6);
        vm.roll(1_234);
        vm.recordLogs();
        assertEq(_act(calls, "Two vaults are healthy."), 0);

        Treasury.Decision memory d = t.lastDecisions(1)[0];
        assertEq(d.mandate, 2);
        assertEq(d.moves, 2);
        assertEq(d.firstMove, 0);
        assertEq(d.madeBlock, 1_234);
        assertEq(d.seenBlock, 1_234);
        assertEq(d.situation, bytes32("facts"));
        assertTrue(d.byAgent);

        Vm.Log[] memory logs = vm.getRecordedLogs();
        Vm.Log memory last = logs[logs.length - 1];
        assertEq(last.topics[0], keccak256("Decided(uint256,address,bytes32,string)"));
        (, string memory reason) = abi.decode(last.data, (bytes32, string));
        assertEq(reason, "Two vaults are healthy.");
    }

    function test_oneBadMoveUndoesTheDecision() public {
        bytes[] memory calls = new bytes[](2);
        calls[0] = _depositCall(a, 1_000e6);
        calls[1] = _depositCall(b, 9_000e6);
        vm.expectPartialRevert(Treasury.OverCap.selector);
        _act(calls, "Too much.");
        assertEq(t.valueIn(address(a)), 0);
        assertEq(t.decisionCount(), 0);
        assertEq(t.moveCount(), 0);
    }

    function test_doingNothingCanBeADecision() public {
        _act(new bytes[](0), "The mandate asks to wait until February.");
        assertEq(t.decisionCount(), 1);
        assertEq(t.lastDecisions(5)[0].moves, 0);
    }

    function test_decisionsDoNotNestAndCannotSeeTheFuture() public {
        bytes[] memory inner = _one(_depositCall(a, 1e6));
        uint40 seen = uint40(block.number);
        bytes[] memory calls = _one(abi.encodeCall(Treasury.act, (seen, 0, "Inner.", inner)));
        vm.expectRevert(Treasury.AlreadyDeciding.selector);
        _act(calls, "Outer.");
        vm.prank(agent);
        vm.expectRevert(Treasury.BadBlock.selector);
        t.act(seen + 1, 0, "From tomorrow.", inner);
    }

    /// Two copies of the agent can look at the same moment. Only the first one gets to act on it.
    function test_agentCannotActOnOldFacts() public {
        vm.roll(100);
        bytes[] memory none = new bytes[](0);
        vm.prank(agent);
        t.act(90, 0, "First.", none);
        vm.prank(agent);
        vm.expectRevert(Treasury.BadBlock.selector);
        t.act(99, 0, "Second, on the same facts.", none);
        vm.prank(owner);
        t.act(90, 0, "The owner may.", none);
        vm.prank(agent);
        t.act(100, 0, "On fresh facts.", none);
        assertEq(t.decisionCount(), 3);
    }

    /// The permission to move money ends with the decision, also inside one transaction.
    function test_reasonDoesNotCarryOver() public {
        _deposit(a, 1e6);
        vm.prank(agent);
        vm.expectRevert(Treasury.NoReasonGiven.selector);
        t.deposit(address(a), 1e6, 0);
    }

    /// What the agent suggests in the chat, the owner can sign in one go.
    function test_ownerSignsSeveralChangesAtOnce() public {
        bytes[] memory calls = new bytes[](4);
        calls[0] = abi.encodeCall(Treasury.setMandate, ("Rent on the first."));
        calls[1] = abi.encodeCall(Treasury.setLimits, (Treasury.Limits(3_000, 50, 5, 1_000, 14)));
        calls[2] = abi.encodeCall(
            Treasury.addBill,
            (Treasury.NewBill(stranger, 900e6, uint40(block.timestamp + 9 days), Treasury.Repeat.Monthly, "Rent"))
        );
        calls[3] = _depositCall(a, 1_000e6);
        uint40 seen = uint40(block.number);
        vm.prank(owner);
        t.act(seen, 0, "Set up rent.", calls);
        assertEq(t.mandate(), "Rent on the first.");
        assertEq(t.bills().length, 1);
        assertFalse(t.lastDecisions(1)[0].byAgent);
        assertFalse(_move(0).byAgent);
    }

    function test_mandateIsOnlyTheOwners() public {
        vm.prank(stranger);
        vm.expectRevert(Treasury.NotOwner.selector);
        t.setMandate("Mine now.");
        vm.startPrank(owner);
        vm.expectRevert(Treasury.BadText.selector);
        t.setMandate("");
        vm.roll(77);
        t.setMandate("Second.");
        assertEq(t.mandateVersion(), 2);
        assertEq(t.mandateBlocks(1), 77);
    }

    function test_decisionsComeNewestFirst() public {
        for (uint256 i = 1; i < 4; ++i) {
            vm.warp(block.timestamp + i);
            _act(new bytes[](0), "Wait.");
        }
        Treasury.Decision[] memory d = t.lastDecisions(2);
        assertEq(d.length, 2);
        assertGt(d[0].time, d[1].time);
        assertEq(t.lastDecisions(9).length, 3);
    }
}
