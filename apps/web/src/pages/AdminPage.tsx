import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import {
  Activity,
  AlertTriangle,
  Archive,
  Database,
  Files,
  HardDrive,
  KeyRound,
  Layers3,
  MessageSquareText,
  Plus,
  RefreshCw,
  Search,
  Users,
  Wifi,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import clsx from "clsx";
import type { AdminStats, Role, User, Workspace } from "../types";
import { api, unwrapList } from "../lib/api";
import { Avatar, Button, Modal, Spinner, TextField } from "../components/ui";
import { AdminPeopleTools } from "../components/AdminPeopleTools";

function humanBytes(value: number) {
  if (value < 1024 ** 2) return `${(value / 1024).toFixed(1)} KB`;
  if (value < 1024 ** 3) return `${(value / 1024 ** 2).toFixed(1)} MB`;
  return `${(value / 1024 ** 3).toFixed(2)} GB`;
}

const emptyStats: AdminStats = {
  users: 0,
  onlineUsers: 0,
  messages: 0,
  conversations: 0,
  storageBytes: 0,
  files: 0,
};

export function AdminPage({ currentUser }: { currentUser: User }) {
  const { t } = useTranslation();
  const [stats, setStats] = useState(emptyStats);
  const [users, setUsers] = useState<User[]>([]);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [groupOpen, setGroupOpen] = useState(false);
  const [groupName, setGroupName] = useState("");
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const [workspaceId, setWorkspaceId] = useState("");
  const [workspaceName, setWorkspaceName] = useState("");
  const [switchTarget, setSwitchTarget] = useState<Workspace>();
  const [passwordUser, setPasswordUser] = useState<User>();
  const [temporaryPassword, setTemporaryPassword] = useState("");
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    Promise.all([api.admin.stats(), api.admin.users(), api.admin.workspaces()])
      .then(([statsResult, usersResult, workspaceResult]) => {
        setStats(statsResult);
        setUsers(unwrapList(usersResult));
        setWorkspaces(workspaceResult);
      })
      .catch((reason: unknown) => setNotice(reason instanceof Error ? reason.message : t("admin.dashboardLoadFailed")))
      .finally(() => setLoading(false));
  }, []);

  const visibleUsers = useMemo(() => {
    const value = query.trim().toLocaleLowerCase();
    return value
      ? users.filter(
          (user) =>
            user.displayName.toLocaleLowerCase().includes(value) ||
            user.username.toLocaleLowerCase().includes(value) ||
            user.id.toLocaleLowerCase().includes(value),
        )
      : users;
  }, [query, users]);

  const setRole = async (user: User, role: Role) => {
    setBusy(user.id);
    try {
      const updated = await api.admin.setRole(user.id, role);
      setUsers((items) => items.map((item) => (item.id === user.id ? updated : item)));
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : t("admin.roleUpdateFailed"));
    } finally {
      setBusy("");
    }
  };

  const createGroup = async (event: FormEvent) => {
    event.preventDefault();
    setBusy("group");
    try {
      await api.admin.createGroup(groupName.trim(), memberIds);
      setStats((value) => ({ ...value, conversations: value.conversations + 1 }));
      setGroupOpen(false);
      setGroupName("");
      setMemberIds([]);
      setNotice(t("admin.groupCreated"));
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : t("admin.groupCreateFailed"));
    } finally {
      setBusy("");
    }
  };

  const createWorkspace = async (event: FormEvent) => {
    event.preventDefault();
    setBusy("workspace-create");
    try {
      const created = await api.admin.createWorkspace(workspaceId.trim(), workspaceName.trim());
      setWorkspaces((items) => [...items, created]);
      setWorkspaceOpen(false);
      setWorkspaceId("");
      setWorkspaceName("");
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : t("admin.workspaceCreateFailed"));
    } finally {
      setBusy("");
    }
  };

  const snapshotWorkspace = async (workspace: Workspace) => {
    setBusy(`snapshot-${workspace.id}`);
    try {
      const snapshot = await api.admin.snapshotWorkspace(workspace.id);
      setNotice(`${t("admin.snapshotCreated")}: ${snapshot.filename}`);
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : t("admin.snapshotFailed"));
    } finally {
      setBusy("");
    }
  };

  const switchWorkspace = async () => {
    if (!switchTarget) return;
    setBusy("workspace-switch");
    try {
      await api.admin.switchWorkspace(switchTarget.id);
      window.location.assign("/");
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : t("admin.workspaceSwitchFailed"));
      setBusy("");
      setSwitchTarget(undefined);
    }
  };

  const resetPassword = async (event: FormEvent) => {
    event.preventDefault();
    if (!passwordUser) return;
    setBusy("password-reset");
    try {
      await api.admin.resetPassword(passwordUser.id, temporaryPassword);
      setNotice(t("admin.passwordReset"));
      setPasswordUser(undefined);
      setTemporaryPassword("");
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : t("admin.passwordResetFailed"));
    } finally {
      setBusy("");
    }
  };

  const cards = [
    { label: t("admin.totalUsers"), value: stats.users.toLocaleString(), icon: <Users />, color: "coral" },
    { label: t("admin.onlineUsers"), value: stats.onlineUsers.toLocaleString(), icon: <Wifi />, color: "green" },
    { label: t("admin.messages"), value: stats.messages.toLocaleString(), icon: <MessageSquareText />, color: "blue" },
    { label: t("admin.storage"), value: humanBytes(stats.storageBytes), icon: <HardDrive />, color: "gold" },
  ];

  return (
    <div className="page-scroll h-full overflow-y-auto bg-canvas">
      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-8 sm:py-9">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="flex items-center gap-2 text-xs font-medium uppercase tracking-[.16em] text-success">
              <span className="h-2 w-2 rounded-full bg-success" /> {t("admin.allHealthy")}
            </p>
            <h1 className="mt-2 text-3xl font-semibold tracking-[-.035em]">{t("admin.title")}</h1>
          </div>
          <Button onClick={() => setGroupOpen(true)}><Plus size={17} />{t("admin.createGroup")}</Button>
        </header>

        {loading ? (
          <div className="grid min-h-[60vh] place-items-center text-muted"><Spinner /></div>
        ) : (
          <>
            <div className="mt-8 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {cards.map((card) => (
                <article key={card.label} className="rounded-3xl border border-line bg-surface p-5 shadow-panel transition duration-500 ease-gentle hover:-translate-y-1">
                  <span className={`stat-icon stat-${card.color}`}>{card.icon}</span>
                  <p className="mt-6 text-3xl font-semibold tracking-[-.04em]">{card.value}</p>
                  <p className="mt-1 text-sm text-muted">{card.label}</p>
                </article>
              ))}
            </div>

            <div className="mt-5 grid gap-5 lg:grid-cols-[1fr_18rem]">
              <section className="overflow-hidden rounded-3xl border border-line bg-surface shadow-panel">
                <div className="flex flex-col gap-4 border-b border-line p-5 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h2 className="font-semibold">{t("admin.users")}</h2>
                    <p className="mt-1 text-xs text-muted">{t("admin.manageHint")}</p>
                  </div>
                  <label className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" size={15} />
                    <input className="h-9 w-full rounded-xl border border-line bg-raised pl-9 pr-3 text-sm outline-none focus:border-accent/50 sm:w-56" placeholder={t("admin.searchUsers")} value={query} onChange={(event) => setQuery(event.target.value)} />
                  </label>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[42rem] text-left">
                    <thead>
                      <tr className="border-b border-line text-[11px] uppercase tracking-wider text-muted">
                        <th className="px-5 py-3 font-medium">{t("admin.user")}</th>
                        <th className="px-5 py-3 font-medium">{t("admin.status")}</th>
                        <th className="px-5 py-3 font-medium">{t("admin.role")}</th>
                        <th className="px-5 py-3 text-right font-medium">{t("admin.actions")}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {visibleUsers.map((user) => (
                        <tr key={user.id} className="transition hover:bg-canvas/70">
                          <td className="px-5 py-3.5">
                            <div className="flex items-center gap-3">
                              <Avatar user={user} size="sm" online={user.presence === "online"} />
                              <div>
                                <p className="text-sm font-medium">{user.displayName}</p>
                                <p className="text-[11px] text-muted">@{user.username}</p>
                              </div>
                            </div>
                          </td>
                          <td className="px-5 py-3.5">
                            <span className={clsx("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px]", user.presence === "online" ? "bg-success/10 text-success" : "bg-canvas text-muted")}>
                              <span className={clsx("h-1.5 w-1.5 rounded-full", user.presence === "online" ? "bg-success" : "bg-muted")} />
                              {user.accountStatus === "deleted" ? "deleted" : user.presence === "online" ? t("common.online") : t("common.offline")}
                            </span>
                          </td>
                          <td className="px-5 py-3.5">
                            <select
                              className="h-8 rounded-lg border border-line bg-raised px-2 text-xs font-medium outline-none focus:border-accent"
                              value={user.role}
                              disabled={busy === user.id || user.id === currentUser.id || currentUser.role !== "root" || user.accountStatus === "deleted"}
                              onChange={(event) => void setRole(user, event.target.value as Role)}
                            >
                              <option value="user">user</option>
                              <option value="admin">admin</option>
                            </select>
                          </td>
                          <td className="px-5 py-3.5 text-right">
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8"
                              disabled={
                                busy === user.id ||
                                user.accountStatus === "deleted" ||
                                (currentUser.role === "admin" && user.role !== "user")
                              }
                              onClick={() => {
                                setPasswordUser(user);
                                setTemporaryPassword("");
                              }}
                              aria-label={`${t("admin.resetPassword")}: ${user.displayName}`}
                              title={t("admin.resetPassword")}
                            >
                              <KeyRound size={15} />
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <aside className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1">
                <MiniStat icon={<Database />} label={t("admin.conversations")} value={stats.conversations.toLocaleString()} />
                <MiniStat icon={<Files />} label={t("admin.files")} value={stats.files.toLocaleString()} />
                <div className="rounded-3xl border border-line bg-[#2d2b27] p-5 text-[#f6f1e8] shadow-panel">
                  <Activity className="text-[#d97757]" size={20} />
                  <p className="mt-7 text-xs text-[#aaa59b]">{t("admin.serverUptime")}</p>
                  <p className="mt-1 text-xl font-semibold">{stats.uptimeSeconds ? `${Math.floor(stats.uptimeSeconds / 3600)}h` : "—"}</p>
                  <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-white/10"><div className="h-full w-[92%] rounded-full bg-[#78a477]" /></div>
                </div>
              </aside>
            </div>

            <AdminPeopleTools currentUser={currentUser} users={users} onUsersChange={setUsers} />

            <section className="mt-5 overflow-hidden rounded-3xl border border-line bg-surface shadow-panel">
              <header className="flex flex-col gap-4 border-b border-line p-5 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-3">
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent">
                    <Layers3 size={19} />
                  </span>
                  <div>
                    <h2 className="font-semibold">{t("admin.workspaces")}</h2>
                    <p className="mt-1 max-w-2xl text-xs leading-5 text-muted">{t("admin.workspaceHint")}</p>
                  </div>
                </div>
                {currentUser.role === "root" && (
                  <Button variant="secondary" size="sm" onClick={() => setWorkspaceOpen(true)}>
                    <Plus size={15} />
                    {t("admin.createWorkspace")}
                  </Button>
                )}
              </header>
              <div className="grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-3">
                {workspaces.map((workspace) => (
                  <article
                    key={workspace.id}
                    className={clsx(
                      "rounded-2xl border p-4 transition duration-300 ease-gentle",
                      workspace.active
                        ? "border-accent/30 bg-accent-soft/50"
                        : "border-line bg-raised hover:border-accent/20",
                    )}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <span className={clsx("grid h-9 w-9 place-items-center rounded-xl", workspace.active ? "bg-accent text-white" : "bg-canvas text-muted")}>
                        <Database size={17} />
                      </span>
                      {workspace.active && (
                        <span className="rounded-full bg-success/10 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-success">
                          {t("admin.active")}
                        </span>
                      )}
                    </div>
                    <h3 className="mt-4 truncate text-sm font-semibold">{workspace.name}</h3>
                    <code className="mt-1 block truncate text-[11px] text-muted">{workspace.id}</code>
                    <time className="mt-3 block text-[10px] text-muted">
                      {new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(workspace.createdAt))}
                    </time>
                    <div className="mt-4 flex flex-wrap gap-2">
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-8 px-2.5 text-xs"
                        disabled={busy === `snapshot-${workspace.id}`}
                        onClick={() => void snapshotWorkspace(workspace)}
                      >
                        {busy === `snapshot-${workspace.id}` ? <Spinner /> : <Archive size={14} />}
                        {t("admin.snapshot")}
                      </Button>
                      {currentUser.role === "root" && !workspace.active && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-8 px-2.5 text-xs text-danger hover:bg-danger/10 hover:text-danger"
                          onClick={() => setSwitchTarget(workspace)}
                        >
                          <RefreshCw size={14} />
                          {t("admin.switchWorkspace")}
                        </Button>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            </section>
          </>
        )}
      </div>

      <Modal title={t("admin.createGroup")} open={groupOpen} onClose={() => setGroupOpen(false)}>
        <form className="grid gap-4" onSubmit={createGroup}>
          <TextField label={t("admin.groupName")} value={groupName} onChange={(event) => setGroupName(event.target.value)} required autoFocus />
          <fieldset>
            <legend className="mb-2 text-sm font-medium">{t("admin.members")}</legend>
            <div className="scrollbar max-h-52 overflow-y-auto rounded-2xl border border-line">
              {users.filter((user) => user.id !== currentUser.id).map((user) => (
                <label key={user.id} className="flex cursor-pointer items-center gap-3 border-b border-line px-3 py-2.5 last:border-0 hover:bg-canvas">
                  <input
                    type="checkbox"
                    className="accent-accent"
                    checked={memberIds.includes(user.id)}
                    onChange={(event) => setMemberIds((items) => event.target.checked ? [...items, user.id] : items.filter((id) => id !== user.id))}
                  />
                  <Avatar user={user} size="sm" />
                  <span className="text-sm">{user.displayName}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setGroupOpen(false)}>{t("common.cancel")}</Button>
            <Button disabled={busy === "group"}>{busy === "group" && <Spinner />}{t("admin.create")}</Button>
          </div>
        </form>
      </Modal>

      <Modal
        title={t("admin.createWorkspace")}
        open={workspaceOpen}
        onClose={() => setWorkspaceOpen(false)}
      >
        <form className="grid gap-4" onSubmit={createWorkspace}>
          <TextField
            label={t("admin.workspaceId")}
            value={workspaceId}
            onChange={(event) => setWorkspaceId(event.target.value.toLocaleLowerCase())}
            placeholder="meeting-2026"
            pattern="[a-z0-9][a-z0-9_-]{0,47}"
            maxLength={48}
            spellCheck={false}
            autoFocus
            required
          />
          <TextField
            label={t("admin.workspaceName")}
            value={workspaceName}
            onChange={(event) => setWorkspaceName(event.target.value)}
            maxLength={80}
            required
          />
          <p className="rounded-xl bg-accent-soft px-3 py-2.5 text-xs leading-5 text-accent">
            {t("admin.workspaceHint")}
          </p>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="ghost" onClick={() => setWorkspaceOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button disabled={busy === "workspace-create"}>
              {busy === "workspace-create" && <Spinner />}
              {t("admin.createWorkspace")}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        title={t("admin.switchWorkspace")}
        open={Boolean(switchTarget)}
        onClose={() => busy !== "workspace-switch" && setSwitchTarget(undefined)}
      >
        <div className="grid gap-5">
          <div className="rounded-2xl border border-danger/20 bg-danger/10 p-4 text-danger" role="alert">
            <AlertTriangle size={22} />
            <p className="mt-3 text-sm font-semibold">{switchTarget?.name}</p>
            <p className="mt-1 text-xs leading-5">{t("admin.switchWarning")}</p>
          </div>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              variant="ghost"
              disabled={busy === "workspace-switch"}
              onClick={() => setSwitchTarget(undefined)}
            >
              {t("common.cancel")}
            </Button>
            <Button
              variant="danger"
              disabled={busy === "workspace-switch"}
              onClick={() => void switchWorkspace()}
            >
              {busy === "workspace-switch" ? <Spinner /> : <RefreshCw size={16} />}
              {t("admin.switchConfirm")}
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        title={t("admin.resetPassword")}
        open={Boolean(passwordUser)}
        onClose={() => {
          if (busy !== "password-reset") {
            setPasswordUser(undefined);
            setTemporaryPassword("");
          }
        }}
      >
        <form className="grid gap-4" onSubmit={resetPassword}>
          <div className="flex items-center gap-3 rounded-2xl bg-canvas p-3">
            <Avatar user={passwordUser} size="md" />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">{passwordUser?.displayName}</p>
              <p className="truncate text-xs text-muted">@{passwordUser?.username}</p>
            </div>
          </div>
          <TextField
            label={t("admin.temporaryPassword")}
            type="text"
            value={temporaryPassword}
            onChange={(event) => setTemporaryPassword(event.target.value)}
            minLength={8}
            maxLength={128}
            autoComplete="new-password"
            autoFocus
            required
          />
          <p className="flex gap-2 rounded-xl border border-line bg-raised px-3 py-2.5 text-xs leading-5 text-muted">
            <KeyRound className="mt-0.5 shrink-0" size={15} />
            {t("admin.passwordHint")}
          </p>
          <div className="flex justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="ghost"
              disabled={busy === "password-reset"}
              onClick={() => {
                setPasswordUser(undefined);
                setTemporaryPassword("");
              }}
            >
              {t("common.cancel")}
            </Button>
            <Button
              variant="danger"
              disabled={busy === "password-reset" || temporaryPassword.length < 8}
            >
              {busy === "password-reset" && <Spinner />}
              {t("admin.resetPassword")}
            </Button>
          </div>
        </form>
      </Modal>
      {notice && <button className="fixed bottom-24 left-1/2 z-50 -translate-x-1/2 rounded-xl bg-ink px-4 py-2 text-xs text-canvas shadow-float" onClick={() => setNotice("")}>{notice}</button>}
    </div>
  );
}

function MiniStat({ icon, label, value }: { icon: ReactNode; label: string; value: string }) {
  return (
    <div className="flex items-center gap-4 rounded-3xl border border-line bg-surface p-5 shadow-panel">
      <span className="grid h-11 w-11 place-items-center rounded-2xl bg-accent-soft text-accent">{icon}</span>
      <span><strong className="block text-xl">{value}</strong><small className="text-muted">{label}</small></span>
    </div>
  );
}
