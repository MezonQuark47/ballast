// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {Treasury} from "../src/Treasury.sol";
import {DemoUSDC} from "../src/demo/DemoUSDC.sol";
import {DemoTermVault} from "../src/demo/DemoTermVault.sol";
import {Base} from "./Base.t.sol";

/// Pays everyone itself on payday and closes the requests, the way Axil Prime Credit does.
contract PushVault is DemoTermVault {
    mapping(uint256 => bool) paid;

    constructor(IERC20 a, uint256 day) DemoTermVault(a, "Push", "PSH", msg.sender, 0, day) {}

    function payOut(address to, uint256 day) external {
        uint256 shares = this.claimableRedeemRequest(day, to);
        paid[day] = true;
        uint256 cash = convertToAssets(shares);
        _burn(address(this), shares);
        IERC20(asset()).transfer(to, cash);
    }

    function claimableRedeemRequest(uint256 id, address c) public view override returns (uint256) {
        return paid[id] ? 0 : super.claimableRedeemRequest(id, c);
    }
}

/// Takes the shares and forgets about them, or stops answering.
contract RudeVault is DemoTermVault {
    uint256 public mode;

    constructor(IERC20 a, uint256 day) DemoTermVault(a, "Rude", "RUD", msg.sender, 0, day) {}

    function set(uint256 m) external {
        mode = m;
    }

    function pendingRedeemRequest(uint256 id, address c) public view override returns (uint256) {
        if (mode == 1) return 0;
        require(mode != 2, "silent");
        return super.pendingRedeemRequest(id, c);
    }
}

contract QueueVault is DemoTermVault {
    constructor(IERC20 a, uint256 day) DemoTermVault(a, "Queue", "QUE", msg.sender, 0, day) {}

    function supportsInterface(bytes4) public pure override returns (bool) {
        return true; // deposits are queued too
    }
}

contract ShareToken is ERC20("Share", "SHR") {
    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function burn(address from, uint256 amount) external {
        _burn(from, amount);
    }
}

/// Keeps shares in a separate token that it has to be allowed to take, like Axil Prime Credit does.
contract SplitVault {
    ShareToken public immutable share = new ShareToken();
    IERC20 public immutable asset;
    uint256 public asked;
    bool public open;

    constructor(IERC20 a) {
        asset = a;
    }

    function supportsInterface(bytes4 id) external pure returns (bool) {
        return id == 0x620ee8e4;
    }

    function convertToAssets(uint256 s) external pure returns (uint256) {
        return s / 1e12;
    }

    function deposit(uint256 assets, address to) external returns (uint256) {
        asset.transferFrom(msg.sender, address(this), assets);
        share.mint(to, assets * 1e12);
        return assets * 1e12;
    }

    function requestRedeem(uint256 s, address, address from) external returns (uint256) {
        share.transferFrom(from, address(this), s);
        asked += s;
        return 0; // one running request per holder, which the standard allows
    }

    function settle() external {
        open = true;
    }

    function pendingRedeemRequest(uint256, address) external view returns (uint256) {
        return open ? 0 : asked;
    }

    function claimableRedeemRequest(uint256, address) external view returns (uint256) {
        return open ? asked : 0;
    }

    function redeem(uint256 s, address to, address) external returns (uint256) {
        asked -= s;
        asset.transfer(to, s / 1e12);
        return s / 1e12;
    }
}

/// A second vault that names someone else's share token.
contract DoorVault {
    IERC20 public immutable asset;
    address public immutable share;

    constructor(IERC20 a, address s) {
        (asset, share) = (a, s);
    }

    function convertToAssets(uint256 s) external pure returns (uint256) {
        return s / 1e12;
    }
}

