/**
 * Production environment configuration for LendCraft Admin.
 * Points at the existing shared backend — never a separate/new API.
 */
export const environment = {
  production: true,
  appName: 'LendCraft Admin',
  apiBaseUrl: 'https://lendcraft-api.vercel.app',
  apiPrefix: '/api/v1',
  enableDebug: false,
};
