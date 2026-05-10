// ─────────────────────────────────────────────
// Enums
// ─────────────────────────────────────────────

export type Outcome = 'YES' | 'NO';

export type MarketStatus = 'active' | 'resolved' | 'cancelled' | 'pending';

// ─────────────────────────────────────────────
// Market Data Types
// ─────────────────────────────────────────────

export interface Market {
  /** Solana account address of this market (public key) */
  address: string;

  /** The question being predicted, e.g. "Will Bitcoin exceed $100k by Dec 31?" */
  question: string;

  /** Short description providing context */
  description: string;

  /** Category: 'crypto' | 'politics' | 'sports' | 'technology' | 'finance' */
  category: string;

  /** Current YES share price (0–1, represents probability) */
  yesPrice: number;

  /** Current NO share price (0–1) — always yesPrice + noPrice = 1 */
  noPrice: number;

  /** Total USDC volume traded in this market */
  totalVolume: number;

  /** Total liquidity available in the AMM pool */
  liquidity: number;

  /** ISO 8601 date string for when the market resolves */
  endDate: string;

  /** How the market will be resolved (e.g. "Chainlink oracle", "Admin") */
  resolutionSource: string;

  /** Current status of the market */
  status: MarketStatus;

  /** If resolved, which outcome won */
  resolvedOutcome?: Outcome;

  /** Unix timestamp of when the market was created */
  createdAt: number;
}

export interface MarketListResponse {
  markets: Market[];
  total: number;
  page: number;
  limit: number;
}

// ─────────────────────────────────────────────
// User Position Types
// ─────────────────────────────────────────────

export interface MarketPosition {
  /** The market this position belongs to */
  marketAddress: string;

  /** The question for display */
  marketQuestion: string;

  /** Which outcome the user holds */
  outcome: Outcome;

  /** Number of shares held */
  shares: number;

  /** Average price paid per share (in USDC) */
  averageCost: number;

  /** Current market value of all shares */
  currentValue: number;

  /** Profit/loss in USDC */
  pnl: number;

  /** Whether this market has resolved */
  marketResolved: boolean;

  /** If resolved and won, the amount claimable */
  claimableAmount?: number;
}

// ─────────────────────────────────────────────
// Trade Types
// ─────────────────────────────────────────────

export interface TradeQuote {
  /** Market being traded */
  marketAddress: string;

  /** Which outcome is being purchased */
  outcome: Outcome;

  /** Amount of USDC being spent */
  amountUsdc: number;

  /** Estimated shares the user will receive */
  estimatedShares: number;

  /** Effective price per share at this trade size */
  effectivePrice: number;

  /** Price impact as a percentage (e.g. 2.3 = 2.3% slippage) */
  priceImpact: number;

  /** Estimated Solana network fee in SOL */
  estimatedFee: number;

  /** Minimum shares to receive (slippage protection) */
  minSharesOut: number;
}

export interface TradeResult {
  success: boolean;

  /** Solana transaction signature */
  signature: string;

  /** Link to view the transaction on Solscan */
  explorerUrl: string;

  /** Actual shares received (from on-chain event) */
  sharesReceived?: number;

  /** Error message if failed */
  error?: string;
}

// ─────────────────────────────────────────────
// API Request / Response Shapes
// ─────────────────────────────────────────────

export interface TradeRequest {
  marketAddress: string;
  outcome: Outcome;
  amountUsdc: number;
  walletAddress: string;
  /** Minimum shares to receive — used for slippage protection in the smart contract */
  minSharesOut: number;
}

export interface ConfirmedTradeRequest extends TradeRequest {
  /** Signed transaction from the web3 module */
  signedTransaction: string; // base64-encoded
}