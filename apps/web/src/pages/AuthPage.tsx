import { useState, type FormEvent } from "react";
import { Eye, EyeOff, LockKeyhole, MessageCircle, UserRound } from "lucide-react";
import { useTranslation } from "react-i18next";
import { api } from "../lib/api";
import type { User } from "../types";
import { Button, Spinner, TextField } from "../components/ui";

export function AuthPage({ onAuthenticated }: { onAuthenticated: (user: User) => void }) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const payload =
        mode === "login"
          ? await api.auth.login(username.trim(), password, remember)
          : await api.auth.register(username.trim(), password, displayName.trim());
      onAuthenticated(payload.user);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("auth.failed"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="auth-shell min-h-dvh overflow-hidden bg-canvas p-4 sm:p-8">
      <div className="auth-glow auth-glow-one" />
      <div className="auth-glow auth-glow-two" />
      <div className="relative mx-auto grid min-h-[calc(100dvh-2rem)] max-w-6xl overflow-hidden rounded-[2rem] border border-line bg-surface/90 shadow-panel backdrop-blur-xl sm:min-h-[calc(100dvh-4rem)] lg:grid-cols-[1.1fr_.9fr]">
        <section className="relative hidden overflow-hidden bg-[#2d2b27] p-12 text-[#f7f2e8] lg:flex lg:flex-col">
          <div className="grain absolute inset-0 opacity-20" />
          <div className="relative flex items-center gap-3 text-sm font-medium">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-[#d97757] text-white">
              <MessageCircle size={20} />
            </span>
            OhhhMyChat
          </div>
          <div className="relative my-auto max-w-lg">
            <p className="mb-5 text-xs font-semibold uppercase tracking-[.24em] text-[#d5a085]">{t("auth.localFirst")}</p>
            <h1 className="text-5xl font-medium leading-[1.08] tracking-[-.04em]">
              {t("auth.welcome")}
              <span className="text-[#d97757]">.</span>
            </h1>
            <p className="mt-6 max-w-md text-lg leading-8 text-[#c9c4b8]">{t("auth.intro")}</p>
          </div>
          <div className="relative flex items-center gap-2 text-sm text-[#a9a49a]">
            <span className="h-2 w-2 rounded-full bg-[#78a477]" />
            {t("auth.hint")}
          </div>
        </section>

        <section className="flex items-center justify-center p-6 sm:p-12">
          <div className="w-full max-w-sm">
            <div className="mb-10 flex items-center gap-3 lg:hidden">
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-accent text-white">
                <MessageCircle size={21} />
              </span>
              <span className="font-semibold">OhhhMyChat</span>
            </div>
            <div className="mb-8">
              <p className="text-sm font-medium text-accent">OhhhMyChat</p>
              <h2 className="mt-2 text-3xl font-semibold tracking-[-.03em]">
                {mode === "login" ? t("auth.login") : t("auth.register")}
              </h2>
              <p className="mt-2 text-sm leading-6 text-muted">
                {mode === "login" ? t("auth.noAccount") : t("auth.hasAccount")}{" "}
                <button
                  type="button"
                  className="font-medium text-accent underline-offset-4 hover:underline"
                  onClick={() => {
                    setMode(mode === "login" ? "register" : "login");
                    setError("");
                  }}
                >
                  {mode === "login" ? t("auth.register") : t("auth.login")}
                </button>
              </p>
            </div>

            <form className="grid gap-5" onSubmit={submit}>
              {mode === "register" && (
                <TextField
                  label={t("auth.name")}
                  value={displayName}
                  onChange={(event) => setDisplayName(event.target.value)}
                  icon={<UserRound size={17} />}
                  required
                  autoComplete="name"
                />
              )}
              <TextField
                label={t("auth.username")}
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                icon={<UserRound size={17} />}
                required
                autoComplete="username"
                spellCheck={false}
              />
              <label className="grid gap-2 text-sm font-medium">
                <span>{t("auth.password")}</span>
                <span className="relative">
                  <LockKeyhole className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" size={17} />
                  <input
                    className="h-11 w-full rounded-xl border border-line bg-raised pl-10 pr-11 text-sm outline-none transition duration-300 ease-gentle focus:border-accent/50 focus:ring-4 focus:ring-accent/10"
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    required
                    minLength={8}
                    autoComplete={mode === "login" ? "current-password" : "new-password"}
                  />
                  <button
                    type="button"
                    className="absolute right-1 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-lg text-muted hover:bg-accent-soft hover:text-ink"
                    onClick={() => setShowPassword(!showPassword)}
                    aria-label={showPassword ? t("auth.hidePassword") : t("auth.showPassword")}
                  >
                    {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                  </button>
                </span>
              </label>
              {mode === "login" && (
                <label className="flex cursor-pointer items-center gap-2 text-sm text-muted">
                  <input
                    type="checkbox"
                    className="h-4 w-4 rounded border-line accent-accent"
                    checked={remember}
                    onChange={(event) => setRemember(event.target.checked)}
                  />
                  {t("auth.remember")}
                </label>
              )}
              {error && (
                <p className="rounded-xl border border-danger/20 bg-danger/10 px-3 py-2.5 text-sm text-danger" role="alert">
                  {error}
                </p>
              )}
              <Button className="mt-1 w-full" disabled={busy}>
                {busy && <Spinner />}
                {mode === "login" ? t("auth.submitLogin") : t("auth.submitRegister")}
              </Button>
            </form>
            <p className="mt-8 text-center text-xs text-muted">{t("auth.hint")}</p>
          </div>
        </section>
      </div>
    </main>
  );
}
