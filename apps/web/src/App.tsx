import { useEffect, useState } from "react";
import { ContactRound, MessageCircle, Settings, ShieldCheck, Wrench } from "lucide-react";
import { useTranslation } from "react-i18next";
import clsx from "clsx";
import { api } from "./lib/api";
import type { FontPreference, Locale, ThemePreference, User } from "./types";
import { AuthPage } from "./pages/AuthPage";
import { MessagesPage } from "./pages/MessagesPage";
import { ContactsPage } from "./pages/ContactsPage";
import { SettingsPage, type Preferences } from "./pages/SettingsPage";
import { AdminPage } from "./pages/AdminPage";
import { AudioToolboxPage } from "./pages/AudioToolboxPage";
import { Avatar, Spinner } from "./components/ui";
import { chatSocket } from "./lib/socket";

type Module = "messages" | "contacts" | "tools" | "settings" | "admin";

function getPreferences(): Preferences {
  const raw = localStorage.getItem("ohhh-preferences");
  if (raw) {
    try {
      const value = JSON.parse(raw) as Partial<Preferences>;
      const savedTheme = String((value as { theme?: unknown }).theme ?? "");
      return {
        theme: (["system", "latte", "frappe"].includes(savedTheme)
          ? savedTheme
          : savedTheme === "light"
            ? "latte"
            : savedTheme === "dark"
              ? "frappe"
              : "system") as ThemePreference,
        font: (["sans", "serif"].includes(value.font ?? "") ? value.font : "sans") as FontPreference,
        locale: (value.locale === "en" ? "en" : "zh-CN") as Locale,
      };
    } catch {
      // Invalid local preference data falls back safely.
    }
  }
  return { theme: "system", font: "sans", locale: "zh-CN" };
}

export default function App() {
  const { t, i18n } = useTranslation();
  const [user, setUser] = useState<User>();
  const [checkingSession, setCheckingSession] = useState(true);
  const [module, setModule] = useState<Module>("messages");
  const [preferences, setPreferences] = useState<Preferences>(getPreferences);

  useEffect(() => {
    api.auth.me().then((payload) => setUser(payload.user)).catch(() => undefined).finally(() => setCheckingSession(false));
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const frappe = preferences.theme === "frappe" || (preferences.theme === "system" && media.matches);
      root.dataset.theme = frappe ? "frappe" : "latte";
      root.classList.toggle("dark", frappe);
      root.dataset.font = preferences.font;
      const meta = document.querySelector('meta[name="theme-color"]');
      meta?.setAttribute("content", frappe ? "#303446" : "#eff1f5");
    };
    apply();
    media.addEventListener("change", apply);
    localStorage.setItem("ohhh-preferences", JSON.stringify(preferences));
    void i18n.changeLanguage(preferences.locale);
    return () => media.removeEventListener("change", apply);
  }, [preferences, i18n]);

  const logout = async () => {
    try {
      await api.auth.logout();
    } finally {
      chatSocket.close();
      setUser(undefined);
      setModule("messages");
    }
  };

  if (checkingSession) {
    return <div className="grid min-h-dvh place-items-center bg-canvas text-accent"><Spinner /></div>;
  }
  if (!user) return <AuthPage onAuthenticated={setUser} />;

  const canAdmin = user.role === "admin" || user.role === "root";
  const navigation = [
    { id: "messages" as const, label: t("common.messages"), icon: MessageCircle },
    { id: "contacts" as const, label: t("common.contacts"), icon: ContactRound },
    { id: "tools" as const, label: t("common.toolbox"), icon: Wrench },
    { id: "settings" as const, label: t("common.settings"), icon: Settings },
    ...(canAdmin ? [{ id: "admin" as const, label: t("common.admin"), icon: ShieldCheck }] : []),
  ];

  return (
    <div className="h-dvh overflow-hidden bg-canvas text-ink">
      <div className="grid h-full min-h-0 md:grid-cols-[5rem_minmax(0,1fr)]">
        <aside className="hidden min-h-0 flex-col items-center border-r border-line bg-surface py-4 md:flex">
          <button className="mb-7 rounded-full ring-accent transition hover:-translate-y-0.5 hover:ring-2 hover:ring-offset-2 hover:ring-offset-surface" onClick={() => setModule("settings")} aria-label={user.displayName}>
            <Avatar user={user} size="md" online />
          </button>
          <nav className="grid gap-2" aria-label={t("common.mainNavigation")}>
            {navigation.map((item) => (
              <button
                key={item.id}
                className={clsx(
                  "nav-item group relative grid h-11 w-11 place-items-center rounded-xl transition duration-300 ease-gentle",
                  module === item.id ? "bg-accent-soft text-accent" : "text-muted hover:bg-canvas hover:text-ink",
                )}
                onClick={() => setModule(item.id)}
                aria-label={item.label}
                aria-current={module === item.id ? "page" : undefined}
              >
                <item.icon size={20} strokeWidth={module === item.id ? 2.2 : 1.8} />
                <span className="pointer-events-none absolute left-[3.4rem] z-30 whitespace-nowrap rounded-lg bg-ink px-2.5 py-1.5 text-[11px] text-canvas opacity-0 shadow-float transition group-hover:opacity-100">
                  {item.label}
                </span>
              </button>
            ))}
          </nav>
        </aside>

        <main className="min-h-0 min-w-0 pb-[calc(4.6rem+env(safe-area-inset-bottom))] md:pb-0">
          {module === "messages" && <MessagesPage currentUser={user} />}
          {module === "tools" && <AudioToolboxPage />}
          {module === "contacts" && (
            <ContactsPage
              onConversation={(id) => {
                sessionStorage.setItem("ohhh-open-conversation", id);
                setModule("messages");
              }}
            />
          )}
          {module === "settings" && (
            <SettingsPage
              user={user}
              preferences={preferences}
              onPreferences={setPreferences}
              onUser={setUser}
              onLogout={() => void logout()}
            />
          )}
          {module === "admin" && canAdmin && <AdminPage currentUser={user} />}
        </main>

        <nav
          className="fixed inset-x-0 bottom-0 z-40 flex h-[calc(4.6rem+env(safe-area-inset-bottom))] items-start justify-around border-t border-line bg-surface/92 px-2 pt-2 backdrop-blur-xl md:hidden"
          aria-label={t("common.mainNavigation")}
        >
          {navigation.map((item) => (
            <button
              key={item.id}
              className={clsx("flex min-w-16 flex-col items-center gap-1 rounded-xl px-2 py-1.5 text-[10px] font-medium transition", module === item.id ? "text-accent" : "text-muted")}
              onClick={() => setModule(item.id)}
              aria-current={module === item.id ? "page" : undefined}
            >
              <span className={clsx("grid h-7 w-12 place-items-center rounded-full transition", module === item.id && "bg-accent-soft")}>
                <item.icon size={19} strokeWidth={module === item.id ? 2.3 : 1.8} />
              </span>
              {item.label}
            </button>
          ))}
        </nav>
      </div>
    </div>
  );
}
