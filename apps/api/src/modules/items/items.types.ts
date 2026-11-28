import type { Role } from "../users/users.types.js";

export const ITEM_CONDITIONS = ["NEW", "LIKE_NEW", "GOOD", "FAIR", "WORN"] as const;
export type ItemCondition = (typeof ITEM_CONDITIONS)[number];
export type ItemStatus = "ACTIVE" | "PAUSED" | "REMOVED";

export interface CategoryDto {
  id: string;
  name: string;
  slug: string;
}

export interface PickupLocationDto {
  id: string;
  name: string;
  description: string | null;
}

export interface PhotoDto {
  id: string;
  url: string;
  sortOrder: number;
}

export interface ItemDto {
  id: string;
  title: string;
  description: string;
  condition: ItemCondition;
  maxLoanDays: number;
  status: ItemStatus;
  category: CategoryDto;
  pickupLocation: PickupLocationDto;
  owner: { id: string; fullName: string };
  photos: PhotoDto[];
  createdAt: Date;
  updatedAt: Date;
}

/** Compact form for lists and search results. */
export interface ItemSummaryDto {
  id: string;
  title: string;
  condition: ItemCondition;
  maxLoanDays: number;
  status: ItemStatus;
  category: CategoryDto;
  pickupLocation: PickupLocationDto;
  owner: { id: string; fullName: string };
  coverPhotoUrl: string | null;
  createdAt: Date;
}

export interface ItemInput {
  title: string;
  description: string;
  categoryId: string;
  condition: ItemCondition;
  pickupLocationId: string;
  maxLoanDays: number;
}

export interface ItemUpdate extends Partial<ItemInput> {
  status?: "ACTIVE" | "PAUSED";
}

export interface Actor {
  userId: string;
  role: Role;
}

/** What the loans module needs to know to accept a booking. */
export interface BookableItemInfo {
  id: string;
  ownerId: string;
  title: string;
  status: ItemStatus;
  maxLoanDays: number;
  pickupLocationName: string;
}

/**
 * Hooks so the items module can ask "is this item mid-loan?" and "cancel its
 * pending requests" without reading the loans table. The loans module
 * provides them (wired in container.ts).
 */
export interface ItemLoanHooks {
  hasOngoingLoans(itemId: string): Promise<boolean>;
  withdrawItem(itemId: string, reason: string, opts: { includeApproved: boolean }): Promise<number>;
}

export interface ItemStats {
  active: number;
  paused: number;
  removed: number;
  createdLast30Days: number;
}

export interface AdminItemRow extends ItemSummaryDto {
  removalReason: string | null;
}

/** Public interface of the items module, used by loans, admin and search. */
export interface ItemsService {
  create(ownerId: string, input: ItemInput): Promise<ItemDto>;
  get(itemId: string, viewer: Actor): Promise<ItemDto>;
  listMine(ownerId: string): Promise<ItemSummaryDto[]>;
  update(itemId: string, actor: Actor, patch: ItemUpdate): Promise<ItemDto>;
  remove(itemId: string, actor: Actor): Promise<void>;
  addPhotos(itemId: string, actor: Actor, files: Buffer[]): Promise<PhotoDto[]>;
  deletePhoto(itemId: string, photoId: string, actor: Actor): Promise<void>;
  reorderPhotos(itemId: string, actor: Actor, photoIds: string[]): Promise<PhotoDto[]>;
  getBookableItem(itemId: string): Promise<BookableItemInfo | null>;
  getSummaries(itemIds: string[]): Promise<Map<string, ItemSummaryDto>>;
  /** Admin moderation. */
  adminRemove(itemId: string, reason: string): Promise<void>;
  adminList(filter: { q?: string; status?: ItemStatus; page: number; pageSize: number }): Promise<{
    items: AdminItemRow[];
    total: number;
  }>;
  stats(): Promise<ItemStats>;
}

export interface CatalogEntryInput {
  name: string;
  description?: string | null;
  isActive?: boolean;
  sortOrder?: number;
}

/** Categories + pickup locations. */
export interface CatalogService {
  createCategory(input: CatalogEntryInput & { slug: string }): Promise<CategoryDto & { isActive: boolean }>;
  updateCategory(id: string, input: Partial<CatalogEntryInput & { slug: string }>): Promise<CategoryDto & { isActive: boolean }>;
  createPickupLocation(input: CatalogEntryInput): Promise<PickupLocationDto & { isActive: boolean }>;
  updatePickupLocation(id: string, input: Partial<CatalogEntryInput>): Promise<PickupLocationDto & { isActive: boolean }>;
  listCategories(opts?: { includeInactive?: boolean }): Promise<(CategoryDto & { isActive: boolean })[]>;
  listPickupLocations(opts?: { includeInactive?: boolean }): Promise<(PickupLocationDto & { isActive: boolean })[]>;
  isActiveCategory(id: string): Promise<boolean>;
  isActivePickupLocation(id: string): Promise<boolean>;
}
