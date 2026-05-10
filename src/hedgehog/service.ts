import { Connection, PublicKey, Transaction, VersionedTransaction } from '@solana/web3.js';
import axios, { AxiosInstance } from 'axios';
import { config } from '../config';
import { logger } from '../utils/logger';
import {
  Market,
  MarketListResponse,
  MarketPosition,
  TradeQuote,
  TradeResult,
  Outcome,
} from '../types';

/**
 * MarketService
 *
 * Handles all interaction with Hedgehog Markets on Solana.
 * This service:
 *   1. Reads market data from Hedgehog's REST API (for listing, prices, search)
 *   2. Builds on-chain transactions via @solana/web3.js for trade execution
 *
 * How Hedgehog works on-chain:
 *   - Markets are Solana accounts managed by Hedgehog's program (smart contract)
 *   - Each market has a "Yes" pool and a "No" pool (AMM pooled liquidity)
 *   - Buying shares = calling the program's "buy" instruction with SOL/USDC
 *   - Share price is always between 0 and 1 USDC; Yes + No always = 1
 */
export class MarketService {
  private readonly httpClient: AxiosInstance;
  private readonly connection: Connection;

  constructor() {
    // Solana RPC connection — use devnet for testing, mainnet-beta for production
    this.connection = new Connection(config.solana.rpcUrl, 'confirmed');

    // HTTP client for Hedgehog's REST API (market data, prices, search)
    this.httpClient = axios.create({
      baseURL: config.hedgehog.apiBaseUrl,
      timeout: 10_000,
      headers: {
        'Content-Type': 'application/json',
        ...(config.hedgehog.apiKey && { 'X-API-Key': config.hedgehog.apiKey }),
      },
    });
  }

  // ─────────────────────────────────────────────
  // MARKET DATA (Read from Hedgehog REST API)
  // ─────────────────────────────────────────────

  /**
   * Fetch a paginated list of active markets.
   * Used for the voice command: "What markets are available?"
   */
  async listMarkets(page = 1, limit = 10): Promise<MarketListResponse> {
    try {
      const response = await this.httpClient.get<MarketListResponse>('/markets', {
        params: { page, limit, status: 'active' },
      });
      logger.info(`Fetched ${response.data.markets.length} markets`);
      return response.data;
    } catch (error) {
      logger.error({ error }, 'Failed to fetch markets');
      throw new Error('Unable to retrieve markets. Please try again.');
    }
  }

  /**
   * Fetch a single market by its public key address.
   * Used for: "Tell me about the Bitcoin market."
   */
  async getMarket(marketAddress: string): Promise<Market> {
    try {
      const response = await this.httpClient.get<Market>(`/markets/${marketAddress}`);
      return response.data;
    } catch (error) {
      logger.error({ marketAddress, error }, 'Failed to fetch market');
      throw new Error(`Market ${marketAddress} not found.`);
    }
  }

  /**
   * Search markets by keyword — used for voice queries like:
   * "Find markets about Bitcoin" or "Show me election markets"
   */
  async searchMarkets(query: string): Promise<Market[]> {
    try {
      const response = await this.httpClient.get<{ markets: Market[] }>('/markets/search', {
        params: { q: query },
      });
      return response.data.markets;
    } catch (error) {
      logger.error({ query, error }, 'Failed to search markets');
      throw new Error('Search failed. Please try again.');
    }
  }

  /**
   * Get the current price/probability of a market's outcomes.
   * Returns probabilities as percentages, e.g. { yes: 65, no: 35 }
   */
  async getMarketPrice(marketAddress: string): Promise<{ yes: number; no: number }> {
    try {
      const response = await this.httpClient.get<{ yesPrice: number; noPrice: number }>(
        `/markets/${marketAddress}/price`
      );
      return {
        yes: Math.round(response.data.yesPrice * 100),
        no: Math.round(response.data.noPrice * 100),
      };
    } catch (error) {
      logger.error({ marketAddress, error }, 'Failed to fetch price');
      throw new Error('Unable to get market price.');
    }
  }

  /**
   * Fetches a user's positions across all markets.
   * Used for: "What are my current positions?"
   */
  async getUserPositions(walletAddress: string): Promise<MarketPosition[]> {
    try {
      const response = await this.httpClient.get<{ positions: MarketPosition[] }>(
        `/users/${walletAddress}/positions`
      );
      return response.data.positions;
    } catch (error) {
      logger.error({ walletAddress, error }, 'Failed to fetch positions');
      throw new Error('Unable to retrieve your positions.');
    }
  }

  // ─────────────────────────────────────────────
  // TRADE PREPARATION (Quote before execution)
  // ─────────────────────────────────────────────

