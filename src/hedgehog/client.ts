import axios from "axios";
import { config } from "../config";

export const hedgehogClient = axios.create({
  baseURL: config.hedgehog.apiBaseUrl,
  headers: {
    Authorization: `Bearer ${config.hedgehog.apiKey}`,
  },
});