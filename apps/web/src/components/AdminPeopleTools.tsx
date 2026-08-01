import { useEffect, useState, type FormEvent } from "react";
import { FileUp, Plus, Trash2, UserRoundPlus, UsersRound } from "lucide-react";
import { useTranslation } from "react-i18next";
import { api } from "../lib/api";
import type { User, UserGroup } from "../types";
import { Avatar, Button, Modal, Spinner, TextField } from "./ui";

export function AdminPeopleTools({
  currentUser,
  users,
  onUsersChange,
}: {
  currentUser: User;
  users: User[];
  onUsersChange: (users: User[]) => void;
}) {
  const { t } = useTranslation();
  const [groups, setGroups] = useState<UserGroup[]>([]);
  const [batchOpen, setBatchOpen] = useState(false);
  const [batch, setBatch] = useState("");
  const [groupOpen, setGroupOpen] = useState(false);
  const [groupName, setGroupName] = useState("");
  const [groupDescription, setGroupDescription] = useState("");
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [editingGroup, setEditingGroup] = useState<UserGroup>();
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    api.admin.userGroups().then(setGroups).catch((reason: unknown) => setNotice(reason instanceof Error ? reason.message : t("admin.groupsLoadFailed")));
  }, []);

  const createBatch = async (event: FormEvent) => {
    event.preventDefault();
    const entries = batch.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
      const [username = "", password = "", displayName = "", requestedRole = "user"] = line.split(/[\t,]/).map((value) => value.trim());
      const role = currentUser.role === "root" && requestedRole.toLowerCase() === "admin" ? "admin" as const : "user" as const;
      return { username, password, displayName: displayName || username, role };
    });
    if (!entries.length) return;
    setBusy("batch");
    try {
      const created = await api.admin.createUsers(entries);
      onUsersChange([...users, ...created]);
      setBatchOpen(false);
      setBatch("");
      setNotice(t("admin.batchCreated", { count: created.length }));
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : t("admin.batchCreateFailed"));
    } finally {
      setBusy("");
    }
  };

  const updatePermissions = async (user: User, field: "allowLargeFiles" | "allowManyFiles", checked: boolean) => {
    setBusy(`permission-${user.id}`);
    try {
      const updated = await api.admin.setFilePermissions(
        user.id,
        field === "allowLargeFiles" ? checked : Boolean(user.allowLargeFiles),
        field === "allowManyFiles" ? checked : Boolean(user.allowManyFiles),
      );
      onUsersChange(users.map((item) => item.id === user.id ? updated : item));
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : t("admin.permissionUpdateFailed"));
    } finally {
      setBusy("");
    }
  };

  const deleteUser = async (user: User) => {
    if (!window.confirm(t("admin.deleteUserConfirm", { name: user.displayName }))) return;
    setBusy(`delete-${user.id}`);
    try {
      await api.admin.deleteUser(user.id);
      onUsersChange(users.map((item) => item.id === user.id ? { ...item, accountStatus: "deleted" } : item));
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : t("admin.deleteUserFailed"));
    } finally {
      setBusy("");
    }
  };

  const createGroup = async (event: FormEvent) => {
    event.preventDefault();
    setBusy("user-group");
    try {
      const created = await api.admin.createUserGroup(groupName, groupDescription, memberIds);
      setGroups((items) => [...items, created]);
      setGroupOpen(false);
      setGroupName("");
      setGroupDescription("");
      setMemberIds([]);
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : t("admin.userGroupCreateFailed"));
    } finally {
      setBusy("");
    }
  };

  const saveGroupMembers = async () => {
    if (!editingGroup) return;
    setBusy(`group-${editingGroup.id}`);
    try {
      const updated = await api.admin.setUserGroupMembers(editingGroup.id, memberIds);
      setGroups((items) => items.map((item) => item.id === updated.id ? updated : item));
      setEditingGroup(undefined);
      setMemberIds([]);
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : t("admin.userGroupUpdateFailed"));
    } finally {
      setBusy("");
    }
  };

  const removeGroup = async (group: UserGroup) => {
    if (!window.confirm(t("admin.deleteGroupConfirm", { name: group.name }))) return;
    setBusy(`group-${group.id}`);
    try {
      await api.admin.deleteUserGroup(group.id);
      setGroups((items) => items.filter((item) => item.id !== group.id));
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : t("admin.deleteGroupFailed"));
    } finally {
      setBusy("");
    }
  };

  const selectableUsers = users.filter((user) => user.accountStatus !== "deleted");

  return (
    <div className="mt-5 grid gap-5 xl:grid-cols-2">
      <section className="overflow-hidden rounded-3xl border border-line bg-surface shadow-panel">
        <header className="flex items-center justify-between gap-3 border-b border-line p-5">
          <div><h2 className="font-semibold">{t("admin.filePermissions")}</h2><p className="mt-1 text-xs text-muted">{t("admin.filePermissionsHint")}</p></div>
          <Button size="sm" variant="secondary" onClick={() => setBatchOpen(true)}><UserRoundPlus size={15} />{t("admin.batchCreate")}</Button>
        </header>
        <div className="max-h-80 divide-y divide-line overflow-y-auto">
          {users.map((user) => (
            <div key={user.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <Avatar user={user} size="sm" />
              <div className="min-w-28 flex-1"><p className="text-sm font-medium">{user.displayName}</p><p className="text-[10px] text-muted">{user.role} · {user.accountStatus ?? "active"}</p></div>
              <label className="flex items-center gap-1.5 text-[11px]"><input type="checkbox" checked={user.role === "root" || Boolean(user.allowLargeFiles)} disabled={user.role === "root" || user.accountStatus === "deleted" || busy === `permission-${user.id}` || (currentUser.role === "admin" && user.role !== "user")} onChange={(event) => void updatePermissions(user, "allowLargeFiles", event.target.checked)} className="accent-accent" />{t("admin.allowLargeFiles")}</label>
              <label className="flex items-center gap-1.5 text-[11px]"><input type="checkbox" checked={user.role === "root" || Boolean(user.allowManyFiles)} disabled={user.role === "root" || user.accountStatus === "deleted" || busy === `permission-${user.id}` || (currentUser.role === "admin" && user.role !== "user")} onChange={(event) => void updatePermissions(user, "allowManyFiles", event.target.checked)} className="accent-accent" />{t("admin.allowManyFiles")}</label>
              {user.role !== "root" && user.id !== currentUser.id && (currentUser.role === "root" || user.role === "user") && (
                <Button variant="ghost" size="icon" className="h-8 w-8 text-danger" disabled={user.accountStatus === "deleted" || busy === `delete-${user.id}`} onClick={() => void deleteUser(user)} aria-label={t("admin.deleteUser")}><Trash2 size={14} /></Button>
              )}
            </div>
          ))}
        </div>
      </section>

      <section className="overflow-hidden rounded-3xl border border-line bg-surface shadow-panel">
        <header className="flex items-center justify-between gap-3 border-b border-line p-5">
          <div><h2 className="font-semibold">{t("admin.userGroups")}</h2><p className="mt-1 text-xs text-muted">{t("admin.userGroupsHint")}</p></div>
          <Button size="sm" variant="secondary" onClick={() => { setMemberIds([]); setGroupOpen(true); }}><Plus size={15} />{t("admin.createUserGroup")}</Button>
        </header>
        <div className="grid max-h-80 gap-2 overflow-y-auto p-3">
          {groups.map((group) => (
            <article key={group.id} className="rounded-2xl border border-line bg-raised p-3">
              <div className="flex items-start gap-3"><span className="grid h-9 w-9 place-items-center rounded-xl bg-accent-soft text-accent"><UsersRound size={17} /></span><div className="min-w-0 flex-1"><h3 className="text-sm font-semibold">{group.name}</h3><p className="truncate text-[11px] text-muted">{group.description || t("admin.noDescription")}</p></div><button type="button" className="text-danger" onClick={() => void removeGroup(group)}><Trash2 size={14} /></button></div>
              <button type="button" className="mt-3 flex w-full flex-wrap gap-1 text-left" onClick={() => { setEditingGroup(group); setMemberIds(group.members.map((member) => member.id)); }}>
                {group.members.length ? group.members.map((member) => <span key={member.id} className="rounded-full bg-canvas px-2 py-1 text-[10px]">{member.displayName}</span>) : <span className="text-[10px] text-muted">{t("admin.emptyGroup")}</span>}
              </button>
            </article>
          ))}
          {!groups.length && <p className="py-6 text-center text-xs text-muted">{t("admin.noUserGroups")}</p>}
        </div>
      </section>

      {notice && <button type="button" className="xl:col-span-2 rounded-xl bg-accent-soft px-3 py-2 text-xs text-accent" onClick={() => setNotice("")}>{notice}</button>}

      <Modal title={t("admin.batchCreate")} open={batchOpen} onClose={() => setBatchOpen(false)}>
        <form className="grid gap-4" onSubmit={createBatch}>
          <p className="text-xs leading-5 text-muted">{t("admin.batchFormat")}</p>
          <textarea className="min-h-56 rounded-2xl border border-line bg-raised p-3 font-mono text-xs outline-none focus:border-accent" value={batch} onChange={(event) => setBatch(event.target.value)} placeholder={currentUser.role === "root" ? "stage1,password123,Stage 1,user\nmanager,password123,Manager,admin" : "stage1,password123,Stage 1"} required />
          <Button disabled={busy === "batch"}>{busy === "batch" ? <Spinner /> : <FileUp size={15} />}{t("admin.create")}</Button>
        </form>
      </Modal>

      <Modal title={t("admin.createUserGroup")} open={groupOpen} onClose={() => setGroupOpen(false)}>
        <form className="grid gap-4" onSubmit={createGroup}>
          <TextField label={t("admin.groupName")} value={groupName} onChange={(event) => setGroupName(event.target.value)} required autoFocus />
          <TextField label={t("admin.description")} value={groupDescription} onChange={(event) => setGroupDescription(event.target.value)} />
          <MemberPicker users={selectableUsers} memberIds={memberIds} setMemberIds={setMemberIds} />
          <Button disabled={busy === "user-group"}>{busy === "user-group" && <Spinner />}{t("admin.create")}</Button>
        </form>
      </Modal>

      <Modal title={editingGroup?.name ?? t("admin.userGroups")} open={Boolean(editingGroup)} onClose={() => setEditingGroup(undefined)}>
        <div className="grid gap-4"><MemberPicker users={selectableUsers} memberIds={memberIds} setMemberIds={setMemberIds} /><Button onClick={() => void saveGroupMembers()} disabled={!editingGroup || busy === `group-${editingGroup?.id}`}>{busy === `group-${editingGroup?.id}` && <Spinner />}{t("common.save")}</Button></div>
      </Modal>
    </div>
  );
}

function MemberPicker({ users, memberIds, setMemberIds }: { users: User[]; memberIds: string[]; setMemberIds: (ids: string[]) => void }) {
  return <div className="max-h-60 overflow-y-auto rounded-2xl border border-line">{users.map((user) => <label key={user.id} className="flex cursor-pointer items-center gap-3 border-b border-line px-3 py-2 last:border-0"><input type="checkbox" checked={memberIds.includes(user.id)} onChange={(event) => setMemberIds(event.target.checked ? [...memberIds, user.id] : memberIds.filter((id) => id !== user.id))} className="accent-accent" /><Avatar user={user} size="sm" /><span className="text-sm">{user.displayName}</span><span className="ml-auto text-[10px] text-muted">{user.role}</span></label>)}</div>;
}
