import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  Check,
  Clock3,
  MessageCircle,
  Search,
  UserPlus,
  UserMinus,
  Users,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { api, unwrapList } from "../lib/api";
import type { ContactRequest, User } from "../types";
import { Avatar, Button, EmptyState, Modal, Spinner, TextField } from "../components/ui";

export function ContactsPage({ onConversation }: { onConversation: (id: string) => void }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<"friends" | "requests">("friends");
  const [contacts, setContacts] = useState<User[]>([]);
  const [requests, setRequests] = useState<ContactRequest[]>([]);
  const [search, setSearch] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [identifier, setIdentifier] = useState("");
  const [note, setNote] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");

  const load = async () => {
    setLoading(true);
    try {
      const [contactResult, requestResult] = await Promise.all([
        api.contacts.list(),
        api.contacts.requests(),
      ]);
      setContacts(unwrapList(contactResult));
      setRequests(unwrapList(requestResult));
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : t("contacts.loadFailed"));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => void load(), []);

  const visible = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return query
      ? contacts.filter(
          (contact) =>
            contact.displayName.toLocaleLowerCase().includes(query) ||
            contact.username.toLocaleLowerCase().includes(query),
        )
      : contacts;
  }, [contacts, search]);

  const sendRequest = async (event: FormEvent) => {
    event.preventDefault();
    setBusy("new");
    try {
      const created = await api.contacts.add(identifier.trim(), note.trim());
      setRequests((items) => [created, ...items]);
      setIdentifier("");
      setNote("");
      setAddOpen(false);
      setTab("requests");
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : t("contacts.sendFailed"));
    } finally {
      setBusy("");
    }
  };

  const answer = async (request: ContactRequest, action: "accept" | "decline") => {
    setBusy(request.id);
    try {
      await api.contacts.answer(request.id, action);
      const [contactResult, requestResult] = await Promise.all([
        api.contacts.list(),
        api.contacts.requests(),
      ]);
      setContacts(unwrapList(contactResult));
      setRequests(unwrapList(requestResult));
      setMessage(action === "accept" ? t("contacts.accepted") : t("contacts.declined"));
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : t("contacts.updateFailed"));
    } finally {
      setBusy("");
    }
  };

  const startConversation = async (contact: User) => {
    setBusy(contact.id);
    try {
      const conversation = await api.conversations.direct(contact.id);
      onConversation(conversation.id);
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : t("contacts.conversationFailed"));
    } finally {
      setBusy("");
    }
  };

  const removeContact = async (contact: User) => {
    if (!window.confirm(t("contacts.removeConfirm", { name: contact.displayName }))) return;
    setBusy(contact.id);
    try {
      await api.contacts.remove(contact.id);
      setContacts((items) => items.filter((item) => item.id !== contact.id));
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : t("contacts.removeFailed"));
    } finally {
      setBusy("");
    }
  };

  const pendingIncoming = requests.filter(
    (request) => request.direction === "incoming" && request.status === "pending",
  );

  return (
    <div className="page-scroll h-full overflow-y-auto bg-canvas">
      <div className="mx-auto max-w-5xl px-4 py-6 sm:px-8 sm:py-9">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-medium uppercase tracking-[.16em] text-accent">{t("contacts.eyebrow")}</p>
            <h1 className="mt-1 text-3xl font-semibold tracking-[-.035em]">{t("contacts.title")}</h1>
          </div>
          <Button onClick={() => setAddOpen(true)}>
            <UserPlus size={17} />
            {t("contacts.add")}
          </Button>
        </header>

        <div className="mt-8 rounded-3xl border border-line bg-surface shadow-panel">
          <div className="flex flex-col gap-3 border-b border-line p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex gap-1 rounded-xl bg-canvas p-1">
              <button
                className={`rounded-lg px-4 py-2 text-sm font-medium transition ${
                  tab === "friends" ? "bg-surface text-ink shadow-sm" : "text-muted"
                }`}
                onClick={() => setTab("friends")}
              >
                {t("contacts.friends")} <span className="ml-1 text-xs text-muted">{contacts.length}</span>
              </button>
              <button
                className={`rounded-lg px-4 py-2 text-sm font-medium transition ${
                  tab === "requests" ? "bg-surface text-ink shadow-sm" : "text-muted"
                }`}
                onClick={() => setTab("requests")}
              >
                {t("contacts.requests")}
                {!!pendingIncoming.length && (
                  <span className="ml-2 rounded-full bg-accent px-1.5 py-0.5 text-[10px] text-white">
                    {pendingIncoming.length}
                  </span>
                )}
              </button>
            </div>
            {tab === "friends" && (
              <label className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" size={15} />
                <input
                  className="h-9 w-full rounded-xl border border-line bg-raised pl-9 pr-3 text-sm outline-none focus:border-accent/50 sm:w-60"
                  placeholder={t("contacts.search")}
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
              </label>
            )}
          </div>

          {loading ? (
            <div className="grid min-h-80 place-items-center text-muted"><Spinner /></div>
          ) : tab === "friends" ? (
            visible.length === 0 ? (
              <EmptyState icon={<Users />} title={t("contacts.noFriends")} />
            ) : (
              <div className="divide-y divide-line">
                {visible.map((contact) => (
                  <article key={contact.id} className="flex items-center gap-4 px-4 py-4 sm:px-6">
                    <Avatar user={contact} size="lg" online={contact.presence === "online"} />
                    <div className="min-w-0 flex-1">
                      <h3 className="truncate text-sm font-semibold">{contact.displayName}</h3>
                      <p className="mt-0.5 truncate text-xs text-muted">
                        @{contact.username}{contact.bio ? ` · ${contact.bio}` : ""}
                      </p>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t("contacts.message")}
                      disabled={busy === contact.id}
                      onClick={() => void startConversation(contact)}
                    >
                      <MessageCircle size={18} />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t("contacts.remove")}
                      title={t("contacts.remove")}
                      disabled={busy === contact.id}
                      onClick={() => void removeContact(contact)}
                    >
                      <UserMinus size={18} />
                    </Button>
                  </article>
                ))}
              </div>
            )
          ) : requests.length === 0 ? (
            <EmptyState icon={<Clock3 />} title={t("contacts.noRequests")} />
          ) : (
            <div className="divide-y divide-line">
              {requests.map((request) => (
                <article key={request.id} className="flex flex-wrap items-center gap-4 px-4 py-4 sm:px-6">
                  <Avatar user={request.user} size="lg" />
                  <div className="min-w-0 flex-1">
                    <h3 className="truncate text-sm font-semibold">{request.user.displayName}</h3>
                    <p className="mt-0.5 truncate text-xs text-muted">@{request.user.username}</p>
                    {request.message && <p className="mt-2 text-sm text-ink/80">{request.message}</p>}
                  </div>
                  {request.direction === "incoming" ? (
                    <div className="ml-auto flex gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={busy === request.id}
                        onClick={() => void answer(request, "decline")}
                      >
                        <X size={15} /> {t("contacts.decline")}
                      </Button>
                      <Button
                        size="sm"
                        disabled={busy === request.id}
                        onClick={() => void answer(request, "accept")}
                      >
                        <Check size={15} /> {t("contacts.accept")}
                      </Button>
                    </div>
                  ) : (
                    <span className="rounded-full bg-canvas px-3 py-1.5 text-xs text-muted">
                      <Clock3 className="mr-1 inline" size={13} /> {t("contacts.pending")}
                    </span>
                  )}
                </article>
              ))}
            </div>
          )}
        </div>
      </div>

      <Modal title={t("contacts.add")} open={addOpen} onClose={() => setAddOpen(false)}>
        <form className="grid gap-4" onSubmit={sendRequest}>
          <TextField
            label={t("contacts.identifier")}
            value={identifier}
            onChange={(event) => setIdentifier(event.target.value)}
            placeholder="linh_chen / 7a30…"
            required
            autoFocus
          />
          <label className="grid gap-2 text-sm font-medium">
            {t("contacts.note")}
            <textarea
              className="min-h-24 resize-none rounded-xl border border-line bg-raised p-3 text-sm outline-none focus:border-accent/50 focus:ring-4 focus:ring-accent/10"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              maxLength={180}
            />
          </label>
          <div className="mt-2 flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setAddOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button disabled={busy === "new"}>{busy === "new" && <Spinner />}{t("contacts.send")}</Button>
          </div>
        </form>
      </Modal>
      {message && (
        <button className="fixed bottom-24 left-1/2 z-50 -translate-x-1/2 rounded-xl bg-ink px-4 py-2 text-xs text-canvas shadow-float" onClick={() => setMessage("")}>
          {message}
        </button>
      )}
    </div>
  );
}
