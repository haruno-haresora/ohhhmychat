import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  ChevronDown,
  Combine,
  Edit3,
  History,
  List,
  ListChecks,
  MessageSquarePlus,
  PanelTop,
  Pin,
  Plus,
  ShieldCheck,
  SplitSquareVertical,
  Table2,
  Trash2,
} from "lucide-react";
import clsx from "clsx";
import { useTranslation } from "react-i18next";
import { api } from "../lib/api";
import type { CollaborationChange, CollaborationComment, CollaborationModule } from "../types";
import { Button, Modal, Spinner } from "./ui";

function newId() {
  return typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (value) =>
        (Number(value) ^ crypto.getRandomValues(new Uint8Array(1))[0]! & 15 >> Number(value) / 4).toString(16),
      );
}

function valueText(value: unknown) {
  if (value === null || value === undefined || value === "") return "∅";
  return typeof value === "string" ? value : JSON.stringify(value, null, 2);
}

type CellPoint = { row: number; column: number };
type CellSelection = { anchor: CellPoint; current: CellPoint };

function selectionBounds(selection?: CellSelection) {
  if (!selection) return undefined;
  return {
    rowStart: Math.min(selection.anchor.row, selection.current.row),
    rowEnd: Math.max(selection.anchor.row, selection.current.row),
    columnStart: Math.min(selection.anchor.column, selection.current.column),
    columnEnd: Math.max(selection.anchor.column, selection.current.column),
  };
}

function moduleIcon(type: CollaborationModule["type"]) {
  return type === "table" ? Table2 : type === "checklist" ? ListChecks : List;
}

