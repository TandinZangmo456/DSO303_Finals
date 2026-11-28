import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { api, qs } from "../api/client";
import { useCategories, usePickupLocations } from "../api/hooks";
import type { ItemCondition, ItemSummary, Paged } from "../api/types";
import { ItemCard } from "../components/ItemCard";
import { CONDITION_LABEL, Empty, ErrorAlert, Pagination, Spinner, todayYmd } from "../components/ui";

// Filters live in the URL (?q=...&categoryId=...) so results are shareable
// and survive the back button.

export default function Browse() {
  const [params, setParams] = useSearchParams();
  const { data: categories } = useCategories();
  const { data: locations } = usePickupLocations();

  const filters = {
    q: params.get("q") ?? "",
    categoryId: params.get("categoryId") ?? "",
    condition: params.get("condition") ?? "",
    pickupLocationId: params.get("pickupLocationId") ?? "",
    availableFrom: params.get("availableFrom") ?? "",
    availableTo: params.get("availableTo") ?? "",
    sort: params.get("sort") ?? "newest",
    page: Number(params.get("page") ?? "1") || 1,
  };

  // Debounce the keyword box so we don't search on every keystroke.
  const [keyword, setKeyword] = useState(filters.q);
  useEffect(() => setKeyword(filters.q), [filters.q]);
  useEffect(() => {
    const t = setTimeout(() => {
      if (keyword.trim() !== filters.q) update({ q: keyword.trim() });
    }, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keyword]);

  function update(patch: Partial<Record<keyof typeof filters, string>>) {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    if (!("page" in patch)) next.delete("page");
    setParams(next, { replace: true });
  }

  // Only send dates when both are present (the API requires the pair).
  const dates = filters.availableFrom && filters.availableTo && filters.availableTo >= filters.availableFrom;
  const query = qs({
    q: filters.q,
    categoryId: filters.categoryId,
    condition: filters.condition,
    pickupLocationId: filters.pickupLocationId,
    availableFrom: dates ? filters.availableFrom : undefined,
    availableTo: dates ? filters.availableTo : undefined,
    sort: filters.sort,
    page: filters.page,
    pageSize: 24,
  });

  const { data, isLoading, error, isFetching } = useQuery({
    queryKey: ["search", query],
    queryFn: () => api.get<Paged & { items: ItemSummary[] }>(`/api/search/items${query}`),
    placeholderData: keepPreviousData,
  });

  const hasFilters = params.toString().replace(/(^|&)(sort|page)=[^&]*/g, "") !== "";

  return (
    <>
      <div className="page-head">
        <h1>Browse items</h1>
        <Link to="/items/new" className="btn">
          + List an item
        </Link>
      </div>

      <section className="card filters" aria-label="Search filters">
        <input
          type="search"
          placeholder="Search tents, calculators, books…"
          aria-label="Keyword"
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
        />
        <select aria-label="Category" value={filters.categoryId} onChange={(e) => update({ categoryId: e.target.value })}>
          <option value="">All categories</option>
          {categories?.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <select aria-label="Condition" value={filters.condition} onChange={(e) => update({ condition: e.target.value })}>
          <option value="">Any condition</option>
          {(Object.keys(CONDITION_LABEL) as ItemCondition[]).map((c) => (
            <option key={c} value={c}>
              {CONDITION_LABEL[c]}
            </option>
          ))}
        </select>
        <select
          aria-label="Pickup location"
          value={filters.pickupLocationId}
          onChange={(e) => update({ pickupLocationId: e.target.value })}
        >
          <option value="">Any pickup spot</option>
          {locations?.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
        <div className="dates">
          <label className="small muted">
            Free from
            <input
              type="date"
              min={todayYmd()}
              value={filters.availableFrom}
              onChange={(e) => update({ availableFrom: e.target.value })}
            />
          </label>
          <label className="small muted">
            until
            <input
              type="date"
              min={filters.availableFrom || todayYmd()}
              value={filters.availableTo}
              onChange={(e) => update({ availableTo: e.target.value })}
            />
          </label>
        </div>
        <select aria-label="Sort" value={filters.sort} onChange={(e) => update({ sort: e.target.value })}>
          <option value="newest">Newest first</option>
          <option value="oldest">Oldest first</option>
          <option value="title">Title A–Z</option>
        </select>
        {hasFilters && (
          <button className="btn ghost" onClick={() => setParams({}, { replace: true })}>
            Clear filters
          </button>
        )}
      </section>

      <ErrorAlert error={error} />
      {isLoading ? (
        <Spinner />
      ) : data && data.items.length > 0 ? (
        <>
          <p className="muted small">
            {data.total} item{data.total === 1 ? "" : "s"}
            {dates && " available for those dates"}
            {isFetching && " · updating…"}
          </p>
          <div className="grid">
            {data.items.map((item) => (
              <ItemCard key={item.id} item={item} />
            ))}
          </div>
          <Pagination page={data.page} totalPages={data.totalPages} onPage={(p) => update({ page: String(p) })} />
        </>
      ) : (
        <Empty>
          <p>No items match your search.</p>
          <Link to="/items/new">Have something to lend? List it.</Link>
        </Empty>
      )}
    </>
  );
}
