// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Treasury} from "./Treasury.sol";

/// @title TreasuryFactory
/// @notice Deploys treasuries and lists them by creator. It has no rights over them.
contract TreasuryFactory {
    IERC20 public immutable asset;
    mapping(address creator => address[]) private _created;

    event TreasuryCreated(address indexed owner, address indexed treasury, address indexed agent);

    constructor(IERC20 asset_) {
        asset = asset_;
    }

    function create(address agent, uint16 minCashBps, uint16 maxLossBps) external returns (address treasury) {
        treasury = address(new Treasury(asset, msg.sender, agent, minCashBps, maxLossBps));
        _created[msg.sender].push(treasury);
        emit TreasuryCreated(msg.sender, treasury, agent);
    }

    function createdBy(address creator) external view returns (address[] memory) {
        return _created[creator];
    }
}
