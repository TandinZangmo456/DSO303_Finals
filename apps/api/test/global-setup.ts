import { execSync } from "node:child_process";
import { TEST_DATABASE_URL } from "./test-env.js";

// Brings the test database (borrowbox_test) up to date with the migrations once
// per run, so tests see exactly the schema and SQL constraints that production
// gets. `migrate deploy` only applies pending migrations and never drops data.
// Each test file empties the tables it uses (see resetDb in helpers.ts).
export default function setup() {
  const dbName = new URL(TEST_DATABASE_URL).pathname.slice(1);
  if (!dbName.endsWith("_test")) {
    throw new Error(`Refusing to run tests against "${dbName}": the test database name must end with _test`);
  }
  execSync("npx prisma migrate deploy", {
    stdio: "pipe",
    env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
  });
}
