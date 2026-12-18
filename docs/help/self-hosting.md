---
title: Self-hosting CourseForge
summary: Install with one command, HTTPS, configuration, first-run setup, upgrades, backups and what runs where.
section: Self-hosting
order: 60
---

CourseForge is self-hosted: your courses, uploads and learner-facing exports stay on your servers. One command installs it with Docker.

## What you need

- A Linux machine or virtual machine with **4 GB of memory** (8 GB is comfortable for a team), 2 or more CPU cores and 20 GB of disk.
- **Docker** with the Compose plugin. If it isn't installed: [docs.docker.com/engine/install](https://docs.docker.com/engine/install/).
- For HTTPS on the internet: a domain name pointing at the machine, with ports 80 and 443 open to it.

## Install

On a server with a domain (HTTPS is set up automatically):

```bash
curl -fsSL https://raw.githubusercontent.com/32bitcolor/courseforge/main/deploy/selfhost/install.sh | sudo bash -s -- --domain courses.example.com
```

On a private network, or to try it out (plain HTTP at the machine's address):

```bash
curl -fsSL https://raw.githubusercontent.com/32bitcolor/courseforge/main/deploy/selfhost/install.sh | sudo bash
```

The installer checks the requirements, generates the secrets, downloads and starts CourseForge, and prints a one-time setup link. Everything it needs lives in `/opt/courseforge`.

| Option | What it does |
|---|---|
| `--domain NAME` | Serve `https://NAME` with a free, automatically renewed certificate (Let's Encrypt). |
| `--url URL` | Serve at this address instead, such as `http://192.168.1.20` or `http://courses.lan:8080`. |
| `--port N` | The local HTTP port when not using `--domain` (default 80). |
| `--dir PATH` | Where to keep the settings (default `/opt/courseforge`). |
| `--version TAG` | A specific release instead of the latest. |
| `--source PATH` | Build from a CourseForge checkout instead of downloading images. |

**Behind your own HTTPS proxy** (a load balancer, nginx, Traefik or a Cloudflare Tunnel): pass the public address and a free local port, then point the proxy at that port. For example `--url https://courses.example.com --port 8080`. The proxy must pass websockets through for `/collab`. CourseForge takes visitors' addresses from the proxy's `X-Forwarded-For`; a proxy on a private network (a cloud load balancer, a tunnel, nginx on the same machine) is trusted by default, and one with a public address needs listing in `TRUSTED_PROXIES`.

## First run

Open the setup link the installer printed (`https://your-host/setup?token=…`) and create the owner account. Setup closes once an owner exists. Then invite people under **Admin → Members**, and connect AI assistants under **AI connections**.

Lost the link? It's `PUBLIC_URL` plus `/setup?token=` and the `SETUP_TOKEN` from `/opt/courseforge/.env`.

## Upgrades

Run the install command again. It keeps your settings and data, downloads the new version, applies database migrations and restarts. Check **Admin → Overview** afterwards. `/api/health` reports the running version.

## Backups

Back up the database and the two upload volumes, ideally every night:

```bash
cd /opt/courseforge
# The database: courses, members, comments, settings, audit log
docker compose exec -T db pg_dump -U courseforge courseforge | gzip > courseforge-db-$(date +%F).sql.gz
# Uploads: images, videos, documents, fonts
docker run --rm -v courseforge_assets:/data -v "$PWD":/backup alpine tar czf /backup/courseforge-assets-$(date +%F).tgz -C /data .
# Source content: the reference files attached to courses (kept apart from the public uploads)
docker run --rm -v courseforge_sources:/data -v "$PWD":/backup alpine tar czf /backup/courseforge-sources-$(date +%F).tgz -C /data .
```

Keep a copy of `/opt/courseforge/.env` too: it holds the secrets that sessions, review links and live packages depend on.

To restore on a fresh install: install, stop the studio (`docker compose stop studio collab`), load the database (`gunzip -c courseforge-db-….sql.gz | docker compose exec -T db psql -U courseforge courseforge`), unpack the uploads into the `courseforge_assets` and `courseforge_sources` volumes, put back your `.env` values, and run `docker compose up -d`.

Individual courses can also be exported as course files (**Export → Course file**).

## Configuration

Settings live in `/opt/courseforge/.env`. Run `docker compose up -d` in that folder after changing them.

| Setting | Meaning |
|---|---|
| `PUBLIC_URL` | The address people use, such as `https://courses.example.com`. Used for links, OAuth for AI assistants, signed export links and live packages. |
| `COLLAB_PUBLIC_URL` | The real-time editing address: `wss://` (or `ws://`) + your host + `/collab`. |
| `CF_SITE` | Your domain for automatic HTTPS, or `:80` for plain HTTP. |
| `CF_HTTP_PORT`, `CF_HTTPS_PORT` | The ports CourseForge listens on (80 and 443). |
| `CF_VERSION` | The release to run (`latest` or a version). |
| `SETUP_TOKEN` | Protects the first-run setup page. |
| `TTS_BASE_URL`, `TTS_API_KEY`, `TTS_MODEL`, `TTS_VOICES` | Optional. AI voices for [block narration](/help/narration): the address of any OpenAI-compatible text-to-speech API (such as `https://api.openai.com/v1`, or a self-hosted Kokoro, Piper or LocalAI server), its key if it needs one, the model (default `tts-1`) and the voices to offer, comma-separated. Leave `TTS_BASE_URL` empty to turn AI voices off. |
| `SMTP_URL`, `MAIL_FROM` | Optional. Email notifications: your mail provider's SMTP address with its sign-in, like `smtps://user:password@smtp.example.com:465` (`smtp://…:587` for STARTTLS), and the sender, like `CourseForge <courseforge@example.com>`. With [Resend](https://resend.com): `smtps://resend:<API key>@smtp.resend.com:465`, sending from a domain verified in Resend. Owners turn email on or off in **Admin → Settings → Notifications**. |
| `TRUSTED_PROXIES` | Optional. The proxies in front of CourseForge (load balancers, tunnels) whose `X-Forwarded-For` entries are skipped when the studio works out a visitor's address for sign-in limits, sessions and the audit log: comma-separated addresses or ranges such as `203.0.113.0/24`, or `private` (the default) for private networks. The address a visitor writes into the header themselves is never used. |
| `TRUST_CF_CONNECTING_IP` | Optional. Set to `1` only when nothing but Cloudflare can reach the server, to take the visitor's address from Cloudflare's `CF-Connecting-IP` header. |
| `CHROMIUM_SANDBOX` | Optional. The renderer's browser sandbox: `auto` (the default) uses it where the container allows and logs `Chromium sandbox off` when it can't, `on` refuses to run without it, `off` never tries. |
| `POSTGRES_PASSWORD`, `SESSION_SECRET`, `COLLAB_SECRET`, `INTERNAL_SECRET` | Generated secrets. Don't change them on a running installation: changing `SESSION_SECRET` signs everyone out and breaks existing review links and live packages. |

Organisation-wide policies (such as AI assistant access and review-link rules) are set in the studio under **Admin → Settings**.

## What runs

| Service | Role |
|---|---|
| `edge` | Caddy on ports 80 and 443: HTTPS, and routing `/collab` (websocket) to collaboration, `/demo/` to the player and everything else to the studio |
| `studio` | The web app and the MCP endpoint (Next.js) |
| `collab` | Real-time co-editing (Yjs) |
| `db` | PostgreSQL 17 |
| `migrate` | Applies database migrations on each start, then exits |
| `renderer` | Headless browser for PDFs, lesson previews and brand imports |
| `player` | The course player |

Live packages and the inline previews in AI assistants load courses from your server, so learners' browsers (and the AI app) must be able to reach `PUBLIC_URL`.

## Security notes

- Every browser session is server-side: owners can sign people out, and suspended members are locked out immediately.
- Review links are random, can have passwords and expiry, and can be turned off organisation-wide.
- Uploaded documents are always served as downloads; embeds and code blocks run in sandboxed frames.
- AI assistants authenticate with OAuth or personal tokens, act with their member's role, and can be turned off.
- Keep `.env` private (the installer creates it readable only by its owner). Never commit it anywhere.
