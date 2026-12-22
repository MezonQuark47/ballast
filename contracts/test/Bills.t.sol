// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Treasury} from "../src/Treasury.sol";
import {Calendar} from "../src/Calendar.sol";
import {Base} from "./Base.t.sol";

contract CalendarTest is Base {
    function _check(uint40 time, uint256 day, uint40 expected) internal pure {
        assertEq(Calendar.nextMonth(time, day), expected);
    }

    /// Expected values come from JavaScript's own calendar.
    function test_monthsMatchAnotherCalendar() public pure {
        _check(1798707600, 31, 1801386000); // 2026-12-31 to 2027-01-31
        _check(1801386000, 31, 1803805200); // 2027-01-31 to 2027-02-28
        _check(1803805200, 31, 1806483600); // 2027-02-28 to 2027-03-31
        _check(1832835600, 30, 1835427600); // 2028-01-30 to 2028-02-29
        _check(1835427600, 30, 1838019600); // 2028-02-29 to 2028-03-30
        _check(1809075600, 31, 1811754000); // 2027-04-30 to 2027-05-31
        _check(1827651600, 1, 1830330000); // 2027-12-01 to 2028-01-01
        _check(4102441200, 31, 4105119600); // 2099-12-31 to 2100-01-31
        _check(4105069200, 31, 4107488400); // 2100-01-31 to 2100-02-28
        _check(4107488400, 29, 4109994000); // 2100-02-28 to 2100-03-29
        _check(13568029200, 15, 13570707600); // 2399-12-15 to 2400-01-15
        _check(13572090000, 31, 13574595600); // 2400-01-31 to 2400-02-29
    }

    function testFuzz_nextMonthIsTheNextMonth(uint40 time, uint256 day) public pure {
        time = uint40(bound(time, 0, 100_000_000_000));
        day = bound(day, 1, 31);
        uint256 next = Calendar.nextMonth(time, day);
        (uint256 y, uint256 m,) = Calendar.toDate(time / 1 days);
        (uint256 y2, uint256 m2, uint256 d2) = Calendar.toDate(next / 1 days);
        assertEq(y2 * 12 + m2, y * 12 + m + 1);
        assertEq(next % 1 days, time % 1 days);
        assertLe(d2, day);
        if (d2 < day) {
            (,, uint256 after_) = Calendar.toDate(next / 1 days + 1);
            assertEq(after_, 1); // moved earlier only because the month ended
        }
    }

    function testFuzz_datesRoundTrip(uint256 day) public pure {
        day = bound(day, 0, 10_000_000);
        (uint256 y, uint256 m, uint256 d) = Calendar.toDate(day);
        assertEq(Calendar.toDays(y, m, d), day);
        assertTrue(m >= 1 && m <= 12 && d >= 1 && d <= 31);
    }
}

