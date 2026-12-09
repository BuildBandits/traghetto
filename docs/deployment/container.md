# Running CalendarBridge in a container (experimental)

Cloudflare Workers is the default and recommended target ([self-hosting.md](self-hosting.md)).
If you want to run CalendarBridge on your own server, NAS or home lab instead, you can run the
same Worker in a container with `workerd`, the open-source Workers runtime. The design is in
[ADR 0013](../adr/0013-container-self-hosting.md).

**Status: experimental.** It relies on `workerd` features marked experimental (D1, Queues, Cron
Triggers, static assets). Validated on 2026-12-09 with a full sync against real Microsoft 365 and Google accounts.

## What you need

- Docker with Compose, on Linux (x86-64 or arm64).
- A domain name and a reverse proxy with HTTPS. HTTPS is required: passkeys, the session cookie
  and the OAuth redirect URIs do not work over plain HTTP.

## 1. Configure

In the `container/` folder of a clone, create `.env` (it is gitignored):

```sh
ENCRYPTION_KEY=<at least 32 random characters, e.g. openssl rand -base64 32>
ADMIN_PASSWORD=<at least 12 characters>
PUBLIC_URL=https://calendar.example.com
```

The other optional values are the same as on Cloudflare; see `.dev.vars.example` and
[self-hosting.md](self-hosting.md). Keep `ENCRYPTION_KEY` safe: without it the stored account
connections cannot be decrypted.

## 2. Start

```sh
cd container
docker compose up -d --build
docker compose logs -f
```

On the first start the database is created and all migrations are applied
(`migration_applied` lines in the log). Every start applies the migrations a new version brings.

## 3. Reverse proxy

The container listens on `127.0.0.1:8787`. The proxy must set `CF-Connecting-IP` to the client
address, replacing any value the client sent: CalendarBridge reads the client IP from it for
sign-in rate limiting. Never expose port 8787 directly. Example with Caddy:

```caddyfile
calendar.example.com {
	reverse_proxy 127.0.0.1:8787 {
		header_up CF-Connecting-IP {remote_host}
	}
}
```

Cloudflare Tunnel works too: point a public hostname at `http://<docker-host>:8787` (publish
the port on the host's LAN address instead of `127.0.0.1`). Cloudflare sets `CF-Connecting-IP`
itself; allow only the tunnel host to reach the port (firewall).

Then open `https://calendar.example.com`, sign in with `ADMIN_PASSWORD` and continue with the
setup wizard as in [self-hosting.md](self-hosting.md), section 2. The redirect URIs shown by the
wizard use `PUBLIC_URL`.

## Update

```sh
git pull
cd container
docker compose up -d --build
```

## Backup and restore

All state (database, queue, schedule) is in the `calendarbridge-data` volume. Stop the
container, copy the volume, start it again:

```sh
docker compose stop
docker run --rm -v container_calendarbridge-data:/data -v "$PWD":/backup busybox \
  tar czf /backup/calendarbridge-data.tgz -C /data .
docker compose start
```

The volume name depends on the Compose project name (`docker volume ls`). Restore with the same
`ENCRYPTION_KEY`.

## Differences from Cloudflare

- The sessions list shows no location (country, city): that comes from Cloudflare.
- Cloudflare Free plan limits do not apply; the per-run budget stays, to protect the provider
  APIs.
- One instance only.
