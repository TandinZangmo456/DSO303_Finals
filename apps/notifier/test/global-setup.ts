import { execSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BUS_TEST_DB, NOTIFY_TEST_DB } from "./env.js";

// Apply migrations (non-destructive) to both test databases.
export default function setup() {
  for (const url of [NOTIFY_TEST_DB, BUS_TEST_DB]) {
    const name = new URL(url).pathname.slice(1);
    if (!name.endsWith("_test")) throw new Error(`Refusing to use "${name}" for tests (name must end with _test)`);
  }
  const here = path.dirname(fileURLToPath(import.meta.url));
  execSync("npx prisma migrate deploy", { cwd: path.join(here, ".."), stdio: "pipe", env: { ...process.env, NOTIFY_DATABASE_URL: NOTIFY_TEST_DB } });
  execSync("npx prisma migrate deploy", { cwd: path.join(here, "../../api"), stdio: "pipe", env: { ...process.env, DATABASE_URL: BUS_TEST_DB } });
}
