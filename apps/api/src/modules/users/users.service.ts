import { conflict, notFound } from "../../core/errors.js";
import { isUniqueViolation } from "../../core/db.js";
import type { UsersAdminRepository, UsersRepository } from "./users.repository.js";
import type { ProfileUpdate, UsersService, UserStatus } from "./users.types.js";

export class DefaultUsersService implements UsersService {
  constructor(
    private readonly repo: UsersRepository,
    private readonly adminRepo: UsersAdminRepository,
  ) {}

  async createStudent(input: { email: string; fullName: string; passwordHash: string }) {
    try {
      return await this.repo.create({ ...input, email: input.email.toLowerCase() });
    } catch (err) {
      // The unique index is the real guard; checking first would race.
      if (isUniqueViolation(err)) throw conflict("An account with this email already exists", "EMAIL_TAKEN");
      throw err;
    }
  }

  getProfile(id: string) {
    return this.repo.findProfile(id);
  }

  getPublicUser(id: string) {
    return this.repo.findPublic(id);
  }

  async getNames(ids: string[]) {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return new Map();
    const rows = await this.repo.findNames(unique);
    return new Map(rows.map((r) => [r.id, r]));
  }

  getAuthUser(id: string) {
    return this.repo.findAuthUser(id);
  }

  findCredentialsByEmail(email: string) {
    return this.repo.findCredentials({ email: email.toLowerCase() });
  }

  findCredentialsById(id: string) {
    return this.repo.findCredentials({ id });
  }

  markEmailVerified(id: string) {
    return this.repo.setEmailVerified(id);
  }

  setPasswordHash(id: string, passwordHash: string) {
    return this.repo.setPasswordHash(id, passwordHash);
  }

  async updateProfile(id: string, patch: ProfileUpdate) {
    const existing = await this.repo.findProfile(id);
    if (!existing) throw notFound("User");
    return this.repo.update(id, patch);
  }

  adminList(filter: { q?: string; status?: UserStatus; page: number; pageSize: number }) {
    return this.adminRepo.list(filter);
  }

  async setStatus(id: string, status: UserStatus, reason: string | null) {
    const existing = await this.repo.findAuthUser(id);
    if (!existing) throw notFound("User");
    return this.adminRepo.setStatus(id, status, reason);
  }

  stats() {
    return this.adminRepo.stats();
  }
}
