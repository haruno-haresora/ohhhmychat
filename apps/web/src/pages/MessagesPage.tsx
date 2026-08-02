import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import {
  ArrowLeft,
  CheckCheck,
  ChevronDown,
  Crown,
  File as FileIcon,
  Hash,
  Image as ImageIcon,
  Info,
  MessageCircle,
  Mic,
  MicOff,
  Paperclip,
  Plus,
  Search,
  Send,
  ShieldCheck,
  Trash2,
  UserMinus,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import clsx from "clsx";
import { api, normalizeMessage, unwrapList } from "../lib/api";
import { shouldSubmitComposer } from "../lib/chatComposer";
import { scrollChatToBottom } from "../lib/chatScroll";
import {
  MicrophoneError,
  openMicrophone,
  recordingExtension,
  recordingMimeType,
} from "../lib/recording";
import { chatSocket } from "../lib/socket";
import type { Attachment, Conversation, Message, User, WsEvent } from "../types";
import { Avatar, Button, EmptyState, Modal, Spinner, TextField } from "../components/ui";
import { Markdown } from "../components/Markdown";
import { FilePreview } from "../components/FilePreview";
import { CollaborationPanel } from "../components/CollaborationPanel";
import { buildFilePreview, canPreviewFile, isAudioPreview, isPdfPreview, type FilePreviewModel } from "../lib/filePreview";

function formatTime(value?: string) {
  if (!value) return "";
  const date = new Date(value);
  return new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(date);
}

function formatSize(size: number) {
  if (size < 1024) return `${size} B`;
  if (size < 1024 ** 2) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 ** 2).toFixed(1)} MB`;
}

function pendingMessageId() {
  const randomPart =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `pending-${randomPart}`;
}

function conversationAvatarUser(conversation: Conversation, currentUserId: string) {
  return conversation.type === "direct"
    ? conversation.participants?.find((participant) => participant.id !== currentUserId)
    : undefined;
}

function nameDirectConversation(conversation: Conversation, currentUserId: string) {
  if (conversation.type !== "direct") return conversation;
  const peerNames = conversation.participants
    ?.filter((participant) => participant.id !== currentUserId)
    .map((participant) => participant.displayName)
    .filter(Boolean);
  return peerNames?.length ? { ...conversation, name: peerNames.join(", ") } : conversation;
}

export function MessagesPage({ currentUser }: { currentUser: User }) {
  const { t } = useTranslation();
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [selectedId, setSelectedId] = useState<string>();
  const [messages, setMessages] = useState<Message[]>([]);
  const [search, setSearch] = useState("");
  const [text, setText] = useState("");
  const [markdown, setMarkdown] = useState(false);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sending, setSending] = useState(false);
  const [connected, setConnected] = useState(false);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [uploading, setUploading] = useState<string>();
  const [recording, setRecording] = useState(false);
  const [groupOpen, setGroupOpen] = useState(false);
  const [groupName, setGroupName] = useState("");
  const [groupContacts, setGroupContacts] = useState<User[]>([]);
  const [groupMemberIds, setGroupMemberIds] = useState<string[]>([]);
  const [groupBusy, setGroupBusy] = useState(false);
  const [groupContactsLoading, setGroupContactsLoading] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [roleBusy, setRoleBusy] = useState<string>();
  const [memberPickerOpen, setMemberPickerOpen] = useState(false);
  const [newMemberIds, setNewMemberIds] = useState<string[]>([]);
  const [memberBusy, setMemberBusy] = useState<string>();
  const [error, setError] = useState("");
  const [moduleEpoch, setModuleEpoch] = useState(0);
  const messagesPaneRef = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const recorderRef = useRef<MediaRecorder>();
  const recordingStreamRef = useRef<MediaStream>();
  const recordingChunksRef = useRef<Blob[]>([]);

  useEffect(() => {
    api.conversations
      .list()
      .then((result) => {
        const items = unwrapList(result).map((conversation) =>
          nameDirectConversation(conversation, currentUser.id),
        );
        setConversations(items);
        const requested = sessionStorage.getItem("ohhh-open-conversation");
        if (requested) sessionStorage.removeItem("ohhh-open-conversation");
        if (requested && items.some((conversation) => conversation.id === requested)) {
          setSelectedId(requested);
        } else if (window.innerWidth >= 768 && items[0]) {
          setSelectedId(items[0].id);
        }
      })
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : t("chat.loadFailed")))
      .finally(() => setLoadingList(false));
  }, []);

  useEffect(() => {
    chatSocket.connect();
    const unsubscribeState = chatSocket.subscribeState(setConnected);
    const unsubscribe = chatSocket.subscribe((event) => consumeSocketEvent(event));
    return () => {
      unsubscribe();
      unsubscribeState();
    };
  }, [selectedId]);

  useEffect(() => () => {
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
    recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
  }, []);

  const consumeSocketEvent = (event: WsEvent) => {
    if (event.type === "message.created") {
      const incoming = normalizeMessage(event.payload);
      if (incoming.conversationId === selectedId) {
        setMessages((items) =>
          items.some((message) => message.id === incoming.id) ? items : [...items, incoming],
        );
      }
      setConversations((items) =>
        items.map((conversation) =>
          conversation.id === incoming.conversationId
            ? { ...conversation, lastMessage: incoming.content, lastMessageAt: incoming.createdAt }
            : conversation,
        ),
      );
    }
    if (event.type === "conversation.updated") {
      api.conversations
        .list()
        .then((result) =>
          setConversations(
            unwrapList(result).map((conversation) =>
              nameDirectConversation(conversation, currentUser.id),
            ),
          ),
        )
        .catch(() => undefined);
    }
    if (event.type === "conversation.removed") {
      const payload = event.payload as { conversationUuid?: unknown };
      const conversationUuid = String(payload?.conversationUuid ?? "");
      if (!conversationUuid) return;
      setConversations((items) => items.filter((conversation) => conversation.id !== conversationUuid));
      setSelectedId((current) => current === conversationUuid ? undefined : current);
      setDetailsOpen(false);
      setMemberPickerOpen(false);
    }
    if (event.type === "module.changed") {
      const payload = event.payload as { conversationUuid?: unknown };
      if (String(payload?.conversationUuid ?? "") === selectedId) {
        setModuleEpoch((value) => value + 1);
      }
    }
  };

  useEffect(() => {
    if (!selectedId) return;
    setLoadingMessages(true);
    setMessages([]);
    api.conversations
      .messages(selectedId)
      .then((result) => setMessages(unwrapList(result)))
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : t("chat.messagesLoadFailed")))
      .finally(() => setLoadingMessages(false));
  }, [selectedId]);

  useEffect(() => {
    const pane = messagesPaneRef.current;
    if (!pane) return;
    const frame = window.requestAnimationFrame(() => scrollChatToBottom(pane));
    return () => window.cancelAnimationFrame(frame);
  }, [messages, attachments]);

  const selected = conversations.find((conversation) => conversation.id === selectedId);
  const visibleConversations = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return query
      ? conversations.filter(
          (conversation) =>
            conversation.name.toLocaleLowerCase().includes(query) ||
            conversation.lastMessage?.toLocaleLowerCase().includes(query),
        )
      : conversations;
  }, [conversations, search]);

  const sendMessage = async (event: FormEvent) => {
    event.preventDefault();
    if (!selectedId || (!text.trim() && attachments.length === 0) || sending) return;
    const content = text.trim();
    const pendingId = pendingMessageId();
    const optimistic: Message = {
      id: pendingId,
      conversationId: selectedId,
      sender: currentUser,
      content,
      createdAt: new Date().toISOString(),
      markdown,
      status: "sending",
      attachments,
    };
    setMessages((items) => [...items, optimistic]);
    setText("");
    setAttachments([]);
    setSending(true);
    try {
      const saved = await api.conversations.send(
        selectedId,
        content,
        markdown,
        optimistic.attachments ?? [],
      );
      setMessages((items) => [
        ...items.filter((message) => message.id !== pendingId && !saved.some((item) => item.id === message.id)),
        ...saved,
      ]);
    } catch (reason) {
      setMessages((items) =>
        items.map((message) => (message.id === pendingId ? { ...message, status: "failed" } : message)),
      );
      setText((value) => value || content);
      setAttachments((items) => items.length ? items : (optimistic.attachments ?? []));
      setError(reason instanceof Error ? reason.message : t("common.operationFailed"));
    } finally {
      setSending(false);
    }
  };

  const toggleRecording = async () => {
    if (recording && recorderRef.current) {
      recorderRef.current.stop();
      setRecording(false);
      return;
    }
    let openedStream: MediaStream | undefined;
    try {
      const stream = await openMicrophone();
      openedStream = stream;
      const mimeType = recordingMimeType(MediaRecorder);
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      recordingStreamRef.current = stream;
      recordingChunksRef.current = [];
      recorder.addEventListener("dataavailable", (event) => {
        if (event.data.size) recordingChunksRef.current.push(event.data);
      });
      recorder.addEventListener("stop", () => {
        const recordedMimeType = recorder.mimeType || mimeType || "audio/webm";
        const blob = new Blob(recordingChunksRef.current, { type: recordedMimeType });
        recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
        recordingStreamRef.current = undefined;
        recorderRef.current = undefined;
        if (!blob.size) return;
        const file = new File([blob], `voice-${new Date().toISOString().replaceAll(":", "-")}.${recordingExtension(recordedMimeType)}`, {
          type: blob.type,
        });
        setUploading(file.name);
        api.files
          .upload(file)
          .then((attachment) => setAttachments([attachment]))
          .catch((reason: unknown) =>
            setError(reason instanceof Error ? reason.message : t("chat.uploadFailed")),
          )
          .finally(() => setUploading(undefined));
      });
      recorder.start();
      recorderRef.current = recorder;
      setRecording(true);
      openedStream = undefined;
    } catch (reason) {
      openedStream?.getTracks().forEach((track) => track.stop());
      if (reason instanceof MicrophoneError) {
        setError(t(`chat.microphone.${reason.reason}`));
      } else {
        setError(reason instanceof Error ? reason.message : t("chat.microphoneUnavailable"));
      }
    }
  };

  const upload = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = [...(event.target.files ?? [])];
    event.target.value = "";
    if (!files.length) return;
    if (files.length > 20 && !currentUser.allowManyFiles) {
      setError(t("chat.manyFilesPermissionRequired"));
      return;
    }
    if (files.some((file) => file.size > 2 * 1024 ** 3) && !currentUser.allowLargeFiles) {
      setError(t("chat.largeFilePermissionRequired"));
      return;
    }
    setUploading(files.length === 1 ? files[0]?.name : t("chat.uploadingFiles", { count: files.length }));
    try {
      const batchId = pendingMessageId();
      const uploaded: Attachment[] = [];
      for (const file of files) uploaded.push(await api.files.upload(file, undefined, { id: batchId, count: files.length }));
      setAttachments((items) => [...items, ...uploaded]);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("chat.uploadFailed"));
    } finally {
      setUploading(undefined);
    }
  };

  const openGroupDialog = async () => {
    setGroupOpen(true);
    if (groupContacts.length) return;
    setGroupContactsLoading(true);
    try {
      const result = await api.contacts.list();
      setGroupContacts(unwrapList(result));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("chat.contactsLoadFailed"));
    } finally {
      setGroupContactsLoading(false);
    }
  };

  const createGroup = async (event: FormEvent) => {
    event.preventDefault();
    if (!groupName.trim() || groupBusy) return;
    setGroupBusy(true);
    try {
      const created = await api.conversations.createGroup(groupName.trim(), groupMemberIds);
      const conversation: Conversation = {
        ...created,
        name: created.name || groupName.trim(),
        type: "group",
        ownerId: currentUser.id,
        participants: [
          { ...currentUser, membershipRole: "owner" },
          ...groupContacts
            .filter((contact) => groupMemberIds.includes(contact.id))
            .map((contact) => ({ ...contact, membershipRole: "member" as const })),
        ],
      };
      setConversations((items) => [conversation, ...items.filter((item) => item.id !== conversation.id)]);
      setSelectedId(conversation.id);
      setGroupOpen(false);
      setGroupName("");
      setGroupMemberIds([]);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("chat.createGroupFailed"));
    } finally {
      setGroupBusy(false);
    }
  };

  const setMemberRole = async (participant: User, role: "admin" | "member") => {
    if (!selected || selected.type !== "group") return;
    setRoleBusy(participant.id);
    try {
      await api.conversations.setMemberRole(selected.id, participant.id, role);
      setConversations((items) =>
        items.map((conversation) =>
          conversation.id === selected.id
            ? {
                ...conversation,
                participants: conversation.participants?.map((member) =>
                  member.id === participant.id ? { ...member, membershipRole: role } : member,
                ),
              }
            : conversation,
        ),
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("chat.roleUpdateFailed"));
    } finally {
      setRoleBusy(undefined);
    }
  };

  const openMemberPicker = async () => {
    setDetailsOpen(false);
    setMemberPickerOpen(true);
    setNewMemberIds([]);
    setGroupContactsLoading(true);
    try {
      const result = currentUser.role === "user"
        ? await api.contacts.list()
        : await api.admin.users();
      setGroupContacts(unwrapList(result));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("chat.contactsLoadFailed"));
    } finally {
      setGroupContactsLoading(false);
    }
  };

  const addGroupMembers = async (event: FormEvent) => {
    event.preventDefault();
    if (!selected || !newMemberIds.length || memberBusy) return;
    setMemberBusy("add");
    try {
      const members = await api.conversations.addMembers(selected.id, newMemberIds);
      setConversations((items) =>
        items.map((conversation) =>
          conversation.id === selected.id ? { ...conversation, participants: members } : conversation,
        ),
      );
      setNewMemberIds([]);
      setMemberPickerOpen(false);
      setDetailsOpen(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("chat.addMembersFailed"));
    } finally {
      setMemberBusy(undefined);
    }
  };

  const removeGroupMember = async (participant: User) => {
    if (!selected || !window.confirm(t("chat.removeMemberConfirm", { name: participant.displayName }))) return;
    setMemberBusy(participant.id);
    try {
      await api.conversations.removeMember(selected.id, participant.id);
      setConversations((items) =>
        items.map((conversation) =>
          conversation.id === selected.id
            ? {
                ...conversation,
                participants: conversation.participants?.filter(
                  (member) => member.id !== participant.id,
                ),
              }
            : conversation,
        ),
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("chat.removeMemberFailed"));
    } finally {
      setMemberBusy(undefined);
    }
  };

  const dissolveGroup = async () => {
    if (!selected || !window.confirm(t("chat.dissolveConfirm", { name: selected.name }))) return;
    setMemberBusy("dissolve");
    try {
      await api.conversations.dissolve(selected.id);
      setConversations((items) => items.filter((conversation) => conversation.id !== selected.id));
      setSelectedId(undefined);
      setDetailsOpen(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("chat.dissolveFailed"));
    } finally {
      setMemberBusy(undefined);
    }
  };

  const existingParticipantIds = new Set(selected?.participants?.map((participant) => participant.id));
  const availableGroupContacts = groupContacts.filter(
    (contact) => !existingParticipantIds.has(contact.id),
  );

  return (
    <div className="grid h-full min-h-0 md:grid-cols-[20rem_minmax(0,1fr)]">
      <aside
        className={clsx(
          "min-h-0 border-line bg-surface md:block md:border-r",
          selectedId ? "hidden" : "block",
        )}
      >
        <header className="px-5 pb-3 pt-6">
          <div className="mb-5 flex items-center justify-between">
            <div>
              <p className="text-xs font-medium uppercase tracking-[.16em] text-accent">Ohhh</p>
              <h1 className="mt-1 text-2xl font-semibold tracking-[-.03em]">{t("chat.title")}</h1>
            </div>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t("chat.newGroup")}
              title={t("chat.newGroup")}
              onClick={() => void openGroupDialog()}
            >
              <Plus size={20} />
            </Button>
          </div>
          <label className="relative block">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" size={16} />
            <input
              className="h-10 w-full rounded-xl border border-line bg-raised pl-9 pr-3 text-sm outline-none transition focus:border-accent/40 focus:ring-4 focus:ring-accent/10"
              placeholder={t("chat.search")}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
        </header>
        <div className="scrollbar h-[calc(100%-8.8rem)] overflow-y-auto px-2 pb-4">
          {loadingList ? (
            <div className="grid h-40 place-items-center text-muted">
              <Spinner />
            </div>
          ) : visibleConversations.length === 0 ? (
            <EmptyState icon={<MessageCircle />} title={t("chat.noConversations")} />
          ) : (
            visibleConversations.map((conversation) => (
              <button
                key={conversation.id}
                className={clsx(
                  "group flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-left transition duration-300 ease-gentle",
                  selectedId === conversation.id ? "bg-accent-soft" : "hover:bg-raised",
                )}
                onClick={() => setSelectedId(conversation.id)}
              >
                <Avatar
                  user={conversationAvatarUser(conversation, currentUser.id)}
                  name={conversation.name}
                  online={conversation.participants?.some((person) => person.presence === "online")}
                />
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <strong className="truncate text-sm font-semibold">{conversation.name}</strong>
                    <time className="shrink-0 text-[11px] text-muted">{formatTime(conversation.lastMessageAt)}</time>
                  </span>
                  <span className="mt-1 flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate text-xs text-muted">
                      {conversation.lastMessage || "—"}
                    </span>
                    {!!conversation.unreadCount && (
                      <span className="grid min-w-5 place-items-center rounded-full bg-accent px-1.5 py-0.5 text-[10px] font-semibold text-white">
                        {conversation.unreadCount > 99 ? "99+" : conversation.unreadCount}
                      </span>
                    )}
                  </span>
                </span>
              </button>
            ))
          )}
        </div>
      </aside>

      <section
        className={clsx(
          "relative min-h-0 min-w-0 flex-col bg-canvas md:flex",
          selectedId ? "flex" : "hidden",
        )}
      >
        {!selected ? (
          <EmptyState
            icon={<MessageCircle size={25} />}
            title={t("chat.empty")}
            description={t("chat.emptyHint")}
          />
        ) : (
          <>
            <pre className="ascii-cat" aria-hidden="true">{" /\\_/\\\n( o.o )\n > ^ <"}</pre>
            <header className="flex h-[4.7rem] shrink-0 items-center gap-3 border-b border-line bg-surface/85 px-3 backdrop-blur-xl sm:px-5">
              <Button
                variant="ghost"
                size="icon"
                className="md:hidden"
                onClick={() => setSelectedId(undefined)}
                aria-label={t("chat.back")}
              >
                <ArrowLeft size={19} />
              </Button>
              <Avatar user={conversationAvatarUser(selected, currentUser.id)} name={selected.name} />
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-sm font-semibold">{selected.name}</h2>
                <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted">
                  {selected.type === "group" ? <Users size={12} /> : <span className="h-1.5 w-1.5 rounded-full bg-success" />}
                  {selected.type === "group"
                    ? t("chat.memberCount", { count: selected.participants?.length ?? 0 })
                    : t("common.online")}
                </p>
              </div>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("chat.details")}
                onClick={() => setDetailsOpen(true)}
              >
                <Info size={19} />
              </Button>
            </header>

            {!connected && (
              <div className="border-b border-[#d3a154]/30 bg-[#d3a154]/10 px-4 py-1.5 text-center text-xs text-[#98702f]">
                {t("chat.connectionLost")}
              </div>
            )}
            {selected.type === "group" && (
              <CollaborationPanel conversationId={selected.id} refreshKey={moduleEpoch} />
            )}
            <div
              ref={messagesPaneRef}
              className="scrollbar relative z-[1] min-h-0 flex-1 overflow-y-auto px-3 py-5 sm:px-7"
            >
              {loadingMessages ? (
                <div className="grid h-full place-items-center text-muted">
                  <Spinner />
                </div>
              ) : (
                <div className="mx-auto max-w-3xl">
                  <div className="mb-6 flex items-center gap-3 text-[11px] text-muted">
                    <span className="h-px flex-1 bg-line" />
                    {t("chat.today")}
                    <span className="h-px flex-1 bg-line" />
                  </div>
                  {messages.map((message, index) => {
                    const own = message.sender.id === currentUser.id;
                    const grouped =
                      index > 0 &&
                      messages[index - 1]?.sender.id === message.sender.id &&
                      new Date(message.createdAt).getTime() -
                        new Date(messages[index - 1]?.createdAt ?? 0).getTime() <
                        5 * 60_000;
                    return (
                      <article
                        key={message.id}
                        className={clsx("mb-1 flex gap-2.5", own ? "justify-end" : "justify-start", !grouped && "mt-4")}
                      >
                        {!own && !grouped ? (
                          <Avatar user={message.sender} size="sm" />
                        ) : !own ? (
                          <span className="w-8 shrink-0" />
                        ) : null}
                        <div className={clsx("max-w-[84%] sm:max-w-[72%]", own && "items-end")}>
                          {!own && !grouped && (
                            <p className="mb-1 px-1 text-[11px] font-medium text-muted">
                              {message.sender.displayName}
                            </p>
                          )}
                          <div
                            className={clsx(
                              "message-bubble overflow-hidden rounded-2xl px-3.5 py-2.5 text-sm leading-6 shadow-sm",
                              own
                                ? "rounded-br-md bg-accent text-white"
                                : "rounded-bl-md border border-line bg-surface text-ink",
                              message.status === "failed" && "ring-2 ring-danger/50",
                            )}
                          >
                            {message.content &&
                              (message.markdown ? <Markdown>{message.content}</Markdown> : <p className="whitespace-pre-wrap">{message.content}</p>)}
                            {message.attachments?.map((attachment) => (
                              <AttachmentView key={attachment.id} attachment={attachment} own={own} />
                            ))}
                          </div>
                          <div className={clsx("mt-1 flex items-center gap-1 px-1 text-[10px] text-muted", own && "justify-end")}>
                            {formatTime(message.createdAt)}
                            {own && <CheckCheck size={12} />}
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </div>

            <footer className="shrink-0 border-t border-line bg-surface/90 p-3 backdrop-blur-xl sm:px-6 sm:py-4">
              <form className="mx-auto max-w-3xl" onSubmit={sendMessage}>
                {(attachments.length > 0 || uploading) && (
                  <div className="mb-2 flex gap-2 overflow-x-auto">
                    {attachments.map((attachment) => (
                      <span
                        key={attachment.id}
                        className="flex max-w-64 items-center gap-2 rounded-xl border border-line bg-raised px-3 py-2 text-xs"
                      >
                        {attachment.mimeType.startsWith("image/") ? <ImageIcon size={15} /> : <FileIcon size={15} />}
                        <span className="truncate">{attachment.name}</span>
                        <button
                          type="button"
                          onClick={() => setAttachments((items) => items.filter((item) => item.id !== attachment.id))}
                          aria-label={t("chat.removeAttachment")}
                        >
                          <X size={14} />
                        </button>
                      </span>
                    ))}
                    {uploading && (
                      <span className="flex items-center gap-2 rounded-xl border border-line bg-raised px-3 py-2 text-xs text-muted">
                        <Spinner /> {uploading}
                      </span>
                    )}
                  </div>
                )}
                <div className="rounded-2xl border border-line bg-raised p-2 shadow-sm transition focus-within:border-accent/40 focus-within:ring-4 focus-within:ring-accent/10">
                  <textarea
                    className="max-h-40 min-h-10 w-full resize-none bg-transparent px-2 py-1.5 text-sm leading-6 outline-none placeholder:text-muted/70"
                    placeholder={t("chat.composer")}
                    value={text}
                    rows={1}
                    onChange={(event) => setText(event.target.value)}
                    onKeyDown={(event) => {
                      if (
                        shouldSubmitComposer({
                          key: event.key,
                          ctrlKey: event.ctrlKey,
                          isComposing: event.nativeEvent.isComposing,
                          desktop: window.innerWidth >= 768,
                        })
                      ) {
                        event.preventDefault();
                        event.currentTarget.form?.requestSubmit();
                      }
                    }}
                  />
                  <div className="flex items-center gap-1">
                    <input ref={fileInput} className="hidden" type="file" multiple onChange={upload} />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8"
                      onClick={() => fileInput.current?.click()}
                      aria-label={t("chat.attach")}
                    >
                      <Paperclip size={17} />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className={clsx("h-8 w-8", recording && "animate-pulse bg-danger/10 text-danger")}
                      onClick={() => void toggleRecording()}
                      aria-label={recording ? t("chat.stopRecording") : t("chat.recordVoice")}
                    >
                      {recording ? <MicOff size={17} /> : <Mic size={17} />}
                    </Button>
                    <button
                      type="button"
                      className={clsx(
                        "ml-1 flex h-8 items-center gap-1.5 rounded-lg px-2 text-[11px] font-medium transition",
                        markdown ? "bg-accent-soft text-accent" : "text-muted hover:bg-canvas",
                      )}
                      onClick={() => setMarkdown(!markdown)}
                      aria-pressed={markdown}
                    >
                      <Hash size={13} /> {t("chat.markdown")}
                    </button>
                    <Button
                      size="icon"
                      className="ml-auto h-9 w-9 rounded-xl"
                      disabled={sending || uploading !== undefined || (!text.trim() && attachments.length === 0)}
                      aria-label={t("chat.send")}
                    >
                      <Send size={16} />
                    </Button>
                  </div>
                </div>
              </form>
            </footer>
          </>
        )}
        {error && (
          <button
            className="absolute bottom-24 left-1/2 z-20 -translate-x-1/2 rounded-xl bg-[#2d2b27] px-4 py-2 text-xs text-white shadow-float"
            onClick={() => setError("")}
          >
            {error}
          </button>
        )}
      </section>

      <Modal title={t("chat.newGroup")} open={groupOpen} onClose={() => setGroupOpen(false)}>
        <form className="grid gap-4" onSubmit={createGroup}>
          <TextField
            label={t("chat.groupName")}
            value={groupName}
            onChange={(event) => setGroupName(event.target.value)}
            maxLength={80}
            autoFocus
            required
          />
          <fieldset>
            <legend className="mb-2 text-sm font-medium">{t("chat.chooseMembers")}</legend>
            <div className="scrollbar max-h-64 overflow-y-auto rounded-2xl border border-line">
              {groupContactsLoading ? (
                <div className="grid h-28 place-items-center text-muted"><Spinner /></div>
              ) : groupContacts.length === 0 ? (
                <p className="p-5 text-center text-sm leading-6 text-muted">{t("chat.noContacts")}</p>
              ) : (
                groupContacts.map((contact) => (
                  <label
                    key={contact.id}
                    className="flex cursor-pointer items-center gap-3 border-b border-line px-3 py-2.5 last:border-0 hover:bg-canvas"
                  >
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-accent"
                      checked={groupMemberIds.includes(contact.id)}
                      onChange={(event) =>
                        setGroupMemberIds((items) =>
                          event.target.checked
                            ? [...items, contact.id]
                            : items.filter((id) => id !== contact.id),
                        )
                      }
                    />
                    <Avatar user={contact} size="sm" />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">{contact.displayName}</span>
                      <span className="block truncate text-xs text-muted">@{contact.username}</span>
                    </span>
                  </label>
                ))
              )}
            </div>
          </fieldset>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="ghost" onClick={() => setGroupOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button disabled={groupBusy || groupContactsLoading || groupMemberIds.length === 0}>
              {groupBusy && <Spinner />}
              {t("chat.createGroup")}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal title={t("chat.conversationInfo")} open={detailsOpen} onClose={() => setDetailsOpen(false)}>
        {selected && (
          <div className="grid gap-5">
            <div className="flex items-center gap-4 rounded-2xl bg-canvas p-4">
              <Avatar
                user={conversationAvatarUser(selected, currentUser.id)}
                name={selected.name}
                size="lg"
              />
              <div className="min-w-0">
                <h3 className="truncate font-semibold">{selected.name}</h3>
                <p className="mt-1 text-xs text-muted">
                  {t("chat.conversationType")}:{" "}
                  {selected.type === "group"
                    ? t("chat.groupConversation")
                    : t("chat.directConversation")}
                </p>
              </div>
            </div>
            <section>
              <div className="mb-2 flex items-center justify-between gap-3">
                <h3 className="text-sm font-semibold">{t("chat.participants")}</h3>
                {selected.type === "group" && selected.ownerId === currentUser.id && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void openMemberPicker()}
                  >
                    <UserPlus size={14} />
                    {t("chat.addMembers")}
                  </Button>
                )}
              </div>
              {selected.participants?.length ? (
                <div className="scrollbar max-h-64 overflow-y-auto rounded-2xl border border-line">
                  {selected.participants.map((participant) => (
                    <div
                      key={participant.id}
                      className="flex items-center gap-3 border-b border-line px-3 py-2.5 last:border-0"
                    >
                      <Avatar user={participant} size="sm" online={participant.presence === "online"} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{participant.displayName}</p>
                        <p className="flex items-center gap-1 truncate text-xs text-muted">
                          @{participant.username}
                          {participant.membershipRole === "owner" && (
                            <span className="ml-1 inline-flex items-center gap-1 rounded-full bg-[#d3a154]/15 px-2 py-0.5 text-[#98702f]">
                              <Crown size={11} /> {t("chat.groupOwner")}
                            </span>
                          )}
                          {participant.membershipRole === "admin" && (
                            <span className="ml-1 inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-accent">
                              <ShieldCheck size={11} /> {t("chat.groupAdmin")}
                            </span>
                          )}
                        </p>
                      </div>
                      {selected.type === "group" &&
                        selected.ownerId === currentUser.id &&
                        participant.id !== currentUser.id &&
                        participant.membershipRole !== "owner" && (
                          <div className="flex shrink-0 items-center gap-1">
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={roleBusy === participant.id || memberBusy === participant.id}
                              onClick={() =>
                                void setMemberRole(
                                  participant,
                                  participant.membershipRole === "admin" ? "member" : "admin",
                                )
                              }
                            >
                              {roleBusy === participant.id && <Spinner />}
                              {participant.membershipRole === "admin"
                                ? t("chat.removeAdmin")
                                : t("chat.makeAdmin")}
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8 text-danger"
                              aria-label={t("chat.removeMember")}
                              title={t("chat.removeMember")}
                              disabled={memberBusy === participant.id || roleBusy === participant.id}
                              onClick={() => void removeGroupMember(participant)}
                            >
                              {memberBusy === participant.id ? <Spinner /> : <UserMinus size={15} />}
                            </Button>
                          </div>
                        )}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="rounded-2xl bg-canvas p-4 text-center text-sm text-muted">
                  {t("chat.noParticipantData")}
                </p>
              )}
            </section>
            {selected.type === "group" && selected.ownerId === currentUser.id && (
              <section className="border-t border-line pt-4">
                <Button
                  variant="danger"
                  className="w-full"
                  disabled={memberBusy === "dissolve"}
                  onClick={() => void dissolveGroup()}
                >
                  {memberBusy === "dissolve" ? <Spinner /> : <Trash2 size={16} />}
                  {t("chat.dissolveGroup")}
                </Button>
              </section>
            )}
          </div>
        )}
      </Modal>

      <Modal
        title={t("chat.addMembers")}
        open={memberPickerOpen}
        onClose={() => {
          setMemberPickerOpen(false);
          setDetailsOpen(true);
        }}
      >
        <form className="grid gap-4" onSubmit={addGroupMembers}>
          <div className="scrollbar max-h-72 overflow-y-auto rounded-2xl border border-line">
            {groupContactsLoading ? (
              <div className="grid h-28 place-items-center text-muted"><Spinner /></div>
            ) : availableGroupContacts.length === 0 ? (
              <p className="p-5 text-center text-sm leading-6 text-muted">
                {t("chat.noMembersToAdd")}
              </p>
            ) : (
              availableGroupContacts.map((contact) => (
                <label
                  key={contact.id}
                  className="flex cursor-pointer items-center gap-3 border-b border-line px-3 py-2.5 last:border-0 hover:bg-canvas"
                >
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-accent"
                    checked={newMemberIds.includes(contact.id)}
                    onChange={(event) =>
                      setNewMemberIds((items) =>
                        event.target.checked
                          ? [...items, contact.id]
                          : items.filter((id) => id !== contact.id),
                      )
                    }
                  />
                  <Avatar user={contact} size="sm" />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{contact.displayName}</span>
                    <span className="block truncate text-xs text-muted">@{contact.username}</span>
                  </span>
                </label>
              ))
            )}
          </div>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setMemberPickerOpen(false);
                setDetailsOpen(true);
              }}
            >
              {t("common.cancel")}
            </Button>
            <Button
              disabled={
                groupContactsLoading ||
                memberBusy === "add" ||
                newMemberIds.length === 0
              }
            >
              {memberBusy === "add" && <Spinner />}
              {t("chat.addSelectedMembers")}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

function AttachmentView({ attachment, own }: { attachment: Attachment; own: boolean }) {
  const { t } = useTranslation();
  const [previewOpen, setPreviewOpen] = useState(false);
  const [preview, setPreview] = useState<FilePreviewModel>();
  const [previewError, setPreviewError] = useState("");
  const [previewLoading, setPreviewLoading] = useState(false);
  const isMarkdown =
    attachment.mimeType.includes("markdown") ||
    attachment.mimeType === "text/plain" ||
    /\.md(?:own)?$/i.test(attachment.name);
  const isPreviewable = canPreviewFile(attachment.name, attachment.mimeType);
  const isPdf = isPdfPreview(attachment.name, attachment.mimeType);
  const isAudio = isAudioPreview(attachment.name, attachment.mimeType);

  const togglePreview = async () => {
    if (previewOpen) {
      setPreviewOpen(false);
      return;
    }
    setPreviewOpen(true);
    if (isPdf) return;
    if (preview || previewError) return;
    setPreviewLoading(true);
    try {
      const response = await fetch(attachment.url, { credentials: "include" });
      if (!response.ok) throw new Error(`Preview failed (${response.status})`);
      setPreview(await buildFilePreview(attachment.name, attachment.mimeType, await response.arrayBuffer()));
    } catch (reason) {
      setPreviewError(reason instanceof Error ? reason.message : t("chat.previewUnavailable"));
    } finally {
      setPreviewLoading(false);
    }
  };

  if (attachment.mimeType.startsWith("image/")) {
    return (
      <a href={attachment.url} target="_blank" rel="noreferrer">
        <img
          src={attachment.thumbnailUrl || attachment.url}
          alt={attachment.name}
          className="mt-2 max-h-72 rounded-xl object-cover"
          loading="lazy"
        />
      </a>
    );
  }
  if (isAudio) {
    return <audio className="mt-2 max-w-full" src={attachment.url} controls preload="metadata" />;
  }
  return (
    <div
      className={clsx(
        "mt-2 overflow-hidden rounded-xl",
        own ? "bg-white/10" : "bg-canvas",
      )}
    >
      <div className="flex items-center gap-3 p-2.5">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent">
          <FileIcon size={18} />
        </span>
        <a className="min-w-0 flex-1" href={attachment.url} target="_blank" rel="noreferrer">
          <span className="block truncate font-medium">{attachment.name}</span>
          <span className={clsx("block text-[11px]", own ? "text-white/65" : "text-muted")}>
            {formatSize(attachment.size)}
          </span>
        </a>
        {isPreviewable && (
          <button
            type="button"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-lg hover:bg-black/10"
            onClick={() => void togglePreview()}
            aria-label={t("chat.togglePreview")}
            aria-expanded={previewOpen}
          >
            <ChevronDown className={clsx("transition", previewOpen && "rotate-180")} size={16} />
          </button>
        )}
      </div>
      {previewOpen && (
        <div className={clsx("max-h-80 overflow-auto border-t p-3", own ? "border-white/10" : "border-line")}>
          {isPdf ? (
            <iframe className="h-[28rem] w-full rounded-lg bg-white" src={attachment.url} title={attachment.name} />
          ) : previewLoading ? (
            <Spinner />
          ) : previewError ? (
            <p className="text-xs text-danger">{previewError}</p>
          ) : preview && isMarkdown && preview.kind === "text" ? (
            <Markdown>{preview.text}</Markdown>
          ) : preview ? (
            <FilePreview model={preview} />
          ) : null}
        </div>
      )}
    </div>
  );
}
