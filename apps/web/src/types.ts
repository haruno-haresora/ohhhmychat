export type Role = "root" | "admin" | "user";
export type Presence = "online" | "away" | "offline";
export type ThemePreference = "system" | "latte" | "frappe";
export type FontPreference = "sans" | "serif";
export type Locale = "zh-CN" | "en";

export interface User {
  id: string;
  username: string;
  displayName: string;
  bio?: string;
  role: Role;
  accountStatus?: "active" | "deleted";
  allowLargeFiles?: boolean;
  allowManyFiles?: boolean;
  avatarUrl?: string;
  presence?: Presence;
  membershipRole?: "owner" | "admin" | "member";
}

export interface Conversation {
  id: string;
  name: string;
  type: "direct" | "group";
  ownerId?: string;
  avatarUrl?: string;
  participants?: User[];
  lastMessage?: string;
  lastMessageAt?: string;
  unreadCount?: number;
  muted?: boolean;
}

export interface Attachment {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  url: string;
  thumbnailUrl?: string;
}

export interface Message {
  id: string;
  conversationId: string;
  sender: User;
  content: string;
  createdAt: string;
  editedAt?: string;
  markdown?: boolean;
  status?: "sending" | "sent" | "failed";
  attachments?: Attachment[];
  replyTo?: Pick<Message, "id" | "content" | "sender">;
}

export interface ContactRequest {
  id: string;
  direction: "incoming" | "outgoing";
  status: "pending" | "accepted" | "declined";
  user: User;
  createdAt: string;
  message?: string;
}

export interface AdminStats {
  users: number;
  onlineUsers: number;
  messages: number;
  conversations: number;
  storageBytes: number;
  files: number;
  uptimeSeconds?: number;
}

export interface Workspace {
  id: string;
  name: string;
  createdAt: string;
  active: boolean;
}

export interface WorkspaceSnapshot {
  filename: string;
  createdAt: string;
}

export interface UserGroup {
  id: string;
  name: string;
  description: string;
  members: User[];
  createdAt: string;
  updatedAt: string;
}

export interface CollaborationModule {
  id: string;
  conversationId: string;
  type: "table" | "list" | "checklist";
  title: string;
  state: {
    columns?: Array<{ id: string; label: string }>;
    rows?: Array<{ id: string; cells: Record<string, string> }>;
    items?: Array<{ id: string; text: string; checked?: boolean }>;
    merges?: Array<{
      id: string;
      rowIds: string[];
      columnIds: string[];
      align: "left" | "center" | "right";
    }>;
    formats?: Record<string, { align?: "left" | "center" | "right"; bold?: boolean }>;
    comments?: Record<string, CollaborationComment[]>;
  };
  revision: number;
  headHash: string;
  pinned: boolean;
  chainValid: boolean;
  updatedAt: string;
}

export interface CollaborationComment {
  id: string;
  text: string;
  actorUuid: string;
  actorDisplayName: string;
  createdAt: string;
}

export interface CollaborationChange {
  id: string;
  revision: number;
  actor: Pick<User, "id" | "username" | "displayName"> | null;
  operation: string;
  target: string;
  before: unknown;
  after: unknown;
  prevHash: string;
  hash: string;
  createdAt: string;
}

export interface AudioStreamInfo {
  index: number;
  codec: string;
  codecLongName: string;
  sampleRate: number;
  channels: number;
  channelLayout: string;
  bitRate: number | null;
  sampleFormat: string;
  duration: number | null;
}

export interface AudioProbeInfo {
  filename: string;
  format: string;
  formatLongName: string;
  duration: number;
  size: number;
  bitRate: number | null;
  tags: Record<string, string>;
  streams: AudioStreamInfo[];
}

export interface AudioToolOutput {
  attachment: Attachment;
  probe: AudioProbeInfo;
  copiedCodec: boolean;
  reusedSource: boolean;
}

export interface ApiList<T> {
  items: T[];
  nextCursor?: string;
}

export interface AuthPayload {
  user: User;
  token?: string;
}

export interface WsEvent {
  type:
    | "ready"
    | "message.created"
    | "message.updated"
    | "presence.changed"
    | "conversation.updated"
    | "conversation.removed"
    | "module.changed"
    | "contact.requested";
  payload: unknown;
}
