import { randomUUID } from "node:crypto";
import type { Logger } from "pino";
import { AppError, conflict, forbidden, notFound } from "../../core/errors.js";
import { processPhoto } from "../../core/images.js";
import type { FileStorage } from "../../core/storage/index.js";
import { toItemDto, toItemSummaryDto } from "./items.mappers.js";
import type { ItemsRepository } from "./items.repository.js";
import type {
  Actor,
  CatalogService,
  ItemInput,
  ItemLoanHooks,
  ItemStatus,
  ItemsService,
  ItemUpdate,
  PhotoDto,
} from "./items.types.js";

export interface ItemsConfig {
  maxPhotosPerItem: number;
}

export class DefaultItemsService implements ItemsService {
  private loanHooks?: ItemLoanHooks;

  constructor(
    private readonly repo: ItemsRepository,
    private readonly catalog: CatalogService,
    private readonly storage: FileStorage,
    private readonly config: ItemsConfig,
    private readonly logger: Logger,
  ) {}

  /** Called from container.ts once the loans module exists (avoids a circular constructor dependency). */
  setLoanHooks(hooks: ItemLoanHooks): void {
    this.loanHooks = hooks;
  }

  async create(ownerId: string, input: ItemInput) {
    await this.assertCatalogRefs(input);
    return toItemDto(await this.repo.create(ownerId, input), this.storage);
  }

  /**
   * Visibility: owners and admins see their item in any state. Other students
   * see ACTIVE and PAUSED items (paused shows as unavailable, so links from
   * loan history keep working) but never REMOVED items or items of suspended users.
   */
  async get(itemId: string, viewer: Actor) {
    const row = await this.repo.findDetail(itemId);
    if (!row) throw notFound("Item");
    const privileged = row.ownerId === viewer.userId || viewer.role === "ADMIN";
    if (!privileged && (row.status === "REMOVED" || row.owner.status === "SUSPENDED")) throw notFound("Item");
    return toItemDto(row, this.storage);
  }

  async listMine(ownerId: string) {
    return (await this.repo.listByOwner(ownerId)).map((r) => toItemSummaryDto(r, this.storage));
  }

  async update(itemId: string, actor: Actor, patch: ItemUpdate) {
    await this.loadOwned(itemId, actor);
    await this.assertCatalogRefs(patch);
    return toItemDto(await this.repo.update(itemId, patch), this.storage);
  }

  /**
   * Owner removal is a soft delete: past loans keep pointing at the item.
   * Blocked while the item is physically lent out or booked.
   */
  async remove(itemId: string, actor: Actor) {
    await this.loadOwned(itemId, actor);
    if (await this.loanHooks?.hasOngoingLoans(itemId)) {
      throw conflict("This item has an approved or ongoing loan. Finish or cancel it first.", "ITEM_ON_LOAN");
    }
    await this.repo.setStatus(itemId, "REMOVED", { removedAt: new Date() });
    await this.loanHooks?.withdrawItem(itemId, "The owner removed this listing", { includeApproved: false });
  }

  /** Moderation: removes immediately, cancelling pending and approved-but-not-started loans. */
  async adminRemove(itemId: string, reason: string) {
    const item = await this.repo.findOwnership(itemId);
    if (!item) throw notFound("Item");
    await this.repo.setStatus(itemId, "REMOVED", { removedAt: new Date(), removalReason: reason });
    await this.loanHooks?.withdrawItem(itemId, "This listing was removed by a moderator", { includeApproved: true });
  }

  async adminList(filter: { q?: string; status?: ItemStatus; page: number; pageSize: number }) {
    const { rows, total } = await this.repo.adminList(filter);
    return {
      items: rows.map((r) => ({ ...toItemSummaryDto(r, this.storage), removalReason: r.removalReason })),
      total,
    };
  }

  stats() {
    return this.repo.stats();
  }

  // ───────────── photos ─────────────