contract TermTest is Base {
    DemoTermVault term;
    uint256 payday;

    function setUp() public override {
        super.setUp();
        payday = block.timestamp + 5 days;
        term = new DemoTermVault(usdc, "Term", "TRM", address(this), 1_200, payday);
        _allow(address(term), 3_000, 0);
        // Other holders, so the vault has cash of its own to pay from.
        usdc.mint(address(this), 50_000e6);
        usdc.approve(address(term), ALL);
        term.deposit(50_000e6, address(this));
    }

    function _allow(address v, uint16 maxBps, uint8 group) internal {
        vm.prank(owner);
        t.setVault(v, maxBps, group);
    }

    function _ask(address v, uint256 shares) internal {
        _asAgent(abi.encodeCall(Treasury.askExit, (v, shares)));
    }

    function _collect(address v, uint256 id) internal {
        _asAgent(abi.encodeCall(Treasury.collectExit, (v, id)));
    }

    function _cancel(address v, uint256 id) internal {
        _asAgent(abi.encodeCall(Treasury.cancelExit, (v, id)));
    }

    function test_termVaultIsRecognised() public view {
        (, bool isTerm,,,, address share,) = t.rules(address(term));
        assertTrue(isTerm);
        assertEq(share, address(term));
    }

    function test_askWaitCollect() public {
        _deposit(term, 2_000e6);
        uint256 shares = term.balanceOf(address(t));
        vm.expectRevert(Treasury.VaultNotAllowed.selector);
        _pull(term, 1e6); // no instant way out

        _ask(address(term), shares);
        assertEq(term.balanceOf(address(t)), 0);
        assertApproxEqAbs(t.valueIn(address(term)), 2_000e6, 1); // still counted
        assertApproxEqAbs(t.totalValue(), 10_000e6, 2);
        assertEq(t.exits().length, 1);
        assertEq(t.exits()[0].id, payday);

        vm.expectRevert(Treasury.NothingToCollect.selector);
        _collect(address(term), payday);
        vm.warp(payday);
        _collect(address(term), payday);
        assertApproxEqAbs(usdc.balanceOf(address(t)), 10_000e6, 2);
        assertEq(t.exits().length, 0);
        assertEq(t.valueIn(address(term)), 0);
        (,,,,,, int256 netIn) = t.rules(address(term));
        assertApproxEqAbs(netIn, 0, 2);
        assertEq(uint256(_move(0).kind), uint256(Treasury.Kind.ExitPaid));
        assertEq(uint256(_move(1).kind), uint256(Treasury.Kind.ExitAsked));
    }

    function test_missingTheNoticeCostsACycle() public {
        _deposit(term, 1_000e6);
        vm.warp(payday - 2 days + 1); // one second late
        _ask(address(term), 1e18);
        assertEq(t.exits()[0].id, payday + 7 days);
    }

    function test_requestsForTheSameDayAreOne() public {
        _deposit(term, 1_000e6);
        _ask(address(term), 100e18);
        _ask(address(term), 200e18);
        assertEq(t.exits().length, 1);
        assertEq(t.exits()[0].shares, 300e18);
        assertApproxEqAbs(t.valueIn(address(term)), 1_000e6, 1);
        vm.warp(payday);
        _collect(address(term), payday);
        assertApproxEqAbs(usdc.balanceOf(address(t)), 9_300e6, 1);
    }

    function test_agentMayCancelItsOwnExitOnly() public {
        _deposit(term, 1_000e6);
        _ask(address(term), 400e18);
        _cancel(address(term), payday);
        assertApproxEqAbs(term.balanceOf(address(t)), 1_000e18, 1e12);
        assertEq(t.exits().length, 0);

        vm.prank(owner);
        t.askExit(address(term), 400e18);
        vm.expectRevert(Treasury.NotOwner.selector);
        _cancel(address(term), payday);
        _ask(address(term), 100e18); // adding to it does not make it the agent's
        vm.expectRevert(Treasury.NotOwner.selector);
        _cancel(address(term), payday);
        vm.prank(owner);
        t.cancelExit(address(term), payday);
        vm.expectRevert(Treasury.NoSuchExit.selector);
        _cancel(address(term), payday);
    }

    function test_termCapCountsQueuedMoneyToo() public {
        DemoTermVault second = new DemoTermVault(usdc, "Two", "TWO", address(this), 0, payday);
        _allow(address(second), 3_000, 0);
        _deposit(term, 2_000e6);
        _ask(address(term), 2_000e18);
        vm.expectPartialRevert(Treasury.OverCap.selector); // 2,000 + 1,001 is over 30%
        _deposit(second, 1_001e6);
        _deposit(second, 999e6);
        _deposit(a, 1_000e6); // vaults that pay on demand are not affected
    }

    function test_groupCapCountsSharedLoans() public {
        vm.startPrank(owner);
        t.setGroupCap(1, 2_500);
        t.setVault(address(a), 5_000, 1);
        t.setVault(address(term), 3_000, 1);
        vm.stopPrank();
        _deposit(a, 1_500e6);
        vm.expectPartialRevert(Treasury.OverCap.selector);
        _deposit(term, 1_001e6);
        _deposit(term, 999e6);
        _deposit(b, 1_000e6); // other loans, other risk
        _allow(address(b), 3_000, 2);
        vm.expectPartialRevert(Treasury.OverCap.selector); // group 2 has no cap yet, so nothing goes in
        _deposit(b, 1e6);
    }

    function test_vaultThatPaysByItself() public {
        PushVault push = new PushVault(usdc, payday);
        _allow(address(push), 3_000, 0);
        _deposit(push, 1_000e6);
        _ask(address(push), push.balanceOf(address(t)));
        vm.warp(payday);
        push.payOut(address(t), payday);
        assertApproxEqAbs(t.totalValue(), 10_000e6, 2); // not counted twice
        _collect(address(push), payday);
        assertEq(t.exits().length, 0);
        (,,,,,, int256 netIn) = t.rules(address(push));
        assertApproxEqAbs(netIn, 0, 2);
    }

    function test_vaultThatSwallowsSharesIsRefused() public {
        RudeVault rude = new RudeVault(usdc, payday);
        _allow(address(rude), 3_000, 0);
        _deposit(rude, 1_000e6);
        rude.set(1);
        vm.expectRevert(Treasury.BadVault.selector);
        _ask(address(rude), 100e18);
        assertApproxEqAbs(t.valueIn(address(rude)), 1_000e6, 1);
    }

    function test_silentVaultDoesNotFreezeTheRest() public {
        RudeVault rude = new RudeVault(usdc, payday);
        _allow(address(rude), 3_000, 0);
        _deposit(rude, 1_000e6);
        _ask(address(rude), 1_000e18 - 1e12);
        rude.set(2);
        assertApproxEqAbs(t.totalValue(), 9_000e6, 2);
        _deposit(a, 1_000e6);
        vm.expectRevert();
        _deposit(rude, 1e6);

        // The owner can let go of it, and still collect by id if it wakes up.
        uint256 dust = rude.balanceOf(address(t));
        vm.startPrank(owner);
        t.withdraw(IERC20(address(rude)), owner, dust);
        vm.expectRevert(Treasury.VaultStillHeld.selector);
        t.removeVault(address(rude));
        t.dropExit(address(rude), payday);
        vm.stopPrank();
        rude.set(0);
        vm.warp(payday);
        _collect(address(rude), payday);
        assertApproxEqAbs(t.totalValue(), 10_000e6, 2);
        vm.prank(owner);
        t.removeVault(address(rude));
    }

    function test_separateShareTokenAndPartialExit() public {
        SplitVault split = new SplitVault(usdc);
        _allow(address(split), 3_000, 0);
        (,,,,, address share,) = t.rules(address(split));
        assertEq(share, address(split.share()));
        _asAgent(abi.encodeCall(Treasury.deposit, (address(split), 1_000e6, 0)));
        assertEq(t.valueIn(address(split)), 1_000e6);
        _ask(address(split), 400e18);
        assertEq(IERC20(share).allowance(address(t), address(split)), 0);
        assertEq(t.valueIn(address(split)), 1_000e6);
        split.settle();
        _collect(address(split), 0);
        assertEq(t.valueIn(address(split)), 600e6);
        assertEq(usdc.balanceOf(address(t)), 9_400e6);
        vm.prank(owner);
        t.withdraw(IERC20(share), owner, 600e18); // the owner can always take the shares
        (,,,,,, int256 netIn) = t.rules(address(split));
        assertEq(netIn, 0);
    }

    function test_vaultThatQueuesDepositsIsRefused() public {
        QueueVault q = new QueueVault(usdc, payday);
        vm.prank(owner);
        vm.expectRevert(Treasury.BadVault.selector);
        t.setVault(address(q), 1_000, 0);
    }

    /// Two doors to the same shares would count them twice.
    function test_sharesCannotBeCountedTwice() public {
        SplitVault split = new SplitVault(usdc);
        _allow(address(split), 1_000, 0);
        DoorVault door = new DoorVault(usdc, address(split.share()));
        vm.startPrank(owner);
        vm.expectRevert(Treasury.BadVault.selector);
        t.setVault(address(door), 1_000, 0);
        door = new DoorVault(usdc, address(usdc));
        vm.expectRevert(Treasury.BadVault.selector);
        t.setVault(address(door), 1_000, 0);
    }

    function test_openRequestsAreCapped() public {
        _deposit(term, 1_000e6);
        for (uint256 i; i < 8; ++i) {
            _ask(address(term), 1e18);
            skip(7 days);
        }
        vm.expectRevert(Treasury.TooMany.selector);
        _ask(address(term), 1e18);
        for (uint256 i; i < 8; ++i) {
            _collect(address(term), payday + i * 7 days);
        }
        assertEq(t.exits().length, 0);
    }

    function test_strangerCannotTouchExits() public {
        _deposit(term, 1_000e6);
        _ask(address(term), 1e18);
        vm.startPrank(stranger);
        vm.expectRevert(Treasury.NotOperator.selector);
        t.askExit(address(term), 1e18);
        vm.expectRevert(Treasury.NotOperator.selector);
        t.cancelExit(address(term), payday);
        vm.warp(payday);
        vm.expectRevert(Treasury.NotOperator.selector);
        t.collectExit(address(term), payday);
        vm.expectRevert(DemoTermVault.NotAllowed.selector);
        term.redeem(1e18, stranger, address(t));
    }
}
