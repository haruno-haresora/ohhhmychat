import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import fastifyStatic from "@fastify/static";
import websocket from "@fastify/websocket";
import bcrypt from "bcryptjs";
import type WebSocket from "ws";
import { z } from "zod";
import { type ServerConfig, loadConfig } from "./config.js";
import { WorkspaceManager } from "./db.js";
import { AppError, errorHandler } from "./errors.js";
import type { AuthContext, PublicUser, Role, SessionUser } from "./types.js";
import {
  convertAudio,
  persistAudioOutput,
  probeAudio,
  type AudioConvertOptions
} from "./audio-tools.js";

const usernameSchema = z.string().trim().min(3).max(32).regex(/^[\p{L}\p{N}_.-]+$/u);
const passwordSchema = z.string().min(8).max(128);
const uuidSchema = z.string().uuid();
const manageableRoleSchema = z.enum(["admin", "user"]);
const groupMemberRoleSchema = z.enum(["admin", "member"]);
const avatarMimeTypes = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
const maxAvatarBytes = 5 * 1024 * 1024;
const largeFileThreshold = 2 * 1024 * 1024 * 1024;
const manyFilesThreshold = 20;
const moduleTypeSchema = z.enum(["table", "list", "checklist"]);
const messageObject = z.object({
  kind: z.enum(["text", "markdown", "image", "audio", "file"]).default("text"),
  content: z.string().max(100_000).default(""),
  attachmentHash: z.string().regex(/^[a-f0-9]{64}$/).optional()
});
const messageSchema = messageObject.refine(
  (value) => value.content.length > 0 || value.attachmentHash,
  "消息内容不能为空"
);
const moduleActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("set_title"), title: z.string().trim().min(1).max(120) }),
  z.object({ action: z.literal("set_pin"), pinned: z.boolean() }),
  z.object({ action: z.literal("add_column"), columnId: uuidSchema, label: z.string().trim().min(1).max(80) }),
  z.object({ action: z.literal("rename_column"), columnId: uuidSchema, label: z.string().trim().min(1).max(80) }),
  z.object({ action: z.literal("delete_column"), columnId: uuidSchema }),
  z.object({ action: z.literal("add_row"), rowId: uuidSchema }),
  z.object({ action: z.literal("delete_row"), rowId: uuidSchema }),
  z.object({ action: z.literal("set_cell"), rowId: uuidSchema, columnId: uuidSchema, value: z.string().max(20_000) }),
  z.object({
    action: z.literal("merge_cells"),
    mergeId: uuidSchema,
    rowIds: z.array(uuidSchema).min(1).max(10_000),
    columnIds: z.array(uuidSchema).min(1).max(100),
    align: z.enum(["left", "center", "right"]).default("center")
  }),
  z.object({ action: z.literal("unmerge_cells"), mergeId: uuidSchema }),
  z.object({
    action: z.literal("format_cells"),
    rowIds: z.array(uuidSchema).min(1).max(10_000),
    columnIds: z.array(uuidSchema).min(1).max(100),
    align: z.enum(["left", "center", "right"]).optional(),
    bold: z.boolean().optional()
  }),
  z.object({ action: z.literal("add_item"), itemId: uuidSchema, text: z.string().trim().min(1).max(20_000) }),
  z.object({ action: z.literal("update_item"), itemId: uuidSchema, text: z.string().max(20_000).optional(), checked: z.boolean().optional() }),
  z.object({ action: z.literal("delete_item"), itemId: uuidSchema }),
  z.object({
    action: z.literal("add_comment"),
    commentId: uuidSchema,
    target: z.string().min(1).max(200).regex(/^(cell|item):[0-9a-f-]+(?::[0-9a-f-]+)?$/i),
    text: z.string().trim().min(1).max(2_000)
  })
]);

type ModuleAction = z.infer<typeof moduleActionSchema>;

const audioConvertSchema = z.object({
  attachmentHash: z.string().regex(/^[a-f0-9]{64}$/),
  container: z.enum(["mp3", "m4a", "wav", "flac", "ogg", "opus", "mka"]),
  codec: z.enum(["copy", "mp3", "aac", "flac", "alac", "opus", "vorbis", "pcm_s16le"]),
  bitRateKbps: z.number().int().min(16).max(1_536).optional(),
  sampleRate: z.number().int().min(8_000).max(384_000).optional(),
  startSeconds: z.number().min(0).max(86_400).optional(),
  endSeconds: z.number().positive().max(86_400).optional(),
  channelMode: z.enum(["keep", "mono", "stereo", "extract"]).default("keep"),
  selectedChannels: z.array(z.number().int().min(0).max(127)).max(128).optional()
});

type DbRow = Record<string, unknown>;
type SocketClient = { socket: WebSocket; userUuid: string };

function hash(value: string | Buffer) {
  return createHash("sha256").update(value).digest("hex");
}

