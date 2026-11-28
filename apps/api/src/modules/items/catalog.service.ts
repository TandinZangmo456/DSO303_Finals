import { conflict, notFound } from "../../core/errors.js";
import { isUniqueViolation, Prisma, type PrismaClient } from "../../core/db.js";
import type { CatalogEntryInput, CatalogService } from "./items.types.js";

// Categories and pickup locations are small reference tables owned by the
// items module. Reads are simple enough that the repository and service are
// combined here.
export class DefaultCatalogService implements CatalogService {
  constructor(private readonly prisma: PrismaClient) {}

  listCategories(opts: { includeInactive?: boolean } = {}) {
    return this.prisma.category.findMany({
      where: opts.includeInactive ? {} : { isActive: true },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: { id: true, name: true, slug: true, isActive: true },
    });
  }

  listPickupLocations(opts: { includeInactive?: boolean } = {}) {
    return this.prisma.pickupLocation.findMany({
      where: opts.includeInactive ? {} : { isActive: true },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: { id: true, name: true, description: true, isActive: true },
    });
  }

  // ── admin management (no hard deletes: items reference these rows; deactivate instead) ──

  createCategory(input: CatalogEntryInput & { slug: string }) {
    return this.guard(() =>
      this.prisma.category.create({ data: input, select: { id: true, name: true, slug: true, isActive: true } }),
    );
  }

  updateCategory(id: string, input: Partial<CatalogEntryInput & { slug: string }>) {
    return this.guard(() =>
      this.prisma.category.update({ where: { id }, data: input, select: { id: true, name: true, slug: true, isActive: true } }),
    );
  }

  createPickupLocation(input: CatalogEntryInput) {
    return this.guard(() =>
      this.prisma.pickupLocation.create({ data: input, select: { id: true, name: true, description: true, isActive: true } }),
    );
  }

  updatePickupLocation(id: string, input: Partial<CatalogEntryInput>) {
    return this.guard(() =>
      this.prisma.pickupLocation.update({
        where: { id },
        data: input,
        select: { id: true, name: true, description: true, isActive: true },
      }),
    );
  }

  private async guard<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (isUniqueViolation(err)) throw conflict("An entry with that name or slug already exists", "DUPLICATE_NAME");
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025") throw notFound("Entry");
      throw err;
    }
  }

  async isActiveCategory(id: string) {
    return (await this.prisma.category.count({ where: { id, isActive: true } })) === 1;
  }

  async isActivePickupLocation(id: string) {
    return (await this.prisma.pickupLocation.count({ where: { id, isActive: true } })) === 1;
  }
}
