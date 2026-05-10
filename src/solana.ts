/**
 * src/utils/solana.ts
 *
 * Creates and exports a singleton Solana Connection and the service wallet Keypair.
 * Import these wherever you need RPC access — they are created once at startup.
 */

import {
  Connection,
  Keypair,
  PublicKey,
  clusterApiUrl,
  Cluster,
} from "@solana/web3.js";
import bs58 from "bs58";
import { config } from "./config";
import { logger } from "./utils/logger";

// ─── Connection ───────────────────────────────────────────────────────────────

/**
 * Determines the RPC endpoint from config.
 * Falls back to Solana's public endpoints if no custom URL is supplied.
 */
function buildRpcUrl(): string {
  if (config.SOLANA_RPC_URL) return config.SOLANA_RPC_URL;
  return clusterApiUrl(config.SOLANA_NETWORK as Cluster);
}

/**
 * The shared Solana RPC connection.
 * Used for all read (getAccountInfo, getProgramAccounts) and write (sendTransaction) calls.
 */
export const connection = new Connection(buildRpcUrl(), {
  commitment: "confirmed",
  wsEndpoint: config.SOLANA_WS_URL,
});

logger.info(
  { network: config.SOLANA_NETWORK, rpc: buildRpcUrl() },
  "Solana connection initialised"
);

// ─── Wallet ───────────────────────────────────────────────────────────────────

/**
 * Decodes the base58 private key from env and returns a Keypair.
 * This is the backend service wallet used to sign transactions on behalf of the app.
 *
 * IMPORTANT: In production, store WALLET_PRIVATE_KEY in a secrets manager
 * (AWS Secrets Manager, GCP Secret Manager, etc.) — not in a plain .env file.
 */
function loadServiceWallet(): Keypair {
  try {
    const secretKey = bs58.decode(config.WALLET_PRIVATE_KEY);
    return Keypair.fromSecretKey(secretKey);
  } catch (err) {
    logger.error(
      "Failed to decode WALLET_PRIVATE_KEY. Make sure it is a valid base58-encoded secret key."
    );
    process.exit(1);
  }
}

export const serviceWallet = loadServiceWallet();

logger.info(
  { publicKey: serviceWallet.publicKey.toBase58() },
  "Service wallet loaded"
);

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Safely converts a string to a PublicKey.
 * Returns null if the string is not a valid Solana address.
 */
export function tryParsePublicKey(address: string): PublicKey | null {
  try {
    return new PublicKey(address);
  } catch {
    return null;
  }
}

/**
 * Returns the current SOL balance of an address in lamports.
 */
export async function getLamportBalance(address: PublicKey): Promise<number> {
  return connection.getBalance(address, "confirmed");
}

/**
 * Converts lamports to SOL (1 SOL = 1,000,000,000 lamports).
 */
export function lamportsToSol(lamports: number): number {
  return lamports / 1_000_000_000;
}

/**
 * Converts a raw token amount (with decimals) to a human-readable number.
 * For USDC the decimals are 6, so 1_000_000 raw = 1.00 USDC.
 */
export function rawToUi(amount: number, decimals: number): number {
  return amount / Math.pow(10, decimals);
}

/**
 * Converts a human-readable UI amount to the raw integer used on-chain.
 */
export function uiToRaw(amount: number, decimals: number): number {
  return Math.floor(amount * Math.pow(10, decimals));
}