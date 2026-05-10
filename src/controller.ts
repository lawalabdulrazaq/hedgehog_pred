import { Request, Response } from 'express';
import { MarketService } from './hedgehog/service';
import { TradeSessionStore } from './utils/tradeSessionStore';
import { logger } from './utils/logger';
import { config } from './config';
import { Outcome, TradeQuote } from './types';

/**
 * TradeController
 *
 * Orchestrates the full voice-guided trade flow:
 *
 *  Step 1: GET /markets          → User asks "what markets are available?"
 *  Step 2: POST /trade/quote     → User says "I want to buy YES on [market] for 10 USDC"
 *  Step 3: POST /trade/confirm   → User says "yes, confirm" (double confirmation)
 *  Step 4: POST /trade/execute   → Backend signs + submits to blockchain
 *
 * The double confirmation is MANDATORY for all financial transactions.
 * This protects visually impaired users from accidental trades.
 */
export class TradeController {
  private readonly marketService: MarketService;
  private readonly sessionStore: TradeSessionStore;

  constructor() {
    this.marketService = new MarketService();
    this.sessionStore = new TradeSessionStore();
  }

  // ─────────────────────────────────────────────
  // GET /markets
  // ─────────────────────────────────────────────

  listMarkets = async (req: Request, res: Response): Promise<void> => {
    try {
      const page = parseInt(req.query.page as string || '1', 10);
      const limit = parseInt(req.query.limit as string || '5', 10);

      const data = await this.marketService.listMarkets(page, limit);

      // Format markets for voice output
      const voiceSummaries = data.markets.map((m: any) => ({
        address: m.address,
        question: m.question,
        voiceText: this.marketService.formatMarketForVoice(m),
        yesPercent: Math.round(m.yesPrice * 100),
        noPercent: Math.round(m.noPrice * 100),
        volume: m.totalVolume,
        endsAt: m.endDate,
      }));

      res.json({
        success: true,
        total: data.total,
        markets: voiceSummaries,
        // This text can be fed directly to TTS
        voiceIntro: `I found ${data.total} active markets. Here are the top ${voiceSummaries.length}.`,
      });
    } catch (error: any) {
      res.status(500).json({ success: false, error: error.message });
    }
  };

  // GET /markets/:address
  getMarket = async (req: Request, res: Response): Promise<void> => {
    try {
      const { address } = req.params;
      const marketAddress = Array.isArray(address) ? address[0] : address;
      const market = await this.marketService.getMarket(marketAddress);
      const price = await this.marketService.getMarketPrice(marketAddress);

      res.json({
        success: true,
        market,
        price,
        voiceText: this.marketService.formatMarketForVoice(market),
      });
    } catch (error: any) {
      res.status(404).json({ success: false, error: error.message });
    }
  };

  // POST /markets/search

  searchMarkets = async (req: Request, res: Response): Promise<void> => {
    try {
      const { query } = req.body;
      if (!query) {
        res.status(400).json({ success: false, error: 'Search query is required.' });
        return;
      }

      const markets = await this.marketService.searchMarkets(query);

      res.json({
        success: true,
        count: markets.length,
        markets: markets.map((m) => ({
          address: m.address,
          question: m.question,
          voiceText: this.marketService.formatMarketForVoice(m),
        })),
        voiceText:
          markets.length > 0
            ? `I found ${markets.length} markets matching "${query}".`
            : `No markets found for "${query}". Try a different search term.`,
      });
    } catch (error: any) {
      res.status(500).json({ success: false, error: error.message });
    }
  };

  // POST /trade/quote  (Step 1 of trade flow)