  async addPhotos(itemId: string, actor: Actor, files: Buffer[]): Promise<PhotoDto[]> {
    await this.loadOwned(itemId, actor);
    if (files.length === 0) throw new AppError(400, "NO_FILES", "Attach at least one photo in the 'photos' field");

    // Cheap early check before doing CPU work (re-checked under a lock below).
    const existing = await this.repo.countPhotos(itemId);
    if (existing + files.length > this.config.maxPhotosPerItem) throw this.tooManyPhotos();

    const processed = [];
    for (const file of files) processed.push(await processPhoto(file));

    const stored: { storageKey: string; contentType: string; sizeBytes: number }[] = [];
    try {
      for (const img of processed) {
        const storageKey = `items/${itemId}/${randomUUID()}.webp`;
        await this.storage.put(storageKey, img.buffer, img.contentType);
        stored.push({ storageKey, contentType: img.contentType, sizeBytes: img.buffer.length });
      }
      const created = await this.repo.addPhotosWithLimit(itemId, stored, this.config.maxPhotosPerItem);
      if (!created) throw this.tooManyPhotos();
      return created.map((p) => ({ id: p.id, url: this.storage.publicUrl(p.storageKey), sortOrder: p.sortOrder }));
    } catch (err) {
      // Don't leave orphaned files behind if the DB step failed.
      await Promise.all(stored.map((s) => this.safeDelete(s.storageKey)));
      throw err;
    }
  }

  async deletePhoto(itemId: string, photoId: string, actor: Actor) {
    await this.loadOwned(itemId, actor);
    const photo = await this.repo.findPhoto(itemId, photoId);
    if (!photo) throw notFound("Photo");
    await this.repo.deletePhoto(photo.id);
    await this.safeDelete(photo.storageKey);
  }

  async reorderPhotos(itemId: string, actor: Actor, photoIds: string[]) {
    await this.loadOwned(itemId, actor);
    const photos = await this.repo.listPhotos(itemId);
    const current = new Set(photos.map((p) => p.id));
    if (photoIds.length !== current.size || !photoIds.every((id) => current.has(id))) {
      throw new AppError(400, "INVALID_PHOTO_ORDER", "photoIds must list every photo of this item exactly once");
    }
    await this.repo.setPhotoOrder(photoIds);
    return (await this.repo.listPhotos(itemId)).map((p) => ({
      id: p.id,
      url: this.storage.publicUrl(p.storageKey),
      sortOrder: p.sortOrder,
    }));
  }

  // ───────────── used by other modules ─────────────

  async getBookableItem(itemId: string) {
    const row = await this.repo.findBookable(itemId);
    if (!row) return null;
    return {
      id: row.id,
      ownerId: row.ownerId,
      title: row.title,
      status: row.status,
      maxLoanDays: row.maxLoanDays,
      pickupLocationName: row.pickupLocation.name,
    };
  }

  async getSummaries(itemIds: string[]) {
    if (itemIds.length === 0) return new Map();
    const rows = await this.repo.findSummaries([...new Set(itemIds)]);
    return new Map(rows.map((r) => [r.id, toItemSummaryDto(r, this.storage)]));
  }

  // ───────────── helpers ─────────────

  /** Only the owner may modify a listing (admins use the admin module). */
  private async loadOwned(itemId: string, actor: Actor) {
    const item = await this.repo.findOwnership(itemId);
    if (!item || item.status === "REMOVED") throw notFound("Item");
    if (item.ownerId !== actor.userId) throw forbidden("Only the owner can change this listing", "NOT_ITEM_OWNER");
    return item;
  }

  private async assertCatalogRefs(input: { categoryId?: string; pickupLocationId?: string }) {
    if (input.categoryId && !(await this.catalog.isActiveCategory(input.categoryId))) {
      throw new AppError(400, "INVALID_CATEGORY", "Unknown or inactive category");
    }
    if (input.pickupLocationId && !(await this.catalog.isActivePickupLocation(input.pickupLocationId))) {
      throw new AppError(400, "INVALID_PICKUP_LOCATION", "Unknown or inactive pickup location");
    }
  }

  private tooManyPhotos() {
    return new AppError(
      400,
      "TOO_MANY_PHOTOS",
      `An item can have at most ${this.config.maxPhotosPerItem} photos`,
    );
  }

  private async safeDelete(key: string) {
    try {
      await this.storage.delete(key);
    } catch (err) {
      this.logger.warn({ err, key }, "Failed to delete stored file");
    }
  }
}
