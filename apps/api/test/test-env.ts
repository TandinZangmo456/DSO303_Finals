// Environment used by the test suite. Tests run against a SEPARATE database
// (borrowbox_test) so they never touch your development data.
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  "postgresql://borrowbox:borrowbox_local_only@localhost:5432/borrowbox_test?schema=public";

export const testEnvVars: NodeJS.ProcessEnv = {
  NODE_ENV: "test",
  LOG_LEVEL: "silent",
  DATABASE_URL: TEST_DATABASE_URL,
  WEB_APP_URL: "http://localhost:5173",
  ALLOWED_EMAIL_DOMAIN: "college.edu",
  APP_TIMEZONE: "UTC",
  JWT_ACCESS_SECRET: "test-secret-test-secret-test-secret-123456",
  EMAIL_DRIVER: "console",
  COOKIE_SECURE: "false",
  AUTH_RATE_LIMIT_MAX: "1000",
  API_RATE_LIMIT_PER_MINUTE: "10000",
};
