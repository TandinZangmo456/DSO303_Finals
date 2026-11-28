import type { Prisma, PrismaClient } from "../../core/db.js";
import type {
  AdminUserRow,
  AuthUser,
  ProfileUpdate,
  PublicUser,
  UserCredentials,
  UserProfile,
  UserStats,
  UserStatus,
} from "./users.types.js";

// Data access for the `users` table. Only the users module imports this file.

const profileSelect = {
  id: true,
  email: true,
  fullName: true,
  bio: true,
  phone: true,
  role: true,
  status: true,
  emailVerifiedAt: true,
  createdAt: true,
} as const;

type ProfileRow = {
  id: string;
  email: string;
  fullName: string;
  bio: string | null;
  phone: string | null;
  role: UserProfile["role"];
  status: UserProfile["status"];
  emailVerifiedAt: Date | null;
  createdAt: Date;
};

function toProfile(row: ProfileRow): UserProfile {
  const { emailVerifiedAt, ...rest } = row;
  return { ...rest, emailVerified: emailVerifiedAt !== null };
}

export class UsersRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async create(data: { email: string; fullName: string; passwordHash: string }): Promise<UserProfile> {
    const row = await this.prisma.user.create({ data, select: profileSelect });
    return toProfile(row);
  }

  async findProfile(id: string): Promise<UserProfile | null> {
    const row = await this.prisma.user.findUnique({ where: { id }, select: profileSelect });
    return row ? toProfile(row) : null;
  }

  async findPublic(id: string): Promise<PublicUser | null> {
    const row = await this.prisma.user.findUnique({
      where: { id },
      select: { id: true, fullName: true, bio: true, createdAt: true },
    });
    return row ? { id: row.id, fullName: row.fullName, bio: row.bio, memberSince: row.createdAt } : null;
  }

  findNames(ids: string[]) {
    return this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true } });
  }

  async findAuthUser(id: string): Promise<AuthUser | null> {
    return this.prisma.user.findUnique({ where: { id }, select: { id: true, role: true, status: true } });
  }

  async findCredentials(where: { id: string } | { email: string }): Promise<UserCredentials | null> {
    const row = await this.prisma.user.findUnique({
      where,
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        status: true,
        passwordHash: true,
        emailVerifiedAt: true,
      },
    });
    if (!row) return null;
    const { emailVerifiedAt, ...rest } = row;
    return { ...rest, emailVerified: emailVerifiedAt !== null };
  }

  async setEmailVerified(id: string): Promise<void> {
    await this.prisma.user.updateMany({
      where: { id, emailVerifiedAt: null },
      data: { emailVerifiedAt: new Date() },
    });
  }

  async setPasswordHash(id: string, passwordHash: string): Promise<void> {
    await this.prisma.user.update({ where: { id }, data: { passwordHash } });
  }

  async update(id: string, patch: ProfileUpdate): Promise<UserProfile> {
    const row = await this.prisma.user.update({ where: { id }, data: patch, select: profileSelect });
    return toProfile(row);
  }
}

const adminSelect = { ...profileSelect, suspendedAt: true, suspensionReason: true } as const;

function toAdminRow(row: ProfileRow & { suspendedAt: Date | null; suspensionReason: string | null }): AdminUserRow {
  return { ...toProfile(row), suspendedAt: row.suspendedAt, suspensionReason: row.suspensionReason };
}

export class UsersAdminRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async list(f: { q?: string; status?: UserStatus; page: number; pageSize: number }) {
    const where: Prisma.UserWhereInput = {
      ...(f.status && { status: f.status }),
      ...(f.q && {
        OR: [{ email: { contains: f.q, mode: "insensitive" } }, { fullName: { contains: f.q, mode: "insensitive" } }],
      }),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        select: adminSelect,
        orderBy: { createdAt: "desc" },
        skip: (f.page - 1) * f.pageSize,
        take: f.pageSize,
      }),
      this.prisma.user.count({ where }),
    ]);
    return { users: rows.map(toAdminRow), total };
  }

  async setStatus(id: string, status: UserStatus, reason: string | null) {
    const row = await this.prisma.user.update({
      where: { id },
      data:
        status === "SUSPENDED"
          ? { status, suspendedAt: new Date(), suspensionReason: reason }
          : { status, suspendedAt: null, suspensionReason: null },
      select: adminSelect,
    });
    return toAdminRow(row);
  }

  async stats(): Promise<UserStats> {
    const since = new Date(Date.now() - 30 * 86_400_000);
    const [total, active, suspended, verified, admins, newLast30Days] = await this.prisma.$transaction([
      this.prisma.user.count(),
      this.prisma.user.count({ where: { status: "ACTIVE" } }),
      this.prisma.user.count({ where: { status: "SUSPENDED" } }),
      this.prisma.user.count({ where: { emailVerifiedAt: { not: null } } }),
      this.prisma.user.count({ where: { role: "ADMIN" } }),
      this.prisma.user.count({ where: { createdAt: { gte: since } } }),
    ]);
    return { total, active, suspended, verified, admins, newLast30Days };
  }
}
