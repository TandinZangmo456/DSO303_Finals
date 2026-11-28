import "dotenv/config";
import { defineConfig } from "prisma/config";

// With a config file present Prisma no longer auto-loads .env, hence dotenv above.
export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
});
