import {
  type ButtonHTMLAttributes,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { strings } from "./strings";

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

/** The product name in the icon's blue. A brand name, so it is not translated. */
export function Wordmark() {
  return <span className="text-logo-blue">Traghetto</span>;
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-xl border border-line bg-surface p-4 sm:p-5 ${className}`}>
      {children}
    </section>
  );
}

/** Card title with a status badge in the top-right corner. */
export function CardHead({ title, pill }: { title: string; pill?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <h2 className="text-lg font-semibold">{title}</h2>
      {pill}
    </div>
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

export function Stat({
  label,
  value,
  detail,
}: {
  label: string;
  value: number | string;
  detail: string;
}) {
  return (
    <Card>
      <p className="text-xs tracking-wide text-muted uppercase">{label}</p>
      <p className="font-display text-3xl font-semibold">{value}</p>
      <p className="text-sm text-muted">{detail}</p>
    </Card>
  );
}

const PAGE_SIZES = [25, 50, 100];

/** Data-table paging: rows per page, "1–25 of 900", and first/near/last page buttons. */
export function Pager({
  page,
  size,
  total,
  onPage,
  onSize,
}: {
  page: number;
  size: number;
  total: number;
  onPage: (page: number) => void;
  onSize: (size: number) => void;
}) {
  const t = strings.pager;
  const pages = Math.max(1, Math.ceil(total / size));
  // 1 … 4 5 6 … 36: first, last and the neighbours of the current page.
  const shown = [...new Set([1, page - 1, page, page + 1, pages])]
    .filter((p) => p >= 1 && p <= pages)
    .sort((a, b) => a - b);
  const btn =
    "min-w-9 h-9 rounded-lg border px-2 text-sm tabular-nums disabled:opacity-40 disabled:cursor-default";
  const idle = `${btn} border-line bg-surface hover:enabled:border-brand`;
  return (
    <nav
      aria-label={t.label}
      className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted"
    >
      <div className="flex items-center gap-3">
        <label className="flex items-center gap-2">
          {t.perPage}
          <select
            value={size}
            onChange={(e) => onSize(Number(e.target.value))}
            className="h-9 rounded-lg border border-line bg-surface px-2 text-ink"
          >
            {PAGE_SIZES.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <span className="tabular-nums">
          {t.range((page - 1) * size + (total ? 1 : 0), Math.min(page * size, total), total)}
        </span>
      </div>
      <ul className="flex flex-wrap items-center gap-1 text-ink">
        <li>
          <button
            type="button"
            className={idle}
            disabled={page <= 1}
            onClick={() => onPage(page - 1)}
            aria-label={t.previous}
          >
            ‹
          </button>
        </li>
        {shown.map((p, i) => (
          <li key={p} className="flex items-center gap-1">
            {i > 0 && p - shown[i - 1]! > 1 && (
              <span aria-hidden="true" className="px-1 text-muted">
                …
              </span>
            )}
            <button
              type="button"
              className={
                p === page ? `${btn} border-brand bg-brand font-semibold text-on-brand` : idle
              }
              aria-current={p === page ? "page" : undefined}
              aria-label={t.page(p)}
              onClick={() => onPage(p)}
            >
              {p}
            </button>
          </li>
        ))}
        <li>
          <button
            type="button"
            className={idle}
            disabled={page >= pages}
            onClick={() => onPage(page + 1)}
            aria-label={t.next}
          >
            ›
          </button>
        </li>
      </ul>
    </nav>
  );
}

/**
 * A modal window: full screen on a phone, centered on larger screens. Escape and the button close
 * it; a click outside does not, so a form is not lost by accident. The content stays mounted, so
 * what was typed is still there when it opens again.
 */
export function Dialog({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const d = ref.current;
    if (open && !d?.open) d?.showModal();
    if (!open && d?.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      onClose={onClose}
      className="m-0 h-dvh max-h-none w-screen max-w-none flex-col bg-surface text-ink backdrop:bg-black/50 open:flex sm:m-auto sm:h-fit sm:max-h-[88dvh] sm:w-full sm:max-w-2xl sm:rounded-xl sm:border sm:border-line"
    >
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
        <h2 id={id} className="text-lg font-semibold">
          {title}
        </h2>
        <Button variant="secondary" onClick={() => ref.current?.close()}>
          {strings.close}
        </Button>
      </div>
      <div className="overflow-y-auto overscroll-contain p-4 sm:p-5">{children}</div>
    </dialog>
  );
}
