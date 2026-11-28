export const NOTIFY_TEST_DB =
  process.env.TEST_NOTIFY_DATABASE_URL ??
  "postgresql://borrowbox:borrowbox_local_only@localhost:5432/borrowbox_notify_test?schema=public";
/** The API's test database hosts the outbox table (the local event bus). */
export const BUS_TEST_DB =
  process.env.TEST_DATABASE_URL ?? "postgresql://borrowbox:borrowbox_local_only@localhost:5432/borrowbox_test?schema=public";
