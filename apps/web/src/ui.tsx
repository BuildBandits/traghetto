import type { ButtonHTMLAttributes, ReactNode } from "react";

export const inputClass =
  "mt-1 block w-full rounded-lg border border-line bg-surface px-2.5 py-2 text-sm text-ink";

/** The product name in the icon's two colors. A brand name, so it is not translated. */
export function Wordmark() {
  return (
    <span>
      <span className="text-logo-blue">Calendar</span>
      <span className="text-logo-green">Bridge</span>
    </span>
  );
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-xl border border-line bg-surface p-4 sm:p-5 ${className}`}>
      {children}
    </section>
  );
}

export function Button({
  variant = "primary",
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "danger" | "next";
}) {
  const styles = {
    primary: "border border-brand bg-brand text-on-brand hover:opacity-90",
    secondary: "border border-line bg-surface text-ink hover:border-brand",
    danger: "border border-line bg-surface text-bad hover:border-bad",
    // The step the user should take next (e.g. Preview before Start).
    next: "border border-brand bg-surface text-brand ring-4 ring-brand-soft hover:bg-brand-soft",
  }[variant];
  return (
    <button
      type="button"
      {...props}
      className={`rounded-lg px-3.5 py-2 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-45 ${styles} ${className}`}
    />
  );
}

export function ErrorText({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="mt-2 text-sm text-bad">
      {children}
    </p>
  );
}

/** Status chip with a dot: state encoded in color and text. */
export function Pill({
  tone,
  children,
}: {
  tone: "ok" | "warn" | "bad" | "idle";
  children: ReactNode;
}) {
  const styles = {
    ok: "bg-ok-soft text-ok",
    warn: "bg-warn-soft text-warn",
    bad: "bg-bad-soft text-bad",
    idle: "bg-brand-soft text-muted",
  }[tone];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${styles}`}
    >
      <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
      {children}
    </span>
  );
}