contract BillsTest is Base {
    address staff = makeAddr("staff");

    function _bill(uint256 amount, uint256 inTime, Treasury.Repeat repeat)
        internal
        view
        returns (Treasury.NewBill memory)
    {
        return Treasury.NewBill(staff, uint128(amount), uint40(block.timestamp + inTime), repeat, "Payroll");
    }

    function _add(Treasury.NewBill memory bill) internal returns (uint32) {
        vm.prank(owner);
        return t.addBill(bill);
    }

    function _pay(uint32 id) internal {
        _asAgent(abi.encodeCall(Treasury.payBill, (id)));
    }

    function test_agentPaysOnTheDayNotBefore() public {
        uint32 id = _add(_bill(3_000e6, 5 days, Treasury.Repeat.Once));
        vm.expectPartialRevert(Treasury.NotDue.selector);
        _pay(id);
        skip(5 days - 1);
        vm.expectPartialRevert(Treasury.NotDue.selector);
        _pay(id);
        skip(1);
        _pay(id);
        assertEq(usdc.balanceOf(staff), 3_000e6);
        assertEq(t.bills().length, 0);
        vm.expectRevert(Treasury.NoSuchBill.selector);
        _pay(id);
        assertEq(uint256(_move(0).kind), uint256(Treasury.Kind.Bill));
        assertEq(_move(0).target, staff);
    }

    /// The reserve exists for days like this, so a bill may use it.
    function test_billMayUseTheReserve() public {
        _deposit(a, 5_000e6);
        _deposit(b, 3_000e6);
        uint32 id = _add(_bill(1_900e6, 0, Treasury.Repeat.Once));
        _pay(id);
        assertEq(usdc.balanceOf(staff), 1_900e6);
        assertLt(usdc.balanceOf(address(t)) * 10_000, t.totalValue() * 2_000);
    }

    function test_repeatingBillPaysEachPeriodOnce() public {
        uint32 id = _add(_bill(100e6, 0, Treasury.Repeat.Weekly));
        _pay(id);
        vm.expectPartialRevert(Treasury.NotDue.selector);
        _pay(id);
        skip(21 days); // three more came due while nobody looked
        assertEq(t.billsDue(block.timestamp), 300e6);
        for (uint256 i; i < 3; ++i) {
            _pay(id);
        }
        vm.expectPartialRevert(Treasury.NotDue.selector);
        _pay(id);
        assertEq(usdc.balanceOf(staff), 400e6);
    }

    function test_monthlyBillKeepsItsDay() public {
        vm.warp(1_801_383_000); // 31 January 2027, 06:30
        uint32 id = _add(_bill(10e6, 0, Treasury.Repeat.Monthly));
        uint256[3] memory days_ = [uint256(28), 31, 30]; // February, March, April
        for (uint256 i; i < 3; ++i) {
            _pay(id);
            uint40 due = t.bills()[0].due;
            (,, uint256 day) = Calendar.toDate(due / 1 days);
            assertEq(day, days_[i]);
            vm.warp(due);
        }
    }

    function test_cashForComingBillsCannotBeLent() public {
        _add(_bill(6_000e6, 6 days, Treasury.Repeat.Once));
        _add(_bill(1_000e6, 8 days, Treasury.Repeat.Once)); // outside the seven days
        _deposit(a, 2_000e6);
        // 2,000 reserve plus the 6,000 bill must stay
        vm.expectRevert(abi.encodeWithSelector(Treasury.CashTooLow.selector, 7_999e6, 8_000e6));
        _deposit(a, 1e6);
        vm.prank(owner);
        vm.expectPartialRevert(Treasury.CashTooLow.selector);
        t.deposit(address(a), 1e6, 0);
    }

    function test_onlyTheOwnerDecidesWhoIsPaid() public {
        uint32 id = _add(_bill(500e6, 0, Treasury.Repeat.Once));
        vm.prank(stranger);
        vm.expectRevert(Treasury.NotOperator.selector);
        t.payBill(id);
        vm.prank(agent);
        vm.expectRevert(Treasury.NoReasonGiven.selector);
        t.payBill(id);
        vm.prank(owner);
        t.cancelBill(id);
        vm.expectRevert(Treasury.NoSuchBill.selector);
        _pay(id);
        assertEq(usdc.balanceOf(staff), 0);
    }

    function test_badBillsRefused() public {
        Treasury.NewBill memory x = _bill(0, 0, Treasury.Repeat.Once);
        vm.startPrank(owner);
        vm.expectRevert(Treasury.BadBill.selector);
        t.addBill(x);
        x = _bill(1, 0, Treasury.Repeat.Once);
        x.to = address(0);
        vm.expectRevert(Treasury.BadBill.selector);
        t.addBill(x);
        x.to = address(t);
        vm.expectRevert(Treasury.BadBill.selector);
        t.addBill(x);
        x = _bill(1, 0, Treasury.Repeat.Once);
        x.due -= 1;
        vm.expectRevert(Treasury.BadBill.selector);
        t.addBill(x);
        x = _bill(1, 3_661 days, Treasury.Repeat.Once);
        vm.expectRevert(Treasury.BadBill.selector);
        t.addBill(x);
        x = _bill(1, 1, Treasury.Repeat.Once);
        for (uint256 i; i < 16; ++i) {
            t.addBill(x);
        }
        vm.expectRevert(Treasury.TooMany.selector);
        t.addBill(x);
    }

    function test_idsStayPutWhenOthersLeave() public {
        uint32 one = _add(_bill(1e6, 0, Treasury.Repeat.Once));
        uint32 two = _add(_bill(2e6, 0, Treasury.Repeat.Once));
        uint32 three = _add(_bill(3e6, 0, Treasury.Repeat.Once));
        _pay(one);
        _pay(three);
        assertEq(t.bills()[0].id, two);
        assertEq(_add(_bill(4e6, 0, Treasury.Repeat.Once)), 4); // a new bill never takes an old id
    }

    function test_openingWithBills() public {
        Treasury.Setup memory s = _setup();
        s.bills = new Treasury.NewBill[](1);
        s.bills[0] = _bill(700e6, 3 days, Treasury.Repeat.Monthly);
        Treasury x = _open(s);
        assertEq(x.bills()[0].amount, 700e6);
        assertEq(x.bills()[0].label, "Payroll");
        assertEq(x.billsDue(block.timestamp + 3 days), 700e6);
    }
}
