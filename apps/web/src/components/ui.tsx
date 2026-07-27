import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from "react";
import { X } from "lucide-react";
import clsx from "clsx";
import { useTranslation } from "react-i18next";
import type { User } from "../types";

export function Avatar({
  user,
  name,
  size = "md",
  online,
}: {
  user?: Partial<User>;
  name?: string;
  size?: "sm" | "md" | "lg" | "xl";
  online?: boolean;
}) {
  const { t } = useTranslation();
  const label = user?.displayName || user?.username || name || "?";
  const initials = Array.from(label).slice(0, 2).join("").toUpperCase();
  return (
    <span
      className={clsx(
        "avatar relative inline-grid shrink-0 place-items-center overflow-hidden rounded-full bg-accent-soft font-semibold text-accent",
        {
          "h-8 w-8 text-[11px]": size === "sm",
          "h-10 w-10 text-xs": size === "md",
          "h-12 w-12 text-sm": size === "lg",
          "h-20 w-20 text-xl": size === "xl",
        },
      )}
      aria-label={label}
    >
      {user?.avatarUrl ? <img src={user.avatarUrl} alt="" className="h-full w-full object-cover" /> : initials}
      {online && (
        <i
          className="absolute bottom-[3%] right-[3%] h-2.5 w-2.5 rounded-full border-2 border-surface bg-success"
          aria-label={t("common.online")}
        />
      )}
    </span>
  );
}

export function Button({
  className,
  variant = "primary",
  size = "md",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md" | "icon";
}) {
  return (
    <button
      className={clsx(
        "button inline-flex items-center justify-center gap-2 rounded-xl font-medium outline-none transition duration-300 ease-gentle focus-visible:ring-2 focus-visible:ring-accent/60 disabled:pointer-events-none disabled:opacity-50",
        {
          "bg-accent text-white shadow-sm hover:-translate-y-0.5 hover:shadow-md": variant === "primary",
          "border border-line bg-raised text-ink hover:bg-accent-soft": variant === "secondary",
          "text-muted hover:bg-accent-soft hover:text-ink": variant === "ghost",
          "bg-danger/10 text-danger hover:bg-danger/20": variant === "danger",
          "h-9 px-3 text-sm": size === "sm",
          "h-11 px-4 text-sm": size === "md",
          "h-10 w-10 p-0": size === "icon",
        },
        className,
      )}
      {...props}
    />
  );
}

export function TextField({
  label,
  icon,
  className,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { label?: string; icon?: ReactNode }) {
  return (
    <label className="grid gap-2 text-sm font-medium text-ink">
      {label && <span>{label}</span>}
      <span className="relative">
        {icon && <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted">{icon}</span>}
        <input
          className={clsx(
            "h-11 w-full rounded-xl border border-line bg-raised px-3 text-sm text-ink outline-none transition duration-300 ease-gentle placeholder:text-muted/70 focus:border-accent/50 focus:ring-4 focus:ring-accent/10",
            icon && "pl-10",
            className,
          )}
          {...props}
        />
      </span>
    </label>
  );
}

export function Modal({
  title,
  open,
  onClose,
  children,
}: {
  title: string;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-end bg-black/30 p-0 backdrop-blur-sm sm:place-items-center sm:p-6"
      role="presentation"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <section
        className="animate-rise max-h-[90dvh] w-full overflow-auto rounded-t-3xl border border-line bg-surface p-5 shadow-float sm:max-w-md sm:rounded-3xl sm:p-6"
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-title"
      >
        <header className="mb-5 flex items-center justify-between">
          <h2 id="modal-title" className="text-lg font-semibold">
            {title}
          </h2>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label={t("common.close")}>
            <X size={19} />
          </Button>
        </header>
        {children}
      </section>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
}: {
  icon: ReactNode;
  title: string;
  description?: string;
}) {
  return (
    <div className="grid min-h-64 place-items-center p-8 text-center">
      <div>
        <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-accent-soft text-accent">
          {icon}
        </div>
        <h3 className="font-semibold text-ink">{title}</h3>
        {description && <p className="mt-1 max-w-xs text-sm leading-6 text-muted">{description}</p>}
      </div>
    </div>
  );
}

export function Spinner() {
  return <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-current border-r-transparent" />;
}
