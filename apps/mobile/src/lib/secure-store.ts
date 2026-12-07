import * as SecureStore from "expo-secure-store";

import {
  ACCESS_TOKEN_KEY,
  REFRESH_TOKEN_KEY,
  type TokenPair,
  type TokenStorage,
} from "./session";

/**
 * SecureStore adapter. Tokens are written to two independent entries so no
 * single value approaches the platform's size limit.
 */
export const secureStoreTokenStorage: TokenStorage = {
  getAccessToken() {
    return SecureStore.getItemAsync(ACCESS_TOKEN_KEY);
  },

  getRefreshToken() {
    return SecureStore.getItemAsync(REFRESH_TOKEN_KEY);
  },

  async setTokens(tokens: TokenPair) {
    await SecureStore.setItemAsync(ACCESS_TOKEN_KEY, tokens.accessToken);
    if (tokens.refreshToken) {
      await SecureStore.setItemAsync(REFRESH_TOKEN_KEY, tokens.refreshToken);
    }
  },

  async clear() {
    await Promise.all([
      SecureStore.deleteItemAsync(ACCESS_TOKEN_KEY),
      SecureStore.deleteItemAsync(REFRESH_TOKEN_KEY),
    ]);
  },
};
