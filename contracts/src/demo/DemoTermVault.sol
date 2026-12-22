// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {DemoVault} from "./DemoVault.sol";

/// @notice Testnet stand-in for a private credit vault that pays on fixed dates, like Axil Prime Credit on Pharos.
/// Anyone who wants out asks before the notice deadline and is paid on the next payday (ERC-7540).
/// The real vault pays every quarter. This one pays every week, so the whole cycle can be watched.
contract DemoTermVault is DemoVault {
    using SafeERC20 for IERC20;

    uint256 public constant CYCLE = 7 days;
    uint256 public constant NOTICE = 2 days;

    uint256 public immutable firstPayday;

    /// @dev A request's id is its payday, so requests for the same day are one request.
    mapping(address controller => mapping(uint256 payday => uint256 shares)) private _asked;
    mapping(address controller => uint256[]) private _paydays;
    mapping(address controller => mapping(address operator => bool)) public isOperator;

    event RedeemRequest(
        address indexed controller, address indexed owner, uint256 indexed requestId, address sender, uint256 shares
    );
    event OperatorSet(address indexed controller, address indexed operator, bool approved);

    error NotAllowed();
    error TooLate();
    error NotReady();
    error AskFirst();

    constructor(
        IERC20 asset_,
        string memory name_,
        string memory symbol_,
        address manager,
        uint256 rateBps,
        uint256 firstPayday_
    ) DemoVault(asset_, name_, symbol_, manager, rateBps) {
        firstPayday = firstPayday_;
    }

    /// @notice Ask by `noticeBy` to be paid on `payday`.
    function nextPayout() public view returns (uint256 noticeBy, uint256 payday) {
        payday = firstPayday;
        if (block.timestamp + NOTICE > payday) {
            payday += ((block.timestamp + NOTICE - payday + CYCLE - 1) / CYCLE) * CYCLE;
        }
        noticeBy = payday - NOTICE;
    }

    function share() external view returns (address) {
        return address(this);
    }

    function supportsInterface(bytes4 id) public pure virtual returns (bool) {
        return id == 0x620ee8e4 // ERC-7540 redeem requests
            || id == 0xe3bc4e65 // ERC-7540 operators
            || id == 0x2f0a18c5 // ERC-7575
            || id == 0x01ffc9a7; // ERC-165
    }

    function setOperator(address operator, bool approved) external returns (bool) {
        isOperator[msg.sender][operator] = approved;
        emit OperatorSet(msg.sender, operator, approved);
        return true;
    }

    function requestRedeem(uint256 shares, address controller, address owner_) external returns (uint256 id) {
        if (msg.sender != owner_ && !isOperator[owner_][msg.sender]) revert NotAllowed();
        (, id) = nextPayout();
        _transfer(owner_, address(this), shares);
        if (_asked[controller][id] == 0) _paydays[controller].push(id);
        _asked[controller][id] += shares;
        emit RedeemRequest(controller, owner_, id, msg.sender, shares);
    }

    function pendingRedeemRequest(uint256 id, address controller) public view virtual returns (uint256) {
        return block.timestamp < id ? _asked[controller][id] : 0;
    }

    function claimableRedeemRequest(uint256 id, address controller) public view virtual returns (uint256) {
        return block.timestamp < id ? 0 : _asked[controller][id];
    }

    /// @notice Take a request back before its notice deadline.
    function cancelRedeemRequest(uint256 id) external {
        if (block.timestamp + NOTICE > id) revert TooLate();
        uint256 shares = _asked[msg.sender][id];
        if (shares == 0) revert NotReady();
        _forget(msg.sender, id);
        _transfer(address(this), msg.sender, shares);
    }

    function maxRedeem(address controller) public view override returns (uint256 shares) {
        uint256[] storage days_ = _paydays[controller];
        for (uint256 i; i < days_.length; ++i) {
            if (days_[i] <= block.timestamp) shares += _asked[controller][days_[i]];
        }
    }

    function maxWithdraw(address controller) public view override returns (uint256) {
        return convertToAssets(maxRedeem(controller));
    }

    function previewRedeem(uint256) public pure override returns (uint256) {
        revert AskFirst();
    }

    function previewWithdraw(uint256) public pure override returns (uint256) {
        revert AskFirst();
    }

    /// @notice Collect shares whose payday has come.
    function redeem(uint256 shares, address receiver, address controller) public override returns (uint256 assets) {
        assets = convertToAssets(shares);
        _collect(shares, assets, receiver, controller);
    }

    function withdraw(uint256 assets, address receiver, address controller) public override returns (uint256 shares) {
        shares = super.previewWithdraw(assets);
        _collect(shares, assets, receiver, controller);
    }

    function _collect(uint256 shares, uint256 assets, address receiver, address controller) private {
        if (msg.sender != controller && !isOperator[controller][msg.sender]) revert NotAllowed();
        uint256 left = shares;
        uint256[] storage days_ = _paydays[controller];
        for (uint256 i = days_.length; i > 0 && left > 0; --i) {
            uint256 day = days_[i - 1];
            if (day > block.timestamp) continue;
            uint256 there = _asked[controller][day];
            if (there > left) {
                _asked[controller][day] = there - left;
                left = 0;
            } else {
                left -= there;
                _forget(controller, day);
            }
        }
        if (left != 0) revert NotReady();
        _burn(address(this), shares);
        IERC20(asset()).safeTransfer(receiver, assets);
        emit Withdraw(msg.sender, receiver, controller, assets, shares);
    }

    function _forget(address controller, uint256 day) private {
        delete _asked[controller][day];
        uint256[] storage days_ = _paydays[controller];
        for (uint256 i; i < days_.length; ++i) {
            if (days_[i] != day) continue;
            days_[i] = days_[days_.length - 1];
            days_.pop();
            break;
        }
    }
}
