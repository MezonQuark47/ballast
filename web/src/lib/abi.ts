import { parseAbi } from "viem";

export const treasuryAbi = parseAbi([
  "function owner() view returns (address)",
  "function agent() view returns (address)",
  "function minCashBps() view returns (uint16)",
  "function maxLossBps() view returns (uint16)",
  "function vaults() view returns (address[])",
  "function rules(address) view returns (bool allowed, uint16 maxBps, uint256 peakPrice)",
  "function valueIn(address) view returns (uint256)",
  "function sharePrice(address) view returns (uint256)",
  "function setAgent(address)",
  "function setLimits(uint16 minCashBps, uint16 maxLossBps)",
  "function setVault(address vault, uint16 maxBps)",
  "function withdraw(address token, address to, uint256 amount)",
  "function deposit(address vault, uint256 assets, uint256 minShares) returns (uint256)",
  "function pull(address vault, uint256 assets, uint256 maxShares) returns (uint256)",
  "function pullShares(address vault, uint256 shares, uint256 minAssets) returns (uint256)",
  "error NotOwner()",
  "error NotOperator()",
  "error ZeroAddress()",
  "error BadBps()",
  "error BadVault()",
  "error VaultNotAllowed()",
  "error OverVaultCap(uint256 held, uint256 cap)",
  "error CashTooLow(uint256 cash, uint256 required)",
  "error LossLimitHit(uint256 price, uint256 peak)",
  "error Slippage()",
]);

export const factoryAbi = parseAbi([
  "function create(address agent, uint16 minCashBps, uint16 maxLossBps) returns (address)",
  "function createdBy(address) view returns (address[])",
  "event TreasuryCreated(address indexed owner, address indexed treasury, address indexed agent)",
]);

export const vaultAbi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function totalAssets() view returns (uint256)",
  "function freeLiquidity() view returns (uint256)",
  "function previewDeposit(uint256) view returns (uint256)",
  "function previewWithdraw(uint256) view returns (uint256)",
]);

export const usdcAbi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function mint(address to, uint256 amount)",
  "function transfer(address to, uint256 amount) returns (bool)",
]);
