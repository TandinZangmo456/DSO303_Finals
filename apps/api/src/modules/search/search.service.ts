import { badRequest } from "../../core/errors.js";
import { daysInclusive, parseDateOnly, todayInTimezone } from "../../core/dates.js";
import type { ItemsService, ItemSummaryDto } from "../items/items.types.js";
import type { SearchRepository } from "./search.repository.js";
import type { SearchQuery } from "./search.schemas.js";

export interface SearchResult {
  items: ItemSummaryDto[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

const MAX_TERMS = 8;
const MAX_RANGE_DAYS = 60;

export class SearchService {
  constructor(
    private readonly repo: SearchRepository,
    private readonly items: ItemsService,
    private readonly timeZone: string,
  ) {}

  async searchItems(q: SearchQuery): Promise<SearchResult> {
    const terms = (q.q ?? "")
      .split(/\s+/)
      .map((t) => t.trim())
      .filter((t) => t.length > 0)
      .slice(0, MAX_TERMS);

    let range: { from: Date; to: Date; days: number } | undefined;
    if (q.availableFrom && q.availableTo) {
      const from = parseDateOnly(q.availableFrom);
      const to = parseDateOnly(q.availableTo);
      if (from < todayInTimezone(this.timeZone)) throw badRequest("availableFrom cannot be in the past");
      const days = daysInclusive(from, to);
      if (days > MAX_RANGE_DAYS) throw badRequest(`Date range can be at most ${MAX_RANGE_DAYS} days`);
      range = { from, to, days };
    }

    const { ids, total } = await this.repo.findItemIds({
      terms,
      categoryId: q.categoryId,
      pickupLocationId: q.pickupLocationId,
      conditions: q.condition,
      range,
      sort: q.sort,
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
    });

    // Presentation belongs to the items module; keep the search ordering.
    const summaries = await this.items.getSummaries(ids);
    const items = ids.map((id) => summaries.get(id)).filter((x): x is ItemSummaryDto => x !== undefined);

    return { items, page: q.page, pageSize: q.pageSize, total, totalPages: Math.ceil(total / q.pageSize) };
  }
}