  /**
   * Get a trade quote and store it in session for confirmation.
   *
   * Request body:
   * {
   *   sessionId: string,        // voice session ID
   *   marketAddress: string,    // Solana public key of the market
   *   outcome: 'YES' | 'NO',
   *   amountUsdc: number,       // how much to spend
   *   walletAddress: string     // user's Solana wallet
   * }
   */
  getTradeQuote = async (req: Request, res: Response): Promise<void> => {
    try {
      const { sessionId, marketAddress: rawMarketAddress, outcome, amountUsdc, walletAddress: rawWalletAddress } = req.body;
      const marketAddress = Array.isArray(rawMarketAddress) ? rawMarketAddress[0] : rawMarketAddress;
      const walletAddress = Array.isArray(rawWalletAddress) ? rawWalletAddress[0] : rawWalletAddress;

      // Validate inputs
      if (!sessionId || !marketAddress || !outcome || !amountUsdc || !walletAddress) {
        res.status(400).json({ success: false, error: 'Missing required fields.' });
        return;
      }

      if (!['YES', 'NO'].includes(outcome)) {
        res.status(400).json({ success: false, error: 'Outcome must be YES or NO.' });
        return;
      }

      if (amountUsdc <= 0 || amountUsdc > config.security.maxTradeAmountUsdc) {
        res.status(400).json({
          success: false,
          error: `Amount must be between 0 and ${config.security.maxTradeAmountUsdc} USDC.`,
        });
        return;
      }

      if (!this.marketService.isValidSolanaAddress(walletAddress)) {
        res.status(400).json({ success: false, error: 'Invalid Solana wallet address.' });
        return;
      }

      // Get quote from Hedgehog
      const quote = await this.marketService.getTradeQuote(marketAddress, outcome as Outcome, amountUsdc);

      // Safety check: reject high slippage trades
      if (quote.priceImpact > config.security.maxPriceImpactPercent) {
        res.status(400).json({
          success: false,
          error: `Price impact is too high (${quote.priceImpact.toFixed(1)}%). Try a smaller amount.`,
          priceImpact: quote.priceImpact,
        });
        return;
      }

      // Store pending trade in session (expires in 60 seconds)
      await this.sessionStore.storePendingTrade(sessionId, {
        quote,
        walletAddress,
        expiresAt: Date.now() + 60_000,
      });

      // Build voice confirmation text
      const confirmationScript = this.buildConfirmationScript(quote);

      res.json({
        success: true,
        quote,
        // Feed this directly to TTS — user must say "confirm" or "cancel"
        voiceConfirmation: confirmationScript,
        // Track the session for the next step
        sessionId,
        expiresInSeconds: 60,
      });
    } catch (error: any) {
      logger.error({ error }, 'Trade quote error');
      res.status(500).json({ success: false, error: error.message });
    }
  };

  // POST /trade/execute  (Step 2 — after confirmation)
  /**
   * Execute a confirmed trade.
   *
   * This is called ONLY after the user has verbally confirmed.
   * The LLM layer is responsible for capturing the confirmation
   * and calling this endpoint.
   */
  executeTrade = async (req: Request, res: Response): Promise<void> => {
    try {
      const { sessionId, confirmed } = req.body;

      if (!confirmed) {
        res.status(400).json({ success: false, error: 'Trade was not confirmed.' });
        return;
      }

      // Retrieve the pending trade from session
      const pending = await this.sessionStore.getPendingTrade(sessionId);
      if (!pending) {
        res.status(400).json({
          success: false,
          error: 'No pending trade found. The quote may have expired. Please try again.',
        });
        return;
      }

      const { quote, walletAddress } = pending;

      // Step 1: Build the unsigned Solana transaction
      const { transaction, expectedShares } = await this.marketService.buildTradeTransaction(
        quote.marketAddress,
        quote.outcome,
        quote.amountUsdc,
        walletAddress
      );

      // ⚠️  IMPORTANT: At this point, the transaction needs to be SIGNED.
      //
      // In a real deployment, signing happens in the web3/blockchain module.
      // The unsigned transaction is sent to the mobile app, the user's wallet
      // signs it, and the signed transaction is returned here.
      //
      // For server-side wallets (custodial), the signing happens here with
      // the user's stored keypair.
      //
      // See: src/modules/web3/walletSigner.ts (to be implemented)
      //
      // For now, we return the unsigned transaction for the web3 module to sign:

      logger.info(
        {
          sessionId,
          marketAddress: quote.marketAddress,
          outcome: quote.outcome,
          amountUsdc: quote.amountUsdc,
          walletAddress,
        },
        'Trade transaction built, awaiting signing'
      );

      // Clear the pending trade from session
      await this.sessionStore.clearPendingTrade(sessionId);

      res.json({
        success: true,
        status: 'awaiting_signature',
        unsignedTransaction: Buffer.from(transaction.serialize()).toString('base64'),
        expectedShares,
        quote,
        voiceText: `Your trade has been prepared. You are buying ${expectedShares.toFixed(2)} ${quote.outcome} shares. Please approve the transaction in your wallet.`,
      });
    } catch (error: any) {
      logger.error({ error }, 'Trade execution error');
      res.status(500).json({ success: false, error: error.message });
    }
  };

