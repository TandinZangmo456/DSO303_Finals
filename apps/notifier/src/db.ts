import { Prisma, PrismaClient } from "../generated/prisma/index.js";

export function createPrisma(url: string): PrismaClient {
  return new PrismaClient({ datasourceUrl: url });
}

export { Prisma, PrismaClient };
