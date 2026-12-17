# Self-hosting

MainQuest runs as a single container that serves both the API and the web app. All of its state lives
in one folder.

```yaml
services:
  app:
    image: ghcr.io/stclamp/mainquest:1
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

| Variable                               | Default    | Meaning                                                      |
| -------------------------------------- | ---------- | ------------------------------------------------------------ |
| `APP_SECRET`                           | required   | Signs sessions, at least 32 characters                       |
| `APP_URL`                              | required   | Full address of the server, with no path                     |
| `PORT`                                 | `3000`     | Port the server listens on inside the container              |
| `DATA_DIR`                             | `/data`    | Folder for the database, its backups and downloaded images   |
| `WEB_DIR`                              | `/app/web` | Folder with the built web app; unset, only the API is served |
| `IGDB_CLIENT_ID`, `IGDB_CLIENT_SECRET` |            | Game catalog keys, see [API keys](#api-keys)                 |
| `STEAM_API_KEY`                        |            | Steam key, see [API keys](#api-keys)                         |
| `PSN_NPSSO`                            |            | PlayStation token, see [API keys](#api-keys)                 |

`APP_URL` has to match what the browser shows. Changes from any other address are refused, and
sessions use secure cookies only when it starts with `https`. Changing `APP_SECRET` signs everyone
out.

Behind Cloudflare, turn off automatic Web Analytics for the site: its script is blocked by the page's
Content Security Policy and only leaves an error in the browser console.

## API keys

The setup wizard asks for the IGDB and Steam keys after the admin account. Both steps can be skipped,
and every key can be set later under Settings → Keys. Each key is checked with its service when you save it.

**IGDB** provides the game catalog and signs in through Twitch:

1. Sign in at [dev.twitch.tv](https://dev.twitch.tv/console/apps) with two-factor authentication on.
2. Register an application. Use `http://localhost` as the OAuth redirect URL and pick the
   "Confidential" client type.
3. Copy the Client ID, then create a new secret and copy the Client Secret.

**Steam** imports libraries. Get a key at
[steamcommunity.com/dev/apikey](https://steamcommunity.com/dev/apikey).

**PlayStation** has no public API, so the server reads profiles with the token of one PlayStation
account, set under Settings → Keys:

1. Sign in at [playstation.com](https://www.playstation.com) with a spare account rather than your
   own.
2. Open [ca.account.sony.com/api/v1/ssocookie](https://ca.account.sony.com/api/v1/ssocookie) and copy
   the `npsso` value.

People then connect by their PSN Online ID, and their profile has to show games and trophies to
everyone. The token lasts about two months; Settings shows when it expires, and imports from
PlayStation stop until a new one is set.

**Xbox** has no public API either, so the server reads profiles through one Microsoft account that an
admin signs in once under Settings → Keys:

1. Use a spare Microsoft account rather than your own. It needs an Xbox profile: if it has none, sign
   in to [xbox.com](https://www.xbox.com) with it once and create one.
2. Press Sign in, open [microsoft.com/link](https://www.microsoft.com/link) and enter the code shown.
   The server finishes the sign-in by itself.

People then connect by their gamertag, and their Xbox privacy settings have to show game history and
achievements to everyone. One connection covers Xbox consoles and Xbox games on PC. The sign-in has no
environment variable. If it stops working, Settings says so, and imports from Xbox wait until an
admin signs in again.

Instead of the wizard you can set `IGDB_CLIENT_ID` with `IGDB_CLIENT_SECRET`, `STEAM_API_KEY` and
`PSN_NPSSO`.
A key from the environment wins over a stored one and hides its wizard step, if it has one. Stored keys are
encrypted with `APP_SECRET`: if that changes, set them again.

## Inviting people

There is no open sign-up and the server sends no email. An admin creates an invitation under Settings →
People and passes the link on. A link is shown once, works once and lasts 7 days.

## Forgotten passwords

An admin creates a reset link for the person, valid for 24 hours. If the admin is the one locked out:

```sh
docker exec -u node <container> node dist/cli.mjs reset-password <email>
```

`-u node` matters: run as root, the command would take ownership of the database files.

## Updating

The tag `1` follows every 1.x release. To update, pull the image and recreate the container:

```sh
docker compose pull && docker compose up -d
```

`edge` follows `main` and may break between commits.

## Data folder

The container starts as root only to give the data folder to its `node` user (uid 1000), then runs as
that user. To skip this, create the folder yourself and start with `user: "1000:1000"`.

Pending database migrations run at startup, after a copy of the database is saved to `backups/` in
the data folder.

## Backups

A copy of the database can be made while the server runs, so nothing has to stop:

```sh
docker exec -u node <container> node dist/cli.mjs backup
```

The command prints the path of the copy, in `backups/` of the data folder. An admin can also make one
under Settings → Backups and download any copy there. The newest 7 copies made by hand or by the
command are kept; the copies made before migrations are left alone. To make copies on a schedule, run
the command from the host's cron.

The copy holds the database only. Covers and other pictures come back from their sources by
themselves.

To restore a copy:

1. Stop the container: `docker compose stop app`.
2. In the data folder, replace `mainquest.db` with the copy and delete `mainquest.db-wal` and
   `mainquest.db-shm` if they are there.
3. Start the container: `docker compose start app`.

## Moving to another server

Each person can download everything of theirs under Settings → Data, as a JSON file, and import it on
another MainQuest server into an empty collection. The file holds games by their IGDB ID, so the new
server needs IGDB keys before the import. Passwords, sessions and keys are never in it. The same
section also offers the data as CSV tables for a spreadsheet; those can't be imported.

## Health check

`GET /healthz` answers `200` once the server is up, and the image's `HEALTHCHECK` uses it.

## Running without Docker

Outside the container `DATA_DIR` has to point to a writable folder, otherwise `pnpm start` fails with
`EACCES` on `/data`, and `APP_SECRET` and `APP_URL` have to be set. `pnpm dev` sets all three for local
work, writes to `.data` and leaves the web app to Vite.
