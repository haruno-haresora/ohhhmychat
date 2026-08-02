import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";

let app: FastifyInstance;
let dataDir: string;
let rootCookie: string;
let userCookie: string;
let rootUuid: string;
let userUuid: string;

const deviceHeaders = (cookie: string) => ({ cookie, "user-agent": "test-agent" });

function multipartFile(filename: string, contentType: string, content: Buffer) {
  const boundary = "----ohhhmychat-test-boundary";
  return {
    headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\n` +
        `Content-Type: ${contentType}\r\n\r\n`
      ),
      content,
      Buffer.from(`\r\n--${boundary}--\r\n`)
    ])
  };
}

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "ohhhmychat-test-"));
  app = await buildApp({ dataDir, secureCookies: false });
});

after(async () => {
  await app.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test("configuration is same-origin by default and accepts boolean aliases", () => {
  const defaults = loadConfig({});
  assert.equal(defaults.corsOrigins, false);
  assert.match((defaults.webRoot ?? "").replaceAll("\\", "/"), /apps\/web\/dist$/);

  const configured = loadConfig({
    COOKIE_SECURE: "1",
    OMC_CORS_ORIGINS: "http://localhost:4173,http://chat.lan:4173"
  });
  assert.equal(configured.secureCookies, true);
  assert.deepEqual(configured.corsOrigins, ["http://localhost:4173", "http://chat.lan:4173"]);
});

test("health endpoint reports the active workspace", async () => {
  const response = await app.inject({ method: "GET", url: "/api/health" });
  assert.equal(response.statusCode, 200);
  assert.equal(response.json().data.workspace, "default");
});

test("the first registered user becomes root and receives a session", async () => {
  const response = await app.inject({
    method: "POST",
    url: "/api/auth/register",
    headers: { "user-agent": "test-agent" },
    payload: { username: "owner", password: "correct-horse-battery-staple" }
  });
  assert.equal(response.statusCode, 201);
  assert.equal(response.json().data.user.role, "root");
  rootUuid = response.json().data.user.uuid;
  const setCookie = response.headers["set-cookie"];
  rootCookie = (Array.isArray(setCookie) ? setCookie[0] : setCookie)?.split(";")[0] ?? "";
  assert.match(rootCookie, /^omc_session=/);
});

test("authenticated profile and admin stats are available", async () => {
  const headers = deviceHeaders(rootCookie);
  const me = await app.inject({ method: "GET", url: "/api/auth/me", headers });
  assert.equal(me.statusCode, 200);
  assert.equal(me.json().data.user.username, "owner");

  const stats = await app.inject({ method: "GET", url: "/api/admin/stats", headers });
  assert.equal(stats.statusCode, 200);
  assert.equal(stats.json().data.users, 1);
  assert.ok(stats.json().data.uptimeSeconds >= 0);
});

test("two users can become friends, chat, reuse an attachment, and create a group", async () => {
  const registration = await app.inject({
    method: "POST",
    url: "/api/auth/register",
    headers: { "user-agent": "test-agent" },
    payload: { username: "member", password: "member-password-123" }
  });
  assert.equal(registration.statusCode, 201);
  userUuid = registration.json().data.user.uuid;
  const setCookie = registration.headers["set-cookie"];
  userCookie = (Array.isArray(setCookie) ? setCookie[0] : setCookie)?.split(";")[0] ?? "";

  const friendRequest = await app.inject({
    method: "POST",
    url: "/api/contacts/requests",
    headers: deviceHeaders(rootCookie),
    payload: { identifier: "member" }
  });
  assert.equal(friendRequest.statusCode, 201);
  const friendRequestUuid = friendRequest.json().data.uuid;

  const acceptance = await app.inject({
    method: "POST",
    url: `/api/contacts/requests/${friendRequestUuid}/accept`,
    headers: deviceHeaders(userCookie)
  });
  assert.equal(acceptance.statusCode, 200);
  const acceptedConversationUuid = acceptance.json().data.conversationUuid;
  assert.match(acceptedConversationUuid, /^[0-9a-f-]{36}$/);

  const repeatedAcceptance = await app.inject({
    method: "POST",
    url: `/api/contacts/requests/${friendRequestUuid}/accept`,
    headers: deviceHeaders(userCookie)
  });
  assert.equal(repeatedAcceptance.statusCode, 200);
  assert.equal(repeatedAcceptance.json().data.conversationUuid, acceptedConversationUuid);

  const clearedRequests = await app.inject({
    method: "GET",
    url: "/api/contacts/requests",
    headers: deviceHeaders(userCookie)
  });
  assert.equal(clearedRequests.statusCode, 200);
  assert.deepEqual(clearedRequests.json().data.requests, []);

  const direct = await app.inject({
    method: "POST",
    url: "/api/conversations/direct",
    headers: deviceHeaders(rootCookie),
    payload: { userId: userUuid }
  });
  assert.equal(direct.statusCode, 200);
  assert.equal(direct.json().data.created, false);
  const conversationUuid = direct.json().data.uuid;
  assert.equal(conversationUuid, acceptedConversationUuid);

  const content = Buffer.from("# Shared markdown\n\nA deduplicated file.");
  const firstMultipart = multipartFile("notes.md", "text/markdown", content);
  const firstUpload = await app.inject({
    method: "POST",
    url: "/api/files",
    headers: { ...deviceHeaders(rootCookie), ...firstMultipart.headers },
    payload: firstMultipart.payload
  });
  assert.equal(firstUpload.statusCode, 201);
  const firstAttachment = firstUpload.json().data.attachment;

  const secondMultipart = multipartFile("duplicate.md", "text/markdown", content);
  const secondUpload = await app.inject({
    method: "POST",
    url: "/api/files",
    headers: { ...deviceHeaders(userCookie), ...secondMultipart.headers },
    payload: secondMultipart.payload
  });
  assert.equal(secondUpload.statusCode, 201);
  assert.equal(secondUpload.json().data.attachment.hash, firstAttachment.hash);
  assert.equal(fs.readdirSync(path.join(dataDir, "blobs")).length, 1);

  const secondUploaderDownload = await app.inject({
    method: "GET",
    url: `/api/files/${firstAttachment.hash}`,
    headers: deviceHeaders(userCookie)
  });
  assert.equal(secondUploaderDownload.statusCode, 200);

  const sent = await app.inject({
    method: "POST",
    url: `/api/conversations/${conversationUuid}/messages`,
    headers: deviceHeaders(rootCookie),
    payload: { kind: "file", content: "Meeting notes", attachmentHash: firstAttachment.hash }
  });
  assert.equal(sent.statusCode, 201);
  assert.equal(sent.json().data.message.attachment.filename, "notes.md");
  assert.equal(sent.json().data.message.attachment.mimeType, "text/markdown");

  const sentBySecondUploader = await app.inject({
    method: "POST",
    url: `/api/conversations/${conversationUuid}/messages`,
    headers: deviceHeaders(userCookie),
    payload: { kind: "file", content: "My copy", attachmentHash: firstAttachment.hash }
  });
  assert.equal(sentBySecondUploader.statusCode, 201);

  const history = await app.inject({
    method: "GET",
    url: `/api/conversations/${conversationUuid}/messages`,
    headers: deviceHeaders(userCookie)
  });
  assert.equal(history.statusCode, 200);
  assert.equal(history.json().data.messages.length, 2);
  assert.equal(history.json().data.messages[0].attachment.hash, firstAttachment.hash);
  assert.equal(history.json().data.messages[0].attachment.url, `/api/files/${firstAttachment.hash}`);

  const memberDownload = await app.inject({
    method: "GET",
    url: `/api/files/${firstAttachment.hash}`,
    headers: deviceHeaders(userCookie)
  });
  assert.equal(memberDownload.statusCode, 200);
  assert.deepEqual(memberDownload.rawPayload, content);

  const outsiderRegistration = await app.inject({
    method: "POST",
    url: "/api/auth/register",
    headers: { "user-agent": "test-agent" },
    payload: { username: "outsider", password: "outsider-password-123" }
  });
  assert.equal(outsiderRegistration.statusCode, 201);
  const outsiderUuid = outsiderRegistration.json().data.user.uuid;
  const outsiderCookieHeader = outsiderRegistration.headers["set-cookie"];
  const outsiderCookie = (Array.isArray(outsiderCookieHeader) ? outsiderCookieHeader[0] : outsiderCookieHeader)?.split(";")[0] ?? "";

  const unauthorizedDownload = await app.inject({
    method: "GET",
    url: `/api/files/${firstAttachment.hash}`,
    headers: deviceHeaders(outsiderCookie)
  });
  assert.equal(unauthorizedDownload.statusCode, 404);

  const outsiderGroup = await app.inject({
    method: "POST",
    url: "/api/admin/groups",
    headers: deviceHeaders(rootCookie),
    payload: { name: "Unreferenced attachment", memberIds: [outsiderUuid] }
  });
  assert.equal(outsiderGroup.statusCode, 201);
  const unauthorizedBinding = await app.inject({
    method: "POST",
    url: `/api/conversations/${outsiderGroup.json().data.uuid}/messages`,
    headers: deviceHeaders(outsiderCookie),
    payload: { kind: "file", content: "Guessed hash", attachmentHash: firstAttachment.hash }
  });
  assert.equal(unauthorizedBinding.statusCode, 403);

  const unauthorizedDirect = await app.inject({
    method: "POST",
    url: "/api/conversations/direct",
    headers: deviceHeaders(outsiderCookie),
    payload: { userId: rootUuid }
  });
  assert.equal(unauthorizedDirect.statusCode, 403);

  const group = await app.inject({
    method: "POST",
    url: "/api/conversations/groups",
    headers: deviceHeaders(rootCookie),
    payload: { name: "Friends", memberIds: [userUuid] }
  });
  assert.equal(group.statusCode, 201);
  assert.deepEqual(new Set(group.json().data.memberIds), new Set([rootUuid, userUuid]));
  assert.equal(group.json().data.createdBy, rootUuid);
  const groupUuid = group.json().data.uuid;

  const nonOwnerRoleChange = await app.inject({
    method: "PATCH",
    url: `/api/conversations/${groupUuid}/members/${rootUuid}/role`,
    headers: deviceHeaders(userCookie),
    payload: { role: "admin" }
  });
  assert.equal(nonOwnerRoleChange.statusCode, 403);

  const promoteGroupAdmin = await app.inject({
    method: "PATCH",
    url: `/api/conversations/${groupUuid}/members/${userUuid}/role`,
    headers: deviceHeaders(rootCookie),
    payload: { role: "admin" }
  });
  assert.equal(promoteGroupAdmin.statusCode, 200);
  assert.equal(promoteGroupAdmin.json().data.role, "admin");

  const groupList = await app.inject({
    method: "GET",
    url: "/api/conversations",
    headers: deviceHeaders(rootCookie)
  });
  const serializedGroup = groupList.json().data.conversations.find(
    (conversation: { uuid: string }) => conversation.uuid === groupUuid
  );
  assert.equal(serializedGroup.createdBy, rootUuid);
  assert.equal(
    serializedGroup.members.find((member: { uuid: string }) => member.uuid === rootUuid).membershipRole,
    "owner"
  );
  assert.equal(
    serializedGroup.members.find((member: { uuid: string }) => member.uuid === userUuid).membershipRole,
    "admin"
  );

  const nonOwnerAdd = await app.inject({
    method: "POST",
    url: `/api/conversations/${groupUuid}/members`,
    headers: deviceHeaders(userCookie),
    payload: { memberIds: [outsiderUuid] }
  });
  assert.equal(nonOwnerAdd.statusCode, 403);

  const addMember = await app.inject({
    method: "POST",
    url: `/api/conversations/${groupUuid}/members`,
    headers: deviceHeaders(rootCookie),
    payload: { memberIds: [outsiderUuid] }
  });
  assert.equal(addMember.statusCode, 201);
  assert.equal(
    addMember.json().data.members.find((member: { uuid: string }) => member.uuid === outsiderUuid).membershipRole,
    "member"
  );

  const nonOwnerRemove = await app.inject({
    method: "DELETE",
    url: `/api/conversations/${groupUuid}/members/${outsiderUuid}`,
    headers: deviceHeaders(userCookie)
  });
  assert.equal(nonOwnerRemove.statusCode, 403);

  const removeMember = await app.inject({
    method: "DELETE",
    url: `/api/conversations/${groupUuid}/members/${outsiderUuid}`,
    headers: deviceHeaders(rootCookie)
  });
  assert.equal(removeMember.statusCode, 204);

  const removeOwner = await app.inject({
    method: "DELETE",
    url: `/api/conversations/${groupUuid}/members/${rootUuid}`,
    headers: deviceHeaders(rootCookie)
  });
  assert.equal(removeOwner.statusCode, 409);

  const nonOwnerDissolve = await app.inject({
    method: "DELETE",
    url: `/api/conversations/${groupUuid}`,
    headers: deviceHeaders(userCookie)
  });
  assert.equal(nonOwnerDissolve.statusCode, 403);

  const avatarContent = Buffer.from("fake-png-avatar");
  const avatarMultipart = multipartFile("avatar.png", "image/png", avatarContent);
  const avatarUpload = await app.inject({
    method: "POST",
    url: "/api/users/me/avatar",
    headers: { ...deviceHeaders(rootCookie), ...avatarMultipart.headers },
    payload: avatarMultipart.payload
  });
  assert.equal(avatarUpload.statusCode, 201);
  assert.match(avatarUpload.json().data.user.avatarUrl, new RegExp(`/api/users/${rootUuid}/avatar`));

  const avatarDownload = await app.inject({
    method: "GET",
    url: `/api/users/${rootUuid}/avatar`,
    headers: deviceHeaders(userCookie)
  });
  assert.equal(avatarDownload.statusCode, 200);
  assert.equal(avatarDownload.headers["content-type"], "image/png");
  assert.deepEqual(avatarDownload.rawPayload, avatarContent);

  const dissolveGroup = await app.inject({
    method: "DELETE",
    url: `/api/conversations/${groupUuid}`,
    headers: deviceHeaders(rootCookie)
  });
  assert.equal(dissolveGroup.statusCode, 204);
  const dissolvedHistory = await app.inject({
    method: "GET",
    url: `/api/conversations/${groupUuid}/messages`,
    headers: deviceHeaders(userCookie)
  });
  assert.equal(dissolvedHistory.statusCode, 404);
});

test("root can reset passwords and an admin cannot reset a root password", async () => {
  const reset = await app.inject({
    method: "POST",
    url: `/api/admin/users/${userUuid}/password`,
    headers: deviceHeaders(rootCookie),
    payload: { password: "new-member-password-456" }
  });
  assert.equal(reset.statusCode, 200);
  assert.equal(reset.json().data.sessionsRevoked, true);

  const revokedSession = await app.inject({
    method: "GET",
    url: "/api/auth/me",
    headers: deviceHeaders(userCookie)
  });
  assert.equal(revokedSession.statusCode, 401);

  const oldLogin = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    headers: { "user-agent": "test-agent" },
    payload: { username: "member", password: "member-password-123" }
  });
  assert.equal(oldLogin.statusCode, 401);

  const newLogin = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    headers: { "user-agent": "test-agent" },
    payload: { username: "member", password: "new-member-password-456" }
  });
  assert.equal(newLogin.statusCode, 200);
  const setCookie = newLogin.headers["set-cookie"];
  userCookie = (Array.isArray(setCookie) ? setCookie[0] : setCookie)?.split(";")[0] ?? "";

  const promote = await app.inject({
    method: "PATCH",
    url: `/api/admin/users/${userUuid}/role`,
    headers: deviceHeaders(rootCookie),
    payload: { role: "admin" }
  });
  assert.equal(promote.statusCode, 200);

  const forbidden = await app.inject({
    method: "POST",
    url: `/api/admin/users/${rootUuid}/password`,
    headers: deviceHeaders(userCookie),
    payload: { password: "admin-must-not-reset-root" }
  });
  assert.equal(forbidden.statusCode, 403);
});

test("one immutable root manages admins, batch users, groups, and file permissions", async () => {
  const secondRoot = await app.inject({
    method: "PATCH",
    url: `/api/admin/users/${userUuid}/role`,
    headers: deviceHeaders(rootCookie),
    payload: { role: "root" }
  });
  assert.equal(secondRoot.statusCode, 400);

  const batch = await app.inject({
    method: "POST",
    url: "/api/admin/users/batch",
    headers: deviceHeaders(rootCookie),
    payload: {
      users: [
        { username: "stagehand", password: "stagehand-password", displayName: "Stage Hand", role: "user" },
        { username: "showadmin", password: "showadmin-password", displayName: "Show Admin", role: "admin" }
      ]
    }
  });
  assert.equal(batch.statusCode, 201);
  const createdUsers = batch.json().data.users as Array<{ uuid: string; username: string }>;
  const stagehand = createdUsers.find((user) => user.username === "stagehand");
  assert.ok(stagehand);

  const adminCreatesAdmin = await app.inject({
    method: "POST",
    url: "/api/admin/users/batch",
    headers: deviceHeaders(userCookie),
    payload: { users: [{ username: "forbiddenadmin", password: "forbidden-password", role: "admin" }] }
  });
  assert.equal(adminCreatesAdmin.statusCode, 403);

  const permissions = await app.inject({
    method: "PATCH",
    url: `/api/admin/users/${stagehand.uuid}/permissions`,
    headers: deviceHeaders(rootCookie),
    payload: { allowLargeFiles: true, allowManyFiles: true }
  });
  assert.equal(permissions.statusCode, 200);
  assert.equal(permissions.json().data.user.allowLargeFiles, true);
  assert.equal(permissions.json().data.user.allowManyFiles, true);

  const userGroup = await app.inject({
    method: "POST",
    url: "/api/admin/user-groups",
    headers: deviceHeaders(userCookie),
    payload: { name: "Audio", description: "Audio crew", memberIds: [stagehand.uuid] }
  });
  assert.equal(userGroup.statusCode, 201);
  assert.equal(userGroup.json().data.group.members[0].uuid, stagehand.uuid);

  const rootPermissions = await app.inject({
    method: "PATCH",
    url: `/api/admin/users/${rootUuid}/permissions`,
    headers: deviceHeaders(rootCookie),
    payload: { allowLargeFiles: false, allowManyFiles: false }
  });
  assert.equal(rootPermissions.statusCode, 409);
});

test("group collaboration modules keep cell history in a verified hash chain", async () => {
  const group = await app.inject({
    method: "POST",
    url: "/api/admin/groups",
    headers: deviceHeaders(rootCookie),
    payload: { name: "Show control", memberIds: [userUuid] }
  });
  assert.equal(group.statusCode, 201);
  const conversationUuid = group.json().data.uuid as string;

  const created = await app.inject({
    method: "POST",
    url: `/api/conversations/${conversationUuid}/modules`,
    headers: deviceHeaders(userCookie),
    payload: { type: "table", title: "Channel sheet", pinned: true }
  });
  assert.equal(created.statusCode, 201);
  const module = created.json().data.module;
  assert.equal(module.chainValid, true);
  const columnId = module.state.columns[0].id as string;
  const secondColumnId = module.state.columns[1].id as string;
  const rowId = randomUUID();

  const addedRow = await app.inject({
    method: "POST",
    url: `/api/conversations/${conversationUuid}/modules/${module.id}/changes`,
    headers: deviceHeaders(rootCookie),
    payload: { expectedRevision: 1, change: { action: "add_row", rowId } }
  });
  assert.equal(addedRow.statusCode, 200);
  assert.equal(addedRow.json().data.module.revision, 2);

  const editedCell = await app.inject({
    method: "POST",
    url: `/api/conversations/${conversationUuid}/modules/${module.id}/changes`,
    headers: deviceHeaders(userCookie),
    payload: {
      expectedRevision: 2,
      change: { action: "set_cell", rowId, columnId, value: "Ready" }
    }
  });
  assert.equal(editedCell.statusCode, 200);
  assert.equal(editedCell.json().data.module.chainValid, true);

  const conflict = await app.inject({
    method: "POST",
    url: `/api/conversations/${conversationUuid}/modules/${module.id}/changes`,
    headers: deviceHeaders(rootCookie),
    payload: { expectedRevision: 2, change: { action: "set_cell", rowId, columnId, value: "Stale" } }
  });
  assert.equal(conflict.statusCode, 409);

  const target = `cell:${rowId}:${columnId}`;
  const mergeId = randomUUID();
  const merged = await app.inject({
    method: "POST",
    url: `/api/conversations/${conversationUuid}/modules/${module.id}/changes`,
    headers: deviceHeaders(userCookie),
    payload: {
      expectedRevision: 3,
      change: {
        action: "merge_cells",
        mergeId,
        rowIds: [rowId],
        columnIds: [columnId, secondColumnId],
        align: "center"
      }
    }
  });
  assert.equal(merged.statusCode, 200);
  assert.equal(merged.json().data.module.state.merges[0].id, mergeId);

  const commented = await app.inject({
    method: "POST",
    url: `/api/conversations/${conversationUuid}/modules/${module.id}/changes`,
    headers: deviceHeaders(rootCookie),
    payload: {
      expectedRevision: 4,
      change: { action: "add_comment", commentId: randomUUID(), target, text: "Confirmed at FOH" }
    }
  });
  assert.equal(commented.statusCode, 200);
  const comments = commented.json().data.module.state.comments[target];
  assert.equal(comments[0].text, "Confirmed at FOH");
  assert.equal(comments[0].actorUuid, rootUuid);
  assert.match(comments[0].createdAt, /^\d{4}-\d{2}-\d{2}T/);

  const history = await app.inject({
    method: "GET",
    url: `/api/conversations/${conversationUuid}/modules/${module.id}/history?target=${encodeURIComponent(target)}`,
    headers: deviceHeaders(userCookie)
  });
  assert.equal(history.statusCode, 200);
  assert.equal(history.json().data.chainValid, true);
  const cellEdit = history.json().data.changes.find((change: { operation: string }) => change.operation === "set_cell");
  assert.equal(cellEdit.before, "");
  assert.equal(cellEdit.after, "Ready");
  assert.equal(cellEdit.actor.id, userUuid);

  const archived = await app.inject({
    method: "DELETE",
    url: `/api/conversations/${conversationUuid}/modules/${module.id}`,
    headers: deviceHeaders(userCookie)
  });
  assert.equal(archived.statusCode, 204);
  const listed = await app.inject({
    method: "GET",
    url: `/api/conversations/${conversationUuid}/modules`,
    headers: deviceHeaders(rootCookie)
  });
  assert.equal(listed.statusCode, 200);
  assert.equal(listed.json().data.modules.some((item: { id: string }) => item.id === module.id), false);
});

test("large and many-file uploads require explicit per-user permission", async () => {
  const largeDenied = await app.inject({
    method: "POST",
    url: "/api/files",
    headers: {
      ...deviceHeaders(userCookie),
      "x-file-size": String(2 * 1024 * 1024 * 1024 + 1)
    }
  });
  assert.equal(largeDenied.statusCode, 403);
  assert.equal(largeDenied.json().error.code, "LARGE_FILE_PERMISSION_REQUIRED");

  const manyDenied = await app.inject({
    method: "POST",
    url: "/api/files",
    headers: { ...deviceHeaders(userCookie), "x-upload-batch-count": "21" }
  });
  assert.equal(manyDenied.statusCode, 403);
  assert.equal(manyDenied.json().error.code, "MANY_FILES_PERMISSION_REQUIRED");

  const rootAllowedPastPolicyGate = await app.inject({
    method: "POST",
    url: "/api/files",
    headers: {
      ...deviceHeaders(rootCookie),
      "x-file-size": String(2 * 1024 * 1024 * 1024 + 1),
      "x-upload-batch-count": "21"
    }
  });
  assert.notEqual(rootAllowedPastPolicyGate.statusCode, 403);
});
