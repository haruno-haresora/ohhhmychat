import type {
  AdminStats,
  ApiList,
  AudioProbeInfo,
  AudioToolOutput,
  Attachment,
  AuthPayload,
  ContactRequest,
  Conversation,
  CollaborationChange,
  CollaborationModule,
  Message,
  Role,
  User,
  UserGroup,
  Workspace,
  WorkspaceSnapshot,
} from "../types";

const API_BASE = import.meta.env.VITE_API_BASE ?? "/api";

export class ApiError extends Error {
  status: number;
  details?: unknown;

  constructor(message: string, status: number, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.details = details;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    credentials: "include",
    ...init,
    headers: {
      ...(init?.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
      ...init?.headers,
    },
  });
  if (response.status === 204) return undefined as T;
  const isJson = response.headers.get("content-type")?.includes("application/json");
  const body = isJson ? await response.json() : await response.text();
  if (!response.ok) {
    const message =
      typeof body === "object" && body && "message" in body
        ? String((body as { message: unknown }).message)
        : typeof body === "object" && body && "error" in body
          ? String(((body as { error?: { message?: unknown } }).error?.message) ?? `Request failed (${response.status})`)
          : `Request failed (${response.status})`;
    throw new ApiError(message, response.status, body);
  }
  if (typeof body === "object" && body && "data" in body) {
    return (body as { data: T }).data;
  }
  return body as T;
}

type Raw = Record<string, unknown>;

export function normalizeUser(value: unknown): User {
  const user = value as Raw;
  return {
    id: String(user.id ?? user.uuid ?? ""),
    username: String(user.username ?? ""),
    displayName: String(user.displayName ?? user.display_name ?? user.username ?? ""),
    bio: user.bio ? String(user.bio) : "",
    role: (user.role ?? "user") as Role,
    accountStatus: user.status === "deleted" ? "deleted" : "active",
    allowLargeFiles: Boolean(user.allowLargeFiles),
    allowManyFiles: Boolean(user.allowManyFiles),
    avatarUrl: user.avatarUrl ? String(user.avatarUrl) : undefined,
    presence: user.presence as User["presence"],
    membershipRole: ["owner", "admin", "member"].includes(String(user.membershipRole))
      ? user.membershipRole as User["membershipRole"]
      : undefined,
  };
}

export function normalizeAttachment(value: unknown): Attachment {
  const attachment = value as Raw;
  return {
    id: String(attachment.id ?? attachment.hash ?? ""),
    name: String(attachment.name ?? attachment.filename ?? "file"),
    mimeType: String(attachment.mimeType ?? "application/octet-stream"),
    size: Number(attachment.size ?? 0),
    url: String(attachment.url ?? ""),
    thumbnailUrl: attachment.thumbnailUrl ? String(attachment.thumbnailUrl) : undefined,
  };
}

export function normalizeMessage(value: unknown): Message {
  const message = value as Raw;
  const kind = String(message.kind ?? "text");
  const attachmentHash = message.attachmentHash ? String(message.attachmentHash) : "";
  const fullAttachment = message.attachment ? normalizeAttachment(message.attachment) : undefined;
  const sender = normalizeUser(message.sender ?? {
    uuid: message.senderUuid,
    username: "unknown",
    displayName: "Unknown",
  });
  return {
    id: String(message.id ?? message.uuid ?? ""),
    conversationId: String(message.conversationId ?? message.conversationUuid ?? ""),
    sender,
    content: String(message.content ?? ""),
    createdAt: String(message.createdAt ?? new Date().toISOString()),
    markdown: message.markdown === true || kind === "markdown",
    attachments: fullAttachment
      ? [fullAttachment]
      : attachmentHash
      ? [{
          id: attachmentHash,
          name: kind === "image" ? "image" : kind === "audio" ? "audio" : "file",
          mimeType: kind === "image" ? "image/*" : kind === "audio" ? "audio/*" : "application/octet-stream",
          size: 0,
          url: `/api/files/${attachmentHash}`,
        }]
      : undefined,
  };
}

function normalizeConversation(value: unknown): Conversation {
  const conversation = value as Raw;
  const members = Array.isArray(conversation.members)
    ? conversation.members.map(normalizeUser)
    : Array.isArray(conversation.participants)
      ? conversation.participants.map(normalizeUser)
      : [];
  const rawLast = conversation.lastMessage as Raw | null | undefined;
  const kind = String(conversation.kind ?? conversation.type ?? "direct");
  return {
    id: String(conversation.id ?? conversation.uuid ?? ""),
    name:
      String(conversation.name ?? "") ||
      (kind === "direct"
        ? members.map((member) => member.displayName).join(" & ")
        : "Conversation"),
    type: kind === "group" ? "group" : "direct",
    ownerId: conversation.createdBy ? String(conversation.createdBy) : undefined,
    participants: members,
    lastMessage: typeof conversation.lastMessage === "string"
      ? conversation.lastMessage
      : rawLast ? String(rawLast.content ?? "") : undefined,
    lastMessageAt: String(conversation.lastMessageAt ?? rawLast?.createdAt ?? "") || undefined,
    unreadCount: Number(conversation.unreadCount ?? 0),
  };
}