function now() {
  return new Date().toISOString();
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function loadAuditSecret(dataDir: string) {
  const secretPath = path.join(dataDir, ".audit-secret");
  if (fs.existsSync(secretPath)) return fs.readFileSync(secretPath);
  const secret = randomBytes(32);
  fs.writeFileSync(secretPath, secret, { mode: 0o600, flag: "wx" });
  return secret;
}

function defaultModuleState(type: z.infer<typeof moduleTypeSchema>) {
  if (type === "table") {
    return {
      columns: [
        { id: randomUUID(), label: "项目" },
        { id: randomUUID(), label: "状态" }
      ],
      rows: [] as Array<{ id: string; cells: Record<string, string> }>,
      merges: [],
      formats: {},
      comments: {}
    };
  }
  return { items: [] as Array<{ id: string; text: string; checked?: boolean }>, comments: {} };
}

type TableState = {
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
  comments?: Record<string, Array<{
    id: string;
    text: string;
    actorUuid: string;
    actorDisplayName: string;
    createdAt: string;
  }>>;
};

function applyModuleAction(
  moduleType: z.infer<typeof moduleTypeSchema>,
  currentState: unknown,
  currentTitle: string,
  currentPinned: boolean,
  action: ModuleAction,
  actor: { uuid: string; displayName: string; createdAt: string }
) {
  const state = structuredClone(currentState) as TableState;
  let title = currentTitle;
  let pinned = currentPinned;
  let target = "module";
  let before: unknown = null;
  let after: unknown = null;

  if (action.action === "set_title") {
    before = title;
    title = action.title;
    after = title;
  } else if (action.action === "set_pin") {
    before = pinned;
    pinned = action.pinned;
    after = pinned;
  } else if (action.action === "add_comment") {
    const comments = state.comments ?? {};
    if (moduleType === "table") {
      const match = /^cell:([0-9a-f-]+):([0-9a-f-]+)$/i.exec(action.target);
      const rowExists = state.rows?.some((row) => row.id === match?.[1]);
      const columnExists = state.columns?.some((column) => column.id === match?.[2]);
      if (!match || !rowExists || !columnExists) throw new AppError(404, "CELL_NOT_FOUND", "单元格不存在");
    } else {
      const match = /^item:([0-9a-f-]+)$/i.exec(action.target);
      if (!match || !state.items?.some((item) => item.id === match[1])) {
        throw new AppError(404, "ITEM_NOT_FOUND", "项目不存在");
      }
    }
    const entries = comments[action.target] ?? [];
    if (entries.some((comment) => comment.id === action.commentId)) {
      throw new AppError(409, "COMMENT_EXISTS", "注释已存在");
    }
    if (entries.length >= 500) throw new AppError(409, "COMMENT_LIMIT", "单个单元最多 500 条注释");
    const comment = {
      id: action.commentId,
      text: action.text,
      actorUuid: actor.uuid,
      actorDisplayName: actor.displayName,
      createdAt: actor.createdAt
    };
    before = [...entries];
    entries.push(comment);
    comments[action.target] = entries;
    state.comments = comments;
    target = action.target;
    after = [...entries];
  } else if (moduleType === "table") {
    const columns = state.columns ?? [];
    const rows = state.rows ?? [];
    const merges = state.merges ?? [];
    const formats = state.formats ?? {};
    if (action.action === "add_column") {
      if (columns.some((column) => column.id === action.columnId)) throw new AppError(409, "COLUMN_EXISTS", "列已存在");
      if (columns.length >= 100) throw new AppError(409, "COLUMN_LIMIT", "表格最多 100 列");
      const column = { id: action.columnId, label: action.label };
      columns.push(column);
      target = `column:${action.columnId}`;
      after = column;
    } else if (action.action === "rename_column") {
      const column = columns.find((item) => item.id === action.columnId);
      if (!column) throw new AppError(404, "COLUMN_NOT_FOUND", "列不存在");
      target = `column:${action.columnId}`;
      before = column.label;
      column.label = action.label;
      after = column.label;
    } else if (action.action === "delete_column") {
      const index = columns.findIndex((item) => item.id === action.columnId);
      if (index < 0) throw new AppError(404, "COLUMN_NOT_FOUND", "列不存在");
      target = `column:${action.columnId}`;
      before = columns[index];
      columns.splice(index, 1);
      for (const row of rows) delete row.cells[action.columnId];
      state.merges = merges.filter((merge) => !merge.columnIds.includes(action.columnId));
      for (const key of Object.keys(formats)) if (key.endsWith(`:${action.columnId}`)) delete formats[key];
      for (const key of Object.keys(state.comments ?? {})) if (key.endsWith(`:${action.columnId}`)) delete state.comments?.[key];
    } else if (action.action === "add_row") {
      if (rows.some((row) => row.id === action.rowId)) throw new AppError(409, "ROW_EXISTS", "行已存在");
      if (rows.length >= 10_000) throw new AppError(409, "ROW_LIMIT", "表格最多 10000 行");
      const row = { id: action.rowId, cells: {} };
      rows.push(row);
      target = `row:${action.rowId}`;
      after = row;
    } else if (action.action === "delete_row") {
      const index = rows.findIndex((row) => row.id === action.rowId);
      if (index < 0) throw new AppError(404, "ROW_NOT_FOUND", "行不存在");
      target = `row:${action.rowId}`;
      before = rows[index];
      rows.splice(index, 1);
      state.merges = merges.filter((merge) => !merge.rowIds.includes(action.rowId));
      for (const key of Object.keys(formats)) if (key.startsWith(`cell:${action.rowId}:`)) delete formats[key];
      for (const key of Object.keys(state.comments ?? {})) if (key.startsWith(`cell:${action.rowId}:`)) delete state.comments?.[key];
    } else if (action.action === "set_cell") {
      if (!columns.some((column) => column.id === action.columnId)) throw new AppError(404, "COLUMN_NOT_FOUND", "列不存在");
      const row = rows.find((item) => item.id === action.rowId);
      if (!row) throw new AppError(404, "ROW_NOT_FOUND", "行不存在");
      target = `cell:${action.rowId}:${action.columnId}`;
      before = row.cells[action.columnId] ?? "";
      row.cells[action.columnId] = action.value;
      after = action.value;
    } else if (action.action === "merge_cells") {
      if (action.rowIds.length * action.columnIds.length < 2) {
        throw new AppError(400, "MERGE_TOO_SMALL", "至少选择两个单元格");
      }
      const rowIndexes = action.rowIds.map((id) => rows.findIndex((row) => row.id === id));
      const columnIndexes = action.columnIds.map((id) => columns.findIndex((column) => column.id === id));
      if (rowIndexes.some((index) => index < 0) || columnIndexes.some((index) => index < 0)) {
        throw new AppError(404, "CELL_NOT_FOUND", "选区包含不存在的单元格");
      }
      const sortedRows = [...new Set(rowIndexes)].sort((left, right) => left - right);
      const sortedColumns = [...new Set(columnIndexes)].sort((left, right) => left - right);
      const contiguousRows = sortedRows.every((value, index) => index === 0 || value === sortedRows[index - 1]! + 1);
      const contiguousColumns = sortedColumns.every((value, index) => index === 0 || value === sortedColumns[index - 1]! + 1);
      if (!contiguousRows || !contiguousColumns) throw new AppError(400, "MERGE_NOT_RECTANGLE", "合并区域必须是连续矩形");
      const rowIds = sortedRows.map((index) => rows[index]!.id);
      const columnIds = sortedColumns.map((index) => columns[index]!.id);
      if (merges.some((merge) => merge.rowIds.some((id) => rowIds.includes(id)) && merge.columnIds.some((id) => columnIds.includes(id)))) {
        throw new AppError(409, "MERGE_OVERLAP", "选区与已有合并单元格重叠");
      }
      const cellValues = rowIds.flatMap((rowId) => columnIds.map((columnId) => ({
        target: `cell:${rowId}:${columnId}`,
        value: rows.find((row) => row.id === rowId)?.cells[columnId] ?? ""
      })));
      const anchor = rows.find((row) => row.id === rowIds[0])!;
      for (const rowId of rowIds) {
        const row = rows.find((candidate) => candidate.id === rowId)!;
        for (const columnId of columnIds) {
          if (rowId !== rowIds[0] || columnId !== columnIds[0]) row.cells[columnId] = "";
        }
      }
      anchor.cells[columnIds[0]!] = cellValues[0]?.value ?? "";
      const merge = { id: action.mergeId, rowIds, columnIds, align: action.align };
      merges.push(merge);
      target = `cell:${rowIds[0]}:${columnIds[0]}`;
      before = cellValues;
      after = merge;
    } else if (action.action === "unmerge_cells") {
      const index = merges.findIndex((merge) => merge.id === action.mergeId);
      if (index < 0) throw new AppError(404, "MERGE_NOT_FOUND", "合并区域不存在");
      before = merges[index];
      target = `cell:${merges[index]!.rowIds[0]}:${merges[index]!.columnIds[0]}`;
      merges.splice(index, 1);
      after = null;
    } else if (action.action === "format_cells") {
      if (action.align === undefined && action.bold === undefined) {
        throw new AppError(400, "EMPTY_MODULE_CHANGE", "至少提供一个格式修改");
      }
      const targets: string[] = [];
      for (const rowId of action.rowIds) {
        if (!rows.some((row) => row.id === rowId)) throw new AppError(404, "ROW_NOT_FOUND", "行不存在");
        for (const columnId of action.columnIds) {
          if (!columns.some((column) => column.id === columnId)) throw new AppError(404, "COLUMN_NOT_FOUND", "列不存在");
          targets.push(`cell:${rowId}:${columnId}`);
        }
      }
      before = targets.map((item) => ({ target: item, format: formats[item] ?? {} }));
      for (const item of targets) {
        formats[item] = {
          ...formats[item],
          ...(action.align !== undefined ? { align: action.align } : {}),
          ...(action.bold !== undefined ? { bold: action.bold } : {})
        };
      }
      target = targets.length === 1 ? targets[0]! : `range:${targets[0]}:${targets[targets.length - 1]}`;
      after = targets.map((item) => ({ target: item, format: formats[item] }));
    } else {
      throw new AppError(400, "INVALID_MODULE_ACTION", "此操作不适用于表格");
    }
    state.columns = columns;
    state.rows = rows;
    state.merges = state.merges ?? merges;
    state.formats = formats;
  } else {
    const items = state.items ?? [];
    if (action.action === "add_item") {
      if (items.some((item) => item.id === action.itemId)) throw new AppError(409, "ITEM_EXISTS", "项目已存在");
      if (items.length >= 10_000) throw new AppError(409, "ITEM_LIMIT", "清单最多 10000 项");
      const item = { id: action.itemId, text: action.text, ...(moduleType === "checklist" ? { checked: false } : {}) };
      items.push(item);
      target = `item:${action.itemId}`;
      after = item;
    } else if (action.action === "update_item") {
      if (action.text === undefined && action.checked === undefined) {
        throw new AppError(400, "EMPTY_MODULE_CHANGE", "至少提供一个修改项");
      }
      const item = items.find((candidate) => candidate.id === action.itemId);
      if (!item) throw new AppError(404, "ITEM_NOT_FOUND", "项目不存在");
      target = `item:${action.itemId}`;
      before = { ...item };
      if (action.text !== undefined) item.text = action.text;
      if (action.checked !== undefined) {
        if (moduleType !== "checklist") throw new AppError(400, "INVALID_MODULE_ACTION", "只有 Checklist 可以确认完成状态");
        item.checked = action.checked;
      }
      after = { ...item };
    } else if (action.action === "delete_item") {
      const index = items.findIndex((item) => item.id === action.itemId);
      if (index < 0) throw new AppError(404, "ITEM_NOT_FOUND", "项目不存在");
      target = `item:${action.itemId}`;
      before = items[index];
      items.splice(index, 1);
      delete state.comments?.[target];
    } else {
      throw new AppError(400, "INVALID_MODULE_ACTION", "此操作不适用于清单");
    }
    state.items = items;
  }

  return { state, title, pinned, target, before, after };
}

function publicUser(row: DbRow): PublicUser {
  const userUuid = String(row.uuid);
  const avatarHash = row.avatar_hash ? String(row.avatar_hash) : "";
  return {
    uuid: userUuid,
    username: String(row.username),
    displayName: String(row.display_name),
    bio: String(row.bio ?? ""),
    role: String(row.role) as Role,
    status: (row.status ? String(row.status) : "active") as "active" | "deleted",
    allowLargeFiles: Boolean(row.allow_large_files ?? (row.role === "root" ? 1 : 0)),
    allowManyFiles: Boolean(row.allow_many_files ?? (row.role === "root" ? 1 : 0)),
    ...(avatarHash ? { avatarUrl: `/api/users/${userUuid}/avatar?v=${avatarHash}` } : {}),
    createdAt: String(row.created_at)
  };
}

function conversationMember(row: DbRow) {
  return {
    ...publicUser(row),
    membershipRole: String(row.member_role ?? "member")
  };
}

function sessionUser(row: DbRow): SessionUser {
  return { ...publicUser(row), sessionExpiresAt: String(row.expires_at) };
}

function fingerprint(request: FastifyRequest) {
  const supplied = request.headers["x-device-fingerprint"];
  const value = Array.isArray(supplied) ? supplied[0] : supplied;
  return hash(value || request.headers["user-agent"] || "unknown-device");
}

function fileSize(directory: string): number {
  if (!fs.existsSync(directory)) return 0;
  return fs.readdirSync(directory, { withFileTypes: true }).reduce((total, entry) => {
    const filename = path.join(directory, entry.name);
    return total + (entry.isDirectory() ? fileSize(filename) : fs.statSync(filename).size);
  }, 0);
}

function isUniqueConstraint(error: unknown) {
  return error instanceof Error && error.message.includes("UNIQUE constraint failed");
}

export async function buildApp(overrides: Partial<ServerConfig> = {}): Promise<FastifyInstance> {
  const config = { ...loadConfig(), ...overrides };
  const manager = new WorkspaceManager(config.dataDir);
  const auditSecret = loadAuditSecret(config.dataDir);
  const clients = new Set<SocketClient>();
  if (Boolean(config.tlsCertPath) !== Boolean(config.tlsKeyPath)) {
    throw new Error("OMC_TLS_CERT and OMC_TLS_KEY must be configured together");
  }
  const tls = config.tlsCertPath && config.tlsKeyPath
    ? { cert: fs.readFileSync(config.tlsCertPath), key: fs.readFileSync(config.tlsKeyPath) }
    : undefined;
  const app = Fastify({ logger: process.env.NODE_ENV !== "test", ...(tls ? { https: tls } : {}) });

  await app.register(cookie);
  if (config.corsOrigins !== false) {
    await app.register(cors, {
      origin: config.corsOrigins,
      credentials: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]
    });
  }
  await app.register(multipart, {
    limits: { files: 1, fileSize: config.maxUploadBytes }
  });
  await app.register(websocket, {
    options: { maxPayload: Math.min(config.maxUploadBytes, 1024 * 1024) }
  });

  app.setErrorHandler(errorHandler);
  app.addHook("onClose", async () => manager.close());

  const authenticate = (request: FastifyRequest): AuthContext => {
    const token = request.cookies.omc_session;
    if (!token) throw new AppError(401, "UNAUTHENTICATED", "请先登录");
    const tokenHash = hash(token);
    const row = manager.db.prepare(`
      SELECT u.*, s.expires_at, s.fingerprint_hash
      FROM sessions s JOIN users u ON u.uuid = s.user_uuid
      WHERE s.token_hash = ? AND s.expires_at > ? AND u.status = 'active'
    `).get(tokenHash, now()) as DbRow | undefined;
    if (!row) throw new AppError(401, "INVALID_SESSION", "登录已失效");
    if (String(row.fingerprint_hash) !== fingerprint(request)) {
      throw new AppError(401, "DEVICE_MISMATCH", "设备凭据不匹配，请重新登录");
    }
    return { user: sessionUser(row), tokenHash };
  };

  const requireRole = (request: FastifyRequest, roles: Role[]) => {
    const auth = authenticate(request);
    if (!roles.includes(auth.user.role)) {
      throw new AppError(403, "FORBIDDEN", "权限不足");
    }
    return auth;
  };

  const requireMember = (conversationUuid: string, userUuid: string) => {
    const membership = manager.db.prepare(`
      SELECT 1 FROM conversation_members WHERE conversation_uuid = ? AND user_uuid = ?
    `).get(conversationUuid, userUuid);
    if (!membership) throw new AppError(404, "CONVERSATION_NOT_FOUND", "会话不存在");
  };

  const accessibleAttachment = (attachmentHash: string, userUuid: string) => {
    const attachment = manager.db.prepare(`
      SELECT a.* FROM attachments a
      WHERE a.hash = ? AND (
        EXISTS (
          SELECT 1 FROM attachment_uploaders au
          WHERE au.hash = a.hash AND au.user_uuid = ?
        )
        OR EXISTS (
          SELECT 1 FROM messages m
          JOIN conversation_members cm ON cm.conversation_uuid = m.conversation_uuid
          WHERE m.attachment_hash = a.hash AND cm.user_uuid = ?
        )
      )
    `).get(attachmentHash, userUuid, userUuid) as DbRow | undefined;
    const filename = path.join(manager.blobsDir, attachmentHash);
    if (!attachment || !fs.existsSync(filename)) throw new AppError(404, "FILE_NOT_FOUND", "文件不存在");
    return { attachment, filename };
  };

  const requireGroupOwner = (conversationUuid: string, userUuid: string) => {
    const membership = manager.db.prepare(`
      SELECT c.*, cm.member_role
      FROM conversations c
      JOIN conversation_members cm ON cm.conversation_uuid = c.uuid
      WHERE c.uuid = ? AND c.kind = 'group' AND cm.user_uuid = ?
    `).get(conversationUuid, userUuid) as DbRow | undefined;
    if (!membership) throw new AppError(404, "CONVERSATION_NOT_FOUND", "群聊不存在");
    if (membership.member_role !== "owner") {
      throw new AppError(403, "OWNER_REQUIRED", "只有群主可以管理群成员");
    }
    return membership;
  };

  const createDirectConversation = (firstUserUuid: string, secondUserUuid: string, createdBy: string) => {
    const pair = [firstUserUuid, secondUserUuid].sort();
    const pairKey = pair.join(":");
    const existing = manager.db.prepare(
      "SELECT conversation_uuid FROM direct_pairs WHERE pair_key = ?"
    ).get(pairKey) as { conversation_uuid: string } | undefined;
    if (existing) return { uuid: existing.conversation_uuid, created: false };

    const conversationUuid = randomUUID();
    const createdAt = now();
    manager.db.transaction(() => {
      manager.db.prepare(`
        INSERT INTO conversations(uuid, kind, name, created_by, created_at)
        VALUES (?, 'direct', NULL, ?, ?)
      `).run(conversationUuid, createdBy, createdAt);
      const insertMember = manager.db.prepare(`
        INSERT INTO conversation_members(conversation_uuid, user_uuid, joined_at, member_role)
        VALUES (?, ?, ?, 'member')
      `);
      insertMember.run(conversationUuid, pair[0], createdAt);
      insertMember.run(conversationUuid, pair[1], createdAt);
      manager.db.prepare(
        "INSERT INTO direct_pairs(pair_key, conversation_uuid) VALUES (?, ?)"
      ).run(pairKey, conversationUuid);
    })();
    return { uuid: conversationUuid, created: true };
  };

  const serializeMessage = (row: DbRow) => ({
    uuid: String(row.uuid),
    conversationUuid: String(row.conversation_uuid),
    senderUuid: String(row.sender_uuid),
    sender: row.username ? {
      uuid: String(row.sender_uuid),
      username: String(row.username),
      displayName: String(row.display_name),
      ...(row.sender_avatar_hash ? {
        avatarUrl: `/api/users/${String(row.sender_uuid)}/avatar?v=${String(row.sender_avatar_hash)}`
      } : {})
    } : undefined,
    kind: String(row.kind),
    content: String(row.content),
    attachmentHash: row.attachment_hash ? String(row.attachment_hash) : null,
    attachment: row.attachment_hash ? {
      hash: String(row.attachment_hash),
      filename: String(row.attachment_filename),
      mimeType: String(row.attachment_mime_type),
      size: Number(row.attachment_size),
      url: `/api/files/${String(row.attachment_hash)}`
    } : null,
    createdAt: String(row.created_at)
  });

  const broadcastToUsers = (userUuids: Iterable<string>, type: string, data: unknown) => {
    const recipients = new Set(userUuids);
    const payload = JSON.stringify({ type, data });
    for (const client of clients) {
      if (recipients.has(client.userUuid) && client.socket.readyState === client.socket.OPEN) {
        client.socket.send(payload);
      }
    }
  };

  const broadcastMessage = (message: ReturnType<typeof serializeMessage>) => {
    const members = manager.db.prepare(
      "SELECT user_uuid FROM conversation_members WHERE conversation_uuid = ?"
    ).all(message.conversationUuid) as Array<{ user_uuid: string }>;
    broadcastToUsers(members.map((member) => member.user_uuid), "message.created", message);
  };

  const auditHash = (entry: {
    moduleUuid: string;
    revision: number;
    actorUuid: string | null;
    operation: string;
    target: string;
    before: unknown;
    after: unknown;
    prevHash: string;
    createdAt: string;
  }) => createHmac("sha256", auditSecret).update(stableJson(entry)).digest("hex");

  const verifyModuleChain = (moduleUuid: string, expectedHead?: string) => {
    const changes = manager.db.prepare(`
      SELECT * FROM collaboration_changes WHERE module_uuid = ? ORDER BY revision ASC
    `).all(moduleUuid) as DbRow[];
    let previous = "0".repeat(64);
    for (const row of changes) {
      if (String(row.prev_hash) !== previous) return false;
      const calculated = auditHash({
        moduleUuid,
        revision: Number(row.revision),
        actorUuid: row.actor_uuid ? String(row.actor_uuid) : null,
        operation: String(row.operation),
        target: String(row.target),
        before: JSON.parse(String(row.before_json)),
        after: JSON.parse(String(row.after_json)),
        prevHash: previous,
        createdAt: String(row.created_at)
      });
      if (calculated !== String(row.entry_hash)) return false;
      previous = calculated;
    }
    return changes.length > 0 && (!expectedHead || previous === expectedHead);
  };

  const serializeModule = (row: DbRow) => ({
    id: String(row.uuid),
    conversationId: String(row.conversation_uuid),
    type: String(row.module_type),
    title: String(row.title),
    state: JSON.parse(String(row.state_json)),
    revision: Number(row.revision),
    headHash: String(row.head_hash),
    pinned: Boolean(row.pinned),
    createdBy: row.created_by ? String(row.created_by) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    chainValid: verifyModuleChain(String(row.uuid), String(row.head_hash))
  });

  const broadcastModule = (conversationUuid: string, moduleUuid: string, operation: string) => {
    const members = manager.db.prepare(
      "SELECT user_uuid FROM conversation_members WHERE conversation_uuid = ?"
    ).all(conversationUuid) as Array<{ user_uuid: string }>;
    broadcastToUsers(members.map((member) => member.user_uuid), "module.changed", {
      conversationUuid,
      moduleUuid,
      operation
    });
  };

  const createMessage = (conversationUuid: string, senderUuid: string, input: z.infer<typeof messageSchema>) => {
    requireMember(conversationUuid, senderUuid);
    if (input.attachmentHash) {
      const attachment = manager.db.prepare("SELECT 1 FROM attachments WHERE hash = ?").get(input.attachmentHash);
      if (!attachment) throw new AppError(400, "ATTACHMENT_NOT_FOUND", "附件不存在");
      const attachmentAccess = manager.db.prepare(`
        SELECT 1 FROM attachment_uploaders
        WHERE hash = ? AND user_uuid = ?
        UNION ALL
        SELECT 1 FROM messages
        WHERE attachment_hash = ? AND conversation_uuid = ?
        LIMIT 1
      `).get(input.attachmentHash, senderUuid, input.attachmentHash, conversationUuid);
      if (!attachmentAccess) {
        throw new AppError(403, "ATTACHMENT_FORBIDDEN", "不能引用未上传或未在当前会话共享的附件");
      }
    }
    const messageUuid = randomUUID();
    const createdAt = now();
    manager.db.prepare(`
      INSERT INTO messages(uuid, conversation_uuid, sender_uuid, kind, content, attachment_hash, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(messageUuid, conversationUuid, senderUuid, input.kind, input.content, input.attachmentHash ?? null, createdAt);
    const row = manager.db.prepare(`
      SELECT m.*, u.username, u.display_name, u.avatar_hash AS sender_avatar_hash,
             a.filename AS attachment_filename, a.mime_type AS attachment_mime_type,
             a.size AS attachment_size
      FROM messages m JOIN users u ON u.uuid = m.sender_uuid
      LEFT JOIN attachments a ON a.hash = m.attachment_hash
      WHERE m.uuid = ?
    `).get(messageUuid) as DbRow;
    const message = serializeMessage(row);
    broadcastMessage(message);
    return message;
  };

  app.get("/api/health", async () => ({
    data: { status: "ok", workspace: manager.activeId, timestamp: now() }
  }));

  app.post("/api/auth/register", async (request, reply) => {
    const body = z.object({
      username: usernameSchema,
      password: passwordSchema,
      displayName: z.string().trim().min(1).max(64).optional()
    }).parse(request.body);
    const uuid = randomUUID();
    const createdAt = now();
    const passwordHash = await bcrypt.hash(body.password, 12);
    let role: Role = "user";
    try {
      manager.db.transaction(() => {
        const count = Number((manager.db.prepare("SELECT count(*) AS count FROM users").get() as { count: number }).count);
        role = count === 0 ? "root" : "user";
        manager.db.prepare(`
          INSERT INTO users(
            uuid, username, password_hash, display_name, bio, role,
            allow_large_files, allow_many_files, created_at, updated_at
          ) VALUES (?, ?, ?, ?, '', ?, ?, ?, ?, ?)
        `).run(
          uuid,
          body.username,
          passwordHash,
          body.displayName ?? body.username,
          role,
          role === "root" ? 1 : 0,
          role === "root" ? 1 : 0,
          createdAt,
          createdAt
        );
      })();
    } catch (error) {
      if (isUniqueConstraint(error)) throw new AppError(409, "USERNAME_TAKEN", "用户名已被使用");
      throw error;
    }
    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + config.sessionDays * 86_400_000).toISOString();
    manager.db.prepare(`
      INSERT INTO sessions(token_hash, user_uuid, fingerprint_hash, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(hash(token), uuid, fingerprint(request), expiresAt, createdAt);
    reply.setCookie("omc_session", token, {
      httpOnly: true, sameSite: "lax", secure: config.secureCookies,
      path: "/", expires: new Date(expiresAt)
    });
    const user = manager.db.prepare("SELECT * FROM users WHERE uuid = ?").get(uuid) as DbRow;
    return reply.code(201).send({ data: { user: publicUser(user) } });
  });

  app.post("/api/auth/login", async (request, reply) => {
    const body = z.object({ username: usernameSchema, password: z.string().min(1).max(128) }).parse(request.body);
    const row = manager.db.prepare(
      "SELECT * FROM users WHERE username = ? COLLATE NOCASE AND status = 'active'"
    ).get(body.username) as DbRow | undefined;
    if (!row || !await bcrypt.compare(body.password, String(row.password_hash))) {
      throw new AppError(401, "INVALID_CREDENTIALS", "用户名或密码错误");
    }
    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + config.sessionDays * 86_400_000).toISOString();
    manager.db.prepare(`
      INSERT INTO sessions(token_hash, user_uuid, fingerprint_hash, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(hash(token), row.uuid, fingerprint(request), expiresAt, now());
    reply.setCookie("omc_session", token, {
      httpOnly: true, sameSite: "lax", secure: config.secureCookies,
      path: "/", expires: new Date(expiresAt)
    });
    return { data: { user: publicUser(row) } };
  });

  app.post("/api/auth/logout", async (request, reply) => {
    const auth = authenticate(request);
    manager.db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(auth.tokenHash);
    reply.clearCookie("omc_session", { path: "/" });
    return { data: { success: true } };
  });

  const meHandler = async (request: FastifyRequest) => ({ data: { user: authenticate(request).user } });
  app.get("/api/auth/me", meHandler);
  app.get("/api/auth/session", meHandler);
  app.get("/api/session", meHandler);

  app.patch("/api/users/me", async (request) => {
    const auth = authenticate(request);
    const body = z.object({
      username: usernameSchema.optional(),
      displayName: z.string().trim().min(1).max(64).optional(),
      bio: z.string().max(500).optional()
    }).refine((value) => Object.keys(value).length > 0, "至少提供一个修改项").parse(request.body);
    const current = manager.db.prepare("SELECT * FROM users WHERE uuid = ?").get(auth.user.uuid) as DbRow;
    try {
      manager.db.prepare(`
        UPDATE users SET username = ?, display_name = ?, bio = ?, updated_at = ? WHERE uuid = ?
      `).run(
        body.username ?? current.username,
        body.displayName ?? current.display_name,
        body.bio ?? current.bio,
        now(),
        auth.user.uuid
      );
    } catch (error) {
      if (isUniqueConstraint(error)) throw new AppError(409, "USERNAME_TAKEN", "用户名已被使用");
      throw error;
    }
    const updated = manager.db.prepare("SELECT * FROM users WHERE uuid = ?").get(auth.user.uuid) as DbRow;
    return { data: { user: publicUser(updated) } };
  });

  app.post("/api/users/me/avatar", async (request, reply) => {
    const auth = authenticate(request);
    const part = await request.file();
    if (!part) throw new AppError(400, "AVATAR_REQUIRED", "请选择头像图片");
    if (!avatarMimeTypes.has(part.mimetype)) {
      part.file.resume();
      throw new AppError(415, "INVALID_AVATAR_TYPE", "头像仅支持 JPEG、PNG、WebP 或 GIF");
    }

    const temporary = path.join(config.dataDir, `.avatar-${randomUUID()}`);
    const digest = createHash("sha256");
    let size = 0;
    const sink = fs.createWriteStream(temporary, { mode: 0o600 });
    part.file.on("data", (chunk: Buffer) => {
      digest.update(chunk);
      size += chunk.length;
      if (size > maxAvatarBytes) part.file.destroy(new AppError(413, "AVATAR_TOO_LARGE", "头像不能超过 5 MB"));
    });
    try {
      await pipeline(part.file, sink);
      if (part.file.truncated || size > maxAvatarBytes) {
        throw new AppError(413, "AVATAR_TOO_LARGE", "头像不能超过 5 MB");
      }
      const sha256 = digest.digest("hex");
      const destination = path.join(manager.blobsDir, sha256);
      if (fs.existsSync(destination)) fs.unlinkSync(temporary);
      else fs.renameSync(temporary, destination);
      const createdAt = now();
      manager.db.transaction(() => {
        manager.db.prepare(`
          INSERT OR IGNORE INTO attachments(hash, filename, mime_type, size, created_by, created_at)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(sha256, part.filename || "avatar", part.mimetype, size, auth.user.uuid, createdAt);
        manager.db.prepare(`
          INSERT OR IGNORE INTO attachment_uploaders(hash, user_uuid, created_at) VALUES (?, ?, ?)
        `).run(sha256, auth.user.uuid, createdAt);
        manager.db.prepare("UPDATE users SET avatar_hash = ?, updated_at = ? WHERE uuid = ?")
          .run(sha256, createdAt, auth.user.uuid);
      })();
      const updated = manager.db.prepare("SELECT * FROM users WHERE uuid = ?").get(auth.user.uuid) as DbRow;
      return reply.code(201).send({ data: { user: publicUser(updated) } });
    } catch (error) {
      if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
      throw error;
    }
  });

  app.delete("/api/users/me/avatar", async (request, reply) => {
    const auth = authenticate(request);
    manager.db.prepare("UPDATE users SET avatar_hash = NULL, updated_at = ? WHERE uuid = ?")
      .run(now(), auth.user.uuid);
    return reply.code(204).send();
  });

  app.get("/api/users/:id/avatar", async (request, reply) => {
    authenticate(request);
    const { id } = z.object({ id: uuidSchema }).parse(request.params);
    const avatar = manager.db.prepare(`
      SELECT a.* FROM users u
      JOIN attachments a ON a.hash = u.avatar_hash
      WHERE u.uuid = ?
    `).get(id) as DbRow | undefined;
    if (!avatar) throw new AppError(404, "AVATAR_NOT_FOUND", "头像不存在");
    const filename = path.join(manager.blobsDir, String(avatar.hash));
    if (!fs.existsSync(filename)) throw new AppError(404, "AVATAR_NOT_FOUND", "头像不存在");
    reply.header("Content-Type", String(avatar.mime_type));
    reply.header("Content-Length", String(avatar.size));
    reply.header("Content-Disposition", "inline");
    reply.header("Cache-Control", "private, max-age=31536000, immutable");
    reply.header("X-Content-Type-Options", "nosniff");
    return reply.send(fs.createReadStream(filename));
  });

  app.get("/api/users/search", async (request) => {
    const auth = authenticate(request);
    const { q } = z.object({ q: z.string().trim().min(1).max(64) }).parse(request.query);
    const row = manager.db.prepare(`
      SELECT * FROM users WHERE uuid = ? OR username = ? COLLATE NOCASE LIMIT 1
    `).get(q, q) as DbRow | undefined;
    return { data: { user: row && row.uuid !== auth.user.uuid ? publicUser(row) : null } };
  });

  app.get("/api/contacts", async (request) => {
    const auth = authenticate(request);
    const rows = manager.db.prepare(`
      SELECT u.* FROM friendships f
      JOIN users u ON u.uuid = CASE WHEN f.user_a = ? THEN f.user_b ELSE f.user_a END
      WHERE f.user_a = ? OR f.user_b = ? ORDER BY u.display_name COLLATE NOCASE
    `).all(auth.user.uuid, auth.user.uuid, auth.user.uuid) as DbRow[];
    return { data: { contacts: rows.map(publicUser) } };
  });

  app.get("/api/contacts/requests", async (request) => {
    const auth = authenticate(request);
    const rows = manager.db.prepare(`
      SELECT r.*, fu.username AS from_username, fu.display_name AS from_display_name,
             fu.avatar_hash AS from_avatar_hash, fu.bio AS from_bio,
             fu.role AS from_role, fu.created_at AS from_created_at,
             tu.username AS to_username, tu.display_name AS to_display_name,
             tu.avatar_hash AS to_avatar_hash, tu.bio AS to_bio,
             tu.role AS to_role, tu.created_at AS to_created_at
      FROM friend_requests r
      JOIN users fu ON fu.uuid = r.from_user JOIN users tu ON tu.uuid = r.to_user
      WHERE (r.from_user = ? OR r.to_user = ?) AND r.status = 'pending'
      ORDER BY r.created_at DESC
    `).all(auth.user.uuid, auth.user.uuid) as DbRow[];
    return {
      data: {
        requests: rows.map((row) => ({
          uuid: row.uuid, status: row.status, createdAt: row.created_at,
          direction: row.from_user === auth.user.uuid ? "outgoing" : "incoming",
          from: publicUser({
            uuid: row.from_user, username: row.from_username, display_name: row.from_display_name,
            avatar_hash: row.from_avatar_hash, bio: row.from_bio,
            role: row.from_role, created_at: row.from_created_at
          }),
          to: publicUser({
            uuid: row.to_user, username: row.to_username, display_name: row.to_display_name,
            avatar_hash: row.to_avatar_hash, bio: row.to_bio,
            role: row.to_role, created_at: row.to_created_at
          })
        }))
      }
    };
  });

  app.post("/api/contacts/requests", async (request, reply) => {
    const auth = authenticate(request);
    const body = z.object({ identifier: z.string().trim().min(1).max(64) }).parse(request.body);
    const target = manager.db.prepare(
      "SELECT * FROM users WHERE uuid = ? OR username = ? COLLATE NOCASE LIMIT 1"
    ).get(body.identifier, body.identifier) as DbRow | undefined;
    if (!target) throw new AppError(404, "USER_NOT_FOUND", "未找到用户");
    if (target.uuid === auth.user.uuid) throw new AppError(400, "SELF_REQUEST", "不能添加自己为好友");
    const [userA, userB] = [auth.user.uuid, String(target.uuid)].sort();
    if (manager.db.prepare("SELECT 1 FROM friendships WHERE user_a = ? AND user_b = ?").get(userA, userB)) {
      throw new AppError(409, "ALREADY_FRIENDS", "已经是好友");
    }
    const inverse = manager.db.prepare(`
      SELECT uuid FROM friend_requests WHERE from_user = ? AND to_user = ? AND status = 'pending'
    `).get(target.uuid, auth.user.uuid) as { uuid: string } | undefined;
    if (inverse) throw new AppError(409, "INCOMING_REQUEST_EXISTS", "对方已向你发送好友申请");
    const requestUuid = randomUUID();
    try {
      manager.db.prepare(`
        INSERT INTO friend_requests(uuid, from_user, to_user, status, created_at)
        VALUES (?, ?, ?, 'pending', ?)
      `).run(requestUuid, auth.user.uuid, target.uuid, now());
    } catch (error) {
      if (isUniqueConstraint(error)) throw new AppError(409, "REQUEST_EXISTS", "好友申请已存在");
      throw error;
    }
    return reply.code(201).send({ data: { uuid: requestUuid, status: "pending" } });
  });

  const respondFriendRequest = (requestUuid: string, userUuid: string, action: "accept" | "reject") => {
    const row = manager.db.prepare(`
      SELECT * FROM friend_requests WHERE uuid = ? AND to_user = ?
    `).get(requestUuid, userUuid) as DbRow | undefined;
    if (!row) throw new AppError(404, "REQUEST_NOT_FOUND", "好友申请不存在");
    const targetStatus = action === "accept" ? "accepted" : "rejected";
    if (row.status !== "pending") {
      if (row.status !== targetStatus) {
        throw new AppError(409, "REQUEST_ALREADY_RESPONDED", "好友申请已经处理");
      }
      const pairKey = [String(row.from_user), String(row.to_user)].sort().join(":");
      const direct = manager.db.prepare(
        "SELECT conversation_uuid FROM direct_pairs WHERE pair_key = ?"
      ).get(pairKey) as { conversation_uuid: string } | undefined;
      return { status: targetStatus, conversationUuid: direct?.conversation_uuid ?? null };
    }
    let conversationUuid: string | null = null;
    manager.db.transaction(() => {
      manager.db.prepare(`
        UPDATE friend_requests SET status = ?, responded_at = ?
        WHERE uuid = ? AND status = 'pending'
      `).run(targetStatus, now(), requestUuid);
      if (action === "accept") {
        const fromUser = String(row.from_user);
        const toUser = String(row.to_user);
        const userA = fromUser < toUser ? fromUser : toUser;
        const userB = fromUser < toUser ? toUser : fromUser;
        manager.db.prepare(`
          INSERT OR IGNORE INTO friendships(user_a, user_b, created_at) VALUES (?, ?, ?)
        `).run(userA, userB, now());
        conversationUuid = createDirectConversation(userA, userB, userUuid).uuid;
      }
    })();
    if (action === "accept" && conversationUuid) {
      broadcastToUsers(
        [String(row.from_user), String(row.to_user)],
        "conversation.updated",
        { conversationUuid },
      );
    }
    return { status: targetStatus, conversationUuid };
  };

  for (const action of ["accept", "reject"] as const) {
    app.post(`/api/contacts/requests/:id/${action}`, async (request) => {
      const auth = authenticate(request);
      const { id } = z.object({ id: uuidSchema }).parse(request.params);
      const result = respondFriendRequest(id, auth.user.uuid, action);
      return { data: { uuid: id, ...result } };
    });
  }

  app.patch("/api/contacts/requests/:id", async (request) => {
    const auth = authenticate(request);
    const { id } = z.object({ id: uuidSchema }).parse(request.params);
    const { action } = z.object({ action: z.enum(["accept", "reject"]) }).parse(request.body);
    const result = respondFriendRequest(id, auth.user.uuid, action);
    return { data: { uuid: id, ...result } };
  });

  app.delete("/api/contacts/:id", async (request, reply) => {
    const auth = authenticate(request);
    const { id } = z.object({ id: uuidSchema }).parse(request.params);
    const [userA, userB] = [auth.user.uuid, id].sort();
    const result = manager.db.prepare("DELETE FROM friendships WHERE user_a = ? AND user_b = ?").run(userA, userB);
    if (!result.changes) throw new AppError(404, "CONTACT_NOT_FOUND", "联系人不存在");
    return reply.code(204).send();
  });

  app.get("/api/conversations", async (request) => {
    const auth = authenticate(request);
    const conversations = manager.db.prepare(`
      SELECT c.*,
        (SELECT content FROM messages WHERE conversation_uuid = c.uuid ORDER BY created_at DESC, uuid DESC LIMIT 1) AS last_content,
        (SELECT created_at FROM messages WHERE conversation_uuid = c.uuid ORDER BY created_at DESC, uuid DESC LIMIT 1) AS last_message_at
      FROM conversations c JOIN conversation_members cm ON cm.conversation_uuid = c.uuid
      WHERE cm.user_uuid = ? ORDER BY COALESCE(last_message_at, c.created_at) DESC
    `).all(auth.user.uuid) as DbRow[];
    const memberStatement = manager.db.prepare(`
      SELECT u.*, cm.member_role FROM conversation_members cm JOIN users u ON u.uuid = cm.user_uuid
      WHERE cm.conversation_uuid = ? ORDER BY u.display_name COLLATE NOCASE
    `);
    return {
      data: {
        conversations: conversations.map((conversation) => ({
          uuid: conversation.uuid,
          kind: conversation.kind,
          name: conversation.name,
          createdBy: conversation.created_by,
          createdAt: conversation.created_at,
          lastMessage: conversation.last_message_at ? {
            content: conversation.last_content, createdAt: conversation.last_message_at
          } : null,
          members: (memberStatement.all(conversation.uuid) as DbRow[]).map(conversationMember)
        }))
      }
    };
  });

  app.post("/api/conversations/direct", async (request, reply) => {
    const auth = authenticate(request);
    const body = z.object({ userId: z.string().min(1).max(64).optional(), identifier: z.string().min(1).max(64).optional() })
      .refine((value) => value.userId || value.identifier, "缺少用户标识").parse(request.body);
    const identifier = body.userId ?? body.identifier;
    const target = manager.db.prepare(
      "SELECT * FROM users WHERE uuid = ? OR username = ? COLLATE NOCASE LIMIT 1"
    ).get(identifier, identifier) as DbRow | undefined;
    if (!target || target.uuid === auth.user.uuid) throw new AppError(404, "USER_NOT_FOUND", "未找到用户");
    const targetUuid = String(target.uuid);
    const pair: [string, string] = auth.user.uuid < targetUuid
      ? [auth.user.uuid, targetUuid]
      : [targetUuid, auth.user.uuid];
    const friendship = manager.db.prepare(
      "SELECT 1 FROM friendships WHERE user_a = ? AND user_b = ?"
    ).get(pair[0], pair[1]);
    if (!friendship) throw new AppError(403, "NOT_FRIENDS", "只能与好友创建私聊");
    const direct = createDirectConversation(pair[0], pair[1], auth.user.uuid);
    if (!direct.created) return { data: direct };
    return reply.code(201).send({ data: direct });
  });

  app.post("/api/conversations/groups", async (request, reply) => {
    const auth = authenticate(request);
    const body = z.object({
      name: z.string().trim().min(1).max(80),
      memberIds: z.array(uuidSchema).min(1).max(499)
    }).parse(request.body);
    const requestedMembers = [...new Set(body.memberIds)].filter((id) => id !== auth.user.uuid);
    if (requestedMembers.length === 0) {
      throw new AppError(400, "MEMBERS_REQUIRED", "群聊至少需要一位其他成员");
    }
    const friendRows = manager.db.prepare(`
      SELECT CASE WHEN user_a = ? THEN user_b ELSE user_a END AS friend_uuid
      FROM friendships WHERE user_a = ? OR user_b = ?
    `).all(auth.user.uuid, auth.user.uuid, auth.user.uuid) as Array<{ friend_uuid: string }>;
    const friendIds = new Set(friendRows.map((row) => row.friend_uuid));
    if (requestedMembers.some((id) => !friendIds.has(id))) {
      throw new AppError(403, "MEMBERS_NOT_FRIENDS", "普通用户只能邀请自己的好友");
    }
    const memberIds = [auth.user.uuid, ...requestedMembers];
    const conversationUuid = randomUUID();
    const createdAt = now();
    manager.db.transaction(() => {
      manager.db.prepare(`
        INSERT INTO conversations(uuid, kind, name, created_by, created_at) VALUES (?, 'group', ?, ?, ?)
      `).run(conversationUuid, body.name, auth.user.uuid, createdAt);
      const insert = manager.db.prepare(`
        INSERT INTO conversation_members(conversation_uuid, user_uuid, joined_at, member_role)
        VALUES (?, ?, ?, ?)
      `);
      for (const memberId of memberIds) {
        insert.run(conversationUuid, memberId, createdAt, memberId === auth.user.uuid ? "owner" : "member");
      }
    })();
    broadcastToUsers(memberIds, "conversation.updated", { conversationUuid });
    return reply.code(201).send({
      data: { uuid: conversationUuid, name: body.name, memberIds, createdBy: auth.user.uuid }
    });
  });

  app.patch("/api/conversations/:id/members/:userId/role", async (request) => {
    const auth = authenticate(request);
    const { id, userId } = z.object({ id: uuidSchema, userId: uuidSchema }).parse(request.params);
    const { role } = z.object({ role: groupMemberRoleSchema }).parse(request.body);
    const conversation = requireGroupOwner(id, auth.user.uuid);
    if (userId === conversation.created_by) {
      throw new AppError(409, "OWNER_ROLE_IMMUTABLE", "不能修改群主身份");
    }
    const result = manager.db.prepare(`
      UPDATE conversation_members SET member_role = ?
      WHERE conversation_uuid = ? AND user_uuid = ?
    `).run(role, id, userId);
    if (!result.changes) throw new AppError(404, "MEMBER_NOT_FOUND", "群成员不存在");
    const memberRows = manager.db.prepare(
      "SELECT user_uuid FROM conversation_members WHERE conversation_uuid = ?"
    ).all(id) as Array<{ user_uuid: string }>;
    broadcastToUsers(
      memberRows.map((member) => member.user_uuid),
      "conversation.updated",
      { conversationUuid: id, userUuid: userId, role },
    );
    return { data: { conversationUuid: id, userUuid: userId, role } };
  });

  app.post("/api/conversations/:id/members", async (request, reply) => {
    const auth = authenticate(request);
    const { id } = z.object({ id: uuidSchema }).parse(request.params);
    requireGroupOwner(id, auth.user.uuid);
    const { memberIds } = z.object({
      memberIds: z.array(uuidSchema).min(1).max(499)
    }).parse(request.body);
    const requestedIds = [...new Set(memberIds)].filter((memberId) => memberId !== auth.user.uuid);
    const existingRows = manager.db.prepare(
      "SELECT user_uuid FROM conversation_members WHERE conversation_uuid = ?"
    ).all(id) as Array<{ user_uuid: string }>;
    const existingIds = new Set(existingRows.map((member) => member.user_uuid));
    const addedIds = requestedIds.filter((memberId) => !existingIds.has(memberId));
    if (existingIds.size + addedIds.length > 500) {
      throw new AppError(400, "GROUP_TOO_LARGE", "群聊成员不能超过 500 人");
    }
    if (addedIds.length) {
      const placeholders = addedIds.map(() => "?").join(",");
      const found = Number((manager.db.prepare(
        `SELECT count(*) AS count FROM users WHERE uuid IN (${placeholders})`
      ).get(...addedIds) as { count: number }).count);
      if (found !== addedIds.length) throw new AppError(400, "INVALID_MEMBERS", "包含不存在的用户");

      if (auth.user.role === "user") {
        const friendRows = manager.db.prepare(`
          SELECT CASE WHEN user_a = ? THEN user_b ELSE user_a END AS friend_uuid
          FROM friendships WHERE user_a = ? OR user_b = ?
        `).all(auth.user.uuid, auth.user.uuid, auth.user.uuid) as Array<{ friend_uuid: string }>;
        const friendIds = new Set(friendRows.map((row) => row.friend_uuid));
        if (addedIds.some((memberId) => !friendIds.has(memberId))) {
          throw new AppError(403, "MEMBERS_NOT_FRIENDS", "只能邀请自己的好友加入群聊");
        }
      }

      const joinedAt = now();
      const insert = manager.db.prepare(`
        INSERT INTO conversation_members(conversation_uuid, user_uuid, joined_at, member_role)
        VALUES (?, ?, ?, 'member')
      `);
      manager.db.transaction(() => {
        for (const memberId of addedIds) insert.run(id, memberId, joinedAt);
      })();
    }

    const memberRows = manager.db.prepare(`
      SELECT u.*, cm.member_role
      FROM conversation_members cm JOIN users u ON u.uuid = cm.user_uuid
      WHERE cm.conversation_uuid = ? ORDER BY u.display_name COLLATE NOCASE
    `).all(id) as DbRow[];
    const allMemberIds = memberRows.map((member) => String(member.uuid));
    broadcastToUsers(allMemberIds, "conversation.updated", { conversationUuid: id });
    return reply.code(addedIds.length ? 201 : 200).send({
      data: { conversationUuid: id, members: memberRows.map(conversationMember) }
    });
  });

  app.delete("/api/conversations/:id/members/:userId", async (request, reply) => {
    const auth = authenticate(request);
    const { id, userId } = z.object({ id: uuidSchema, userId: uuidSchema }).parse(request.params);
    const conversation = requireGroupOwner(id, auth.user.uuid);
    if (userId === conversation.created_by) {
      throw new AppError(409, "OWNER_CANNOT_LEAVE", "群主不能移除自己，请解散群聊");
    }
    const result = manager.db.prepare(`
      DELETE FROM conversation_members WHERE conversation_uuid = ? AND user_uuid = ?
    `).run(id, userId);
    if (!result.changes) throw new AppError(404, "MEMBER_NOT_FOUND", "群成员不存在");
    const remainingRows = manager.db.prepare(
      "SELECT user_uuid FROM conversation_members WHERE conversation_uuid = ?"
    ).all(id) as Array<{ user_uuid: string }>;
    broadcastToUsers(
      remainingRows.map((member) => member.user_uuid),
      "conversation.updated",
      { conversationUuid: id },
    );
    broadcastToUsers([userId], "conversation.removed", { conversationUuid: id });
    return reply.code(204).send();
  });

  app.delete("/api/conversations/:id", async (request, reply) => {
    const auth = authenticate(request);
    const { id } = z.object({ id: uuidSchema }).parse(request.params);
    requireGroupOwner(id, auth.user.uuid);
    const memberRows = manager.db.prepare(
      "SELECT user_uuid FROM conversation_members WHERE conversation_uuid = ?"
    ).all(id) as Array<{ user_uuid: string }>;
    manager.db.prepare("DELETE FROM conversations WHERE uuid = ?").run(id);
    broadcastToUsers(
      memberRows.map((member) => member.user_uuid),
      "conversation.removed",
      { conversationUuid: id },
    );
    return reply.code(204).send();
  });

  app.get("/api/conversations/:id/messages", async (request) => {
    const auth = authenticate(request);
    const { id } = z.object({ id: uuidSchema }).parse(request.params);
    const { cursor, limit } = z.object({
      cursor: z.string().datetime().optional(),
      limit: z.coerce.number().int().min(1).max(100).default(50)
    }).parse(request.query);
    requireMember(id, auth.user.uuid);
    const rows = manager.db.prepare(`
      SELECT m.*, u.username, u.display_name, u.avatar_hash AS sender_avatar_hash,
             a.filename AS attachment_filename, a.mime_type AS attachment_mime_type,
             a.size AS attachment_size
      FROM messages m JOIN users u ON u.uuid = m.sender_uuid
      LEFT JOIN attachments a ON a.hash = m.attachment_hash
      WHERE m.conversation_uuid = ? AND (? IS NULL OR m.created_at < ?)
      ORDER BY m.created_at DESC, m.uuid DESC LIMIT ?
    `).all(id, cursor ?? null, cursor ?? null, limit + 1) as DbRow[];
    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit);
    return {
      data: {
        messages: page.map(serializeMessage).reverse(),
        nextCursor: hasMore ? String(page[page.length - 1]?.created_at) : null
      }
    };
  });

  app.post("/api/conversations/:id/messages", async (request, reply) => {
    const auth = authenticate(request);
    const { id } = z.object({ id: uuidSchema }).parse(request.params);
    const input = messageSchema.parse(request.body);
    return reply.code(201).send({ data: { message: createMessage(id, auth.user.uuid, input) } });
  });

  app.get("/api/conversations/:id/modules", async (request) => {
    const auth = authenticate(request);
    const { id } = z.object({ id: uuidSchema }).parse(request.params);
    requireMember(id, auth.user.uuid);
    const rows = manager.db.prepare(`
      SELECT * FROM collaboration_modules
      WHERE conversation_uuid = ? AND archived_at IS NULL
      ORDER BY pinned DESC, created_at ASC
    `).all(id) as DbRow[];
    return { data: { modules: rows.map(serializeModule) } };
  });

  app.post("/api/conversations/:id/modules", async (request, reply) => {
    const auth = authenticate(request);
    const { id } = z.object({ id: uuidSchema }).parse(request.params);
    const body = z.object({
      type: moduleTypeSchema,
      title: z.string().trim().min(1).max(120),
      pinned: z.boolean().default(true)
    }).parse(request.body);
    requireMember(id, auth.user.uuid);
    const conversation = manager.db.prepare("SELECT kind FROM conversations WHERE uuid = ?").get(id) as DbRow | undefined;
    if (!conversation || conversation.kind !== "group") {
      throw new AppError(400, "GROUP_MODULES_ONLY", "协作模块仅可添加到群聊");
    }
    const moduleUuid = randomUUID();
    const createdAt = now();
    const state = defaultModuleState(body.type);
    const prevHash = "0".repeat(64);
    const after = { type: body.type, title: body.title, state, pinned: body.pinned };
    const entryHash = auditHash({
      moduleUuid,
      revision: 1,
      actorUuid: auth.user.uuid,
      operation: "module.create",
      target: "module",
      before: null,
      after,
      prevHash,
      createdAt
    });
    const changeUuid = randomUUID();
    manager.db.transaction(() => {
      manager.db.prepare(`
        INSERT INTO collaboration_modules(
          uuid, conversation_uuid, module_type, title, state_json, revision, head_hash,
          pinned, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)
      `).run(
        moduleUuid, id, body.type, body.title, stableJson(state), entryHash,
        body.pinned ? 1 : 0, auth.user.uuid, createdAt, createdAt
      );
      manager.db.prepare(`
        INSERT INTO collaboration_changes(
          uuid, module_uuid, revision, actor_uuid, operation, target,
          before_json, after_json, prev_hash, entry_hash, created_at
        ) VALUES (?, ?, 1, ?, 'module.create', 'module', ?, ?, ?, ?, ?)
      `).run(changeUuid, moduleUuid, auth.user.uuid, "null", stableJson(after), prevHash, entryHash, createdAt);
    })();
    const row = manager.db.prepare("SELECT * FROM collaboration_modules WHERE uuid = ?").get(moduleUuid) as DbRow;
    broadcastModule(id, moduleUuid, "module.create");
    return reply.code(201).send({ data: { module: serializeModule(row) } });
  });

  app.post("/api/conversations/:conversationId/modules/:moduleId/changes", async (request) => {
    const auth = authenticate(request);
    const { conversationId, moduleId } = z.object({
      conversationId: uuidSchema,
      moduleId: uuidSchema
    }).parse(request.params);
    const body = z.object({
      expectedRevision: z.number().int().min(1),
      change: moduleActionSchema
    }).parse(request.body);
    requireMember(conversationId, auth.user.uuid);
    const row = manager.db.prepare(`
      SELECT * FROM collaboration_modules
      WHERE uuid = ? AND conversation_uuid = ? AND archived_at IS NULL
    `).get(moduleId, conversationId) as DbRow | undefined;
    if (!row) throw new AppError(404, "MODULE_NOT_FOUND", "协作模块不存在");
    if (Number(row.revision) !== body.expectedRevision) {
      throw new AppError(409, "MODULE_REVISION_CONFLICT", "内容已被其他成员修改，请刷新后重试");
    }
    if (!verifyModuleChain(moduleId, String(row.head_hash))) {
      throw new AppError(409, "AUDIT_CHAIN_INVALID", "审计链校验失败，模块已锁定为只读");
    }
    const createdAt = now();
    const changed = applyModuleAction(
      moduleTypeSchema.parse(row.module_type),
      JSON.parse(String(row.state_json)),
      String(row.title),
      Boolean(row.pinned),
      body.change,
      { uuid: auth.user.uuid, displayName: auth.user.displayName, createdAt }
    );
    const revision = Number(row.revision) + 1;
    const prevHash = String(row.head_hash);
    const entryHash = auditHash({
      moduleUuid: moduleId,
      revision,
      actorUuid: auth.user.uuid,
      operation: body.change.action,
      target: changed.target,
      before: changed.before,
      after: changed.after,
      prevHash,
      createdAt
    });
    manager.db.transaction(() => {
      const update = manager.db.prepare(`
        UPDATE collaboration_modules
        SET title = ?, state_json = ?, pinned = ?, revision = ?, head_hash = ?, updated_at = ?
        WHERE uuid = ? AND revision = ?
      `).run(
        changed.title, stableJson(changed.state), changed.pinned ? 1 : 0,
        revision, entryHash, createdAt, moduleId, body.expectedRevision
      );
      if (!update.changes) throw new AppError(409, "MODULE_REVISION_CONFLICT", "内容已被其他成员修改，请刷新后重试");
      manager.db.prepare(`
        INSERT INTO collaboration_changes(
          uuid, module_uuid, revision, actor_uuid, operation, target,
          before_json, after_json, prev_hash, entry_hash, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        randomUUID(), moduleId, revision, auth.user.uuid, body.change.action, changed.target,
        stableJson(changed.before), stableJson(changed.after), prevHash, entryHash, createdAt
      );
    })();
    const updated = manager.db.prepare("SELECT * FROM collaboration_modules WHERE uuid = ?").get(moduleId) as DbRow;
    broadcastModule(conversationId, moduleId, body.change.action);
    return { data: { module: serializeModule(updated) } };
  });

  app.get("/api/conversations/:conversationId/modules/:moduleId/history", async (request) => {
    const auth = authenticate(request);
    const { conversationId, moduleId } = z.object({
      conversationId: uuidSchema,
      moduleId: uuidSchema
    }).parse(request.params);
    const { target } = z.object({ target: z.string().max(200).optional() }).parse(request.query);
    requireMember(conversationId, auth.user.uuid);
    const moduleRow = manager.db.prepare(`
      SELECT * FROM collaboration_modules WHERE uuid = ? AND conversation_uuid = ?
    `).get(moduleId, conversationId) as DbRow | undefined;
    if (!moduleRow) throw new AppError(404, "MODULE_NOT_FOUND", "协作模块不存在");
    const rows = manager.db.prepare(`
      SELECT cc.*, u.username, u.display_name
      FROM collaboration_changes cc
      LEFT JOIN users u ON u.uuid = cc.actor_uuid
      WHERE cc.module_uuid = ? AND (? IS NULL OR cc.target = ?)
      ORDER BY cc.revision DESC LIMIT 200
    `).all(moduleId, target ?? null, target ?? null) as DbRow[];
    return {
      data: {
        chainValid: verifyModuleChain(moduleId, String(moduleRow.head_hash)),
        changes: rows.map((change) => ({
          id: String(change.uuid),
          revision: Number(change.revision),
          actor: change.actor_uuid ? {
            id: String(change.actor_uuid),
            username: String(change.username ?? "deleted"),
            displayName: String(change.display_name ?? "Deleted user")
          } : null,
          operation: String(change.operation),
          target: String(change.target),
          before: JSON.parse(String(change.before_json)),
          after: JSON.parse(String(change.after_json)),
          prevHash: String(change.prev_hash),
          hash: String(change.entry_hash),
          createdAt: String(change.created_at)
        }))
      }
    };
  });

  app.delete("/api/conversations/:conversationId/modules/:moduleId", async (request, reply) => {
    const auth = authenticate(request);
    const { conversationId, moduleId } = z.object({
      conversationId: uuidSchema,
      moduleId: uuidSchema
    }).parse(request.params);
    requireMember(conversationId, auth.user.uuid);
    const row = manager.db.prepare(`
      SELECT * FROM collaboration_modules
      WHERE uuid = ? AND conversation_uuid = ? AND archived_at IS NULL
    `).get(moduleId, conversationId) as DbRow | undefined;
    if (!row) throw new AppError(404, "MODULE_NOT_FOUND", "协作模块不存在");
    if (!verifyModuleChain(moduleId, String(row.head_hash))) {
      throw new AppError(409, "AUDIT_CHAIN_INVALID", "审计链校验失败，不能归档模块");
    }
    const revision = Number(row.revision) + 1;
    const createdAt = now();
    const prevHash = String(row.head_hash);
    const entryHash = auditHash({
      moduleUuid: moduleId,
      revision,
      actorUuid: auth.user.uuid,
      operation: "module.archive",
      target: "module",
      before: { archived: false },
      after: { archived: true },
      prevHash,
      createdAt
    });
    manager.db.transaction(() => {
      manager.db.prepare(`
        UPDATE collaboration_modules
        SET archived_at = ?, pinned = 0, revision = ?, head_hash = ?, updated_at = ?
        WHERE uuid = ?
      `).run(createdAt, revision, entryHash, createdAt, moduleId);
      manager.db.prepare(`
        INSERT INTO collaboration_changes(
          uuid, module_uuid, revision, actor_uuid, operation, target,
          before_json, after_json, prev_hash, entry_hash, created_at
        ) VALUES (?, ?, ?, ?, 'module.archive', 'module', ?, ?, ?, ?, ?)
      `).run(
        randomUUID(), moduleId, revision, auth.user.uuid,
        stableJson({ archived: false }), stableJson({ archived: true }), prevHash, entryHash, createdAt
      );
    })();
    broadcastModule(conversationId, moduleId, "module.archive");
    return reply.code(204).send();
  });

  app.post("/api/files", async (request, reply) => {
    const auth = authenticate(request);
    const declaredSize = Number(request.headers["x-file-size"] ?? 0);
    const batchCount = Number(request.headers["x-upload-batch-count"] ?? 1);
    if (!Number.isSafeInteger(batchCount) || batchCount < 1 || batchCount > 500) {
      throw new AppError(400, "INVALID_BATCH_COUNT", "文件批次数量无效");
    }
    if (batchCount > manyFilesThreshold && !auth.user.allowManyFiles) {
      throw new AppError(403, "MANY_FILES_PERMISSION_REQUIRED", "一次发送超过 20 个文件需要管理员授权");
    }
    if (Number.isFinite(declaredSize) && declaredSize > largeFileThreshold && !auth.user.allowLargeFiles) {
      throw new AppError(403, "LARGE_FILE_PERMISSION_REQUIRED", "超过 2 GiB 的文件需要管理员授权");
    }
    const part = await request.file();
    if (!part) throw new AppError(400, "FILE_REQUIRED", "请选择文件");
    const temporary = path.join(config.dataDir, `.upload-${randomUUID()}`);
    const digest = createHash("sha256");
    let size = 0;
    const sink = fs.createWriteStream(temporary, { mode: 0o600 });
    part.file.on("data", (chunk: Buffer) => {
      digest.update(chunk);
      size += chunk.length;
      if (size > largeFileThreshold && !auth.user.allowLargeFiles) {
        part.file.destroy(new AppError(403, "LARGE_FILE_PERMISSION_REQUIRED", "超过 2 GiB 的文件需要管理员授权"));
      }
    });
    try {
      await pipeline(part.file, sink);
      if (part.file.truncated) throw new AppError(413, "FILE_TOO_LARGE", "文件超过大小限制");
      const sha256 = digest.digest("hex");
      const destination = path.join(manager.blobsDir, sha256);
      if (fs.existsSync(destination)) fs.unlinkSync(temporary);
      else fs.renameSync(temporary, destination);
      const createdAt = now();
      manager.db.transaction(() => {
        manager.db.prepare(`
          INSERT OR IGNORE INTO attachments(hash, filename, mime_type, size, created_by, created_at)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(sha256, part.filename || "file", part.mimetype || "application/octet-stream", size, auth.user.uuid, createdAt);
        manager.db.prepare(`
          INSERT OR IGNORE INTO attachment_uploaders(hash, user_uuid, created_at) VALUES (?, ?, ?)
        `).run(sha256, auth.user.uuid, createdAt);
      })();
      const attachment = manager.db.prepare("SELECT * FROM attachments WHERE hash = ?").get(sha256) as DbRow;
      return reply.code(201).send({
        data: {
          attachment: {
            hash: attachment.hash, filename: attachment.filename, mimeType: attachment.mime_type,
            size: attachment.size, url: `/api/files/${attachment.hash}`, createdAt: attachment.created_at
          }
        }
      });
    } catch (error) {
      if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
      throw error;
    }
  });

  app.post("/api/audio/probe", async (request) => {
    const auth = authenticate(request);
    const { attachmentHash } = z.object({
      attachmentHash: z.string().regex(/^[a-f0-9]{64}$/)
    }).parse(request.body);
    const source = accessibleAttachment(attachmentHash, auth.user.uuid);
    try {
      const probe = await probeAudio(config.ffprobePath, source.filename);
      probe.filename = String(source.attachment.filename);
      return { data: { probe } };
    } catch (error) {
      const message = error instanceof Error ? error.message : "无法读取音频信息";
      if (/ENOENT|not found|spawn/i.test(message)) {
        throw new AppError(503, "FFPROBE_UNAVAILABLE", "服务端未安装或未配置 ffprobe");
      }
      throw new AppError(400, "AUDIO_PROBE_FAILED", message);
    }
  });

  app.post("/api/audio/convert", async (request, reply) => {
    const auth = authenticate(request);
    const body = audioConvertSchema.parse(request.body) as AudioConvertOptions & { attachmentHash: string };
    const source = accessibleAttachment(body.attachmentHash, auth.user.uuid);
    try {
      const probe = await probeAudio(config.ffprobePath, source.filename);
      probe.filename = String(source.attachment.filename);
      const extension = path.extname(String(source.attachment.filename)).slice(1).toLowerCase();
      const exactReuse = extension === body.container && body.channelMode === "keep" &&
        body.sampleRate === undefined && body.startSeconds === undefined && body.endSeconds === undefined &&
        (body.codec === "copy" || body.codec === probe.streams[0]?.codec);
      if (exactReuse) {
        return reply.send({
          data: {
            outputs: [{
              attachment: {
                hash: source.attachment.hash,
                filename: source.attachment.filename,
                mimeType: source.attachment.mime_type,
                size: source.attachment.size,
                url: `/api/files/${source.attachment.hash}`
              },
              probe,
              copiedCodec: true,
              reusedSource: true
            }]
          }
        });
      }

      const converted = await convertAudio(
        config.ffmpegPath,
        source.filename,
        config.dataDir,
        body.attachmentHash,
        probe,
        body
      );
      const originalBase = path.basename(String(source.attachment.filename), path.extname(String(source.attachment.filename)))
        .replace(/[^\p{L}\p{N}_.-]+/gu, "-").slice(0, 80) || "audio";
      const createdAt = now();
      const outputs = [];
      for (const output of converted) {
        const outputName = `${originalBase}-${output.suffix}.${body.container}`;
        const outputProbe = await probeAudio(config.ffprobePath, output.temporary);
        outputProbe.filename = outputName;
        const stored = persistAudioOutput(output.temporary, manager.blobsDir);
        manager.db.transaction(() => {
          manager.db.prepare(`
            INSERT OR IGNORE INTO attachments(hash, filename, mime_type, size, created_by, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
          `).run(stored.sha256, outputName, output.mimeType, stored.size, auth.user.uuid, createdAt);
          manager.db.prepare(`
            INSERT OR IGNORE INTO attachment_uploaders(hash, user_uuid, created_at) VALUES (?, ?, ?)
          `).run(stored.sha256, auth.user.uuid, createdAt);
        })();
        outputs.push({
          attachment: {
            hash: stored.sha256,
            filename: outputName,
            mimeType: output.mimeType,
            size: stored.size,
            url: `/api/files/${stored.sha256}`
          },
          probe: outputProbe,
          copiedCodec: output.copiedCodec,
          reusedSource: false
        });
      }
      return reply.code(201).send({ data: { outputs } });
    } catch (error) {
      if (error instanceof AppError) throw error;
      const message = error instanceof Error ? error.message : "音频处理失败";
      if (/ENOENT|not found|spawn/i.test(message)) {
        throw new AppError(503, "FFMPEG_UNAVAILABLE", "服务端未安装或未配置 ffmpeg/ffprobe");
      }
      throw new AppError(400, "AUDIO_PROCESSING_FAILED", message);
    }
  });

  app.get("/api/files/:hash", async (request, reply) => {
    const auth = authenticate(request);
    const { hash: attachmentHash } = z.object({ hash: z.string().regex(/^[a-f0-9]{64}$/) }).parse(request.params);
    const { attachment, filename } = accessibleAttachment(attachmentHash, auth.user.uuid);
    const safeName = String(attachment.filename).replace(/["\r\n]/g, "_");
    reply.header("Content-Type", String(attachment.mime_type));
    reply.header("Content-Length", String(attachment.size));
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("Content-Security-Policy", "default-src 'none'; sandbox");
    const inlinePreview = /^(audio\/|application\/pdf$)/i.test(String(attachment.mime_type)) ||
      /\.(?:pdf|mp3|m4a|wav|wave|alac|flac|ogg|oga|opus|aac)$/i.test(safeName);
    reply.header("Content-Disposition", `${inlinePreview ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(safeName)}`);
    return reply.send(fs.createReadStream(filename));
  });

  app.get("/api/admin/stats", async (request) => {
    requireRole(request, ["root", "admin"]);
    const scalar = (sql: string) => Number((manager.db.prepare(sql).get() as { count: number }).count);
    const activeThreshold = new Date(Date.now() - 5 * 60_000).toISOString();
    return {
      data: {
        users: scalar("SELECT count(*) AS count FROM users"),
        messages: scalar("SELECT count(*) AS count FROM messages"),
        conversations: scalar("SELECT count(*) AS count FROM conversations"),
        attachments: scalar("SELECT count(*) AS count FROM attachments"),
        onlineUsers: new Set([...clients].map((client) => client.userUuid)).size,
        recentlyAuthenticatedUsers: Number((manager.db.prepare(
          "SELECT count(DISTINCT user_uuid) AS count FROM sessions WHERE created_at > ?"
        ).get(activeThreshold) as { count: number }).count),
        storageBytes: fileSize(config.dataDir),
        uptimeSeconds: Math.floor(process.uptime()),
        workspace: manager.activeId
      }
    };
  });

  app.get("/api/admin/users", async (request) => {
    requireRole(request, ["root", "admin"]);
    const query = z.object({
      q: z.string().trim().max(64).optional(),
      limit: z.coerce.number().int().min(1).max(200).default(100)
    }).parse(request.query);
    const pattern = `%${query.q ?? ""}%`;
    const users = manager.db.prepare(`
      SELECT * FROM users WHERE username LIKE ? OR display_name LIKE ?
      ORDER BY created_at ASC LIMIT ?
    `).all(pattern, pattern, query.limit) as DbRow[];
    return { data: { users: users.map(publicUser) } };
  });

  app.post("/api/admin/users/batch", async (request, reply) => {
    const auth = requireRole(request, ["root", "admin"]);
    const body = z.object({
      users: z.array(z.object({
        username: usernameSchema,
        password: passwordSchema,
        displayName: z.string().trim().min(1).max(64).optional(),
        role: manageableRoleSchema.default("user"),
        allowLargeFiles: z.boolean().default(false),
        allowManyFiles: z.boolean().default(false)
      })).min(1).max(200)
    }).parse(request.body);
    const normalized = body.users.map((user) => user.username.toLocaleLowerCase());
    if (new Set(normalized).size !== normalized.length) {
      throw new AppError(409, "DUPLICATE_BATCH_USERNAME", "批量用户中包含重复用户名");
    }
    if (auth.user.role !== "root" && body.users.some((user) => user.role !== "user")) {
      throw new AppError(403, "ADMIN_CREATE_FORBIDDEN", "只有 root 可以创建 admin 账户");
    }
    const passwordHashes = await Promise.all(body.users.map((user) => bcrypt.hash(user.password, 12)));
    const createdAt = now();
    const createdIds: string[] = [];
    try {
      manager.db.transaction(() => {
        const insert = manager.db.prepare(`
          INSERT INTO users(
            uuid, username, password_hash, display_name, bio, role,
            allow_large_files, allow_many_files, created_at, updated_at
          ) VALUES (?, ?, ?, ?, '', ?, ?, ?, ?, ?)
        `);
        body.users.forEach((user, index) => {
          const uuid = randomUUID();
          createdIds.push(uuid);
          insert.run(
            uuid,
            user.username,
            passwordHashes[index],
            user.displayName ?? user.username,
            user.role,
            user.allowLargeFiles ? 1 : 0,
            user.allowManyFiles ? 1 : 0,
            createdAt,
            createdAt
          );
        });
      })();
    } catch (error) {
      if (isUniqueConstraint(error)) throw new AppError(409, "USERNAME_TAKEN", "一个或多个用户名已被使用");
      throw error;
    }
    const placeholders = createdIds.map(() => "?").join(",");
    const users = manager.db.prepare(
      `SELECT * FROM users WHERE uuid IN (${placeholders}) ORDER BY created_at ASC, username ASC`
    ).all(...createdIds) as DbRow[];
    return reply.code(201).send({ data: { users: users.map(publicUser) } });
  });

  app.patch("/api/admin/users/:id/role", async (request) => {
    const auth = requireRole(request, ["root"]);
    const { id } = z.object({ id: uuidSchema }).parse(request.params);
    const { role } = z.object({ role: manageableRoleSchema }).parse(request.body);
    const target = manager.db.prepare("SELECT * FROM users WHERE uuid = ?").get(id) as DbRow | undefined;
    if (!target) throw new AppError(404, "USER_NOT_FOUND", "未找到用户");
    if (target.role === "root" || id === auth.user.uuid) {
      throw new AppError(409, "ROOT_IMMUTABLE", "唯一 root 不能被降级或修改");
    }
    manager.db.prepare("UPDATE users SET role = ?, updated_at = ? WHERE uuid = ?").run(role, now(), id);
    const updated = manager.db.prepare("SELECT * FROM users WHERE uuid = ?").get(id) as DbRow;
    return { data: { user: publicUser(updated) } };
  });

  app.patch("/api/admin/users/:id/permissions", async (request) => {
    const auth = requireRole(request, ["root", "admin"]);
    const { id } = z.object({ id: uuidSchema }).parse(request.params);
    const body = z.object({
      allowLargeFiles: z.boolean(),
      allowManyFiles: z.boolean()
    }).parse(request.body);
    const target = manager.db.prepare("SELECT * FROM users WHERE uuid = ?").get(id) as DbRow | undefined;
    if (!target) throw new AppError(404, "USER_NOT_FOUND", "未找到用户");
    if (target.role === "root") throw new AppError(409, "ROOT_IMMUTABLE", "root 始终拥有文件发送权限");
    if (auth.user.role === "admin" && target.role !== "user") {
      throw new AppError(403, "USER_MANAGE_FORBIDDEN", "admin 只能管理普通用户");
    }
    manager.db.prepare(`
      UPDATE users SET allow_large_files = ?, allow_many_files = ?, updated_at = ? WHERE uuid = ?
    `).run(body.allowLargeFiles ? 1 : 0, body.allowManyFiles ? 1 : 0, now(), id);
    const updated = manager.db.prepare("SELECT * FROM users WHERE uuid = ?").get(id) as DbRow;
    return { data: { user: publicUser(updated) } };
  });

  app.delete("/api/admin/users/:id", async (request, reply) => {
    const auth = requireRole(request, ["root", "admin"]);
    const { id } = z.object({ id: uuidSchema }).parse(request.params);
    const target = manager.db.prepare("SELECT * FROM users WHERE uuid = ?").get(id) as DbRow | undefined;
    if (!target) throw new AppError(404, "USER_NOT_FOUND", "未找到用户");
    if (target.role === "root" || id === auth.user.uuid) {
      throw new AppError(409, "ROOT_IMMUTABLE", "唯一 root 账户不能删除");
    }
    if (auth.user.role === "admin" && target.role !== "user") {
      throw new AppError(403, "USER_DELETE_FORBIDDEN", "admin 只能删除普通用户");
    }
    manager.db.transaction(() => {
      manager.db.prepare("UPDATE users SET status = 'deleted', updated_at = ? WHERE uuid = ?").run(now(), id);
      manager.db.prepare("DELETE FROM sessions WHERE user_uuid = ?").run(id);
    })();
    for (const client of clients) {
      if (client.userUuid === id) client.socket.close(1008, "Account deleted");
    }
    return reply.code(204).send();
  });

  app.post("/api/admin/users/:id/password", async (request) => {
    const auth = requireRole(request, ["root", "admin"]);
    const { id } = z.object({ id: uuidSchema }).parse(request.params);
    const { password } = z.object({ password: passwordSchema }).parse(request.body);
    const target = manager.db.prepare("SELECT * FROM users WHERE uuid = ?").get(id) as DbRow | undefined;
    if (!target) throw new AppError(404, "USER_NOT_FOUND", "未找到用户");
    if (auth.user.role === "admin" && target.role !== "user") {
      throw new AppError(403, "PASSWORD_RESET_FORBIDDEN", "管理员只能重置普通用户密码");
    }
    const passwordHash = await bcrypt.hash(password, 12);
    manager.db.transaction(() => {
      manager.db.prepare("UPDATE users SET password_hash = ?, updated_at = ? WHERE uuid = ?")
        .run(passwordHash, now(), id);
      manager.db.prepare("DELETE FROM sessions WHERE user_uuid = ?").run(id);
    })();
    return { data: { success: true, sessionsRevoked: true } };
  });

  const serializeUserGroup = (row: DbRow) => {
    const members = manager.db.prepare(`
      SELECT u.* FROM user_group_members ugm
      JOIN users u ON u.uuid = ugm.user_uuid
      WHERE ugm.group_uuid = ? ORDER BY u.display_name COLLATE NOCASE, u.username COLLATE NOCASE
    `).all(row.uuid) as DbRow[];
    return {
      id: String(row.uuid),
      name: String(row.name),
      description: String(row.description ?? ""),
      members: members.map(publicUser),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at)
    };
  };

  app.get("/api/admin/user-groups", async (request) => {
    requireRole(request, ["root", "admin"]);
    const groups = manager.db.prepare("SELECT * FROM user_groups ORDER BY name COLLATE NOCASE").all() as DbRow[];
    return { data: { groups: groups.map(serializeUserGroup) } };
  });

  app.post("/api/admin/user-groups", async (request, reply) => {
    const auth = requireRole(request, ["root", "admin"]);
    const body = z.object({
      name: z.string().trim().min(1).max(80),
      description: z.string().trim().max(500).default(""),
      memberIds: z.array(uuidSchema).max(500).default([])
    }).parse(request.body);
    const memberIds = [...new Set(body.memberIds)];
    if (memberIds.length) {
      const placeholders = memberIds.map(() => "?").join(",");
      const count = Number((manager.db.prepare(
        `SELECT count(*) AS count FROM users WHERE status = 'active' AND uuid IN (${placeholders})`
      ).get(...memberIds) as { count: number }).count);
      if (count !== memberIds.length) throw new AppError(400, "INVALID_GROUP_MEMBERS", "用户组包含无效成员");
    }
    const id = randomUUID();
    const createdAt = now();
    try {
      manager.db.transaction(() => {
        manager.db.prepare(`
          INSERT INTO user_groups(uuid, name, description, created_by, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(id, body.name, body.description, auth.user.uuid, createdAt, createdAt);
        const insert = manager.db.prepare(`
          INSERT INTO user_group_members(group_uuid, user_uuid, added_by, added_at) VALUES (?, ?, ?, ?)
        `);
        for (const memberId of memberIds) insert.run(id, memberId, auth.user.uuid, createdAt);
      })();
    } catch (error) {
      if (isUniqueConstraint(error)) throw new AppError(409, "USER_GROUP_EXISTS", "用户组名称已存在");
      throw error;
    }
    const group = manager.db.prepare("SELECT * FROM user_groups WHERE uuid = ?").get(id) as DbRow;
    return reply.code(201).send({ data: { group: serializeUserGroup(group) } });
  });

  app.patch("/api/admin/user-groups/:id", async (request) => {
    requireRole(request, ["root", "admin"]);
    const { id } = z.object({ id: uuidSchema }).parse(request.params);
    const body = z.object({
      name: z.string().trim().min(1).max(80).optional(),
      description: z.string().trim().max(500).optional()
    }).refine((value) => Object.keys(value).length > 0, "至少提供一个修改项").parse(request.body);
    const existing = manager.db.prepare("SELECT * FROM user_groups WHERE uuid = ?").get(id) as DbRow | undefined;
    if (!existing) throw new AppError(404, "USER_GROUP_NOT_FOUND", "用户组不存在");
    try {
      manager.db.prepare(`
        UPDATE user_groups SET name = ?, description = ?, updated_at = ? WHERE uuid = ?
      `).run(body.name ?? existing.name, body.description ?? existing.description, now(), id);
    } catch (error) {
      if (isUniqueConstraint(error)) throw new AppError(409, "USER_GROUP_EXISTS", "用户组名称已存在");
      throw error;
    }
    const updated = manager.db.prepare("SELECT * FROM user_groups WHERE uuid = ?").get(id) as DbRow;
    return { data: { group: serializeUserGroup(updated) } };
  });

  app.put("/api/admin/user-groups/:id/members", async (request) => {
    const auth = requireRole(request, ["root", "admin"]);
    const { id } = z.object({ id: uuidSchema }).parse(request.params);
    const { memberIds: rawMemberIds } = z.object({ memberIds: z.array(uuidSchema).max(500) }).parse(request.body);
    const memberIds = [...new Set(rawMemberIds)];
    const group = manager.db.prepare("SELECT * FROM user_groups WHERE uuid = ?").get(id) as DbRow | undefined;
    if (!group) throw new AppError(404, "USER_GROUP_NOT_FOUND", "用户组不存在");
    if (memberIds.length) {
      const placeholders = memberIds.map(() => "?").join(",");
      const count = Number((manager.db.prepare(
        `SELECT count(*) AS count FROM users WHERE status = 'active' AND uuid IN (${placeholders})`
      ).get(...memberIds) as { count: number }).count);
      if (count !== memberIds.length) throw new AppError(400, "INVALID_GROUP_MEMBERS", "用户组包含无效成员");
    }
    const updatedAt = now();
    manager.db.transaction(() => {
      manager.db.prepare("DELETE FROM user_group_members WHERE group_uuid = ?").run(id);
      const insert = manager.db.prepare(`
        INSERT INTO user_group_members(group_uuid, user_uuid, added_by, added_at) VALUES (?, ?, ?, ?)
      `);
      for (const memberId of memberIds) insert.run(id, memberId, auth.user.uuid, updatedAt);
      manager.db.prepare("UPDATE user_groups SET updated_at = ? WHERE uuid = ?").run(updatedAt, id);
    })();
    const updated = manager.db.prepare("SELECT * FROM user_groups WHERE uuid = ?").get(id) as DbRow;
    return { data: { group: serializeUserGroup(updated) } };
  });

  app.delete("/api/admin/user-groups/:id", async (request, reply) => {
    requireRole(request, ["root", "admin"]);
    const { id } = z.object({ id: uuidSchema }).parse(request.params);
    const result = manager.db.prepare("DELETE FROM user_groups WHERE uuid = ?").run(id);
    if (!result.changes) throw new AppError(404, "USER_GROUP_NOT_FOUND", "用户组不存在");
    return reply.code(204).send();
  });

  app.post("/api/admin/groups", async (request, reply) => {
    const auth = requireRole(request, ["root", "admin"]);
    const body = z.object({
      name: z.string().trim().min(1).max(80),
      memberIds: z.array(uuidSchema).max(500).default([])
    }).parse(request.body);
    const memberIds = [...new Set([auth.user.uuid, ...body.memberIds])];
    const found = Number((manager.db.prepare(
      `SELECT count(*) AS count FROM users WHERE uuid IN (${memberIds.map(() => "?").join(",")})`
    ).get(...memberIds) as { count: number }).count);
    if (found !== memberIds.length) throw new AppError(400, "INVALID_MEMBERS", "包含不存在的群成员");
    const conversationUuid = randomUUID();
    const createdAt = now();
    manager.db.transaction(() => {
      manager.db.prepare(`
        INSERT INTO conversations(uuid, kind, name, created_by, created_at) VALUES (?, 'group', ?, ?, ?)
      `).run(conversationUuid, body.name, auth.user.uuid, createdAt);
      const insert = manager.db.prepare(`
        INSERT INTO conversation_members(conversation_uuid, user_uuid, joined_at, member_role)
        VALUES (?, ?, ?, ?)
      `);
      for (const memberId of memberIds) {
        insert.run(conversationUuid, memberId, createdAt, memberId === auth.user.uuid ? "owner" : "member");
      }
    })();
    broadcastToUsers(memberIds, "conversation.updated", { conversationUuid });
    return reply.code(201).send({
      data: { uuid: conversationUuid, name: body.name, memberIds, createdBy: auth.user.uuid }
    });
  });

  app.get("/api/admin/workspaces", async (request) => {
    requireRole(request, ["root", "admin"]);
    return { data: { workspaces: manager.list() } };
  });

  app.post("/api/admin/workspaces", async (request, reply) => {
    requireRole(request, ["root"]);
    const body = z.object({
      id: z.string().trim().min(1).max(48),
      name: z.string().trim().min(1).max(80)
    }).parse(request.body);
    return reply.code(201).send({ data: { workspace: manager.create(body.id, body.name) } });
  });

  app.post("/api/admin/workspaces/:id/snapshot", async (request, reply) => {
    requireRole(request, ["root", "admin"]);
    const { id } = z.object({ id: z.string().min(1).max(48) }).parse(request.params);
    const snapshot = await manager.snapshot(id);
    return reply.code(201).send({ data: { snapshot } });
  });

  app.post("/api/admin/workspaces/:id/switch", async (request) => {
    requireRole(request, ["root"]);
    const { id } = z.object({ id: z.string().min(1).max(48) }).parse(request.params);
    for (const client of clients) client.socket.close(1012, "Workspace switched");
    clients.clear();
    manager.switch(id);
    return { data: { active: id, reauthenticationRequired: true } };
  });

  const wsHandler = (socket: WebSocket, request: FastifyRequest) => {
    const originHeader = request.headers.origin;
    if (originHeader) {
      let allowed = false;
      try {
        const parsedOrigin = new URL(originHeader);
        const forwardedHostHeader = request.headers["x-forwarded-host"];
        const forwardedHost = Array.isArray(forwardedHostHeader)
          ? forwardedHostHeader[0]
          : forwardedHostHeader?.split(",")[0]?.trim();
        const acceptedHosts = new Set([request.headers.host, forwardedHost].filter(Boolean));
        allowed = acceptedHosts.has(parsedOrigin.host) || config.corsOrigins === true;
        if (!allowed && Array.isArray(config.corsOrigins)) {
          allowed = config.corsOrigins.some((candidate) => {
            try {
              return new URL(candidate).origin === parsedOrigin.origin;
            } catch {
              return candidate === originHeader;
            }
          });
        }
      } catch {
        allowed = false;
      }
      if (!allowed) {
        socket.close(1008, "Origin not allowed");
        return;
      }
    }
    let auth: AuthContext;
    try {
      auth = authenticate(request);
    } catch {
      socket.close(1008, "Unauthenticated");
      return;
    }
    const client = { socket, userUuid: auth.user.uuid };
    clients.add(client);
    socket.send(JSON.stringify({ type: "ready", data: { userUuid: auth.user.uuid } }));
    socket.on("message", (raw) => {
      try {
        const envelope = z.object({
          type: z.literal("message.send"),
          data: messageObject.extend({ conversationUuid: uuidSchema })
        }).refine(
          (value) => value.data.content.length > 0 || value.data.attachmentHash,
          "消息内容不能为空"
        ).parse(JSON.parse(raw.toString()));
        const { conversationUuid, ...input } = envelope.data;
        createMessage(conversationUuid, auth.user.uuid, input);
      } catch (error) {
        const message = error instanceof AppError ? error.message : "WebSocket 消息无效";
        socket.send(JSON.stringify({ type: "error", error: { code: "INVALID_MESSAGE", message } }));
      }
    });
    socket.on("close", () => clients.delete(client));
    socket.on("error", () => clients.delete(client));
  };
  app.get("/api/ws", { websocket: true }, wsHandler);
  app.get("/ws", { websocket: true }, wsHandler);

  if (config.webRoot && fs.existsSync(config.webRoot)) {
    await app.register(fastifyStatic, {
      root: config.webRoot,
      prefix: "/",
      wildcard: false
    });
    app.setNotFoundHandler((request, reply) => {
      if (request.method === "GET" && !request.url.startsWith("/api/") && request.url !== "/ws") {
        return reply.sendFile("index.html");
      }
      return reply.code(404).send({ error: { code: "NOT_FOUND", message: "资源不存在" } });
    });
  }

  return app;
}
