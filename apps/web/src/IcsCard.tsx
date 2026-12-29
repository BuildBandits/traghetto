import { type FormEvent, useState } from "react";
import { api, ApiRequestError } from "./api";
import { strings } from "./strings";
import { Button, Card, ErrorText, inputClass } from "./ui";

function icsError(err: unknown): string {
  const { errors } = strings.ics;
  if (!(err instanceof ApiRequestError)) return errors.default;
  return Object.hasOwn(errors, err.category)
    ? errors[err.category as keyof typeof errors]
    : errors.default;
}

function LinkField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <label className="block text-sm">
      {strings.ics.link}
      <input
        required
        inputMode="url"
        autoComplete="off"
        spellCheck={false}
        maxLength={2048}
        placeholder="https://outlook.office365.com/…/calendar.ics"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={inputClass}
      />
    </label>
  );
}

/** Adds a published calendar link as a read-only source (ADR 0015). Open to every user. */
export function IcsCard({ onChange }: { onChange: () => void }) {
  const t = strings.ics;
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setFound(null);
    try {
      const { events } = await api<{ events: number }>("/connections/ics", {
        method: "POST",
        json: { name: name.trim(), url: url.trim() },
      });
      setFound(events);
      setName("");
      setUrl("");
      onChange();
    } catch (err) {
      setError(icsError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <h2 id="calendar-link" className="mb-2 text-lg font-semibold">
        {t.title}
      </h2>
      <p className="mb-3 text-sm">{t.intro}</p>
      <details className="mb-4 rounded-lg border border-line bg-page p-3 text-sm">
        <summary className="cursor-pointer font-medium">{t.outlookTitle}</summary>
        <ol className="mt-2 list-decimal space-y-1 pl-5">
          {t.outlookSteps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        {t.outlookNotes.map((note) => (
          <p key={note} className="mt-2 text-muted">
            {note}
          </p>
        ))}
      </details>
      <form onSubmit={add} className="space-y-3">
        <label className="block text-sm">
          {t.name}
          <input
            required
            maxLength={100}
            value={name}
            onChange={(e) => setName(e.target.value)}
            className={inputClass}
          />
        </label>
        <LinkField value={url} onChange={setUrl} />
        {error && <ErrorText>{error}</ErrorText>}
        {found !== null && (
          <p role="status" className="text-sm text-ok">
            {t.found(found)}
          </p>
        )}
        <Button type="submit" disabled={busy}>
          {busy ? t.checking : t.add}
        </Button>
      </form>
      <ul className="mt-4 list-disc space-y-1 pl-5 text-xs text-muted">
        {t.notes.map((note) => (
          <li key={note}>{note}</li>
        ))}
      </ul>
    </Card>
  );
}

/** Gives a stored calendar its new link, after it was published again. */
export function ReplaceLink({
  connectionId,
  onDone,
  onCancel,
}: {
  connectionId: string;
  onDone: (events: number) => void;
  onCancel: () => void;
}) {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const replace = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { events } = await api<{ events: number }>(`/connections/${connectionId}/ics`, {
        method: "PUT",
        json: { url: url.trim() },
      });
      onDone(events);
    } catch (err) {
      setError(icsError(err));
      setBusy(false);
    }
  };

  return (
    <form onSubmit={replace} className="mt-3 space-y-3">
      <LinkField value={url} onChange={setUrl} />
      {error && <ErrorText>{error}</ErrorText>}
      <div className="flex gap-2">
        <Button type="submit" disabled={busy}>
          {busy ? strings.ics.checking : strings.ics.replaceSave}
        </Button>
        <Button variant="secondary" onClick={onCancel}>
          {strings.setup.cancel}
        </Button>
      </div>
    </form>
  );
}
