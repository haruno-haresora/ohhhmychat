import { useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from "react";
import { Camera, Check, Copy, Languages, LogOut, Monitor, Moon, Palette, Sun, Trash2, Type, UserRound } from "lucide-react";
import { useTranslation } from "react-i18next";
import clsx from "clsx";
import type { FontPreference, Locale, ThemePreference, User } from "../types";
import { api } from "../lib/api";
import { Avatar, Button, Spinner, TextField } from "../components/ui";

export interface Preferences {
  theme: ThemePreference;
  font: FontPreference;
  locale: Locale;
}

export function SettingsPage({
  user,
  preferences,
  onPreferences,
  onUser,
  onLogout,
}: {
  user: User;
  preferences: Preferences;
  onPreferences: (preferences: Preferences) => void;
  onUser: (user: User) => void;
  onLogout: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [form, setForm] = useState({
    displayName: user.displayName,
    username: user.username,
    bio: user.bio ?? "",
  });
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [copied, setCopied] = useState(false);
  const [avatarSaving, setAvatarSaving] = useState(false);
  const avatarInput = useRef<HTMLInputElement>(null);

  const saveProfile = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      const updated = await api.profile.update(form);
      onUser(updated);
      setNotice(t("settings.saved"));
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : t("settings.saveFailed"));
    } finally {
      setSaving(false);
    }
  };

  const updatePreferences = (next: Partial<Preferences>) => {
    const value = { ...preferences, ...next };
    onPreferences(value);
    if (next.locale) {
      void i18n.changeLanguage(next.locale);
      localStorage.setItem("ohhh-locale", next.locale);
    }
  };

  const copyId = async () => {
    await navigator.clipboard.writeText(user.id);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  const updateAvatar = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setAvatarSaving(true);
    try {
      const updated = await api.profile.uploadAvatar(file);
      onUser(updated);
      setNotice(t("settings.avatarSaved"));
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : t("settings.avatarSaveFailed"));
    } finally {
      setAvatarSaving(false);
    }
  };

  const removeAvatar = async () => {
    setAvatarSaving(true);
    try {
      await api.profile.removeAvatar();
      onUser({ ...user, avatarUrl: undefined });
      setNotice(t("settings.avatarRemoved"));
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : t("settings.avatarSaveFailed"));
    } finally {
      setAvatarSaving(false);
    }
  };

  return (
    <div className="page-scroll h-full overflow-y-auto bg-canvas">
      <div className="mx-auto max-w-4xl px-4 py-6 sm:px-8 sm:py-9">
        <header>
          <p className="text-xs font-medium uppercase tracking-[.16em] text-accent">{t("settings.eyebrow")}</p>
          <h1 className="mt-1 text-3xl font-semibold tracking-[-.035em]">{t("settings.title")}</h1>
        </header>

        <div className="mt-8 grid gap-5">
          <section className="rounded-3xl border border-line bg-surface p-5 shadow-panel sm:p-7">
            <div className="mb-6 flex items-center gap-3">
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-accent-soft text-accent"><UserRound size={19} /></span>
              <div>
                <h2 className="font-semibold">{t("settings.profile")}</h2>
                <p className="text-xs text-muted">@{user.username}</p>
              </div>
            </div>
            <form onSubmit={saveProfile}>
              <div className="mb-6 flex items-center gap-5 rounded-2xl bg-canvas p-4">
                <Avatar user={{ ...user, displayName: form.displayName }} size="xl" />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{form.displayName || user.displayName}</p>
                  <p className="mt-1 text-xs leading-5 text-muted">{t("settings.avatarHint")}</p>
                  <input
                    ref={avatarInput}
                    className="hidden"
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif"
                    onChange={(event) => void updateAvatar(event)}
                  />
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={avatarSaving}
                      onClick={() => avatarInput.current?.click()}
                    >
                      {avatarSaving ? <Spinner /> : <Camera size={15} />}
                      {t("settings.changeAvatar")}
                    </Button>
                    {user.avatarUrl && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={avatarSaving}
                        onClick={() => void removeAvatar()}
                      >
                        <Trash2 size={15} />
                        {t("settings.removeAvatar")}
                      </Button>
                    )}
                  </div>
                </div>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField label={t("settings.name")} value={form.displayName} onChange={(event) => setForm({ ...form, displayName: event.target.value })} required />
                <TextField label={t("settings.username")} value={form.username} onChange={(event) => setForm({ ...form, username: event.target.value })} required />
                <label className="grid gap-2 text-sm font-medium sm:col-span-2">
                  {t("settings.bio")}
                  <textarea
                    className="min-h-24 resize-none rounded-xl border border-line bg-raised p-3 text-sm font-normal outline-none focus:border-accent/50 focus:ring-4 focus:ring-accent/10"
                    value={form.bio}
                    onChange={(event) => setForm({ ...form, bio: event.target.value })}
                    maxLength={240}
                  />
                </label>
              </div>
              <div className="mt-5 flex justify-end">
                <Button disabled={saving}>{saving && <Spinner />}{t("common.save")}</Button>
              </div>
            </form>
          </section>

          <section className="rounded-3xl border border-line bg-surface p-5 shadow-panel sm:p-7">
            <div className="mb-6 flex items-center gap-3">
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-accent-soft text-accent"><Palette size={19} /></span>
              <h2 className="font-semibold">{t("settings.appearance")}</h2>
            </div>
            <SettingRow icon={<Monitor size={18} />} label={t("settings.theme")}>
              <Segmented
                value={preferences.theme}
                onChange={(value) => updatePreferences({ theme: value as ThemePreference })}
                options={[
                  { value: "system", label: t("settings.system"), icon: <Monitor size={14} /> },
                  { value: "light", label: t("settings.light"), icon: <Sun size={14} /> },
                  { value: "dark", label: t("settings.dark"), icon: <Moon size={14} /> },
                ]}
              />
            </SettingRow>
            <SettingRow icon={<Type size={18} />} label={t("settings.font")}>
              <Segmented
                value={preferences.font}
                onChange={(value) => updatePreferences({ font: value as FontPreference })}
                options={[
                  { value: "sans", label: t("settings.sans") },
                  { value: "serif", label: t("settings.serif") },
                ]}
              />
            </SettingRow>
            <SettingRow icon={<Languages size={18} />} label={t("settings.language")} last>
              <Segmented
                value={preferences.locale}
                onChange={(value) => updatePreferences({ locale: value as Locale })}
                options={[
                  { value: "zh-CN", label: "简体中文" },
                  { value: "en", label: "English" },
                ]}
              />
            </SettingRow>
            <p className="mt-4 text-xs leading-5 text-muted">{t("settings.fontNote")}</p>
          </section>

          <section className="rounded-3xl border border-line bg-surface p-5 shadow-panel sm:p-7">
            <h2 className="mb-5 font-semibold">{t("settings.account")}</h2>
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-canvas p-4">
              <div className="min-w-0">
                <p className="text-xs font-medium text-muted">{t("settings.uuid")}</p>
                <code className="mt-1 block max-w-[68vw] truncate text-sm text-ink">{user.id}</code>
              </div>
              <Button variant="secondary" size="sm" onClick={() => void copyId()}>
                {copied ? <Check size={15} /> : <Copy size={15} />}
                {copied ? t("common.copied") : t("common.copy")}
              </Button>
            </div>
            <div className="mt-5 flex justify-end">
              <Button variant="danger" onClick={onLogout}><LogOut size={16} />{t("settings.logout")}</Button>
            </div>
          </section>
        </div>
      </div>
      {notice && (
        <button className="fixed bottom-24 left-1/2 z-50 -translate-x-1/2 rounded-xl bg-ink px-4 py-2 text-xs text-canvas shadow-float" onClick={() => setNotice("")}>
          {notice}
        </button>
      )}
    </div>
  );
}

function SettingRow({ icon, label, children, last }: { icon: ReactNode; label: string; children: ReactNode; last?: boolean }) {
  return (
    <div className={clsx("flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between", !last && "border-b border-line")}>
      <span className="flex items-center gap-3 text-sm font-medium text-ink"><span className="text-muted">{icon}</span>{label}</span>
      {children}
    </div>
  );
}

function Segmented({ value, onChange, options }: { value: string; onChange: (value: string) => void; options: { value: string; label: string; icon?: ReactNode }[] }) {
  return (
    <div className="flex max-w-full gap-1 overflow-x-auto rounded-xl bg-canvas p-1">
      {options.map((option) => (
        <button
          key={option.value}
          className={clsx("flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition", value === option.value ? "bg-surface text-ink shadow-sm" : "text-muted hover:text-ink")}
          onClick={() => onChange(option.value)}
        >
          {option.icon}{option.label}
        </button>
      ))}
    </div>
  );
}
