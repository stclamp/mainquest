# MainQuest

A self-hosted tracker for the games you play, finish and want to play. Free and open source.

![The library: a grid of covers under the game you are playing now](docs/images/library.webp)

MainQuest keeps your whole library on your own server: statuses, ratings, playthroughs and hours,
with a year in review at the end. Hours come in from Steam, PlayStation, Xbox and Epic
Games by themselves, so the tracker stays useful without logging every session by hand. One server
serves a person, a family or a group of friends, each with their own collection.

## Features

- **Library.** Find any game in the IGDB catalog, then mark it as playing, completed, want or
  dropped and rate it, right from the cover.
- **Imports.** Connect a Steam, PlayStation or Xbox profile, or sign in to Epic Games: games, hours
  and achievements or trophies arrive, and the server checks for new ones every night.
- **Playthroughs and diary.** Each run of a game with its dates and platform, and day notes for games
  that no service tracks.
- **Statistics.** Hours by month, genre and platform, for all time and for each year, with the
  games that took the most time.
- **Your data.** Export everything as JSON to move to another server, or as CSV tables. Database
  backups from the settings or the command line.
- **Everywhere.** Works on a phone and installs to the home screen. The interface is in English and
  Russian.

<table>
  <tr>
    <td><img src="docs/images/game.webp" alt="A game page with its artwork, status and rating" /></td>
    <td><img src="docs/images/stats.webp" alt="The year in review with hours by month" /></td>
  </tr>
  <tr>
    <td><img src="docs/images/diary.webp" alt="The diary: played days as bars, games under each day" /></td>
    <td align="center"><img src="docs/images/mobile.webp" alt="The library on a phone" width="300" /></td>
  </tr>
</table>

## Getting started

MainQuest is one container that keeps all of its state in one folder:

```yaml
services:
  app:
    image: ghcr.io/stclamp/mainquest:1
    ports: ["3000:3000"]
    volumes: ["./data:/data"]
    environment:
      APP_SECRET: change-me # the output of `openssl rand -hex 32`
      APP_URL: http://localhost:3000
    restart: unless-stopped
```

Run `docker compose up -d` and open the address: whoever opens a new server first creates the admin
account. The setup then asks for IGDB keys, which the game catalog needs, and an optional Steam key.

Everything else, from PlayStation, Xbox and Epic Games sign-in to backups and updates, is in
[Self-hosting](docs/self-hosting.md).

## Development

You need Node.js 24 or newer and pnpm. See [Contributing](CONTRIBUTING.md).

## License

[AGPL-3.0](LICENSE). Game data and artwork come from [IGDB](https://www.igdb.com). Third-party
notices are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
