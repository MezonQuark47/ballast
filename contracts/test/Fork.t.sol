// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Treasury} from "../src/Treasury.sol";
import {TreasuryFactory} from "../src/TreasuryFactory.sol";

interface IMorphoParts {
    function liquidityAdapter() external view returns (address);
    function morpho() external view returns (address);
    function marketIds(uint256) external view returns (bytes32);
    function idToMarketParams(bytes32) external view returns (address, address, address, address, uint256);
    function market(bytes32) external view returns (uint128, uint128, uint128, uint128, uint128, uint128);
}

interface IEpochs {
    function epochManager() external view returns (address);
    function currentEpoch() external view returns (uint256);
    /// @return Deposit start and end, epoch start and end, request start and end, then price and flags.
    function getEpochInfo(uint256 epoch) external view returns (uint256[9] memory);
}

/// Runs the treasury against the live USDC vaults on Pharos mainnet, on a local fork.
contract ForkTest is Test {
    IERC20 constant USDC = IERC20(0xC879C018dB60520F4355C26eD1a6D572cdAC1815);
    address constant ROX_USDC = 0x047cD0a91E9B92ED979189a6C8A120bf280f02E5;
    address constant ROX_RESERVOIR = 0x1275671CcbFf43D9A0676F70c22d99A9328a5842;
    /// Axil Prime Credit, the private credit vault that pays once a quarter.
    address constant APC = 0xD0428799FbC35557834d33121BA4472692c8908a;
    IERC20 constant APC_SHARE = IERC20(0xEC47E6f3EF1E7bc8e00F670aC3d5016798Fe44d0);

    address agent = makeAddr("agent");
    Treasury t;

    function setUp() public {
        vm.createSelectFork(vm.envOr("PHAROS_RPC", string("https://rpc.pharos.xyz")));
        Treasury.Setup memory s;
        s.agent = agent;
        s.limits = Treasury.Limits(1_000, 50, 10, 3_000, 7);
        s.vaults = new Treasury.VaultCap[](3);
        s.vaults[0] = Treasury.VaultCap(ROX_USDC, 5_000, 0);
        s.vaults[1] = Treasury.VaultCap(ROX_RESERVOIR, 4_000, 0);
        s.vaults[2] = Treasury.VaultCap(APC, 3_000, 0);
        t = Treasury(new TreasuryFactory(USDC).create(s));
        deal(address(USDC), address(t), 100_000e6);
    }

    function _asAgent(bytes memory call) internal {
        bytes[] memory calls = new bytes[](1);
        calls[0] = call;
        uint40 seen = uint40(block.number);
        vm.prank(agent);
        t.act(seen, 0, "Fork test.", calls);
    }

    function _pull(address vault, uint256 assets, uint256 bound, Treasury.ForceStep[] memory steps) internal {
        _asAgent(abi.encodeCall(Treasury.pull, (vault, assets, bound, steps)));
    }

    /// The vault's normal exit market stays untouched: the cash comes from its second market.
    function test_forcedPullFromLiveVault() public {
        _asAgent(abi.encodeCall(Treasury.deposit, (ROX_USDC, 40_000e6, 1)));

        IMorphoParts adapter = IMorphoParts(IMorphoParts(ROX_USDC).liquidityAdapter());
        IMorphoParts morpho = IMorphoParts(adapter.morpho());
        bytes32 normalExit = adapter.marketIds(0);
        (uint128 supplyBefore,,,,,) = morpho.market(normalExit);
        (address a, address b, address c, address d, uint256 e) = morpho.idToMarketParams(adapter.marketIds(1));
        Treasury.ForceStep[] memory steps = new Treasury.ForceStep[](1);
        steps[0] = Treasury.ForceStep(address(adapter), abi.encode(a, b, c, d, e), 30_000e6);

        _pull(ROX_USDC, 30_000e6, type(uint256).max, steps);
        (uint128 supplyAfter,,,,,) = morpho.market(normalExit);
        assertGe(supplyAfter, supplyBefore);
        assertEq(USDC.balanceOf(address(t)), 90_000e6);
        assertApproxEqAbs(t.totalValue(), 100_000e6, 5);
    }

    function test_roundTripThroughLiveVaults() public {
        _asAgent(abi.encodeCall(Treasury.deposit, (ROX_USDC, 40_000e6, 1)));
        _asAgent(abi.encodeCall(Treasury.deposit, (ROX_RESERVOIR, 30_000e6, 1)));
        assertApproxEqAbs(t.totalValue(), 100_000e6, 5);

        Treasury.ForceStep[] memory none = new Treasury.ForceStep[](0);
        _pull(ROX_USDC, 10_000e6, type(uint256).max, none);
        _pull(ROX_USDC, type(uint256).max, 29_999e6, none);
        _pull(ROX_RESERVOIR, type(uint256).max, 29_999e6, none);
        assertApproxEqAbs(USDC.balanceOf(address(t)), 100_000e6, 10);
        t.withdraw(USDC, address(this), USDC.balanceOf(address(t)));
    }

    /// Asks the real quarterly vault for an exit, sees the money still counted, then takes the request back.
    function test_exitRequestAtTheLiveTermVault() public {
        IEpochs epochs = IEpochs(IEpochs(APC).epochManager());
        uint256[9] memory e = epochs.getEpochInfo(epochs.currentEpoch());
        if (block.timestamp < e[4] || block.timestamp > e[5]) vm.skip(true); // the vault only takes requests in its window

        (, bool term,,,, address share,) = t.rules(APC);
        assertTrue(term);
        assertEq(share, address(APC_SHARE));

        deal(address(APC_SHARE), address(t), 10_000e18);
        uint256 worth = t.valueIn(APC);
        assertGt(worth, 10_000e6);
        uint256 total = t.totalValue();

        _asAgent(abi.encodeCall(Treasury.askExit, (APC, 4_000e18)));
        assertEq(APC_SHARE.balanceOf(address(t)), 6_000e18);
        assertApproxEqAbs(t.valueIn(APC), worth, 2);
        assertApproxEqAbs(t.totalValue(), total, 2);

        uint256 id = t.exits()[0].id;
        vm.expectRevert(Treasury.NothingToCollect.selector);
        _asAgent(abi.encodeCall(Treasury.collectExit, (APC, id)));
        _asAgent(abi.encodeCall(Treasury.cancelExit, (APC, id)));
        assertEq(APC_SHARE.balanceOf(address(t)), 10_000e18);
        assertEq(t.exits().length, 0);
    }
}