  // ─────────────────────────────────────────────
  // POST /trade/submit  (Step 3 — after wallet signing)
  // ─────────────────────────────────────────────

  /**
   * Submit a signed transaction to the Solana blockchain.
   * Called after the web3 module has signed the transaction.
   */
  submitSignedTransaction = async (req: Request, res: Response): Promise<void> => {
    try {
      const { signedTransactionBase64 } = req.body;

      if (!signedTransactionBase64) {
        res.status(400).json({ success: false, error: 'Signed transaction is required.' });
        return;
      }

      const { VersionedTransaction } = await import('@solana/web3.js');
      const txBuffer = Buffer.from(signedTransactionBase64, 'base64');
      const signedTx = VersionedTransaction.deserialize(txBuffer);

      const result = await this.marketService.submitTransaction(signedTx);

      res.json({
        ...result,
        voiceText: result.success
          ? `Your trade was successful! Transaction confirmed on Solana. You can view it at ${result.explorerUrl}`
          : `Your trade failed. Please try again.`,
      });
    } catch (error: any) {
      logger.error({ error }, 'Transaction submission error');
      res.status(500).json({ success: false, error: error.message });
    }
  };

  // ─────────────────────────────────────────────
  // GET /users/:walletAddress/positions
  // ─────────────────────────────────────────────

  getUserPositions = async (req: Request, res: Response): Promise<void> => {
    try {
      const rawWalletAddress = req.params.walletAddress;
      const walletAddress = Array.isArray(rawWalletAddress) ? rawWalletAddress[0] : rawWalletAddress;

      if (!this.marketService.isValidSolanaAddress(walletAddress)) {
        res.status(400).json({ success: false, error: 'Invalid wallet address.' });
        return;
      }

      const positions = await this.marketService.getUserPositions(walletAddress);

      const totalValue = positions.reduce((sum, p) => sum + p.currentValue, 0);
      const totalPnl = positions.reduce((sum, p) => sum + p.pnl, 0);

      res.json({
        success: true,
        positions,
        summary: {
          totalPositions: positions.length,
          totalValue: totalValue.toFixed(2),
          totalPnl: totalPnl.toFixed(2),
        },
        voiceText:
          positions.length === 0
            ? 'You have no open positions.'
            : `You have ${positions.length} open position${positions.length > 1 ? 's' : ''} with a total value of $${totalValue.toFixed(2)} USDC. Your overall profit and loss is ${totalPnl >= 0 ? 'positive' : 'negative'} $${Math.abs(totalPnl).toFixed(2)}.`,
      });
    } catch (error: any) {
      res.status(500).json({ success: false, error: error.message });
    }
  };

  // ─────────────────────────────────────────────
  // Private Helpers
  // ─────────────────────────────────────────────

  /**
   * Build the voice confirmation script read to the user before trade execution.
   * This is the "double confirmation" — user must explicitly say "confirm" or "yes".
   */
  private buildConfirmationScript(quote: TradeQuote): string {
    return (
      `Please confirm your trade. ` +
      `You are buying ${quote.outcome} shares on market ${quote.marketAddress.slice(0, 8)}. ` +
      `You will spend ${quote.amountUsdc} USDC and receive approximately ${quote.estimatedShares.toFixed(2)} shares. ` +
      `The current price per share is ${(quote.effectivePrice * 100).toFixed(0)} cents. ` +
      `Price impact is ${quote.priceImpact.toFixed(1)}%. ` +
      `Estimated Solana network fee is ${quote.estimatedFee.toFixed(5)} SOL. ` +
      `Say "confirm" to proceed, or "cancel" to abort.`
    );
  }
}