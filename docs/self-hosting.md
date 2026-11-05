# Self-hosting

MainQuest runs as a single container that serves both the API and the web app. All of its state lives
in one folder.

```yaml
services:
  app:
    image: ghcr.io/stclamp/mainquest:edge
    ports: ["3000:3000"]
    volumes: ["./data:/data"]
    restart: unless-stopped
```

Then run `docker compose up -d` and open `http://localhost:3000`.

The image is built for `linux/amd64` and `linux/arm64`. Tags:

| Tag                 | Contents                    |
| ------------------- | --------------------------- |
| `1`, `1.2`, `1.2.3` | A release                   |
| `edge`              | The latest commit on `main` |

## Settings

| Variable   | Default    | Meaning                                                      |
| ---------- | ---------- | ------------------------------------------------------------ |
| `PORT`     | `3000`     | Port the server listens on inside the container              |
| `DATA_DIR` | `/data`    | Folder for the database and its backups                      |
| `WEB_DIR`  | `/app/web` | Folder with the built web app; unset, only the API is served |

## Data folder

The container starts as root only to give the data folder to its `node` user (uid 1000), then runs as
that user. To skip this, create the folder yourself and start with `user: "1000:1000"`.

Pending database migrations run at startup, after a copy of the database is saved to `backups/` in
the data folder.

## Health check

`GET /healthz` answers `200` once the server is up, and the image's `HEALTHCHECK` uses it.

## Running without Docker

Outside the container `DATA_DIR` has to point to a writable folder, otherwise `pnpm start` fails with
`EACCES` on `/data`. `pnpm dev` writes to `.data` instead and leaves the web app to Vite.
