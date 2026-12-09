# Contributing

Thanks for wanting to help. Bug reports, translations and pull requests are all welcome.

## Before you start

For anything larger than a small fix, open an issue first and describe what you want to change. It
saves you from writing code that goes in a different direction from the project.

Security problems go through a private report, not an issue: see [SECURITY.md](SECURITY.md).

## Running it locally

You need Node.js 24 or newer and pnpm (`corepack enable` sets up the version the project expects).

```sh
pnpm install
pnpm --filter @mainquest/api dev   # API on http://localhost:3000, data in apps/api/.data
pnpm --filter @mainquest/web dev   # web app on http://localhost:5173
```

Open http://localhost:5173 and create the first account. The game catalog needs IGDB keys: either
enter them in the setup, or start the API with `IGDB_CLIENT_ID` and `IGDB_CLIENT_SECRET` set. How to
get them is in [Self-hosting](docs/self-hosting.md#api-keys).

## Layout

| Folder               | Contents                                                      |
| -------------------- | ------------------------------------------------------------- |
| `apps/api`           | Server: Hono, oRPC, background jobs, imports from services    |
| `apps/web`           | Web app: React and Vite                                       |
| `apps/e2e`           | End-to-end tests with Playwright, run against the image       |
| `packages/contracts` | API contracts and validation shared by the server and the app |
| `packages/db`        | SQLite schema and migrations with Drizzle                     |
| `packages/domain`    | Rules that don't depend on the server or the browser          |
| `packages/ui`        | Shared interface components                                   |

## Checks

These run in CI on every pull request, so run them before you push:

```sh
pnpm lint
pnpm typecheck
pnpm test
```

`pnpm format` fixes formatting. End-to-end tests need the image built and running, as in
`.github/workflows/ci.yml`.

## Pull requests

- One change per pull request, on a branch from `main`.
- The pull request is squashed into one commit named after its title, and the title becomes a line
  in the release notes. Start it with `feat:`, `fix:` or `chore:` and describe the change as someone
  who uses the app would see it: `fix: keep the diary order after a sync`.
- Code, comments and commit messages in English. A comment explains why the code is the way it is,
  not what it does.
- New behaviour comes with tests.
- Changes to the interface: add a screenshot to the description, on a computer and on a phone.
- New interface text goes into every language in `apps/web/src/locales`. If you don't speak one of
  them, say so in the pull request and leave the English text there.

By contributing you agree that your work is published under the project's
[AGPL-3.0 license](LICENSE).
