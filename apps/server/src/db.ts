import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { AppError } from "./errors.js";

const WORKSPACE_ID = /^[a-z0-9][a-z0-9_-]{0,47}$/;

interface Registry {
  active: string;
  workspaces: Array<{ id: string; name: string; createdAt: string }>;
}

const MIGRATIONS = [
  `
  CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    applied_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS users (
    uuid TEXT PRIMARY KEY,
    username TEXT NOT NULL COLLATE NOCASE UNIQUE,
    password_hash TEXT NOT NULL,
    display_name TEXT NOT NULL,
    bio TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL CHECK (role IN ('root', 'admin', 'user')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_uuid TEXT NOT NULL REFERENCES users(uuid) ON DELETE CASCADE,
    fingerprint_hash TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_uuid);
  CREATE TABLE IF NOT EXISTS friend_requests (
    uuid TEXT PRIMARY KEY,
    from_user TEXT NOT NULL REFERENCES users(uuid) ON DELETE CASCADE,
    to_user TEXT NOT NULL REFERENCES users(uuid) ON DELETE CASCADE,
    status TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'rejected')),
    created_at TEXT NOT NULL,
    responded_at TEXT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS pending_friend_request_idx
    ON friend_requests(from_user, to_user) WHERE status = 'pending';
  CREATE TABLE IF NOT EXISTS friendships (
    user_a TEXT NOT NULL REFERENCES users(uuid) ON DELETE CASCADE,
    user_b TEXT NOT NULL REFERENCES users(uuid) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    PRIMARY KEY(user_a, user_b),
    CHECK(user_a < user_b)
  );
  CREATE TABLE IF NOT EXISTS conversations (
    uuid TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('direct', 'group')),
    name TEXT,
    created_by TEXT NOT NULL REFERENCES users(uuid),
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS conversation_members (
    conversation_uuid TEXT NOT NULL REFERENCES conversations(uuid) ON DELETE CASCADE,
    user_uuid TEXT NOT NULL REFERENCES users(uuid) ON DELETE CASCADE,
    joined_at TEXT NOT NULL,
    PRIMARY KEY(conversation_uuid, user_uuid)
  );
  CREATE INDEX IF NOT EXISTS conversation_members_user_idx ON conversation_members(user_uuid);
  CREATE TABLE IF NOT EXISTS direct_pairs (
    pair_key TEXT PRIMARY KEY,
    conversation_uuid TEXT NOT NULL UNIQUE REFERENCES conversations(uuid) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS attachments (
    hash TEXT PRIMARY KEY,
    filename TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size INTEGER NOT NULL,
    created_by TEXT NOT NULL REFERENCES users(uuid),
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS messages (
    uuid TEXT PRIMARY KEY,
    conversation_uuid TEXT NOT NULL REFERENCES conversations(uuid) ON DELETE CASCADE,
    sender_uuid TEXT NOT NULL REFERENCES users(uuid),
    kind TEXT NOT NULL CHECK (kind IN ('text', 'markdown', 'image', 'audio', 'file')),
    content TEXT NOT NULL DEFAULT '',
    attachment_hash TEXT REFERENCES attachments(hash),
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS messages_conversation_idx
    ON messages(conversation_uuid, created_at DESC, uuid DESC);
  `,
  `
  CREATE TABLE IF NOT EXISTS attachment_uploaders (
    hash TEXT NOT NULL REFERENCES attachments(hash) ON DELETE CASCADE,
    user_uuid TEXT NOT NULL REFERENCES users(uuid) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    PRIMARY KEY(hash, user_uuid)
  );
  CREATE INDEX IF NOT EXISTS attachment_uploaders_user_idx
    ON attachment_uploaders(user_uuid, hash);
  INSERT OR IGNORE INTO attachment_uploaders(hash, user_uuid, created_at)
    SELECT hash, created_by, created_at FROM attachments;
  `,
  `
  ALTER TABLE users ADD COLUMN avatar_hash TEXT REFERENCES attachments(hash) ON DELETE SET NULL;
  ALTER TABLE conversation_members
    ADD COLUMN member_role TEXT NOT NULL DEFAULT 'member'
    CHECK (member_role IN ('owner', 'admin', 'member'));
  UPDATE conversation_members
    SET member_role = 'owner'
    WHERE conversation_uuid IN (
      SELECT uuid FROM conversations WHERE kind = 'group'
    )
    AND user_uuid = (
      SELECT created_by FROM conversations WHERE uuid = conversation_members.conversation_uuid
    );
  CREATE INDEX IF NOT EXISTS conversation_members_role_idx
    ON conversation_members(conversation_uuid, member_role);
  `,
  `
  ALTER TABLE users ADD COLUMN status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'deleted'));
  ALTER TABLE users ADD COLUMN allow_large_files INTEGER NOT NULL DEFAULT 0
    CHECK (allow_large_files IN (0, 1));
  ALTER TABLE users ADD COLUMN allow_many_files INTEGER NOT NULL DEFAULT 0
    CHECK (allow_many_files IN (0, 1));

  UPDATE users SET role = 'admin'
    WHERE role = 'root'
      AND uuid NOT IN (
        SELECT uuid FROM users WHERE role = 'root' ORDER BY created_at ASC, uuid ASC LIMIT 1
      );
  UPDATE users SET allow_large_files = 1, allow_many_files = 1 WHERE role = 'root';
  CREATE UNIQUE INDEX IF NOT EXISTS users_single_root_idx ON users(role) WHERE role = 'root';

  CREATE TABLE IF NOT EXISTS user_groups (
    uuid TEXT PRIMARY KEY,
    name TEXT NOT NULL COLLATE NOCASE UNIQUE,
    description TEXT NOT NULL DEFAULT '',
    created_by TEXT REFERENCES users(uuid) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS user_group_members (
    group_uuid TEXT NOT NULL REFERENCES user_groups(uuid) ON DELETE CASCADE,
    user_uuid TEXT NOT NULL REFERENCES users(uuid) ON DELETE CASCADE,
    added_by TEXT REFERENCES users(uuid) ON DELETE SET NULL,
    added_at TEXT NOT NULL,
    PRIMARY KEY(group_uuid, user_uuid)
  );
  CREATE INDEX IF NOT EXISTS user_group_members_user_idx ON user_group_members(user_uuid, group_uuid);

  CREATE TABLE IF NOT EXISTS collaboration_modules (
    uuid TEXT PRIMARY KEY,
    conversation_uuid TEXT NOT NULL REFERENCES conversations(uuid) ON DELETE CASCADE,
    module_type TEXT NOT NULL CHECK (module_type IN ('table', 'list', 'checklist')),
    title TEXT NOT NULL,
    state_json TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1,
    head_hash TEXT NOT NULL,
    pinned INTEGER NOT NULL DEFAULT 1 CHECK (pinned IN (0, 1)),
    created_by TEXT REFERENCES users(uuid) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    archived_at TEXT
  );
  CREATE INDEX IF NOT EXISTS collaboration_modules_conversation_idx
    ON collaboration_modules(conversation_uuid, pinned DESC, created_at ASC);
  CREATE TABLE IF NOT EXISTS collaboration_changes (
    uuid TEXT PRIMARY KEY,
    module_uuid TEXT NOT NULL REFERENCES collaboration_modules(uuid) ON DELETE RESTRICT,
    revision INTEGER NOT NULL,
    actor_uuid TEXT REFERENCES users(uuid) ON DELETE SET NULL,
    operation TEXT NOT NULL,
    target TEXT NOT NULL,
    before_json TEXT NOT NULL,
    after_json TEXT NOT NULL,
    prev_hash TEXT NOT NULL,
    entry_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(module_uuid, revision),
    UNIQUE(module_uuid, entry_hash)
  );
  CREATE INDEX IF NOT EXISTS collaboration_changes_target_idx
    ON collaboration_changes(module_uuid, target, revision DESC);
  `
];

