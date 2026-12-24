# Guallera

Local-first Electron shell for the Guallera agent IDE.

## Run

```sh
npm install
npm run dev
```

## Verify

```sh
npm run typecheck
npm run build
```

`better-sqlite3` is rebuilt for Electron by the `postinstall` script. The database is stored at `~/.config/guallera/guallera.db`.