  /**
   * Get a trade quote BEFORE executing.
   * This is the "read the user their trade details" step for voice confirmation.
   *
   * Example voice output:
   * "You are buying YES shares on [market], spending 10 USDC, receiving
   *  approximately 14.5 shares at 68 cents each."
   */
  async getTradeQuote(
    marketAddress: string,
    outcome: Outcome,
    amountUsdc: number
  ): Promise<TradeQuote> {
    try {
      const response = await this.httpClient.post<TradeQuote>('/trades/quote', {
        marketAddress,
        outcome,
        amountUsdc,
      });
      return response.data;
    } catch (error) {
      logger.error({ marketAddress, outcome, amountUsdc, error }, 'Failed to get trade quote');
      throw new Error('Unable to get trade quote. Please try again.');
    }
  }

  // ─────────────────────────────────────────────
  // TRANSACTION BUILDING (Solana blockchain)
  // ─────────────────────────────────────────────

  /**
   * Build an unsigned Solana transaction for a trade.
   *
   * HOW IT WORKS:
   * Hedgehog's backend returns a base64-encoded, partially-built transaction
   * that contains the necessary program instructions. The user's wallet must
   * sign this transaction before it can be submitted to the blockchain.
   *
   * The signing happens in the Transaction Module (web3 module) — NOT here.
   * This service only builds and returns the unsigned transaction.
   */
  async buildTradeTransaction(
    marketAddress: string,
    outcome: Outcome,
    amountUsdc: number,
    walletAddress: string
  ): Promise<{ transaction: VersionedTransaction; expectedShares: number }> {
    try {
      // Step 1: Request unsigned transaction from Hedgehog API
      const response = await this.httpClient.post<{
        transaction: string; // base64-encoded VersionedTransaction
        expectedShares: number;
        estimatedFee: number;
      }>('/trades/build', {
        marketAddress,
        outcome,
        amountUsdc,
        walletAddress,
      });

      // Step 2: Deserialize the base64 transaction
      const txBuffer = Buffer.from(response.data.transaction, 'base64');
      const transaction = VersionedTransaction.deserialize(txBuffer);

      logger.info(
        {
          marketAddress,
          outcome,
          amountUsdc,
          expectedShares: response.data.expectedShares,
        },
        'Built trade transaction'
      );

      return {
        transaction,
        expectedShares: response.data.expectedShares,
      };
    } catch (error) {
      logger.error({ marketAddress, outcome, amountUsdc, error }, 'Failed to build transaction');
      throw new Error('Failed to prepare your trade. Please try again.');
    }
  }

  /**
   * Submit a SIGNED transaction to the Solana blockchain.
   *
   * This is called AFTER:
   *   1. User has confirmed the trade (voice: "Yes, confirm")
   *   2. Transaction has been signed by user's wallet (web3 module)
   *
   * Returns the transaction signature (blockchain TX ID).
   */
  async submitTransaction(signedTransaction: VersionedTransaction): Promise<TradeResult> {
    try {
      // Serialize the signed transaction
      const rawTransaction = signedTransaction.serialize();

      // Submit to Solana via RPC
      const signature = await this.connection.sendRawTransaction(rawTransaction, {
        skipPreflight: false,
        preflightCommitment: 'confirmed',
        maxRetries: 3,
      });

      // Wait for blockchain confirmation
      const confirmation = await this.connection.confirmTransaction(
        { signature, ...(await this.connection.getLatestBlockhash()) },
        'confirmed'
      );

      if (confirmation.value.err) {
        throw new Error(`Transaction failed on-chain: ${JSON.stringify(confirmation.value.err)}`);
      }

      logger.info({ signature }, 'Transaction confirmed on Solana');

      return {
        success: true,
        signature,
        explorerUrl: `https://solscan.io/tx/${signature}`,
      };
    } catch (error) {
      logger.error({ error }, 'Transaction submission failed');
      throw new Error('Transaction failed. Please check your wallet balance and try again.');
    }
  }

  /**
   * Verify a transaction was successfully processed.
   * Can be polled after submission for status updates.
   */
  async getTransactionStatus(signature: string): Promise<'confirmed' | 'finalized' | 'failed' | 'pending'> {
    try {
      const status = await this.connection.getSignatureStatus(signature, {
        searchTransactionHistory: true,
      });

      if (!status.value) return 'pending';
      if (status.value.err) return 'failed';
      if (status.value.confirmationStatus === 'finalized') return 'finalized';
      if (status.value.confirmationStatus === 'confirmed') return 'confirmed';
      return 'pending';
    } catch (error) {
      logger.error({ signature, error }, 'Failed to get transaction status');
      return 'pending';
    }
  }

  // ─────────────────────────────────────────────
  // UTILITY
  // ─────────────────────────────────────────────

  /**
   * Validate a Solana wallet address.
   */
  isValidSolanaAddress(address: string): boolean {
    try {
      new PublicKey(address);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Format a market for voice output.
   * Converts raw market data into a clean, readable string.
   */
  formatMarketForVoice(market: Market): string {
    const yesPercent = Math.round(market.yesPrice * 100);
    const noPercent = 100 - yesPercent;
    const deadline = new Date(market.endDate).toLocaleDateString('en-US', {
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    });

    return (
      `${market.question}. ` +
      `Current odds: Yes at ${yesPercent}%, No at ${noPercent}%. ` +
      `This market resolves on ${deadline}.`
    );
  }
}