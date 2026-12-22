// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Treasury} from "./Treasury.sol";

/// @title TreasuryFactory
/// @notice Deploys treasuries and lists them by creator. It has no rights over them.
contract TreasuryFactory {
    IERC20 public immutable asset;
    mapping(address creator => address[]) private _created;
    address[] private _all;

    event TreasuryCreated(address indexed owner, address indexed treasury, address indexed agent);

    constructor(IERC20 asset_) {
        asset = asset_;
    }

    /// @notice Opens a treasury that is ready to use: limits, vaults and agent are set in one transaction.
    function create(address agent, Treasury.Limits calldata limits, Treasury.VaultCap[] calldata vaults)
        external
        returns (address treasury)
    {
        treasury = address(new Treasury(asset, msg.sender, agent, limits, vaults));
        _all.push(treasury);
        _created[msg.sender].push(treasury);
        emit TreasuryCreated(msg.sender, treasury, agent);
    }

    function createdBy(address creator) external view returns (address[] memory) {
        return _created[creator];
    }

    function count() external view returns (uint256) {
        return _all.length;
    }

    /// @notice Treasuries in the order they were opened, so one agent can find all it works for.
    function list(uint256 from, uint256 max) external view returns (address[] memory page) {
        uint256 left = from < _all.length ? _all.length - from : 0;
        page = new address[](left < max ? left : max);
        for (uint256 i; i < page.length; ++i) {
            page[i] = _all[from + i];
        }
    }
}
