import { defineConfig } from 'vitest/config';

// Placeholder settings let modules create their Supabase client on import.
// They also take priority over server/.env, so tests can't reach a real database.
export default defineConfig({
  test: {
    env: {
      SUPABASE_URL: 'http://127.0.0.1:9',
      SUPABASE_ANON_KEY: 'test-anon-key',
      SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
    },
  },
});
