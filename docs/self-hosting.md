# Self-hosting

MainQuest runs as a single container that serves both the API and the web app. All of its state lives
in one folder.

```yaml
services:
  app:
    image: ghcr.io/stclamp/mainquest:edge
    ports: ["3000:3000"]
    volumes: ["./data:/data"]
    environment:
      APP_SECRET: change-me
      APP_URL: http://localhost:3000
    restart: unless-stopped
```

Replace `change-me` with the output of `openssl rand -hex 32`: the server refuses to start with
anything shorter than 32 characters. Set `APP_URL` to the address people will open.

Then run `docker compose up -d` and open that address right away: whoever opens a new server first
creates the admin account.

The image is built for `linux/amd64` and `linux/arm64`. Tags:

| Tag                 | Contents                    |
| ------------------- | --------------------------- |
| `1`, `1.2`, `1.2.3` | A release                   |
| `edge`              | The latest commit on `main` |

## Settings

| Variable     | Default    | Meaning                                                      |
| ------------ | ---------- | ------------------------------------------------------------ |
| `APP_SECRET` | required   | Signs sessions, at least 32 characters                       |
| `APP_URL`    | required   | Full address of the server, with no path                     |
| `PORT`       | `3000`     | Port the server listens on inside the container              |
| `DATA_DIR`   | `/data`    | Folder for the database and its backups                      |
| `WEB_DIR`    | `/app/web` | Folder with the built web app; unset, only the API is served |

`APP_URL` has to match what the browser shows. Changes from any other address are refused, and
sessions use secure cookies only when it starts with `https`. Changing `APP_SECRET` signs everyone
out.

## Data folder

The container starts as root only to give the data folder to its `node` user (uid 1000), then runs as
that user. To skip this, create the folder yourself and start with `user: "1000:1000"`.

Pending database migrations run at startup, after a copy of the database is saved to `backups/` in
the data folder.

## Health check

`GET /healthz` answers `200` once the server is up, and the image's `HEALTHCHECK` uses it.

## Running without Docker

Outside the container `DATA_DIR` has to point to a writable folder, otherwise `pnpm start` fails with
`EACCES` on `/data`, and `APP_SECRET` and `APP_URL` have to be set. `pnpm dev` sets all three for local
work, writes to `.data` and leaves the web app to Vite.
