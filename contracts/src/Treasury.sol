// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC4626} from "@openzeppelin/contracts/interfaces/IERC4626.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {Address} from "@openzeppelin/contracts/utils/Address.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {Calendar} from "./Calendar.sol";

/// @dev The part of Morpho Vault V2 that lets any holder free cash from a market the vault lends to.
interface IForceDeallocate {
    function forceDeallocate(address adapter, bytes calldata data, uint256 assets, address onBehalf)
        external
        returns (uint256 penaltyShares);
}

/// @dev The redeem side of ERC-7540: ask first, collect when the vault says it is ready.
interface IRedeemRequests {
    function requestRedeem(uint256 shares, address controller, address owner) external returns (uint256 id);
    function pendingRedeemRequest(uint256 id, address controller) external view returns (uint256 shares);
    function claimableRedeemRequest(uint256 id, address controller) external view returns (uint256 shares);
    /// @dev Not part of ERC-7540. This is the form Axil Prime Credit uses on Pharos.
    function cancelRedeemRequest(uint256 id) external;
}

/// @title Treasury
/// @notice Holds one owner's cash, spreads it over vaults the owner approved and pays the owner's bills on time.
/// The agent works inside the owner's limits and must write down a reason for everything it does.
/// No agent call can send cash or shares anywhere except an approved vault or the payee of a bill that is due.
contract Treasury is ReentrancyGuardTransient {
    using SafeERC20 for IERC20;
    using Math for uint256;

    struct VaultRule {
        bool allowed;
        bool term; // pays out on its own dates and only on request (ERC-7540)
        uint8 group; // vaults that hold the same loans share a group and its cap. 0 means none
        uint16 maxBps; // largest share of the treasury this vault may hold
        uint216 peakPrice; // highest share price seen, used by the loss limit
        address share; // the vault's share token, often the vault itself
        int256 netIn; // cash put in minus cash taken out, so earnings can be read without an indexer
    }

    struct Limits {
        uint16 minCashBps; // smallest share kept as cash after a deposit
        uint16 maxLossBps; // a vault this far below its peak price takes no more deposits
        uint16 dailyCostBps; // most value the agent's moves may lose to fees and rounding per day
        uint16 maxTermBps; // largest share held by vaults that only pay on fixed dates
        uint16 billDays; // cash for bills due within this many days cannot be deposited
    }

    struct VaultCap {
        address vault;
        uint16 maxBps;
        uint8 group;
    }

    enum Repeat {
        Once,
        Weekly,
        Monthly
    }

    struct NewBill {
        address to;
        uint128 amount;
        uint40 due;
        Repeat repeat;
        bytes32 label;
    }

    struct Bill {
        uint32 id;
        address to;
        uint40 due;
        Repeat repeat;
        uint8 day; // day of the month a monthly bill aims for
        uint128 amount;
        bytes32 label;
    }

    /// @dev Everything needed to open a treasury in one transaction.
    struct Setup {
        address agent;
        Limits limits;
        VaultCap[] vaults;
        uint16[] groupCaps; // cap of group 1, group 2 and so on
        NewBill[] bills;
        string mandate;
    }

    enum Kind {
        Deposit,
        Pull,
        ForcedPull,
        Withdraw,
        Bill,
        ExitAsked,
        ExitPaid,
        ExitCancelled
    }

    struct Move {
        address target; // the vault, or the receiver of a withdrawal or bill
        uint40 time;
        Kind kind;
        bool byAgent;
        uint256 amount;
    }

    struct Exit {
        address vault;
        uint40 time;
        bool byOwner;
        uint256 id; // the vault's request id
        uint256 shares;
    }

    struct Decision {
        uint40 time;
        uint40 seenBlock; // the block whose state was read before deciding
        uint40 madeBlock; // the block this landed in. The reason is in that block's Decided event
        uint32 mandate; // the mandate version it followed
        uint32 firstMove;
        uint16 moves;
        bool byAgent;
        bytes32 situation; // fingerprint of how things stand after it, so the same facts are not decided twice
    }

    struct ForceStep {
        address adapter;
        bytes data;
        uint256 assets;
    }

    enum Cap {
        Vault,
        Group,
        Term
    }

    struct Tally {
        uint256 total;
        uint256 held;
        uint256 term;
        uint256 group;
    }

    uint256 public constant BPS = 10_000;
    uint256 public constant MAX_VAULTS = 12;
    uint256 public constant MAX_BILLS = 16;
    uint256 public constant MAX_EXITS = 8;
    uint256 public constant MAX_TEXT = 1_200;
    /// @dev Enough for a vault that lends to many markets, small enough that a broken one cannot eat a block.
    uint256 private constant READ_GAS = 1_500_000;
    uint256 private constant ASK_GAS = 50_000;

    IERC20 public immutable asset;

    address public owner;
    address public pendingOwner;
    address public agent;
    Limits public limits;
    string public mandate;
    /// @notice The block each mandate version was set in. Its text is in that block's MandateSet event.
    uint40[] public mandateBlocks;

    mapping(address vault => VaultRule) public rules;
    mapping(uint8 group => uint16 maxBps) public groupCaps;
    address[] private _vaults;
    Bill[] private _bills;
    uint32 private _billCount;
    Exit[] private _exits;
    Move[] private _moves;
    Decision[] private _decisions;

    uint256 private _cost;
    uint256 private _costTime;
    bool private transient _deciding;

    event OwnershipOffered(address indexed to);
    event OwnershipTransferred(address indexed from, address indexed to);
    event AgentSet(address indexed agent);
    event MandateSet(uint256 indexed version, string text);
    event LimitsSet(uint16 minCashBps, uint16 maxLossBps, uint16 dailyCostBps, uint16 maxTermBps, uint16 billDays);
    event VaultSet(address indexed vault, uint16 maxBps, uint8 group);
    event VaultRemoved(address indexed vault);
    event GroupCapSet(uint8 indexed group, uint16 maxBps);
    event PeakSet(address indexed vault, uint256 price);
    event BillAdded(uint32 indexed id, address indexed to, uint256 amount, uint40 due, Repeat repeat, bytes32 label);
    event BillCancelled(uint32 indexed id);
    event BillPaid(uint32 indexed id, uint40 due);
    event Moved(Kind indexed kind, address indexed target, address indexed by, uint256 amount);
    event Withdrawn(address indexed token, address indexed to, uint256 amount);
    event Decided(uint256 indexed id, address indexed by, bytes32 situation, string reason);

    error AlreadyOpen();
    error NotOwner();
    error NotOperator();
    error NoReasonGiven();
    error AlreadyDeciding();
    error ZeroAddress();
    error BadBps();
    error BadText();
    error BadBlock();
    error BadVault();
    error BadGroup();
    error BadBill();
    error VaultNotAllowed();
    error VaultStillHeld();
    error TooMany();
    error OverCap(Cap which, uint256 held, uint256 cap);
    error CashTooLow(uint256 cash, uint256 required);
    error LossLimitHit(uint256 price, uint256 peak);
    error CostLimitHit(uint256 cost, uint256 limit);
    error Slippage();
    error NotEnoughGas();
    error NoSuchBill();
    error NotDue(uint256 due);
    error NotTermVault();
    error NoSuchExit();
    error NothingToCollect();

    modifier onlyOwner() {
        _checkOwner();
        _;
    }

    modifier onlyOperator() {
        _checkOperator();
        _;
    }

    modifier onlyMover() {
        _checkMover();
        _;
    }

    /// @dev Deployed once by the factory. Every treasury is a minimal copy that is opened in the same transaction.
    constructor(IERC20 asset_) {
        if (address(asset_) == address(0)) revert ZeroAddress();
        asset = asset_;
        owner = address(1);
    }

    function open(address owner_, Setup calldata s) external {
        if (owner != address(0)) revert AlreadyOpen();
        if (owner_ == address(0)) revert ZeroAddress();
        owner = owner_;
        emit OwnershipTransferred(address(0), owner_);
        agent = s.agent;
        emit AgentSet(s.agent);
        _setLimits(s.limits);
        for (uint256 i; i < s.groupCaps.length; ++i) {
            _setGroupCap(uint8(i + 1), s.groupCaps[i]);
        }
        for (uint256 i; i < s.vaults.length; ++i) {
            _setVault(s.vaults[i].vault, s.vaults[i].maxBps, s.vaults[i].group);
        }
        for (uint256 i; i < s.bills.length; ++i) {
            _addBill(s.bills[i]);
        }
        if (bytes(s.mandate).length != 0) _setMandate(s.mandate);
    }

    // ---------------------------------------------------------------- owner

    function offerOwnership(address to) external onlyOwner {
        pendingOwner = to;
        emit OwnershipOffered(to);
    }

    function acceptOwnership() external {
        if (msg.sender != pendingOwner) revert NotOwner();
        emit OwnershipTransferred(owner, msg.sender);
        owner = msg.sender;
        pendingOwner = address(0);
    }

    /// @notice Set the agent. The zero address turns the agent off.
    function setAgent(address agent_) external onlyOwner {
        agent = agent_;
        emit AgentSet(agent_);
    }

    /// @notice Tell the agent in plain words what this money is for. The limits still bind it, whatever the text says.
    function setMandate(string calldata text) external onlyOwner {
        _setMandate(text);
    }

    function setLimits(Limits calldata limits_) external onlyOwner {
        _setLimits(limits_);
    }

    /// @notice Cap what vaults with the same underlying loans may hold together.
    function setGroupCap(uint8 group, uint16 maxBps) external onlyOwner {
        _setGroupCap(group, maxBps);
    }

    /// @notice Approve a vault, or change its cap and group. A cap of zero stops new deposits.
    function setVault(address vault, uint16 maxBps, uint8 group) external onlyOwner {
        _setVault(vault, maxBps, group);
    }

    /// @notice Remove a vault. Its shares must be pulled or withdrawn first, and its exits collected or dropped.
    function removeVault(address vault) external onlyOwner {
        VaultRule storage rule = rules[vault];
        if (!rule.allowed) revert VaultNotAllowed();
        if (IERC20(rule.share).balanceOf(address(this)) != 0) revert VaultStillHeld();
        for (uint256 i; i < _exits.length; ++i) {
            if (_exits[i].vault == vault) revert VaultStillHeld();
        }
        delete rules[vault];
        uint256 n = _vaults.length;
        for (uint256 i; i < n; ++i) {
            if (_vaults[i] == vault) {
                _vaults[i] = _vaults[n - 1];
                _vaults.pop();
                break;
            }
        }
        emit VaultRemoved(vault);
    }

    /// @notice Accept a vault's loss and measure the loss limit from today's price.
    function resetPeak(address vault) external onlyOwner {
        if (!rules[vault].allowed) revert VaultNotAllowed();
        _setPeak(vault, sharePrice(vault));
    }

    /// @notice Approve a payment ahead of time. Nobody can pay it early, change it or send it elsewhere.
    function addBill(NewBill calldata bill) external onlyOwner returns (uint32 id) {
        return _addBill(bill);
    }

    function cancelBill(uint32 id) external onlyOwner {
        _dropBill(_findBill(id));
        emit BillCancelled(id);
    }

    /// @notice Stop tracking an exit whose vault no longer answers. It can still be collected later by its id.
    function dropExit(address vault, uint256 id) external onlyOwner {
        _removeExit(_findExit(vault, id));
    }

    /// @notice Send any token out, vault shares included, so an illiquid vault never traps the owner.
    function withdraw(IERC20 token, address to, uint256 amount) external onlyOwner nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        if (token == asset) {
            _log(Kind.Withdraw, to, amount);
        } else {
            for (uint256 i; i < _vaults.length; ++i) {
                VaultRule storage rule = rules[_vaults[i]];
                if (rule.share != address(token)) continue;
                // Shares leaving count as cash taken out at today's price. A broken vault must not block this.
                (, uint256 value) = _tryAssets(_vaults[i], amount);
                rule.netIn -= int256(value);
                break;
            }
        }
        token.safeTransfer(to, amount);
        emit Withdrawn(address(token), to, amount);
    }

    // ------------------------------------------------------- owner and agent

    /// @notice One decision: the reason and the moves it led to, all in one transaction or not at all.
    /// An empty list of calls records a decision to leave things as they are.
    /// @param seenBlock The block whose state the decision was based on, so anyone can look at the same facts.
    /// The agent cannot use a block from before the last decision.
    function act(uint40 seenBlock, bytes32 situation, string calldata reason, bytes[] calldata calls)
        external
        onlyOperator
        returns (uint256 id)
    {
        if (_deciding) revert AlreadyDeciding();
        id = _decisions.length;
        // Two runs of the agent must not both act on the same facts.
        bool byAgent = msg.sender != owner;
        if (seenBlock > block.number || (byAgent && id != 0 && seenBlock < _decisions[id - 1].madeBlock)) {
            revert BadBlock();
        }
        _checkText(reason);
        uint256 first = _moves.length;
        _deciding = true;
        for (uint256 i; i < calls.length; ++i) {
            // Runs as the same caller, so every function still checks who is asking.
            Address.functionDelegateCall(address(this), calls[i]);
        }
        _deciding = false;
        _decisions.push(
            Decision({
                time: uint40(block.timestamp),
                seenBlock: seenBlock,
                madeBlock: uint40(block.number),
                mandate: uint32(mandateBlocks.length),
                firstMove: uint32(first),
                moves: uint16(_moves.length - first),
                byAgent: byAgent,
                situation: situation
            })
        );
        emit Decided(id, msg.sender, situation, reason);
    }

    /// @notice Record higher share prices, so the loss limit counts from a vault's true high.
    function checkpoint() external onlyOperator nonReentrant {
        uint256 n = _vaults.length;
        for (uint256 i; i < n; ++i) {
            (bool ok, uint256 price) = _tryAssets(_vaults[i], 1e18);
            if (ok) _raisePeak(_vaults[i], price);
        }
    }

    /// @notice Pay a bill that is due. A repeating bill moves on to its next date.
    function payBill(uint32 id) external onlyMover nonReentrant {
        uint256 i = _findBill(id);
        Bill storage b = _bills[i];
        (address to, uint256 amount, uint40 due) = (b.to, b.amount, b.due);
        if (block.timestamp < due) revert NotDue(due);
        if (b.repeat == Repeat.Once) _dropBill(i);
        else b.due = _nextDue(b, due);
        emit BillPaid(id, due);
        _log(Kind.Bill, to, amount);
        asset.safeTransfer(to, amount);
    }

    /// @notice Move cash into an approved vault. The limits bind the owner here too.
    function deposit(address vault, uint256 assets, uint256 minShares)
        external
        onlyMover
        nonReentrant
        returns (uint256 shares)
    {
        VaultRule storage rule = rules[vault];
        if (!rule.allowed) revert VaultNotAllowed();

        uint256 price = sharePrice(vault);
        uint256 peak = _raisePeak(vault, price);
        if (price < peak.mulDiv(BPS - limits.maxLossBps, BPS, Math.Rounding.Ceil)) revert LossLimitHit(price, peak);

        uint256 heldBefore = valueIn(vault);
        IERC20 share = IERC20(rule.share);
        uint256 sharesBefore = share.balanceOf(address(this));
        asset.forceApprove(vault, assets);
        IERC4626(vault).deposit(assets, address(this));
        asset.forceApprove(vault, 0);
        shares = share.balanceOf(address(this)) - sharesBefore;
        if (shares < minShares) revert Slippage();

        Tally memory t = _tally(vault);
        _checkCap(Cap.Vault, t.held, t.total, rule.maxBps);
        if (rule.group != 0) _checkCap(Cap.Group, t.group, t.total, groupCaps[rule.group]);
        if (rule.term) _checkCap(Cap.Term, t.term, t.total, limits.maxTermBps);
        uint256 cash = asset.balanceOf(address(this));
        uint256 required = t.total.mulDiv(limits.minCashBps, BPS, Math.Rounding.Ceil)
            + billsDue(block.timestamp + uint256(limits.billDays) * 1 days);
        if (cash < required) revert CashTooLow(cash, required);
        _charge(assets, t.held > heldBefore ? t.held - heldBefore : 0, t.total, true);

        rule.netIn += int256(assets);
        _log(Kind.Deposit, vault, assets);
    }

    /// @notice Bring cash back from a vault. No limit blocks this.
    /// @param assets The cash wanted, or the largest uint256 to close the position without leaving dust.
    /// @param bound The most shares to give up. When closing, the least cash to accept.
    /// @param steps Markets of a Morpho vault to free cash from first. The vault may charge a penalty in shares
    /// for that, and the agent's penalty must fit the daily cost limit.
    function pull(address vault, uint256 assets, uint256 bound, ForceStep[] calldata steps)
        external
        onlyMover
        nonReentrant
        returns (uint256 got)
    {
        VaultRule storage rule = rules[vault];
        if (!rule.allowed || rule.term) revert VaultNotAllowed();
        IERC20 share = IERC20(rule.share);
        uint256 sharesBefore = share.balanceOf(address(this));
        if (steps.length != 0) _freeCash(vault, share, steps);
        got = _takeOut(vault, share, assets);
        uint256 given = sharesBefore - share.balanceOf(address(this));
        if (assets == type(uint256).max ? got < bound : got < assets || given > bound) revert Slippage();
        rule.netIn -= int256(got);
        _log(steps.length == 0 ? Kind.Pull : Kind.ForcedPull, vault, got);
    }

    /// @notice Ask a term vault for cash on its next payout date. The position still counts until it is paid.
    function askExit(address vault, uint256 shares) external onlyMover nonReentrant returns (uint256 id) {
        VaultRule storage rule = rules[vault];
        if (!rule.term) revert NotTermVault();
        IERC20 share = IERC20(rule.share);
        uint256 heldBefore = valueIn(vault);
        uint256 sharesBefore = share.balanceOf(address(this));
        share.forceApprove(vault, shares);
        id = IRedeemRequests(vault).requestRedeem(shares, address(this), address(this));
        share.forceApprove(vault, 0);
        uint256 gone = sharesBefore - share.balanceOf(address(this));
        if (gone == 0 || gone > shares) revert Slippage();

        uint256 i = _exitIndex(vault, id);
        if (i == _exits.length) {
            if (i == MAX_EXITS) revert TooMany();
            _exits.push(Exit(vault, uint40(block.timestamp), msg.sender == owner, id, gone));
        } else {
            _exits[i].shares += gone;
            if (msg.sender == owner) _exits[i].byOwner = true;
        }
        // Shares that left must show up as a request of ours, or the vault swallowed them.
        if (_waiting(vault, id) + _ready(vault, id) < _exits[i].shares) revert BadVault();
        uint256 heldAfter = valueIn(vault);
        if (heldBefore > heldAfter) _charge(heldBefore - heldAfter, 0, totalValue(), false);
        (, uint256 worth) = _tryAssets(vault, gone);
        _log(Kind.ExitAsked, vault, worth);
    }

    /// @notice Take the cash of a request that is ready.
    function collectExit(address vault, uint256 id) external onlyMover nonReentrant returns (uint256 assets) {
        VaultRule storage rule = rules[vault];
        if (!rule.term) revert NotTermVault();
        uint256 ready = _ready(vault, id);
        uint256 waiting = _waiting(vault, id);
        uint256 i = _exitIndex(vault, id);
        bool tracked = i < _exits.length;
        if (ready != 0) {
            (bool ok, uint256 worth) = _tryAssets(vault, ready);
            uint256 cashBefore = asset.balanceOf(address(this));
            IERC4626(vault).redeem(ready, address(this), address(this));
            assets = asset.balanceOf(address(this)) - cashBefore;
            if (tracked) _exits[i].shares -= Math.min(ready, _exits[i].shares);
            if (ok) _charge(worth, assets, totalValue(), false);
        } else if (tracked && waiting == 0) {
            // The vault paid this contract directly and closed the request, so the amount is today's estimate.
            (, assets) = _tryAssets(vault, _exits[i].shares);
        } else {
            revert NothingToCollect();
        }
        if (tracked && waiting == 0) _removeExit(i);
        rule.netIn -= int256(assets);
        _log(Kind.ExitPaid, vault, assets);
    }

    /// @notice Take back a request the vault has not paid yet. The agent cannot take back one the owner made.
    function cancelExit(address vault, uint256 id) external onlyMover nonReentrant {
        uint256 i = _findExit(vault, id);
        if (_exits[i].byOwner && msg.sender != owner) revert NotOwner();
        IERC20 share = IERC20(rules[vault].share);
        uint256 waiting = _waiting(vault, id);
        uint256 before = share.balanceOf(address(this));
        IRedeemRequests(vault).cancelRedeemRequest(id);
        uint256 back = share.balanceOf(address(this)) - before;
        if (back == 0 || back < waiting) revert Slippage();
        _removeExit(i);
        (, uint256 worth) = _tryAssets(vault, back);
        _log(Kind.ExitCancelled, vault, worth);
    }

    // ---------------------------------------------------------------- views

    function vaults() external view returns (address[] memory) {
        return _vaults;
    }

    function bills() external view returns (Bill[] memory) {
        return _bills;
    }

    function exits() external view returns (Exit[] memory) {
        return _exits;
    }

    function mandateVersion() external view returns (uint256) {
        return mandateBlocks.length;
    }

    function moveCount() external view returns (uint256) {
        return _moves.length;
    }

    function decisionCount() external view returns (uint256) {
        return _decisions.length;
    }

    /// @notice The latest moves, newest first. Kept on chain because Pharos nodes only search 1,000 blocks of logs.
    function lastMoves(uint256 count) external view returns (Move[] memory list) {
        uint256 n = _moves.length;
        if (count > n) count = n;
        list = new Move[](count);
        for (uint256 i; i < count; ++i) {
            list[i] = _moves[n - 1 - i];
        }
    }

    /// @notice The latest decisions, newest first.
    function lastDecisions(uint256 count) external view returns (Decision[] memory list) {
        uint256 n = _decisions.length;
        if (count > n) count = n;
        list = new Decision[](count);
        for (uint256 i; i < count; ++i) {
            list[i] = _decisions[n - 1 - i];
        }
    }

    /// @notice What falls due up to a point in time, counting every repeat.
    function billsDue(uint256 until) public view returns (uint256 sum) {
        uint256 n = _bills.length;
        for (uint256 i; i < n; ++i) {
            Bill storage b = _bills[i];
            uint40 due = b.due;
            while (due <= until) {
                sum += b.amount;
                if (b.repeat == Repeat.Once) break;
                due = _nextDue(b, due);
            }
        }
    }

    /// @notice Assets for 1e18 share units. Compared only with itself over time.
    function sharePrice(address vault) public view returns (uint256) {
        return IERC4626(vault).convertToAssets(1e18);
    }

    /// @notice What this treasury has in a vault, exits that are not paid yet included.
    function valueIn(address vault) public view returns (uint256 value) {
        bool ok;
        (ok, value) = _tryValue(vault);
        if (!ok) revert BadVault();
    }

    /// @notice Cash plus vault positions at the vaults' own prices. Not a promise of instant exit.
    /// A vault that cannot report its price counts as zero, so it cannot freeze the others.
    function totalValue() public view returns (uint256) {
        return _tally(address(0)).total;
    }

    /// @notice Value the agent may still lose to fees and rounding right now. Refills over a day.
    function costLeft() external view returns (uint256) {
        uint256 limit = totalValue().mulDiv(limits.dailyCostBps, BPS);
        uint256 used = _costNow(limit);
        return used < limit ? limit - used : 0;
    }

    // ------------------------------------------------------------- internal

    function _checkOwner() private view {
        if (msg.sender != owner) revert NotOwner();
    }

    function _checkOperator() private view {
        if (msg.sender != owner && (msg.sender != agent || agent == address(0))) revert NotOperator();
    }

    /// @dev The agent may only move money inside `act`, where it has to give a reason.
    function _checkMover() private view {
        _checkOperator();
        if (msg.sender != owner && !_deciding) revert NoReasonGiven();
    }

    function _checkCap(Cap which, uint256 held, uint256 total, uint256 maxBps) private pure {
        uint256 cap = total.mulDiv(maxBps, BPS);
        if (held > cap) revert OverCap(which, held, cap);
    }

    function _checkText(string calldata text) private pure {
        if (bytes(text).length == 0 || bytes(text).length > MAX_TEXT) revert BadText();
    }

    function _setMandate(string calldata text) private {
        _checkText(text);
        mandate = text;
        mandateBlocks.push(uint40(block.number));
        emit MandateSet(mandateBlocks.length, text);
    }

    function _setLimits(Limits calldata l) private {
        if (l.minCashBps > BPS || l.maxLossBps > BPS || l.dailyCostBps > BPS || l.maxTermBps > BPS) revert BadBps();
        if (l.billDays > 366) revert BadBill();
        limits = l;
        emit LimitsSet(l.minCashBps, l.maxLossBps, l.dailyCostBps, l.maxTermBps, l.billDays);
    }

    function _setGroupCap(uint8 group, uint16 maxBps) private {
        if (group == 0) revert BadGroup();
        if (maxBps > BPS) revert BadBps();
        groupCaps[group] = maxBps;
        emit GroupCapSet(group, maxBps);
    }

    function _setVault(address vault, uint16 maxBps, uint8 group) private {
        if (maxBps > BPS) revert BadBps();
        VaultRule storage rule = rules[vault];
        if (!rule.allowed) {
            if (vault.code.length == 0 || IERC4626(vault).asset() != address(asset)) revert BadVault();
            // Cash that waits in a deposit queue would drop out of the treasury's value.
            if (_supports(vault, 0xce3bbe50)) revert BadVault();
            if (_vaults.length == MAX_VAULTS) revert TooMany();
            rule.allowed = true;
            rule.term = _supports(vault, 0x620ee8e4);
            address share = _shareOf(vault);
            // The same shares behind two vaults, or shares that are the cash itself, would be counted twice.
            if (share == address(asset)) revert BadVault();
            for (uint256 i; i < _vaults.length; ++i) {
                if (rules[_vaults[i]].share == share) revert BadVault();
            }
            rule.share = share;
            _setPeak(vault, sharePrice(vault));
            _vaults.push(vault);
        }
        rule.maxBps = maxBps;
        rule.group = group;
        emit VaultSet(vault, maxBps, group);
    }

    function _addBill(NewBill calldata b) private returns (uint32 id) {
        if (b.to == address(0) || b.to == address(this) || b.amount == 0) revert BadBill();
        if (b.due < block.timestamp || b.due > block.timestamp + 3_660 days) revert BadBill();
        if (_bills.length == MAX_BILLS) revert TooMany();
        id = ++_billCount;
        (,, uint256 day) = Calendar.toDate(b.due / 1 days);
        _bills.push(Bill(id, b.to, b.due, b.repeat, uint8(day), b.amount, b.label));
        emit BillAdded(id, b.to, b.amount, b.due, b.repeat, b.label);
    }

    function _findBill(uint32 id) private view returns (uint256 i) {
        for (uint256 n = _bills.length; i < n; ++i) {
            if (_bills[i].id == id) return i;
        }
        revert NoSuchBill();
    }

    function _dropBill(uint256 i) private {
        _bills[i] = _bills[_bills.length - 1];
        _bills.pop();
    }

    function _nextDue(Bill storage b, uint40 due) private view returns (uint40) {
        return b.repeat == Repeat.Weekly ? due + 7 days : Calendar.nextMonth(due, b.day);
    }

    /// @dev Returns the list's length when there is no such exit.
    function _exitIndex(address vault, uint256 id) private view returns (uint256 i) {
        for (uint256 n = _exits.length; i < n; ++i) {
            if (_exits[i].id == id && _exits[i].vault == vault) break;
        }
    }

    function _findExit(address vault, uint256 id) private view returns (uint256 i) {
        i = _exitIndex(vault, id);
        if (i == _exits.length) revert NoSuchExit();
    }

    function _removeExit(uint256 i) private {
        _exits[i] = _exits[_exits.length - 1];
        _exits.pop();
    }

    function _waiting(address vault, uint256 id) private view returns (uint256) {
        return IRedeemRequests(vault).pendingRedeemRequest(id, address(this));
    }

    function _ready(address vault, uint256 id) private view returns (uint256) {
        return IRedeemRequests(vault).claimableRedeemRequest(id, address(this));
    }

    function _freeCash(address vault, IERC20 share, ForceStep[] calldata steps) private {
        uint256 penalty = share.balanceOf(address(this));
        for (uint256 i; i < steps.length; ++i) {
            IForceDeallocate(vault).forceDeallocate(steps[i].adapter, steps[i].data, steps[i].assets, address(this));
        }
        penalty -= share.balanceOf(address(this));
        if (penalty == 0) return;
        (bool ok, uint256 worth) = _tryAssets(vault, penalty);
        _charge(ok ? worth : type(uint128).max, 0, totalValue(), true);
    }

    /// @dev The position is priced before and after, because the last holder's exit can change the price.
    function _takeOut(address vault, IERC20 share, uint256 assets) private returns (uint256 got) {
        uint256 shares = share.balanceOf(address(this));
        (bool ok, uint256 heldBefore) = _tryAssets(vault, shares);
        got = asset.balanceOf(address(this));
        if (assets == type(uint256).max) IERC4626(vault).redeem(shares, address(this), address(this));
        else IERC4626(vault).withdraw(assets, address(this), address(this));
        got = asset.balanceOf(address(this)) - got;
        (bool still, uint256 heldAfter) = _tryAssets(vault, share.balanceOf(address(this)));
        if (ok && still && heldBefore > heldAfter) _charge(heldBefore - heldAfter, got, totalValue(), false);
    }

    /// @dev Adds what an agent's move lost to the day's cost. Exits are counted but never blocked.
    function _charge(uint256 given, uint256 got, uint256 total, bool block_) private {
        if (msg.sender == owner) return;
        uint256 limit = total.mulDiv(limits.dailyCostBps, BPS);
        uint256 used = _costNow(limit) + (given > got ? given - got : 0);
        if (block_ && used > limit) revert CostLimitHit(used, limit);
        _cost = used;
        _costTime = block.timestamp;
    }

    function _costNow(uint256 limit) private view returns (uint256) {
        uint256 back = limit.mulDiv(block.timestamp - _costTime, 1 days);
        return _cost > back ? _cost - back : 0;
    }

    function _raisePeak(address vault, uint256 price) private returns (uint256 peak) {
        peak = rules[vault].peakPrice;
        if (price > peak) {
            _setPeak(vault, price);
            peak = price;
        }
    }

    function _setPeak(address vault, uint256 price) private {
        if (price > type(uint216).max) revert BadVault();
        rules[vault].peakPrice = uint216(price);
        emit PeakSet(vault, price);
    }

    /// @dev Adds everything up once. The target vault must answer, the others count as zero when they do not.
    function _tally(address target) private view returns (Tally memory t) {
        t.total = asset.balanceOf(address(this));
        uint8 group = rules[target].group;
        uint256 n = _vaults.length;
        for (uint256 i; i < n; ++i) {
            address vault = _vaults[i];
            (bool ok, uint256 value) = _tryValue(vault);
            if (vault == target) {
                if (!ok) revert BadVault();
                t.held = value;
            }
            t.total += value;
            if (rules[vault].term) t.term += value;
            if (group != 0 && rules[vault].group == group) t.group += value;
        }
    }

    function _tryValue(address vault) private view returns (bool ok, uint256 value) {
        VaultRule storage rule = rules[vault];
        uint256 shares;
        (ok, shares) = _tryRead(rule.share, abi.encodeCall(IERC20.balanceOf, (address(this))), READ_GAS);
        if (!ok) return (false, 0);
        if (rule.term) {
            for (uint256 i; i < _exits.length; ++i) {
                if (_exits[i].vault != vault) continue;
                uint256 id = _exits[i].id;
                (bool a, uint256 waiting) =
                    _tryRead(vault, abi.encodeCall(IRedeemRequests.pendingRedeemRequest, (id, address(this))), READ_GAS);
                (bool b, uint256 ready) = _tryRead(
                    vault, abi.encodeCall(IRedeemRequests.claimableRedeemRequest, (id, address(this))), READ_GAS
                );
                if (!a || !b || waiting > type(uint128).max || ready > type(uint128).max) return (false, 0);
                shares += waiting + ready;
            }
        }
        if (shares == 0) return (true, 0);
        return _tryAssets(vault, shares);
    }

    function _tryAssets(address vault, uint256 shares) private view returns (bool ok, uint256 assets) {
        (ok, assets) = _tryRead(vault, abi.encodeCall(IERC4626.convertToAssets, (shares)), READ_GAS);
        if (assets > type(uint128).max) return (false, 0);
    }

    /// @dev Reads another contract without letting it revert this one. A caller who supplies too little gas
    /// on purpose, to make a healthy vault look broken, is refused.
    function _tryRead(address target, bytes memory data, uint256 maxGas)
        private
        view
        returns (bool ok, uint256 value)
    {
        uint256 gasBefore = gasleft();
        assembly ("memory-safe") {
            ok := staticcall(maxGas, target, add(data, 32), mload(data), 0, 32)
            ok := and(ok, gt(returndatasize(), 31))
            if ok { value := mload(0) }
        }
        if (!ok && gasBefore - gasBefore / 64 < maxGas + 5_000) revert NotEnoughGas();
    }

    /// @dev ERC-165. Plain ERC-4626 vaults do not answer, which reads as no.
    function _supports(address vault, bytes4 id) private view returns (bool) {
        (bool ok, uint256 yes) = _tryRead(vault, abi.encodeWithSignature("supportsInterface(bytes4)", id), ASK_GAS);
        return ok && yes == 1;
    }

    /// @dev ERC-7575 vaults may keep their shares in a separate token.
    function _shareOf(address vault) private view returns (address) {
        (bool ok, uint256 share) = _tryRead(vault, abi.encodeWithSignature("share()"), ASK_GAS);
        if (!ok || share == 0 || share > type(uint160).max) return vault;
        return address(uint160(share));
    }

    function _log(Kind kind, address target, uint256 amount) private {
        _moves.push(Move(target, uint40(block.timestamp), kind, msg.sender != owner, amount));
        emit Moved(kind, target, msg.sender, amount);
    }
}
