import type { Prisma, PrismaClient } from "../../core/db.js";

/** The admin module owns only the audit log; everything else goes through other modules' services. */
export class AdminRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async audit(entry: { adminId: string; action: string; targetType: string; targetId?: string; details?: Prisma.InputJsonValue }) {
    await this.prisma.adminAuditLog.create({ data: entry });
  }

  async listAudit(page: number, pageSize: number) {
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.adminAuditLog.findMany({ orderBy: { createdAt: "desc" }, skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.adminAuditLog.count(),
    ]);
    return { rows, total };
  }
}
