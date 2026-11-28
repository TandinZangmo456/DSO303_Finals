// Predeploy step (see .platform/hooks/predeploy/01_database.sh).
// Builds DATABASE_URL from Secrets Manager exactly like the app does, then
// runs migrations and the idempotent seed. The secret is passed to child
// processes via the environment only; it is never printed.
import { execFileSync } from "node:child_process";
import { loadAwsSecrets } from "./dist/core/aws/secrets.js";

const loaded = await loadAwsSecrets(process.env);
console.log(`[predeploy] secrets loaded: ${loaded.join(", ") || "none"}`);

const run = (cmd, args) => execFileSync(cmd, args, { stdio: "inherit", env: process.env });

run("node", ["node_modules/prisma/build/index.js", "migrate", "deploy", "--schema", "prisma/schema.prisma"]);
run("node", ["prisma/seed.js"]);
console.log("[predeploy] database ready");
