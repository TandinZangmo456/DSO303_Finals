import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
import { api } from "../api/client";
import type { ItemStatus, ItemSummary } from "../api/types";
import { ItemCard } from "../components/ItemCard";
import { Empty, ErrorAlert, Spinner } from "../components/ui";

export default function MyListings() {
  const [tab, setTab] = useState<ItemStatus>("ACTIVE");
  const { data, isLoading, error } = useQuery({
    queryKey: ["my-items"],
    queryFn: () => api.get<{ items: ItemSummary[] }>("/api/items/mine").then((r) => r.items),
  });

  const counts = { ACTIVE: 0, PAUSED: 0, REMOVED: 0 };
  for (const i of data ?? []) counts[i.status]++;
  const shown = (data ?? []).filter((i) => i.status === tab);

  return (
    <>
      <div className="page-head">
        <h1>My listings</h1>
        <Link to="/items/new" className="btn">
          + List an item
        </Link>
      </div>
      <div className="tabs" role="tablist">
        {(["ACTIVE", "PAUSED", "REMOVED"] as const).map((s) => (
          <button key={s} role="tab" aria-selected={tab === s} className={tab === s ? "active" : ""} onClick={() => setTab(s)}>
            {s === "ACTIVE" ? "Active" : s === "PAUSED" ? "Paused" : "Removed"} ({counts[s]})
          </button>
        ))}
      </div>
      <ErrorAlert error={error} />
      {isLoading ? (
        <Spinner />
      ) : shown.length === 0 ? (
        <Empty>{tab === "ACTIVE" ? "You aren't lending anything yet." : "Nothing here."}</Empty>
      ) : (
        <div className="grid">
          {shown.map((item) => (
            <div key={item.id}>
              <ItemCard item={item} />
              {item.status === "REMOVED" ? (
                item.removalReason && <p className="small muted">Removed: {item.removalReason}</p>
              ) : (
                <Link to={`/items/${item.id}/edit`} className="btn secondary small block" style={{ marginTop: "0.5rem" }}>
                  Edit
                </Link>
              )}
            </div>
          ))}
        </div>
      )}
    </>
  );
}
