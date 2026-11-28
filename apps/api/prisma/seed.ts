// Seeds reference data and (optionally) the first admin account. Safe to run repeatedly.
//   SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD / SEED_ADMIN_NAME   (set in apps/api/.env)
// Admins manage categories and pickup locations later through the admin panel.
import "dotenv/config";
import argon2 from "argon2";
import { PrismaClient } from "../generated/prisma/index.js";

const prisma = new PrismaClient();

const categories = [
  { name: "Calculators & Electronics", slug: "electronics" },
  { name: "Books & Stationery", slug: "books-stationery" },
  { name: "Camping & Outdoor", slug: "camping-outdoor" },
  { name: "Cables & Power", slug: "cables-power" },
  { name: "Formal Wear", slug: "formal-wear" },
  { name: "Sports & Fitness", slug: "sports-fitness" },
  { name: "Kitchen & Appliances", slug: "kitchen-appliances" },
  { name: "Tools", slug: "tools" },
  { name: "Other", slug: "other" },
];

const pickupLocations = [
  { name: "Library Entrance", description: "Main doors of the college library" },
  { name: "Main Gate", description: "Security post at the main gate" },
  { name: "Cafeteria", description: "Near the cafeteria counter" },
  { name: "Academic Block Lobby", description: "Ground floor lobby" },
  { name: "Hostel Common Room", description: "Ask the lender which hostel" },
];

async function seedAdmin() {
  const email = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.SEED_ADMIN_PASSWORD;
  if (!email || !password) {
    console.log("SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD not set: skipping admin user");
    return;
  }
  if (password.length < 12) throw new Error("SEED_ADMIN_PASSWORD must be at least 12 characters");

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    // Never overwrite an existing password; just make sure the role is right.
    await prisma.user.update({ where: { email }, data: { role: "ADMIN" } });
    console.log(`Admin ${email} already exists (role ensured)`);
    return;
  }
  await prisma.user.create({
    data: {
      email,
      fullName: process.env.SEED_ADMIN_NAME?.trim() || "BorrowBox Admin",
      passwordHash: await argon2.hash(password, { type: argon2.argon2id }),
      role: "ADMIN",
      emailVerifiedAt: new Date(),
    },
  });
  console.log(`Created admin ${email}`);
}

async function main() {
  for (const [i, c] of categories.entries()) {
    await prisma.category.upsert({ where: { slug: c.slug }, update: {}, create: { ...c, sortOrder: i } });
  }
  for (const [i, p] of pickupLocations.entries()) {
    await prisma.pickupLocation.upsert({ where: { name: p.name }, update: {}, create: { ...p, sortOrder: i } });
  }
  console.log(`Seeded ${categories.length} categories, ${pickupLocations.length} pickup locations`);
  await seedAdmin();
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
