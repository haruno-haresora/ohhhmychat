import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { ChevronDown, History, List, ListChecks, Pin, Plus, ShieldCheck, Table2, Trash2 } from "lucide-react";
import clsx from "clsx";
import { useTranslation } from "react-i18next";
import { api } from "../lib/api";
import type { CollaborationChange, CollaborationModule } from "../types";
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

export function CollaborationPanel({ conversationId, refreshKey }: { conversationId: string; refreshKey: number }) {
  const { t } = useTranslation();
  const [modules, setModules] = useState<CollaborationModule[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [collapsed, setCollapsed] = useState(false);
  const [error, setError] = useState("");
  const [history, setHistory] = useState<{ title: string; chainValid: boolean; changes: CollaborationChange[] }>();
  const longPressTimer = useRef<number>();

  const load = async () => {
    try {
      setModules(await api.modules.list(conversationId));
      setError("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("collab.loadFailed"));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setLoading(true);
    void load();
  }, [conversationId, refreshKey]);

  const create = async (type: CollaborationModule["type"]) => {
    setBusy(`create-${type}`);
    try {
      const title = type === "table" ? t("collab.channelSheet") : type === "checklist" ? t("collab.checklist") : t("collab.list");
      const created = await api.modules.create(conversationId, type, title);
      setModules((items) => [...items, created]);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("collab.saveFailed"));
    } finally {
      setBusy("");
    }
  };

  const change = async (module: CollaborationModule, action: Record<string, unknown>) => {
    if (!module.chainValid) return;
    setBusy(module.id);
    try {
      const updated = await api.modules.change(conversationId, module.id, module.revision, action);
      setModules((items) => items.map((item) => item.id === module.id ? updated : item));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("collab.saveFailed"));
      await load();
    } finally {
      setBusy("");
    }
  };

  const archive = async (module: CollaborationModule) => {
    if (!window.confirm(t("collab.archiveConfirm", { title: module.title }))) return;
    setBusy(module.id);
    try {
      await api.modules.archive(conversationId, module.id);
      setModules((items) => items.filter((item) => item.id !== module.id));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("collab.saveFailed"));
    } finally {
      setBusy("");
    }
  };

  const openHistory = async (module: CollaborationModule, target: string, title: string) => {
    setBusy(`history-${target}`);
    try {
      const result = await api.modules.history(conversationId, module.id, target);
      setHistory({ title, ...result });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("collab.historyFailed"));
    } finally {
      setBusy("");
    }
  };

  const startLongPress = (
    event: ReactPointerEvent,
    module: CollaborationModule,
    target: string,
    title: string,
  ) => {
    if (event.pointerType === "mouse") return;
    window.clearTimeout(longPressTimer.current);
    longPressTimer.current = window.setTimeout(() => void openHistory(module, target, title), 650);
  };
  const stopLongPress = () => window.clearTimeout(longPressTimer.current);

  return (
    <section className="shrink-0 border-b border-line bg-surface/95">
      <header className="flex items-center gap-2 px-3 py-2 sm:px-6">
        <Pin size={14} className="text-accent" />
        <span className="text-xs font-semibold">{t("collab.pinnedModules")}</span>
        <span className="rounded-full bg-canvas px-2 py-0.5 text-[10px] text-muted">{modules.filter((module) => module.pinned).length}</span>
        <div className="ml-auto flex items-center gap-1">
          <Button variant="ghost" size="sm" className="h-7 px-2 text-[11px]" disabled={Boolean(busy)} onClick={() => void create("table")}>
            <Table2 size={13} />{t("collab.table")}
          </Button>
          <Button variant="ghost" size="sm" className="hidden h-7 px-2 text-[11px] sm:inline-flex" disabled={Boolean(busy)} onClick={() => void create("list")}>
            <List size={13} />{t("collab.list")}
          </Button>
          <Button variant="ghost" size="sm" className="h-7 px-2 text-[11px]" disabled={Boolean(busy)} onClick={() => void create("checklist")}>
            <ListChecks size={13} />{t("collab.checklist")}
          </Button>
          <button type="button" className="grid h-7 w-7 place-items-center rounded-lg hover:bg-canvas" onClick={() => setCollapsed((value) => !value)} aria-expanded={!collapsed}>
            <ChevronDown size={15} className={clsx("transition", collapsed && "-rotate-90")} />
          </button>
        </div>
      </header>
      {!collapsed && (
        <div className="scrollbar max-h-[42vh] overflow-auto px-3 pb-3 sm:px-6">
          {loading ? <div className="grid h-20 place-items-center"><Spinner /></div> : modules.length ? (
            <div className="grid gap-3">
              {modules.map((module) => (
                <article key={module.id} className={clsx("overflow-hidden rounded-2xl border bg-raised", module.chainValid ? "border-line" : "border-danger/50")}>
                  <div className="flex items-center gap-2 border-b border-line px-3 py-2">
                    <input
                      className="min-w-0 flex-1 bg-transparent text-sm font-semibold outline-none"
                      defaultValue={module.title}
                      key={`${module.id}-${module.title}`}
                      onBlur={(event) => event.target.value.trim() && event.target.value.trim() !== module.title && void change(module, { action: "set_title", title: event.target.value.trim() })}
                      disabled={!module.chainValid || busy === module.id}
                    />
                    {module.chainValid ? <ShieldCheck size={14} className="text-success" aria-label={t("collab.chainValid")} /> : <span className="text-[10px] font-semibold text-danger">{t("collab.chainInvalid")}</span>}
                    <button type="button" className={clsx("grid h-7 w-7 place-items-center rounded-lg", module.pinned ? "bg-accent-soft text-accent" : "hover:bg-canvas")} onClick={() => void change(module, { action: "set_pin", pinned: !module.pinned })} aria-label={t("collab.togglePin")}>
                      <Pin size={13} />
                    </button>
                    <button type="button" className="grid h-7 w-7 place-items-center rounded-lg text-danger hover:bg-danger/10" onClick={() => void archive(module)} aria-label={t("collab.archive")}>
                      <Trash2 size={13} />
                    </button>
                  </div>
                  {module.type === "table" ? (
                    <div className="overflow-x-auto">
                      <table className="min-w-full border-collapse text-xs">
                        <thead>
                          <tr>
                            {(module.state.columns ?? []).map((column) => (
                              <th key={column.id} className="min-w-40 border-b border-r border-line bg-canvas/60 p-1.5 text-left last:border-r-0">
                                <span className="flex items-center gap-1"><input className="min-w-0 flex-1 bg-transparent font-semibold outline-none" defaultValue={column.label} key={`${module.revision}-${column.id}`} onBlur={(event) => event.target.value.trim() && event.target.value.trim() !== column.label && void change(module, { action: "rename_column", columnId: column.id, label: event.target.value.trim() })} /><button type="button" className="text-muted hover:text-danger" onClick={() => void change(module, { action: "delete_column", columnId: column.id })}><Trash2 size={11} /></button></span>
                              </th>
                            ))}
                            <th className="w-8 border-b border-line bg-canvas/60" />
                          </tr>
                        </thead>
                        <tbody>
                          {(module.state.rows ?? []).map((row) => (
                            <tr key={row.id}>
                              {(module.state.columns ?? []).map((column) => {
                                const target = `cell:${row.id}:${column.id}`;
                                return (
                                  <td key={column.id} className="border-b border-r border-line p-0 last:border-r-0">
                                    <textarea
                                      className="min-h-9 w-full resize-y bg-transparent px-2 py-1.5 outline-none focus:bg-surface"
                                      defaultValue={row.cells[column.id] ?? ""}
                                      key={`${module.revision}-${target}`}
                                      onBlur={(event) => event.target.value !== (row.cells[column.id] ?? "") && void change(module, { action: "set_cell", rowId: row.id, columnId: column.id, value: event.target.value })}
                                      onContextMenu={(event) => { event.preventDefault(); void openHistory(module, target, `${module.title} · ${column.label}`); }}
                                      onPointerDown={(event) => startLongPress(event, module, target, `${module.title} · ${column.label}`)}
                                      onPointerUp={stopLongPress}
                                      onPointerCancel={stopLongPress}
                                      title={t("collab.historyHint")}
                                    />
                                  </td>
                                );
                              })}
                              <td className="w-8 border-b border-line text-center"><button type="button" className="text-muted hover:text-danger" onClick={() => void change(module, { action: "delete_row", rowId: row.id })}><Trash2 size={12} /></button></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      <div className="flex gap-2 p-2">
                        <Button variant="ghost" size="sm" className="h-7 text-[11px]" onClick={() => void change(module, { action: "add_row", rowId: newId() })}><Plus size={12} />{t("collab.addRow")}</Button>
                        <Button variant="ghost" size="sm" className="h-7 text-[11px]" onClick={() => void change(module, { action: "add_column", columnId: newId(), label: `${t("collab.column")} ${(module.state.columns?.length ?? 0) + 1}` })}><Plus size={12} />{t("collab.addColumn")}</Button>
                      </div>
                    </div>
                  ) : (
                    <div className="grid gap-1 p-2">
                      {(module.state.items ?? []).map((item) => {
                        const target = `item:${item.id}`;
                        return (
                          <div key={item.id} className="flex items-center gap-2 rounded-xl px-2 py-1 hover:bg-canvas">
                            {module.type === "checklist" && <input type="checkbox" checked={Boolean(item.checked)} onChange={(event) => void change(module, { action: "update_item", itemId: item.id, checked: event.target.checked })} className="accent-accent" />}
                            <input className={clsx("min-w-0 flex-1 bg-transparent text-sm outline-none", item.checked && "text-muted line-through")} defaultValue={item.text} key={`${module.revision}-${item.id}`} onBlur={(event) => event.target.value !== item.text && void change(module, { action: "update_item", itemId: item.id, text: event.target.value })} onContextMenu={(event) => { event.preventDefault(); void openHistory(module, target, item.text); }} onPointerDown={(event) => startLongPress(event, module, target, item.text)} onPointerUp={stopLongPress} onPointerCancel={stopLongPress} title={t("collab.historyHint")} />
                            <button type="button" className="text-muted hover:text-danger" onClick={() => void change(module, { action: "delete_item", itemId: item.id })}><Trash2 size={13} /></button>
                          </div>
                        );
                      })}
                      <Button variant="ghost" size="sm" className="h-8 justify-start text-xs" onClick={() => void change(module, { action: "add_item", itemId: newId(), text: t("collab.newItem") })}><Plus size={13} />{t("collab.addItem")}</Button>
                    </div>
                  )}
                </article>
              ))}
            </div>
          ) : <p className="py-4 text-center text-xs text-muted">{t("collab.empty")}</p>}
          {error && <button type="button" className="mt-2 w-full rounded-xl bg-danger/10 px-3 py-2 text-xs text-danger" onClick={() => setError("")}>{error}</button>}
        </div>
      )}
      <Modal title={history?.title ?? t("collab.history")} open={Boolean(history)} onClose={() => setHistory(undefined)}>
        {history && (
          <div className="grid max-h-[65vh] gap-3 overflow-y-auto">
            <p className={clsx("flex items-center gap-2 rounded-xl px-3 py-2 text-xs", history.chainValid ? "bg-success/10 text-success" : "bg-danger/10 text-danger")}>
              <ShieldCheck size={14} />{history.chainValid ? t("collab.chainValid") : t("collab.chainInvalid")}
            </p>
            {history.changes.length ? history.changes.map((entry) => (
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
        )}
      </Modal>
    </section>
  );
}
