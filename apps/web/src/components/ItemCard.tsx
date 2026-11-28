import { Link } from "react-router";
import type { ItemSummary } from "../api/types";
import { CONDITION_LABEL } from "./ui";

export function ItemCard({ item }: { item: ItemSummary }) {
  return (
    <Link to={`/items/${item.id}`} className="card item-card">
      <div className="thumb">
        {item.coverPhotoUrl ? <img src={item.coverPhotoUrl} alt="" loading="lazy" /> : <span>No photo</span>}
      </div>
      <div className="body">
        <span className="title">{item.title}</span>
        <span className="row small">
          <span className="badge">{item.category.name}</span>
          <span className="badge blue">{CONDITION_LABEL[item.condition]}</span>
          {item.status === "PAUSED" && <span className="badge amber">Paused</span>}
        </span>
        <span className="muted small truncate">📍 {item.pickupLocation.name}</span>
        <span className="muted small">
          Up to {item.maxLoanDays} day{item.maxLoanDays > 1 ? "s" : ""} · {item.owner.fullName}
        </span>
      </div>
    </Link>
  );
}
