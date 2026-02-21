# Komga ↔ AniList Sync

Automatically syncs your reading progress from your self-hosted [Komga](https://komga.org) server to your [AniList](https://anilist.co) account.

When you mark a manga as read in Komga, the chapter progress is updated on AniList without any manual intervention.

---

## How it works

1. On a configurable schedule, it queries the Komga API for recently read books.
2. For each book, it fetches the parent series and looks for an AniList link in the series metadata.
3. It extracts the manga ID from that URL and checks the user's current progress on AniList.
4. If the chapter read is ahead of the recorded progress, AniList is updated automatically.
5. The last processed book is saved to disk so already-synced books are not reprocessed.

> Progress never goes backwards: if AniList already has a higher chapter count, it won't be overwritten.

---

## Requirements

- **Komga** — a self-hosted instance accessible over the network with username and password authentication
- **AniList** — an active account and an OAuth application created at [anilist.co/settings/developer](https://anilist.co/settings/developer)
- **Docker and Docker Compose** — to run the application in a container
- **Node.js 18+** — only if you want to run it locally without Docker

---

## Configuring series in Komga

For the sync to work, each Komga series must have its AniList URL set in the metadata:

1. Open Komga and navigate to the series you want to sync.
2. Edit the metadata → **Links** section.
3. Add a link with:
   - **Label:** `anilist`
   - **URL:** `https://anilist.co/manga/12345` (the actual manga ID on AniList)

---

## Setup

### 1. Clone the repository

```bash
git clone <repository-url>
cd komga-anilist-sync
```

### 2. Create the `.env` file

Copy the example file and fill in your values:

```bash
cp .env.example .env
```

Edit `.env`:

```env
# Komga
KOMGA_BASE_URL=https://your-komga.example.com
KOMGA_USERNAME=your_username
KOMGA_PASSWORD=your_password

# AniList OAuth2 — get these values at https://anilist.co/settings/developer
ANILIST_CLIENT_ID=your_client_id
ANILIST_CLIENT_SECRET=your_client_secret
ANILIST_REDIRECT_URI=http://localhost:9877/auth/callback
```

### 3. Create an OAuth application on AniList

1. Go to [anilist.co/settings/developer](https://anilist.co/settings/developer).
2. Create a new application.
3. Set the **Redirect URI** to `http://localhost:9877/auth/callback`.
4. Copy the **Client ID** and **Client Secret** into your `.env` file.

### 4. Authenticate with AniList

```bash
# With Docker
docker compose run --rm -p 9877:9877 komga-anilist-sync node src/setup-auth.js

# Without Docker (local Node.js)
npm run setup-auth
```

Open `http://localhost:9877` in your browser, authorize the application on AniList, and wait for the confirmation. The token is saved automatically to `data/anilist-token.json`.

---

## Running

### With Docker (recommended)

```bash
# Start in the background
docker compose up -d

# Follow logs
docker compose logs -f

# Stop
docker compose down
```

### Without Docker

```bash
npm install

# Automatic mode (cron schedule)
npm start

# One-off manual sync
npm run sync-now

# Development mode (auto-reload on file changes)
npm run dev
```

---

## Environment variables

### Required

| Variable | Description |
|---|---|
| `KOMGA_BASE_URL` | Base URL of your Komga server |
| `KOMGA_USERNAME` | Komga username |
| `KOMGA_PASSWORD` | Komga password |
| `ANILIST_CLIENT_ID` | Client ID of your AniList OAuth application |
| `ANILIST_CLIENT_SECRET` | Client Secret of your AniList OAuth application |
| `ANILIST_REDIRECT_URI` | OAuth redirect URI (must match what is set in AniList) |

### Optional

| Variable | Default | Description |
|---|---|---|
| `CRON_SCHEDULE` | `0 * * * *` | Sync frequency in cron format |
| `BOOKS_LIMIT` | `50` | Maximum number of books to process per run |
| `RATE_LIMIT_DELAY` | `1000` | Milliseconds to wait between AniList API requests |
| `LOG_LEVEL` | `info` | Log verbosity: `debug`, `info`, `warn`, `error` |
| `AUTH_PORT` | `9877` | Port for the OAuth setup server |

### `CRON_SCHEDULE` examples

```
0 * * * *      → every hour (default)
*/30 * * * *   → every 30 minutes
0 */2 * * *    → every 2 hours
0 9,21 * * *   → at 9:00 and 21:00
0 2 * * *      → once a day at 2:00 AM
```

---

## Project structure

```
komga-anilist-sync/
├── src/
│   ├── cron-sync.js              # Main entry point — starts the cron scheduler
│   ├── manual-sync.js            # One-off manual sync
│   ├── setup-auth.js             # OAuth server for the initial authentication flow
│   ├── utils/
│   │   └── logger.js             # Logging utility
│   └── services/
│       ├── komga-cron-sync.js    # Core sync logic against the Komga API
│       ├── anilist-client.js     # AniList GraphQL API client
│       └── token-manager.js      # AniList OAuth token lifecycle management
├── data/                         # Runtime data — generated, not tracked in git
│   ├── anilist-token.json        # OAuth token (file permissions: 600)
│   └── last-processed-book.json  # Last sync state
├── .env                          # Environment variables — never commit this
├── .env.example                  # Configuration template
├── docker-compose.yml
└── Dockerfile
```

---

## Troubleshooting

**A series is not syncing**
- Make sure the series has a link with label `anilist` and a valid URL (`https://anilist.co/manga/ID`).
- Verify the book is marked as **fully read** in Komga, not just in progress.

**AniList authentication error**
- The token may have expired. Re-run `npm run setup-auth`.

**Cannot connect to Komga**
- Verify that `KOMGA_BASE_URL` is reachable from where the application is running.
- Double-check the username and password.

**Progress is not advancing on AniList**
- If AniList already shows a higher chapter count, the app will not overwrite it. Check the current progress on AniList directly.
- Enable debug logging (`LOG_LEVEL=debug`) to inspect what is being processed.

---

## Security

- Never commit your `.env` file or the `data/` directory — both are listed in `.gitignore`.
- `data/anilist-token.json` is written with `600` permissions (owner read/write only).
- All credentials must live exclusively in `.env` and never be hardcoded in `docker-compose.yml` or any source file.

---

## License

MIT
