import express from 'express';
import cors from 'cors';
import { config } from './config';
import { logger } from './utils/logger';
import { TradeController } from './controller';

/**
 * Main Express server for the Prediction Market API
 *
 * This server provides REST endpoints for:
 * - Market discovery and search
 * - Real-time pricing and order books
 * - Trade execution with voice-guided confirmation
 * - Portfolio management
 *
 * All endpoints are designed for voice-first interaction.
 */

const app = express();

// Middleware
app.use(cors());
app.use(express.json({ limit: '10mb' })); // For large transaction payloads

// Health check
app.get('/health', (req, res) => {
  res.json({
    status: 'healthy',
    timestamp: new Date().toISOString(),
    version: '1.0.0',
    network: config.solana.cluster,
  });
});

// Initialize controller
const tradeController = new TradeController();

// Routes
app.get('/markets', tradeController.listMarkets);
app.get('/markets/:address', tradeController.getMarket);
app.post('/markets/search', tradeController.searchMarkets);

app.post('/trade/quote', tradeController.getTradeQuote);
app.post('/trade/execute', tradeController.executeTrade);
app.post('/trade/submit', tradeController.submitSignedTransaction);

app.get('/users/:walletAddress/positions', tradeController.getUserPositions);

// Start server
const port = config.server.port;
app.listen(port, () => {
  logger.info(
    {
      port,
      network: config.solana.cluster,
      rpcUrl: config.solana.rpcUrl,
    },
    `Prediction Market API server running on port ${port}`
  );
});

// Graceful shutdown
process.on('SIGTERM', () => {
  logger.info('SIGTERM received, shutting down gracefully');
  process.exit(0);
});

process.on('SIGINT', () => {
  logger.info('SIGINT received, shutting down gracefully');
  process.exit(0);
});