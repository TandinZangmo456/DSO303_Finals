import type { FileStorage } from "../../core/storage/index.js";
import type { ItemDetailRow, ItemSummaryRow } from "./items.repository.js";
import type { ItemDto, ItemSummaryDto } from "./items.types.js";

// Row → API shape. Photo URLs are built here from storage keys, so changing
// storage backend or CDN never requires touching stored data.

export function toItemDto(row: ItemDetailRow, storage: FileStorage): ItemDto {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    condition: row.condition,
    maxLoanDays: row.maxLoanDays,
    status: row.status,
    category: row.category,
    pickupLocation: row.pickupLocation,
    owner: { id: row.owner.id, fullName: row.owner.fullName },
    photos: row.photos.map((p) => ({ id: p.id, url: storage.publicUrl(p.storageKey), sortOrder: p.sortOrder })),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function toItemSummaryDto(row: ItemSummaryRow, storage: FileStorage): ItemSummaryDto {
  const cover = row.photos[0];
  return {
    id: row.id,
    title: row.title,
    condition: row.condition,
    maxLoanDays: row.maxLoanDays,
    status: row.status,
    category: row.category,
    pickupLocation: row.pickupLocation,
    owner: { id: row.owner.id, fullName: row.owner.fullName },
    coverPhotoUrl: cover ? storage.publicUrl(cover.storageKey) : null,
    createdAt: row.createdAt,
  };
}