function normalizeContactRequest(value: unknown): ContactRequest {
  const requestValue = value as Raw;
  const direction = requestValue.direction === "incoming" ? "incoming" : "outgoing";
  return {
    id: String(requestValue.id ?? requestValue.uuid ?? ""),
    direction,
    status: requestValue.status === "accepted" ? "accepted" : requestValue.status === "declined" || requestValue.status === "rejected" ? "declined" : "pending",
    user: normalizeUser(direction === "incoming" ? requestValue.from : requestValue.to),
    createdAt: String(requestValue.createdAt ?? new Date().toISOString()),
    message: requestValue.message ? String(requestValue.message) : undefined,
  };
}

export const api = {
  auth: {
    me: async () => {
      const payload = await request<{ user: unknown }>("/auth/me");
      return { user: normalizeUser(payload.user) } satisfies AuthPayload;
    },
    login: async (identifier: string, password: string, remember: boolean) => {
      const payload = await request<{ user: unknown }>("/auth/login", {
        method: "POST",
        body: JSON.stringify({ identifier, username: identifier, password, remember }),
      });
      return { user: normalizeUser(payload.user) } satisfies AuthPayload;
    },
    register: async (username: string, password: string, displayName: string) => {
      const payload = await request<{ user: unknown }>("/auth/register", {
        method: "POST",
        body: JSON.stringify({ username, password, displayName }),
      });
      return { user: normalizeUser(payload.user) } satisfies AuthPayload;
    },
    logout: () => request<void>("/auth/logout", { method: "POST" }),
  },
  conversations: {
    list: async () => {
      const value = await request<{ conversations: unknown[] }>("/conversations");
      return value.conversations.map(normalizeConversation);
    },
    messages: async (id: string) => {
      const value = await request<{ messages: unknown[]; nextCursor?: string }>(
        `/conversations/${encodeURIComponent(id)}/messages`,
      );
      return { items: value.messages.map(normalizeMessage), nextCursor: value.nextCursor };
    },
    direct: async (userId: string) => {
      const value = await request<{ uuid: string; created: boolean }>("/conversations/direct", {
        method: "POST",
        body: JSON.stringify({ userId }),
      });
      return { id: value.uuid, created: value.created };
    },
    createGroup: async (name: string, memberIds: string[]) => {
      const value = await request<Raw>("/conversations/groups", {
        method: "POST",
        body: JSON.stringify({ name, memberIds }),
      });
      return normalizeConversation({ ...value, kind: "group" });
    },
    setMemberRole: (conversationId: string, userId: string, role: "admin" | "member") =>
      request<{ conversationUuid: string; userUuid: string; role: "admin" | "member" }>(
        `/conversations/${encodeURIComponent(conversationId)}/members/${encodeURIComponent(userId)}/role`,
        { method: "PATCH", body: JSON.stringify({ role }) },
      ),
    addMembers: async (conversationId: string, memberIds: string[]) => {
      const value = await request<{ conversationUuid: string; members: unknown[] }>(
        `/conversations/${encodeURIComponent(conversationId)}/members`,
        { method: "POST", body: JSON.stringify({ memberIds }) },
      );
      return value.members.map(normalizeUser);
    },
    removeMember: (conversationId: string, userId: string) =>
      request<void>(
        `/conversations/${encodeURIComponent(conversationId)}/members/${encodeURIComponent(userId)}`,
        { method: "DELETE" },
      ),
    dissolve: (conversationId: string) =>
      request<void>(`/conversations/${encodeURIComponent(conversationId)}`, {
        method: "DELETE",
      }),
    send: async (id: string, content: string, markdown: boolean, attachments: Attachment[]) => {
      const queued = attachments.length ? attachments : [undefined];
      const saved: Message[] = [];
      for (let index = 0; index < queued.length; index += 1) {
        const attachment = queued[index];
        const value = await request<{ message: unknown }>(`/conversations/${encodeURIComponent(id)}/messages`, {
          method: "POST",
          body: JSON.stringify({
            content: index === 0 ? content : "",
            kind: attachment?.mimeType.startsWith("image/")
              ? "image"
              : attachment?.mimeType.startsWith("audio/")
                ? "audio"
                : attachment
                  ? "file"
                  : markdown
                    ? "markdown"
                    : "text",
            attachmentHash: attachment?.id,
          }),
        });
        saved.push({ ...normalizeMessage(value.message), attachments: attachment ? [attachment] : undefined });
      }
      return saved;
    },
  },
  modules: {
    list: async (conversationId: string) => {
      const value = await request<{ modules: CollaborationModule[] }>(
        `/conversations/${encodeURIComponent(conversationId)}/modules`,
      );
      return value.modules;
    },
    create: async (conversationId: string, type: CollaborationModule["type"], title: string) => {
      const value = await request<{ module: CollaborationModule }>(
        `/conversations/${encodeURIComponent(conversationId)}/modules`,
        { method: "POST", body: JSON.stringify({ type, title, pinned: true }) },
      );
      return value.module;
    },
    change: async (
      conversationId: string,
      moduleId: string,
      expectedRevision: number,
      change: Record<string, unknown>,
    ) => {
      const value = await request<{ module: CollaborationModule }>(
        `/conversations/${encodeURIComponent(conversationId)}/modules/${encodeURIComponent(moduleId)}/changes`,
        { method: "POST", body: JSON.stringify({ expectedRevision, change }) },
      );
      return value.module;
    },
    history: async (conversationId: string, moduleId: string, target?: string) => {
      const query = target ? `?target=${encodeURIComponent(target)}` : "";
      return request<{ chainValid: boolean; changes: CollaborationChange[] }>(
        `/conversations/${encodeURIComponent(conversationId)}/modules/${encodeURIComponent(moduleId)}/history${query}`,
      );
    },
    archive: (conversationId: string, moduleId: string) =>
      request<void>(
        `/conversations/${encodeURIComponent(conversationId)}/modules/${encodeURIComponent(moduleId)}`,
        { method: "DELETE" },
      ),
  },
  files: {
    upload: async (
      file: File,
      onProgress?: (progress: number) => void,
      batch?: { id: string; count: number },
    ) => {
      const formData = new FormData();
      formData.set("file", file);
      // fetch has no portable upload progress API; represent queued/uploaded states honestly.
      onProgress?.(15);
      const result = await request<{ attachment: unknown }>("/files", {
        method: "POST",
        body: formData,
        headers: {
          "X-File-Size": String(file.size),
          "X-Upload-Batch-Count": String(batch?.count ?? 1),
          ...(batch ? { "X-Upload-Batch-Id": batch.id } : {}),
        },
      });
      onProgress?.(100);
      return normalizeAttachment(result.attachment);
    },
  },
  audio: {
    probe: async (attachmentHash: string) => {
      const value = await request<{ probe: AudioProbeInfo }>("/audio/probe", {
        method: "POST",
        body: JSON.stringify({ attachmentHash }),
      });
      return value.probe;
    },
    convert: async (input: {
      attachmentHash: string;
      container: "mp3" | "m4a" | "wav" | "flac" | "ogg" | "opus" | "mka";
      codec: "copy" | "mp3" | "aac" | "flac" | "alac" | "opus" | "vorbis" | "pcm_s16le";
      bitRateKbps?: number;
      sampleRate?: number;
      startSeconds?: number;
      endSeconds?: number;
      channelMode: "keep" | "mono" | "stereo" | "extract";
      selectedChannels?: number[];
    }) => {
      const value = await request<{ outputs: Array<{
        attachment: unknown;
        probe: AudioProbeInfo;
        copiedCodec: boolean;
        reusedSource: boolean;
      }> }>("/audio/convert", { method: "POST", body: JSON.stringify(input) });
      return value.outputs.map((output): AudioToolOutput => ({
        ...output,
        attachment: normalizeAttachment(output.attachment),
      }));
    },
  },
  contacts: {
    list: async () => {
      const value = await request<{ contacts: unknown[] }>("/contacts");
      return value.contacts.map(normalizeUser);
    },
    requests: async () => {
      const value = await request<{ requests: unknown[] }>("/contacts/requests");
      return value.requests.map(normalizeContactRequest);
    },
    add: async (identifier: string, message: string) => {
      const value = await request<Raw>("/contacts/requests", {
        method: "POST",
        body: JSON.stringify({ identifier, message }),
      });
      return normalizeContactRequest({ ...value, direction: "outgoing", to: { uuid: identifier, username: identifier } });
    },
    answer: async (id: string, action: "accept" | "decline") => {
      return request<{ uuid: string; status: string; conversationUuid?: string }>(
        `/contacts/requests/${encodeURIComponent(id)}`,
        {
          method: "PATCH",
          body: JSON.stringify({ action: action === "decline" ? "reject" : "accept" }),
        },
      );
    },
    remove: (id: string) =>
      request<void>(`/contacts/${encodeURIComponent(id)}`, { method: "DELETE" }),
  },
  profile: {
    update: async (data: Pick<User, "displayName" | "username" | "bio">) => {
      const value = await request<{ user: unknown }>("/users/me", {
        method: "PATCH",
        body: JSON.stringify(data),
      });
      return normalizeUser(value.user);
    },
    uploadAvatar: async (file: File) => {
      const formData = new FormData();
      formData.set("file", file);
      const value = await request<{ user: unknown }>("/users/me/avatar", {
        method: "POST",
        body: formData,
      });
      return normalizeUser(value.user);
    },
    removeAvatar: () => request<void>("/users/me/avatar", { method: "DELETE" }),
  },
  admin: {
    stats: async () => {
      const value = await request<AdminStats & { attachments?: number }>("/admin/stats");
      return { ...value, files: value.files ?? value.attachments ?? 0 };
    },
    users: async () => {
      const value = await request<{ users: unknown[] }>("/admin/users");
      return value.users.map(normalizeUser);
    },
    setRole: async (id: string, role: Role) => {
      const value = await request<{ user: unknown }>(`/admin/users/${encodeURIComponent(id)}/role`, {
        method: "PATCH",
        body: JSON.stringify({ role }),
      });
      return normalizeUser(value.user);
    },
    createUsers: async (users: Array<{
      username: string;
      password: string;
      displayName?: string;
      role: "admin" | "user";
    }>) => {
      const value = await request<{ users: unknown[] }>("/admin/users/batch", {
        method: "POST",
        body: JSON.stringify({ users }),
      });
      return value.users.map(normalizeUser);
    },
    setFilePermissions: async (id: string, allowLargeFiles: boolean, allowManyFiles: boolean) => {
      const value = await request<{ user: unknown }>(`/admin/users/${encodeURIComponent(id)}/permissions`, {
        method: "PATCH",
        body: JSON.stringify({ allowLargeFiles, allowManyFiles }),
      });
      return normalizeUser(value.user);
    },
    deleteUser: (id: string) => request<void>(`/admin/users/${encodeURIComponent(id)}`, { method: "DELETE" }),
    userGroups: async () => {
      const value = await request<{ groups: UserGroup[] }>("/admin/user-groups");
      return value.groups;
    },
    createUserGroup: async (name: string, description: string, memberIds: string[]) => {
      const value = await request<{ group: UserGroup }>("/admin/user-groups", {
        method: "POST",
        body: JSON.stringify({ name, description, memberIds }),
      });
      return value.group;
    },
    setUserGroupMembers: async (id: string, memberIds: string[]) => {
      const value = await request<{ group: UserGroup }>(`/admin/user-groups/${encodeURIComponent(id)}/members`, {
        method: "PUT",
        body: JSON.stringify({ memberIds }),
      });
      return value.group;
    },
    deleteUserGroup: (id: string) => request<void>(`/admin/user-groups/${encodeURIComponent(id)}`, { method: "DELETE" }),
    createGroup: async (name: string, memberIds: string[]) => {
      const value = await request<Raw>("/admin/groups", {
        method: "POST",
        body: JSON.stringify({ name, memberIds }),
      });
      return normalizeConversation({ ...value, kind: "group" });
    },
    resetPassword: (id: string, password: string) =>
      request<{ success?: boolean }>(`/admin/users/${encodeURIComponent(id)}/password`, {
        method: "POST",
        body: JSON.stringify({ password, temporaryPassword: password }),
      }),
    workspaces: async () => {
      const value = await request<{ workspaces: Workspace[] }>("/admin/workspaces");
      return value.workspaces;
    },
    createWorkspace: async (id: string, name: string) => {
      const value = await request<{ workspace: Workspace }>("/admin/workspaces", {
        method: "POST",
        body: JSON.stringify({ id, name }),
      });
      return value.workspace;
    },
    snapshotWorkspace: async (id: string) => {
      const value = await request<{ snapshot: WorkspaceSnapshot }>(
        `/admin/workspaces/${encodeURIComponent(id)}/snapshot`,
        { method: "POST" },
      );
      return value.snapshot;
    },
    switchWorkspace: async (id: string) =>
      request<{ active: string; reauthenticationRequired: boolean }>(
        `/admin/workspaces/${encodeURIComponent(id)}/switch`,
        { method: "POST" },
      ),
  },
};

export function unwrapList<T>(value: ApiList<T> | T[]): T[] {
  return Array.isArray(value) ? value : value.items;
}
