import { parseAbi } from "viem";

export const treasuryAbi = parseAbi([
  "struct Limits { uint16 minCashBps; uint16 maxLossBps; uint16 dailyCostBps; }",
  "struct Move { address target; uint40 time; uint8 kind; bool byAgent; uint256 amount; }",
  "struct ForceStep { address adapter; bytes data; uint256 assets; }",
  "function owner() view returns (address)",
  "function agent() view returns (address)",
  "function limits() view returns (uint16 minCashBps, uint16 maxLossBps, uint16 dailyCostBps)",
  "function costLeft() view returns (uint256)",
  "function vaults() view returns (address[])",
  "function rules(address) view returns (bool allowed, uint16 maxBps, uint232 peakPrice, int256 netIn)",
  "function lastMoves(uint256 count) view returns (Move[])",
  "function valueIn(address) view returns (uint256)",
  "function sharePrice(address) view returns (uint256)",
  "function setAgent(address)",
  "function setLimits(Limits limits)",
  "function setVault(address vault, uint16 maxBps)",
  "function checkpoint()",
  "function withdraw(address token, address to, uint256 amount)",
  "function deposit(address vault, uint256 assets, uint256 minShares) returns (uint256)",
  "function pull(address vault, uint256 assets, uint256 maxShares) returns (uint256)",
  "function pullShares(address vault, uint256 shares, uint256 minAssets) returns (uint256)",
  "function forcePull(address vault, ForceStep[] steps, uint256 assets, uint256 maxShares) returns (uint256)",
  "error NotOwner()",
  "error NotOperator()",
  "error ZeroAddress()",
  "error BadBps()",
  "error BadVault()",
  "error VaultNotAllowed()",
  "error OverVaultCap(uint256 held, uint256 cap)",
  "error CashTooLow(uint256 cash, uint256 required)",
  "error LossLimitHit(uint256 price, uint256 peak)",
  "error CostLimitHit(uint256 cost, uint256 limit)",
  "error Slippage()",
]);

export const factoryAbi = parseAbi([
  "struct Limits { uint16 minCashBps; uint16 maxLossBps; uint16 dailyCostBps; }",
  "struct VaultCap { address vault; uint16 maxBps; }",
  "function create(address agent, Limits limits, VaultCap[] vaults) returns (address)",
  "function count() view returns (uint256)",
  "function list(uint256 from, uint256 max) view returns (address[])",
  "function createdBy(address) view returns (address[])",
  "event TreasuryCreated(address indexed owner, address indexed treasury, address indexed agent)",
]);

export const vaultAbi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function totalAssets() view returns (uint256)",
  "function convertToAssets(uint256) view returns (uint256)",
  "function previewDeposit(uint256) view returns (uint256)",
  "function previewWithdraw(uint256) view returns (uint256)",
]);

export const usdcAbi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function mint(address to, uint256 amount)",
  "function transfer(address to, uint256 amount) returns (bool)",
]);
