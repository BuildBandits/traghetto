import { strings } from "./strings";
import { Wordmark } from "./ui";

/** Unknown address. Public: it says nothing about the installation, so it needs no sign-in. */
export function NotFound() {
  const n = strings.notFound;
  return (
    <main className="mx-auto grid min-h-screen max-w-5xl content-center items-center gap-10 px-4 py-12 md:grid-cols-2">
      <div>
        <a href="/" className="flex items-center gap-2.5 font-display text-lg font-semibold">
          <img src="/icon-192.png" alt="" width={32} height={32} />
          <Wordmark />
        </a>
        <h1 className="mt-6 text-3xl font-semibold md:text-4xl">{n.title}</h1>
        <p className="mt-3 text-muted">{n.text}</p>
        <p className="mt-6 flex flex-wrap gap-x-4 gap-y-1 text-sm">
          <a className="text-brand underline" href="/">
            {n.home}
          </a>
          <a
            className="text-brand underline"
            href={strings.help.url}
            target="_blank"
            rel="noreferrer noopener"
          >
            {strings.help.label}
          </a>
        </p>
      </div>
      <img
        src="/404.svg"
        alt={n.imageAlt}
        width={1180}
        height={1084}
        className="mx-auto h-auto w-full max-w-80 md:max-w-md"
      />
    </main>
  );
}
