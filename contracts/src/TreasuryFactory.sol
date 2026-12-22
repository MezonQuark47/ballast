// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {Treasury} from "./Treasury.sol";

/// @title TreasuryFactory
/// @notice Opens treasuries and lists them by creator. It has no rights over them.
/// Each treasury is a minimal copy of one implementation, which nobody can upgrade.
contract TreasuryFactory {
    IERC20 public immutable asset;
    address public immutable implementation;
    mapping(address creator => address[]) private _created;
    address[] private _all;

    event TreasuryCreated(address indexed owner, address indexed treasury, address indexed agent);

    constructor(IERC20 asset_) {
        asset = asset_;
        implementation = address(new Treasury(asset_));
    }

    /// @notice Opens a treasury that is ready to use: mandate, limits, vaults, bills and agent in one transaction.
    function create(Treasury.Setup calldata setup) external returns (address treasury) {
        treasury = Clones.clone(implementation);
        Treasury(treasury).open(msg.sender, setup);
        _all.push(treasury);
        _created[msg.sender].push(treasury);
        emit TreasuryCreated(msg.sender, treasury, setup.agent);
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