function writeJsonAtomic(filename: string, value: unknown) {
  const temporary = `${filename}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(temporary, filename);
}

export class WorkspaceManager {
  readonly workspacesDir: string;
  readonly blobsDir: string;
  readonly snapshotsDir: string;
  private readonly registryPath: string;
  private registry: Registry;
  private database: Database.Database;

  constructor(readonly dataDir: string) {
    this.workspacesDir = path.join(dataDir, "workspaces");
    this.blobsDir = path.join(dataDir, "blobs");
    this.snapshotsDir = path.join(dataDir, "snapshots");
    this.registryPath = path.join(dataDir, "workspaces.json");
    for (const directory of [dataDir, this.workspacesDir, this.blobsDir, this.snapshotsDir]) {
      fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    }
    this.registry = this.loadRegistry();
    this.database = this.open(this.registry.active);
  }

  get db(): Database.Database {
    return this.database;
  }

  get activeId() {
    return this.registry.active;
  }

  list() {
    return this.registry.workspaces.map((workspace) => ({
      ...workspace,
      active: workspace.id === this.registry.active
    }));
  }

  create(id: string, name: string) {
    this.validateId(id);
    if (this.registry.workspaces.some((workspace) => workspace.id === id)) {
      throw new AppError(409, "WORKSPACE_EXISTS", "Workspace 已存在");
    }
    const createdAt = new Date().toISOString();
    const db = this.open(id);
    db.close();
    this.registry.workspaces.push({ id, name, createdAt });
    this.saveRegistry();
    return { id, name, createdAt, active: false };
  }

  switch(id: string) {
    this.requireWorkspace(id);
    if (id === this.registry.active) return;
    const next = this.open(id);
    this.database.close();
    this.database = next;
    this.registry.active = id;
    this.saveRegistry();
  }

  async snapshot(id = this.registry.active) {
    this.requireWorkspace(id);
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    const filename = `${id}-${timestamp}.sqlite`;
    const destination = path.join(this.snapshotsDir, filename);
    if (id === this.registry.active) {
      await this.database.backup(destination);
    } else {
      const source = this.open(id);
      try {
        await source.backup(destination);
      } finally {
        source.close();
      }
    }
    return { filename, createdAt: new Date().toISOString() };
  }

  close() {
    this.database.close();
  }

  private loadRegistry(): Registry {
    if (fs.existsSync(this.registryPath)) {
      const value = JSON.parse(fs.readFileSync(this.registryPath, "utf8")) as Registry;
      this.validateId(value.active);
      return value;
    }
    const now = new Date().toISOString();
    const initial: Registry = {
      active: "default",
      workspaces: [{ id: "default", name: "Default", createdAt: now }]
    };
    writeJsonAtomic(this.registryPath, initial);
    return initial;
  }

  private saveRegistry() {
    writeJsonAtomic(this.registryPath, this.registry);
  }

  private requireWorkspace(id: string) {
    this.validateId(id);
    if (!this.registry.workspaces.some((workspace) => workspace.id === id)) {
      throw new AppError(404, "WORKSPACE_NOT_FOUND", "Workspace 不存在");
    }
  }

  private validateId(id: string) {
    if (!WORKSPACE_ID.test(id)) {
      throw new AppError(400, "INVALID_WORKSPACE_ID", "Workspace ID 仅允许小写字母、数字、下划线和连字符");
    }
  }

  private open(id: string) {
    this.validateId(id);
    const db = new Database(path.join(this.workspacesDir, `${id}.sqlite`));
    db.pragma("journal_mode = WAL");
    db.pragma("foreign_keys = ON");
    db.pragma("busy_timeout = 5000");
    const current = Number(db.pragma("user_version", { simple: true }));
    for (let index = current; index < MIGRATIONS.length; index += 1) {
      const migration = MIGRATIONS[index];
      if (!migration) continue;
      db.transaction(() => {
        db.exec(migration);
        const version = index + 1;
        db.prepare("INSERT OR REPLACE INTO schema_migrations(version, applied_at) VALUES (?, ?)").run(version, new Date().toISOString());
        db.pragma(`user_version = ${version}`);
      })();
    }
    return db;
  }
}
