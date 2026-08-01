export type Role = "root" | "admin" | "user";

export interface PublicUser {
  uuid: string;
  username: string;
  displayName: string;
  bio: string;
  role: Role;
  avatarUrl?: string;
  status: "active" | "deleted";
  allowLargeFiles: boolean;
  allowManyFiles: boolean;
  createdAt: string;
}

export interface SessionUser extends PublicUser {
  sessionExpiresAt: string;
}

export interface AuthContext {
  user: SessionUser;
  tokenHash: string;
}
