/**
 * Development environment configuration for LendCraft.
 * Used by the development build via fileReplacements in angular.json.
 */
export const environment = {
  production: false,
  appName: 'LendCraft Dev',
  // Empty = same-origin /api → proxied to deployed API (avoids CORS).
  apiBaseUrl: '',
  enableDebug: true,
};
