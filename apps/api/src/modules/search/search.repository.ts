import type { Prisma, PrismaClient } from "../../core/db.js";
import { DATE_HOLDING_STATUSES } from "../loans/loan-states.js";
import type { ItemCondition } from "../items/items.types.js";

export interface SearchCriteria {
  terms: string[];
  categoryId?: string;
  pickupLocationId?: string;
  conditions?: ItemCondition[];
  range?: { from: Date; to: Date; days: number };
  sort: "newest" | "oldest" | "title";
  skip: number;
  take: number;
}

/**
 * The search module is a READ MODEL: it has no tables of its own and is the
 * one deliberate exception to "modules don't touch each other's tables". It
 * runs read-only queries across items, users and loans, because answering
 * "which ACTIVE items, of ACTIVE owners, have no overlapping booking" in a
 * single indexed query is far better than stitching together results from
 * three services. It never writes, and it returns only ids: the items module
 * still decides how an item is presented.
 */
export class SearchRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findItemIds(c: SearchCriteria): Promise<{ ids: string[]; total: number }> {
    const where: Prisma.ItemWhereInput = {
      status: "ACTIVE",
      owner: { status: "ACTIVE" },
      ...(c.categoryId && { categoryId: c.categoryId }),
      ...(c.pickupLocationId && { pickupLocationId: c.pickupLocationId }),
      ...(c.conditions && { condition: { in: c.conditions } }),
      // Every keyword must appear in the title or the description.
      // `contains` + insensitive = parameterised ILIKE, served by the trigram indexes.
      AND: c.terms.map((term) => ({
        OR: [
          { title: { contains: term, mode: "insensitive" as const } },
          { description: { contains: term, mode: "insensitive" as const } },
        ],
      })),
      ...(c.range && {
        maxLoanDays: { gte: c.range.days },
        // Two inclusive ranges overlap when start1 <= end2 AND end1 >= start2.
        loans: {
          none: {
            status: { in: [...DATE_HOLDING_STATUSES] },
            startDate: { lte: c.range.to },
            endDate: { gte: c.range.from },
          },
        },
      }),
    };

    const orderBy: Prisma.ItemOrderByWithRelationInput[] =
      c.sort === "title"
        ? [{ title: "asc" }, { id: "asc" }]
        : [{ createdAt: c.sort === "oldest" ? "asc" : "desc" }, { id: "asc" }];

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.item.findMany({ where, orderBy, skip: c.skip, take: c.take, select: { id: true } }),
      this.prisma.item.count({ where }),
    ]);
    return { ids: rows.map((r) => r.id), total };
  }
}
