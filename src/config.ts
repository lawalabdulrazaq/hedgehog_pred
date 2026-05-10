import dotenv from 'dotenv';

dotenv.config();

function requireEnv(key: string): string {
  const value = process.env[key];
  if (!value) throw new Error(`Missing required environment variable: ${key}`);
  return value;
}

export const config = {
  server: {
    port: parseInt(process.env.PORT || '3000', 10),
    nodeEnv: process.env.NODE_ENV || 'development',
  },

  solana: {
    /**
     * Solana RPC endpoint.
     *
     * For development: use devnet
     *   https://api.devnet.solana.com
     *
     * For production: use a paid RPC provider (Helius, QuickNode, Triton)
     * DO NOT use public mainnet RPC for production — it is rate-limited
     * and unreliable for financial transactions.
     *
     * Recommended: https://www.helius.dev (has generous free tier)
     */
    rpcUrl: process.env.SOLANA_RPC_URL || 'https://api.devnet.solana.com',

    /**
     * Which cluster: 'devnet' | 'mainnet-beta'
     * This controls which Hedgehog program address is used.
     */
    cluster: (process.env.SOLANA_CLUSTER || 'devnet') as 'devnet' | 'mainnet-beta',

    /**
     * Hedgehog Markets on-chain program IDs.
     * These are the Solana smart contract addresses for the Hedgehog AMM.
     *
     * NOTE: Confirm the latest program IDs from:
     * https://github.com/Hedgehog-Markets or their Discord/docs
     */
    hedgehogProgramId: {
      devnet: process.env.HEDGEHOG_PROGRAM_ID_DEVNET || 'HedgehogProgramDevnetAddressPlaceholder',
      'mainnet-beta': process.env.HEDGEHOG_PROGRAM_ID_MAINNET || 'HedgehogProgramMainnetAddressPlaceholder',
    },
  },

  hedgehog: {
    /**
     * Hedgehog Markets REST API base URL.
     * Used for market data, prices, and search (not for trading).
     */
    apiBaseUrl: process.env.HEDGEHOG_API_BASE_URL || 'https://api.hedgehog.markets',

    /**
     * Optional API key for Hedgehog REST API.
     * May be required for higher rate limits in production.
     */
    apiKey: process.env.HEDGEHOG_API_KEY,

    /**
     * Backend service wallet private key (base58 encoded).
     * This wallet signs transactions on behalf of users.
     *
     * IMPORTANT: Store this securely in production (AWS Secrets Manager, etc.)
     * Generate a new keypair for production: `solana-keygen new --no-passphrase`
     */
    walletPrivateKey: requireEnv('WALLET_PRIVATE_KEY'),

    /**
     * USDC mint address on Solana.
     * Used for trading (Hedgehog uses USDC for all transactions).
     */
    usdcMint: process.env.USDC_MINT || 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // Mainnet USDC
  },

  logging: {
    level: process.env.LOG_LEVEL || 'info',
  },

  security: {
    /** Maximum trade amount in USDC to prevent large accidental trades */
    maxTradeAmountUsdc: parseFloat(process.env.MAX_TRADE_AMOUNT_USDC || '1000'),

    /** Maximum price impact percentage before rejecting a trade */
    maxPriceImpactPercent: parseFloat(process.env.MAX_PRICE_IMPACT_PERCENT || '5.0'),

    /** Session timeout for pending trades (seconds) */
    tradeSessionTimeoutSeconds: parseInt(process.env.TRADE_SESSION_TIMEOUT_SECONDS || '60'),
  },

  // Legacy compatibility (can be removed later)
  SOLANA_RPC_URL: process.env.SOLANA_RPC_URL,
  SOLANA_NETWORK: process.env.SOLANA_CLUSTER || 'devnet',
  SOLANA_WS_URL: process.env.SOLANA_WS_URL,
  LOG_LEVEL: process.env.LOG_LEVEL || 'info',
  NODE_ENV: process.env.NODE_ENV || 'development',
  HEDGEHOG_API_KEY: process.env.HEDGEHOG_API_KEY,
  WALLET_PRIVATE_KEY: requireEnv('WALLET_PRIVATE_KEY'),
};