# Product site screenshots

Captures the six tour pages (Overview, Profiles, Activity, Conflicts, Accounts, Settings) in
English and Italian, light and dark, from a throwaway instance filled with fake data
(`seed.sql`: Alice, Bob, `contoso.com`, `fabrikam.com`). Nothing real is read or sent.

```sh
pnpm build
pnpm screenshots
```

The run starts its own `wrangler dev` on port 8790 with state in `.wrangler/screenshots`
(deleted on every run), signs in, seeds D1, and writes 24 PNGs (1280x800) to
`scripts/screenshots/out/<lang>/<page>-<theme>.png`. A page showing an error alert fails the run.
Copy the PNGs into the site repository's `public/assets/`, in a new `tour-vN/` folder.
