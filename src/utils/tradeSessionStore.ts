import { TradeQuote } from '../types';

/**
 * TradeSessionStore
 *
 * Stores pending trade quotes in memory for the double-confirmation flow.
 * This prevents users from accidentally executing trades without explicit confirmation.
 *
 * How it works:
 * 1. User requests a trade quote → stored in session with 60-second expiry
 * 2. User confirms → trade executes and session is cleared
 * 3. Session expires → quote is automatically removed
 *
 * In production, this should use Redis or a database instead of in-memory storage.
 */
export class TradeSessionStore {
  private sessions: Map<string, PendingTrade> = new Map();

  constructor() {
    // Clean up expired sessions every 30 seconds
    setInterval(() => this.cleanupExpired(), 30_000);
  }

  /**
   * Store a pending trade quote in the session.
   */
  async storePendingTrade(sessionId: string, trade: Omit<PendingTrade, 'expiresAt'> & { expiresAt: number }): Promise<void> {
    this.sessions.set(sessionId, trade);
  }

  /**
   * Retrieve a pending trade from the session.
   * Returns null if not found or expired.
   */
  async getPendingTrade(sessionId: string): Promise<PendingTrade | null> {
    const trade = this.sessions.get(sessionId);
    if (!trade) return null;

    // Check if expired
    if (Date.now() > trade.expiresAt) {
      this.sessions.delete(sessionId);
      return null;
    }

    return trade;
  }

  /**
   * Clear a pending trade from the session.
   */
  async clearPendingTrade(sessionId: string): Promise<void> {
    this.sessions.delete(sessionId);
  }

  /**
   * Remove all expired trades from memory.
   */
  private cleanupExpired(): void {
    const now = Date.now();
    for (const [sessionId, trade] of this.sessions.entries()) {
      if (now > trade.expiresAt) {
        this.sessions.delete(sessionId);
      }
    }
  }

  /**
   * Get the number of active sessions (for monitoring).
   */
  getActiveSessionCount(): number {
    return this.sessions.size;
  }
}

interface PendingTrade {
  quote: TradeQuote;
  walletAddress: string;
  expiresAt: number;
}