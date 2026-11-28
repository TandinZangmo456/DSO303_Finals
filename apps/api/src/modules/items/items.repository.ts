import type { Prisma, PrismaClient } from "../../core/db.js";
import type { ItemInput, ItemStatus } from "./items.types.js";

// Data access for items + item_photos. Only the items module imports this.

export const itemDetailInclude = {
  category: { select: { id: true, name: true, slug: true } },
  pickupLocation: { select: { id: true, name: true, description: true } },
  owner: { select: { id: true, fullName: true, status: true } },
  photos: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
} satisfies Prisma.ItemInclude;

export const itemSummaryInclude = {
  category: { select: { id: true, name: true, slug: true } },
  pickupLocation: { select: { id: true, name: true, description: true } },
  owner: { select: { id: true, fullName: true, status: true } },
  photos: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }], take: 1 },
} satisfies Prisma.ItemInclude;

export type ItemDetailRow = Prisma.ItemGetPayload<{ include: typeof itemDetailInclude }>;
export type ItemSummaryRow = Prisma.ItemGetPayload<{ include: typeof itemSummaryInclude }>;

export class ItemsRepository {
  constructor(private readonly prisma: PrismaClient) {}

  create(ownerId: string, input: ItemInput): Promise<ItemDetailRow> {
    return this.prisma.item.create({ data: { ...input, ownerId }, include: itemDetailInclude });
  }

  findDetail(id: string): Promise<ItemDetailRow | null> {
    return this.prisma.item.findUnique({ where: { id }, include: itemDetailInclude });
  }

  findOwnership(id: string) {
    return this.prisma.item.findUnique({ where: { id }, select: { id: true, ownerId: true, status: true } });
  }

  findBookable(id: string) {
    return this.prisma.item.findUnique({
      where: { id },
      select: {
        id: true,
        ownerId: true,
        title: true,
        status: true,
        maxLoanDays: true,
        pickupLocation: { select: { name: true } },
      },
    });
  }

  listByOwner(ownerId: string): Promise<ItemSummaryRow[]> {
    return this.prisma.item.findMany({
      where: { ownerId, status: { not: "REMOVED" } },
      include: itemSummaryInclude,
      orderBy: { createdAt: "desc" },
    });
  }

  findSummaries(ids: string[]): Promise<ItemSummaryRow[]> {
    return this.prisma.item.findMany({ where: { id: { in: ids } }, include: itemSummaryInclude });
  }

  update(id: string, data: Prisma.ItemUncheckedUpdateInput): Promise<ItemDetailRow> {
    return this.prisma.item.update({ where: { id }, data, include: itemDetailInclude });
  }

  async setStatus(id: string, status: ItemStatus, extra: { removedAt?: Date; removalReason?: string } = {}) {
    await this.prisma.item.update({ where: { id }, data: { status, ...extra } });
  }

  async adminList(f: { q?: string; status?: ItemStatus; page: number; pageSize: number }) {
    const where: Prisma.ItemWhereInput = {
      ...(f.status && { status: f.status }),
      ...(f.q && {
        OR: [
          { title: { contains: f.q, mode: "insensitive" } },
          { owner: { fullName: { contains: f.q, mode: "insensitive" } } },
          { owner: { email: { contains: f.q, mode: "insensitive" } } },
        ],
      }),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.item.findMany({
        where,
        include: itemSummaryInclude,
        orderBy: { createdAt: "desc" },
        skip: (f.page - 1) * f.pageSize,
        take: f.pageSize,
      }),
      this.prisma.item.count({ where }),
    ]);
    return { rows, total };
  }

  async stats() {
    const since = new Date(Date.now() - 30 * 86_400_000);
    const [groups, createdLast30Days] = await Promise.all([
      this.prisma.item.groupBy({ by: ["status"], _count: { _all: true } }),
      this.prisma.item.count({ where: { createdAt: { gte: since } } }),
    ]);
    const n = (s: ItemStatus) => groups.find((g) => g.status === s)?._count._all ?? 0;
    return { active: n("ACTIVE"), paused: n("PAUSED"), removed: n("REMOVED"), createdLast30Days };
  }

  // ── photos ──

  countPhotos(itemId: string): Promise<number> {
    return this.prisma.itemPhoto.count({ where: { itemId } });
  }

  /**
   * Inserts photos while holding a row lock on the item, so two parallel
   * uploads can't both pass the "max N photos" check. Returns null if the
   * limit would be exceeded.
   */
  async addPhotosWithLimit(
    itemId: string,
    photos: { storageKey: string; contentType: string; sizeBytes: number }[],
    maxPhotos: number,
  ) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM items WHERE id = ${itemId}::uuid FOR UPDATE`;
      const existing = await tx.itemPhoto.findMany({ where: { itemId }, select: { sortOrder: true } });
      if (existing.length + photos.length > maxPhotos) return null;
      let next = existing.reduce((max, p) => Math.max(max, p.sortOrder), -1) + 1;
      const created = [];
      for (const p of photos) {
        created.push(await tx.itemPhoto.create({ data: { ...p, itemId, sortOrder: next++ } }));
      }
      return created;
    });
  }

  findPhoto(itemId: string, photoId: string) {
    return this.prisma.itemPhoto.findFirst({ where: { id: photoId, itemId } });
  }

  async deletePhoto(photoId: string) {
    await this.prisma.itemPhoto.delete({ where: { id: photoId } });
  }

  listPhotos(itemId: string) {
    return this.prisma.itemPhoto.findMany({ where: { itemId }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] });
  }

  async setPhotoOrder(photoIds: string[]) {
    await this.prisma.$transaction(
      photoIds.map((id, index) => this.prisma.itemPhoto.update({ where: { id }, data: { sortOrder: index } })),
    );
  }
}
