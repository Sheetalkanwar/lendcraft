/**
 * Development environment configuration for LendCraft Admin.
 * Still targets the shared deployed backend — no local/mock API.
 */
export const environment = {
  production: false,
  appName: 'LendCraft Admin',
  // Empty = same-origin /api → proxied to the deployed API via proxy.conf.json (avoids CORS).
  apiBaseUrl: '',
  apiPrefix: '/api/v1',
  enableDebug: true,
};
