import { AppError, badRequest } from "../../core/errors.js";
import type { AuthService } from "../auth/auth.service.js";
import type { CatalogEntryInput, CatalogService, ItemsService, ItemStatus } from "../items/items.types.js";
import type { DefaultLoansService } from "../loans/loans.service.js";
import type { DisputeOutcome } from "../loans/loans.types.js";
import type { UsersService, UserStatus } from "../users/users.types.js";
import type { AdminRepository } from "./admin.repository.js";

/**
 * Moderation use cases. Each one delegates to the owning module's service and
 * records an audit-log entry, so there is always a record of which admin did
 * what and why.
 */
export class AdminService {
  constructor(
    private readonly repo: AdminRepository,
    private readonly users: UsersService,
    private readonly auth: AuthService,
    private readonly items: ItemsService,
    private readonly catalog: CatalogService,
    private readonly loans: DefaultLoansService,
  ) {}

  // ── users ──

  listUsers(filter: { q?: string; status?: UserStatus; page: number; pageSize: number }) {
    return this.users.adminList(filter);
  }

  async suspendUser(adminId: string, userId: string, reason: string) {
    if (adminId === userId) throw badRequest("You can't suspend yourself");
    const target = await this.users.getAuthUser(userId);
    if (target?.role === "ADMIN") throw new AppError(403, "CANNOT_SUSPEND_ADMIN", "Admins can't be suspended here");
    const user = await this.users.setStatus(userId, "SUSPENDED", reason);
    await this.auth.revokeAllSessions(userId);
    const cancelledLoans = await this.loans.handleUserSuspended(userId);
    await this.repo.audit({ adminId, action: "USER_SUSPENDED", targetType: "user", targetId: userId, details: { reason, cancelledLoans } });
    return { user, cancelledLoans };
  }

  async unsuspendUser(adminId: string, userId: string) {
    const user = await this.users.setStatus(userId, "ACTIVE", null);
    await this.repo.audit({ adminId, action: "USER_UNSUSPENDED", targetType: "user", targetId: userId });
    return { user };
  }

  // ── listings ──

  listItems(filter: { q?: string; status?: ItemStatus; page: number; pageSize: number }) {
    return this.items.adminList(filter);
  }

  async removeItem(adminId: string, itemId: string, reason: string) {
    await this.items.adminRemove(itemId, reason);
    await this.repo.audit({ adminId, action: "ITEM_REMOVED", targetType: "item", targetId: itemId, details: { reason } });
  }

  // ── categories & pickup locations ──

  listCategories() {
    return this.catalog.listCategories({ includeInactive: true });
  }

  async createCategory(adminId: string, input: CatalogEntryInput & { slug: string }) {
    const c = await this.catalog.createCategory(input);
    await this.repo.audit({ adminId, action: "CATEGORY_CREATED", targetType: "category", targetId: c.id, details: { ...input } });
    return c;
  }

  async updateCategory(adminId: string, id: string, input: Partial<CatalogEntryInput & { slug: string }>) {
    const c = await this.catalog.updateCategory(id, input);
    await this.repo.audit({ adminId, action: "CATEGORY_UPDATED", targetType: "category", targetId: id, details: { ...input } });
    return c;
  }

  listPickupLocations() {
    return this.catalog.listPickupLocations({ includeInactive: true });
  }

  async createPickupLocation(adminId: string, input: CatalogEntryInput) {
    const p = await this.catalog.createPickupLocation(input);
    await this.repo.audit({ adminId, action: "LOCATION_CREATED", targetType: "pickup_location", targetId: p.id, details: { ...input } });
    return p;
  }

  async updatePickupLocation(adminId: string, id: string, input: Partial<CatalogEntryInput>) {
    const p = await this.catalog.updatePickupLocation(id, input);
    await this.repo.audit({ adminId, action: "LOCATION_UPDATED", targetType: "pickup_location", targetId: id, details: { ...input } });
    return p;
  }

  // ── disputes ──

  listDisputes(adminId: string, status: "OPEN" | "RESOLVED" | undefined, page: number, pageSize: number) {
    return this.loans.listDisputes(status, page, pageSize, adminId);
  }

  getDispute(adminId: string, id: string) {
    return this.loans.getDispute(id, adminId);
  }

  async addDisputeNote(adminId: string, id: string, body: string) {
    const d = await this.loans.addDisputeNote(id, adminId, body);
    await this.repo.audit({ adminId, action: "DISPUTE_NOTE_ADDED", targetType: "dispute", targetId: id });
    return d;
  }

  async resolveDispute(adminId: string, id: string, input: { outcome: DisputeOutcome; resolution: string }) {
    const d = await this.loans.resolveDispute(id, adminId, input);
    await this.repo.audit({ adminId, action: "DISPUTE_RESOLVED", targetType: "dispute", targetId: id, details: { ...input } });
    return d;
  }

  // ── reports ──

  async summary() {
    const [users, listings, loans] = await Promise.all([this.users.stats(), this.items.stats(), this.loans.stats()]);
    return { users, listings, loans, generatedAt: new Date() };
  }

  async auditLog(page: number, pageSize: number) {
    const { rows, total } = await this.repo.listAudit(page, pageSize);
    const names = await this.users.getNames(rows.map((r) => r.adminId));
    return {
      entries: rows.map((r) => ({ ...r, admin: names.get(r.adminId) ?? null })),
      page,
      pageSize,
      total,
      totalPages: Math.ceil(total / pageSize),
    };
  }
}
