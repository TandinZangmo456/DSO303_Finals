export type Role = "STUDENT" | "ADMIN";
export type UserStatus = "ACTIVE" | "SUSPENDED";

/** What the user sees about themselves. */
export interface UserProfile {
  id: string;
  email: string;
  fullName: string;
  bio: string | null;
  phone: string | null;
  role: Role;
  status: UserStatus;
  emailVerified: boolean;
  createdAt: Date;
}

/** What other students see. No email or phone. */
export interface PublicUser {
  id: string;
  fullName: string;
  bio: string | null;
  memberSince: Date;
}

/** Minimal data the auth middleware needs on every request. */
export interface AuthUser {
  id: string;
  role: Role;
  status: UserStatus;
}

/** Only the auth module uses this (contains the password hash). */
export interface UserCredentials extends AuthUser {
  email: string;
  fullName: string;
  passwordHash: string;
  emailVerified: boolean;
}

export interface AdminUserRow extends UserProfile {
  suspendedAt: Date | null;
  suspensionReason: string | null;
}

export interface UserStats {
  total: number;
  active: number;
  suspended: number;
  verified: number;
  admins: number;
  newLast30Days: number;
}

export interface ProfileUpdate {
  fullName?: string;
  bio?: string | null;
  phone?: string | null;
}

/**
 * The users module's public interface. Other modules (auth, loans, admin...)
 * depend on this, never on the users table directly.
 */
export interface UsersService {
  createStudent(input: { email: string; fullName: string; passwordHash: string }): Promise<UserProfile>;
  getProfile(id: string): Promise<UserProfile | null>;
  getPublicUser(id: string): Promise<PublicUser | null>;
  /** Batch lookup of display names, used by loans/reviews/admin to label people. */
  getNames(ids: string[]): Promise<Map<string, { id: string; fullName: string }>>;
  getAuthUser(id: string): Promise<AuthUser | null>;
  findCredentialsByEmail(email: string): Promise<UserCredentials | null>;
  findCredentialsById(id: string): Promise<UserCredentials | null>;
  markEmailVerified(id: string): Promise<void>;
  setPasswordHash(id: string, passwordHash: string): Promise<void>;
  updateProfile(id: string, patch: ProfileUpdate): Promise<UserProfile>;
  // admin
  adminList(filter: { q?: string; status?: UserStatus; page: number; pageSize: number }): Promise<{
    users: AdminUserRow[];
    total: number;
  }>;
  setStatus(id: string, status: UserStatus, reason: string | null): Promise<AdminUserRow>;
  stats(): Promise<UserStats>;
}