export function CollaborationPanel({ conversationId, refreshKey }: { conversationId: string; refreshKey: number }) {
  const { t } = useTranslation();
  const [modules, setModules] = useState<CollaborationModule[]>([]);
  const [activeId, setActiveId] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [collapsed, setCollapsed] = useState(false);
  const [managing, setManaging] = useState(false);
  const [editing, setEditing] = useState(false);
  const [selection, setSelection] = useState<CellSelection>();
  const [selecting, setSelecting] = useState(false);
  const [error, setError] = useState("");
  const [commentText, setCommentText] = useState("");
  const [context, setContext] = useState<{
    module: CollaborationModule;
    target: string;
    title: string;
    chainValid: boolean;
    changes: CollaborationChange[];
    comments: CollaborationComment[];
  }>();
  const longPressTimer = useRef<number>();
  const loadGeneration = useRef(0);

  const load = async () => {
    const generation = ++loadGeneration.current;
    try {
      const incoming = await api.modules.list(conversationId);
      if (generation !== loadGeneration.current) return;
      setModules(incoming);
      setError("");
    } catch (reason) {
      if (generation === loadGeneration.current) {
        setError(reason instanceof Error ? reason.message : t("collab.loadFailed"));
      }
    } finally {
      if (generation === loadGeneration.current) setLoading(false);
    }
  };

  useEffect(() => {
    setLoading(true);
    void load();
  }, [conversationId, refreshKey]);

  const pinnedModules = useMemo(() => modules.filter((module) => module.pinned), [modules]);
  const active = pinnedModules.find((module) => module.id === activeId) ?? pinnedModules[0];

  useEffect(() => {
    if (active?.id !== activeId) setActiveId(active?.id ?? "");
  }, [active?.id, activeId]);

  useEffect(() => {
    setEditing(false);
    setSelection(undefined);
  }, [activeId]);

  useEffect(() => {
    const finish = () => setSelecting(false);
    window.addEventListener("pointerup", finish);
    return () => window.removeEventListener("pointerup", finish);
  }, []);

  const create = async (type: CollaborationModule["type"]) => {
    setBusy(`create-${type}`);
    try {
      const title = type === "table" ? t("collab.channelSheet") : type === "checklist" ? t("collab.checklist") : t("collab.list");
      const created = await api.modules.create(conversationId, type, title);
      setModules((items) => [...items, created]);
      setActiveId(created.id);
      setCollapsed(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("collab.saveFailed"));
    } finally {
      setBusy("");
    }
  };

  const change = async (module: CollaborationModule, action: Record<string, unknown>) => {
    if (!module.chainValid) return undefined;
    setBusy(module.id);
    try {
      const updated = await api.modules.change(conversationId, module.id, module.revision, action);
      setModules((items) => items.map((item) => item.id === module.id ? updated : item));
      return updated;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("collab.saveFailed"));
      await load();
      return undefined;
    } finally {
      setBusy("");
    }
  };

  const archive = async (module: CollaborationModule) => {
    if (!window.confirm(t("collab.archiveConfirm", { title: module.title }))) return;
    setBusy(module.id);
    try {
      await api.modules.archive(conversationId, module.id);
      loadGeneration.current += 1;
      setModules((items) => items.filter((item) => item.id !== module.id));
      setActiveId((current) => current === module.id ? "" : current);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("collab.saveFailed"));
      await load();
    } finally {
      setBusy("");
    }
  };

  const openContext = async (module: CollaborationModule, target: string, title: string) => {
    setBusy(`history-${target}`);
    try {
      const result = await api.modules.history(conversationId, module.id, target);
      setContext({
        module,
        target,
        title,
        ...result,
        comments: module.state.comments?.[target] ?? [],
      });
      setCommentText("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("collab.historyFailed"));
    } finally {
      setBusy("");
    }
  };

  const addComment = async () => {
    if (!context || !commentText.trim()) return;
    const updated = await change(context.module, {
      action: "add_comment",
      commentId: newId(),
      target: context.target,
      text: commentText.trim(),
    });
    if (updated) await openContext(updated, context.target, context.title);
  };

  const startLongPress = (event: ReactPointerEvent, module: CollaborationModule, target: string, title: string) => {
    if (event.pointerType === "mouse") return;
    window.clearTimeout(longPressTimer.current);
    longPressTimer.current = window.setTimeout(() => void openContext(module, target, title), 650);
  };
  const stopLongPress = () => window.clearTimeout(longPressTimer.current);

  const range = active?.type === "table" ? selectionBounds(selection) : undefined;
  const rangeIds = active && range ? {
    rowIds: (active.state.rows ?? []).slice(range.rowStart, range.rowEnd + 1).map((row) => row.id),
    columnIds: (active.state.columns ?? []).slice(range.columnStart, range.columnEnd + 1).map((column) => column.id),
  } : undefined;
  const selectedCellCount = rangeIds ? rangeIds.rowIds.length * rangeIds.columnIds.length : 0;
  const selectedMerge = active?.state.merges?.find((merge) =>
    rangeIds?.rowIds.some((id) => merge.rowIds.includes(id)) &&
    rangeIds.columnIds.some((id) => merge.columnIds.includes(id)),
  );
  const selectionIsBold = Boolean(active && rangeIds && rangeIds.rowIds.every((rowId) =>
    rangeIds.columnIds.every((columnId) => active.state.formats?.[`cell:${rowId}:${columnId}`]?.bold),
  ));

  const formatSelection = (format: { align?: "left" | "center" | "right"; bold?: boolean }) => {
    if (active && rangeIds) void change(active, { action: "format_cells", ...rangeIds, ...format });
  };

  return (
    <section className="collaboration-panel shrink-0 border-b border-line bg-surface/95">
      <header className="flex items-center gap-2 px-3 py-2 sm:px-6">
        <Pin size={14} className="text-accent" />
        <div className="scrollbar flex min-w-0 flex-1 gap-1 overflow-x-auto" role="tablist" aria-label={t("collab.pinnedModules")}>
          {pinnedModules.map((module) => {
            const Icon = moduleIcon(module.type);
            return (
              <button
                key={module.id}
                type="button"
                role="tab"
                aria-selected={active?.id === module.id}
                className={clsx(
                  "flex max-w-48 shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition",
                  active?.id === module.id ? "bg-accent-soft text-accent shadow-sm" : "text-muted hover:bg-canvas hover:text-ink",
                )}
                onClick={() => { setActiveId(module.id); setCollapsed(false); }}
              >
                <Icon size={13} /><span className="truncate">{module.title}</span>
              </button>
            );
          })}
          {!pinnedModules.length && <span className="px-2 py-1.5 text-xs text-muted">{t("collab.empty")}</span>}
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <Button variant="ghost" size="sm" className="h-7 px-2 text-[11px]" disabled={Boolean(busy)} onClick={() => void create("table")}>
            <Table2 size={13} /><span className="hidden sm:inline">{t("collab.table")}</span>
          </Button>
          <Button variant="ghost" size="sm" className="hidden h-7 px-2 text-[11px] sm:inline-flex" disabled={Boolean(busy)} onClick={() => void create("list")}>
            <List size={13} />{t("collab.list")}
          </Button>
          <Button variant="ghost" size="sm" className="h-7 px-2 text-[11px]" disabled={Boolean(busy)} onClick={() => void create("checklist")}>
            <ListChecks size={13} /><span className="hidden sm:inline">{t("collab.checklist")}</span>
          </Button>
          <button type="button" className="grid h-7 w-7 place-items-center rounded-lg hover:bg-canvas" onClick={() => setManaging(true)} aria-label={t("collab.manageModules")}>
            <PanelTop size={15} />
          </button>
          <button type="button" className="grid h-7 w-7 place-items-center rounded-lg hover:bg-canvas" onClick={() => setCollapsed((value) => !value)} aria-expanded={!collapsed}>
            <ChevronDown size={15} className={clsx("transition", collapsed && "-rotate-90")} />
          </button>
        </div>
      </header>

      {!collapsed && (
        <div className="scrollbar max-h-[46vh] overflow-auto px-3 pb-3 sm:px-6">
          {loading ? <div className="grid h-20 place-items-center"><Spinner /></div> : active ? (
            <article className={clsx("animate-panel-in overflow-hidden rounded-2xl border bg-raised", active.chainValid ? "border-line" : "border-danger/50")}>
              <div className="flex items-center gap-2 border-b border-line px-3 py-2">
                <input
                  className="min-w-0 flex-1 bg-transparent text-sm font-semibold outline-none"
                  defaultValue={active.title}
                  key={`${active.id}-${active.title}`}
                  onBlur={(event) => event.target.value.trim() && event.target.value.trim() !== active.title && void change(active, { action: "set_title", title: event.target.value.trim() })}
                  disabled={!active.chainValid || busy === active.id}
                />
                {active.chainValid ? <ShieldCheck size={14} className="text-success" aria-label={t("collab.chainValid")} /> : <span className="text-[10px] font-semibold text-danger">{t("collab.chainInvalid")}</span>}
                {active.type === "table" && (
                  <Button variant={editing ? "secondary" : "ghost"} size="sm" className="h-7 px-2 text-[11px]" onClick={() => { setEditing((value) => !value); setSelection(undefined); }}>
                    <Edit3 size={13} />{editing ? t("collab.finishEditing") : t("collab.editMode")}
                  </Button>
                )}
                <button type="button" className="grid h-7 w-7 place-items-center rounded-lg bg-accent-soft text-accent" onClick={() => void change(active, { action: "set_pin", pinned: false })} aria-label={t("collab.togglePin")}>
                  <Pin size={13} />
                </button>
                <button type="button" className="grid h-7 w-7 place-items-center rounded-lg text-danger hover:bg-danger/10" onClick={() => void archive(active)} aria-label={t("collab.archive")}>
                  <Trash2 size={13} />
                </button>
              </div>

              {active.type === "table" ? (
                <>
                  {editing && (
                    <div className="flex flex-wrap items-center gap-1 border-b border-line bg-canvas/60 px-2 py-1.5">
                      <span className="mr-1 text-[10px] text-muted">{t("collab.selectedCells", { count: selectedCellCount })}</span>
                      <Button variant="ghost" size="sm" className="h-7 text-[11px]" disabled={selectedCellCount < 2 || Boolean(selectedMerge)} onClick={() => rangeIds && void change(active, { action: "merge_cells", mergeId: newId(), ...rangeIds, align: "center" })}>
                        <Combine size={13} />{t("collab.mergeCenter")}
                      </Button>
                      <Button variant="ghost" size="sm" className="h-7 text-[11px]" disabled={!selectedMerge} onClick={() => selectedMerge && void change(active, { action: "unmerge_cells", mergeId: selectedMerge.id })}>
                        <SplitSquareVertical size={13} />{t("collab.unmerge")}
                      </Button>
                      <span className="mx-1 h-5 w-px bg-line" />
                      <button type="button" className="format-button" disabled={!rangeIds} onClick={() => formatSelection({ align: "left" })} aria-label={t("collab.alignLeft")}><AlignLeft size={14} /></button>
                      <button type="button" className="format-button" disabled={!rangeIds} onClick={() => formatSelection({ align: "center" })} aria-label={t("collab.alignCenter")}><AlignCenter size={14} /></button>
                      <button type="button" className="format-button" disabled={!rangeIds} onClick={() => formatSelection({ align: "right" })} aria-label={t("collab.alignRight")}><AlignRight size={14} /></button>
                      <button type="button" className={clsx("format-button", selectionIsBold && "bg-accent-soft text-accent")} disabled={!rangeIds} onClick={() => formatSelection({ bold: !selectionIsBold })} aria-label={t("collab.bold")}><Bold size={14} /></button>
                    </div>
                  )}
                  <div className="overflow-x-auto">
                    <table className="min-w-full border-collapse text-xs">
                      <thead>
                        <tr>
                          {(active.state.columns ?? []).map((column) => (
                            <th key={column.id} className="min-w-40 border-b border-r border-line bg-canvas/60 p-1.5 text-left last:border-r-0">
                              <span className="flex items-center gap-1">
                                <input className="min-w-0 flex-1 bg-transparent font-semibold outline-none" defaultValue={column.label} key={`${active.revision}-${column.id}`} onBlur={(event) => event.target.value.trim() && event.target.value.trim() !== column.label && void change(active, { action: "rename_column", columnId: column.id, label: event.target.value.trim() })} />
                                <button type="button" className="text-muted hover:text-danger" onClick={() => void change(active, { action: "delete_column", columnId: column.id })}><Trash2 size={11} /></button>
                              </span>
                            </th>
                          ))}
                          <th className="w-8 border-b border-line bg-canvas/60" />
                        </tr>
                      </thead>
                      <tbody>
                        {(active.state.rows ?? []).map((row, rowIndex) => (
                          <tr key={row.id}>
                            {(active.state.columns ?? []).map((column, columnIndex) => {
                              const target = `cell:${row.id}:${column.id}`;
                              const merge = active.state.merges?.find((item) => item.rowIds.includes(row.id) && item.columnIds.includes(column.id));
                              if (merge && (merge.rowIds[0] !== row.id || merge.columnIds[0] !== column.id)) return null;
                              const bounds = selectionBounds(selection);
                              const selected = Boolean(bounds && rowIndex >= bounds.rowStart && rowIndex <= bounds.rowEnd && columnIndex >= bounds.columnStart && columnIndex <= bounds.columnEnd);
                              const format = active.state.formats?.[target] ?? {};
                              const align = format.align ?? merge?.align ?? "left";
                              const content = row.cells[column.id] ?? "";
                              return (
                                <td
                                  key={column.id}
                                  rowSpan={merge?.rowIds.length}
                                  colSpan={merge?.columnIds.length}
                                  className={clsx("relative border-b border-r border-line p-0 last:border-r-0", selected && "cell-selected")}
                                  onPointerDown={(event) => {
                                    if (!editing) return;
                                    event.preventDefault();
                                    setSelection({ anchor: { row: rowIndex, column: columnIndex }, current: { row: rowIndex, column: columnIndex } });
                                    setSelecting(true);
                                  }}
                                  onPointerEnter={() => {
                                    if (editing && selecting) setSelection((current) => current ? { ...current, current: { row: rowIndex, column: columnIndex } } : current);
                                  }}
                                  onContextMenu={(event) => { event.preventDefault(); void openContext(active, target, `${active.title} · ${column.label}`); }}
                                >
                                  {editing ? (
                                    <div className={clsx("min-h-10 whitespace-pre-wrap px-2 py-2", format.bold && "font-bold")} style={{ textAlign: align }}>{content || "\u00a0"}</div>
                                  ) : (
                                    <textarea
                                      className={clsx("min-h-10 w-full resize-y bg-transparent px-2 py-1.5 outline-none focus:bg-surface", format.bold && "font-bold")}
                                      style={{ textAlign: align }}
                                      defaultValue={content}
                                      key={`${active.revision}-${target}`}
                                      onBlur={(event) => event.target.value !== content && void change(active, { action: "set_cell", rowId: row.id, columnId: column.id, value: event.target.value })}
                                      onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); void openContext(active, target, `${active.title} · ${column.label}`); }}
                                      onPointerDown={(event) => startLongPress(event, active, target, `${active.title} · ${column.label}`)}
                                      onPointerUp={stopLongPress}
                                      onPointerCancel={stopLongPress}
                                      title={t("collab.historyHint")}
                                    />
                                  )}
                                  {!!active.state.comments?.[target]?.length && <MessageSquarePlus className="absolute right-1 top-1 text-accent" size={10} />}
                                </td>
                              );
                            })}
                            <td className="w-8 border-b border-line text-center"><button type="button" className="text-muted hover:text-danger" onClick={() => void change(active, { action: "delete_row", rowId: row.id })}><Trash2 size={12} /></button></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <div className="flex gap-2 p-2">
                      <Button variant="ghost" size="sm" className="h-7 text-[11px]" onClick={() => void change(active, { action: "add_row", rowId: newId() })}><Plus size={12} />{t("collab.addRow")}</Button>
                      <Button variant="ghost" size="sm" className="h-7 text-[11px]" onClick={() => void change(active, { action: "add_column", columnId: newId(), label: `${t("collab.column")} ${(active.state.columns?.length ?? 0) + 1}` })}><Plus size={12} />{t("collab.addColumn")}</Button>
                    </div>
                  </div>
                </>
              ) : (
                <div className="grid gap-1 p-2">
                  {(active.state.items ?? []).map((item) => {
                    const target = `item:${item.id}`;
                    return (
                      <div key={item.id} className="relative flex items-center gap-2 rounded-xl px-2 py-1 hover:bg-canvas">
                        {active.type === "checklist" && <input type="checkbox" checked={Boolean(item.checked)} onChange={(event) => void change(active, { action: "update_item", itemId: item.id, checked: event.target.checked })} className="accent-accent" />}
                        <input className={clsx("min-w-0 flex-1 bg-transparent text-sm outline-none", item.checked && "text-muted line-through")} defaultValue={item.text} key={`${active.revision}-${item.id}`} onBlur={(event) => event.target.value !== item.text && void change(active, { action: "update_item", itemId: item.id, text: event.target.value })} onContextMenu={(event) => { event.preventDefault(); void openContext(active, target, item.text); }} onPointerDown={(event) => startLongPress(event, active, target, item.text)} onPointerUp={stopLongPress} onPointerCancel={stopLongPress} title={t("collab.historyHint")} />
                        {!!active.state.comments?.[target]?.length && <MessageSquarePlus className="text-accent" size={12} />}
                        <button type="button" className="text-muted hover:text-danger" onClick={() => void change(active, { action: "delete_item", itemId: item.id })}><Trash2 size={13} /></button>
                      </div>
                    );
                  })}
                  <Button variant="ghost" size="sm" className="h-8 justify-start text-xs" onClick={() => void change(active, { action: "add_item", itemId: newId(), text: t("collab.newItem") })}><Plus size={13} />{t("collab.addItem")}</Button>
                </div>
              )}
            </article>
          ) : <p className="py-4 text-center text-xs text-muted">{t("collab.empty")}</p>}
          {error && <button type="button" className="mt-2 w-full rounded-xl bg-danger/10 px-3 py-2 text-xs text-danger" onClick={() => setError("")}>{error}</button>}
        </div>
      )}

      <Modal title={t("collab.manageModules")} open={managing} onClose={() => setManaging(false)}>
        <div className="grid gap-2">
          {modules.map((module) => {
            const Icon = moduleIcon(module.type);
            return (
              <div key={module.id} className="flex items-center gap-3 rounded-xl border border-line p-3">
                <Icon size={16} className="text-accent" />
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{module.title}</span>
                <button type="button" className={clsx("grid h-8 w-8 place-items-center rounded-lg", module.pinned ? "bg-accent-soft text-accent" : "bg-canvas text-muted")} onClick={() => void change(module, { action: "set_pin", pinned: !module.pinned })} aria-label={t("collab.togglePin")}><Pin size={14} /></button>
                <button type="button" className="grid h-8 w-8 place-items-center rounded-lg text-danger hover:bg-danger/10" onClick={() => void archive(module)} aria-label={t("collab.archive")}><Trash2 size={14} /></button>
              </div>
            );
          })}
        </div>
      </Modal>

      <Modal title={context?.title ?? t("collab.history")} open={Boolean(context)} onClose={() => setContext(undefined)}>
        {context && (
          <div className="grid max-h-[72vh] gap-4 overflow-y-auto">
            <p className={clsx("flex items-center gap-2 rounded-xl px-3 py-2 text-xs", context.chainValid ? "bg-success/10 text-success" : "bg-danger/10 text-danger")}>
              <ShieldCheck size={14} />{context.chainValid ? t("collab.chainValid") : t("collab.chainInvalid")}
            </p>
            <section>
              <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold"><MessageSquarePlus size={15} />{t("collab.comments")}</h3>
              <div className="grid gap-2">
                {context.comments.map((comment) => (
                  <article key={comment.id} className="rounded-xl bg-canvas p-3 text-sm">
                    <div className="flex items-center gap-2 text-xs text-muted"><strong className="text-ink">{comment.actorDisplayName}</strong><time className="ml-auto">{new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(comment.createdAt))}</time></div>
                    <p className="mt-2 whitespace-pre-wrap">{comment.text}</p>
                  </article>
                ))}
                {!context.comments.length && <p className="text-xs text-muted">{t("collab.noComments")}</p>}
              </div>
              <div className="mt-3 flex gap-2">
                <textarea className="min-h-16 flex-1 resize-y rounded-xl border border-line bg-raised p-3 text-sm outline-none focus:border-accent/50" value={commentText} onChange={(event) => setCommentText(event.target.value)} placeholder={t("collab.commentPlaceholder")} maxLength={2_000} />
                <Button className="self-end" disabled={!commentText.trim() || busy === context.module.id} onClick={() => void addComment()}><MessageSquarePlus size={15} />{t("collab.addComment")}</Button>
              </div>
            </section>
            <section>
              <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold"><History size={15} />{t("collab.history")}</h3>
              <div className="grid gap-3">
                {context.changes.length ? context.changes.map((entry) => (
                  <article key={entry.id} className="rounded-2xl border border-line p-3 text-xs">
                    <div className="flex items-center gap-2">
                      <History size={13} className="text-accent" />
                      <strong>{entry.actor?.displayName ?? t("collab.deletedUser")}</strong>
                      <time className="ml-auto text-muted">{new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" }).format(new Date(entry.createdAt))}</time>
                    </div>
                    <div className="mt-3 grid gap-2 sm:grid-cols-2">
                      <pre className="overflow-auto rounded-xl bg-danger/10 p-2 text-danger"><del>- {valueText(entry.before)}</del></pre>
                      <pre className="overflow-auto rounded-xl bg-success/10 p-2 text-success"><ins>+ {valueText(entry.after)}</ins></pre>
                    </div>
                    <p className="mt-2 truncate font-mono text-[9px] text-muted" title={entry.hash}>r{entry.revision} · {entry.hash}</p>
                  </article>
                )) : <p className="text-center text-sm text-muted">{t("collab.noHistory")}</p>}
              </div>
            </section>
          </div>
        )}
      </Modal>
    </section>
  );
}
