import { type ButtonHTMLAttributes, type ReactNode, useRef, useState } from "react";

// Fixed height: selects render 1px shorter than inputs with the same padding.
export const inputClass =
  "mt-1 block h-9.5 w-full rounded-lg border border-line bg-surface px-2.5 py-2 text-sm text-ink";

/**
 * A small "i" after an option's label; its help text shows on hover, keyboard focus or tap
 * (Escape hides it). The text is the button's description for screen readers.
 */
export function InfoTip({ id, text, label }: { id: string; text: string; label: string }) {
  const [open, setOpen] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [shift, setShift] = useState(0);
  const tip = useRef<HTMLSpanElement>(null);
  // Keeps the tooltip inside the viewport: it is centered on the icon, which can sit near an edge.
  const place = () => {
    const r = tip.current?.getBoundingClientRect();
    if (!r) return;
    const left = r.left - shift;
    const right = r.right - shift;
    const max = window.innerWidth - 8;
    setShift(left < 8 ? 8 - left : right > max ? max - right : 0);
  };
  const visible = dismissed
    ? "opacity-0"
    : open
      ? "opacity-100"
      : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100";
  return (
    <span
      className="group relative ml-1 inline-flex align-text-bottom"
      onMouseEnter={place}
      onMouseLeave={() => setDismissed(false)}
    >
      <button
        type="button"
        aria-label={label}
        aria-describedby={id}
        onFocus={place}
        onBlur={() => {
          setOpen(false);
          setDismissed(false);
        }}
        onClick={() => {
          place();
          setOpen(!open);
          setDismissed(false);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            setOpen(false);
            setDismissed(true);
          }
        }}
        className="inline-flex size-4 items-center justify-center rounded-full border border-current text-[10px] leading-none font-bold text-muted hover:text-brand"
      >
        i
      </button>
      <span
        ref={tip}
        id={id}
        role="tooltip"
        style={{ marginLeft: shift }}
        className={`pointer-events-none absolute bottom-[calc(100%+6px)] left-1/2 z-20 w-64 max-w-[calc(100vw-16px)] -translate-x-1/2 rounded-lg bg-ink px-2.5 py-2 text-xs font-normal text-page shadow-md transition-opacity motion-reduce:transition-none ${visible}`}
      >
        {text}
      </span>
    </span>
  );
}

/** Down arrow for buttons that open a section below them; turns up while it is open. */
export function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      className={`ml-1.5 inline size-3.5 transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m4 6 4 4 4-4" />
    </svg>
  );
}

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
  variant?: "primary" | "secondary" | "danger" | "next" | "warn";
}) {
  const styles = {
    primary: "border border-brand bg-brand text-on-brand hover:opacity-90",
    secondary: "border border-line bg-surface text-ink hover:border-brand",
    danger: "border border-line bg-surface text-bad hover:border-bad",
    // The step the user should take next (e.g. Preview before Start).
    next: "border border-brand bg-surface text-brand ring-4 ring-brand-soft hover:bg-brand-soft",
    // The action of a warning banner: matches its amber tone instead of the brand blue.
    warn: "border border-warn bg-surface text-ink hover:bg-warn-soft",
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
