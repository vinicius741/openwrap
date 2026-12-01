# OpenWrap — agent instructions

OpenWrap is a desktop OpenVPN client built with Tauri 2: a React frontend (`ui/`) and a Rust backend (`src-tauri/` and `crates/`). macOS is the primary platform; Windows support is experimental. This file is the single source of agent instructions; `CLAUDE.md` only imports it.

## Hobby constraint (intentional — not a bug)

OpenWrap is a **personal hobby project**. The maintainer **will not pay** the Apple Developer Program fee just to ship a Network Extension / Packet Tunnel. Do not "fix" or reverse these in reviews:

| Decision | Why |
|----------|-----|
| **Default macOS backend = setuid helper** (`HelperOpenVpnBackend` + OpenVPN community client) | Works without paid NE entitlements or a Developer ID signature |
| **Packet Tunnel is opt-in only** (`OPENWRAP_VPN_BACKEND=packet-tunnel`) | System extensions require paid Apple entitlements; there is no free workaround on modern macOS |
| **Unsigned / ad-hoc `tauri build` is a supported product path** | Hobby install: build → install helper with sudo → connect |
| **Missing `com.apple.developer.system-extension.install` on default builds** | Expected when not using a paid, provisioned Packet Tunnel build |

Keep the helper path solid. Do **not** make Packet Tunnel the default, require paid signing for normal connect, or treat "helper instead of NE" as incomplete work. Code: `src-tauri/src/app_state/backend_factory.rs` (module docs). Docs: `docs/helper-setup.md`, `docs/packet-tunnel-setup.md`.

**Windows (experimental):** no helper. The app runs elevated (`requireAdministrator` manifest in `src-tauri/windows/`) and uses `DirectOpenVpnBackend` with `openvpn.exe`. All Windows code sits behind `cfg(windows)`; macOS behavior must not change. See `docs/windows-setup.md`.

## Commands

```bash
npm install
cargo install tauri-cli --version "^2.0.0" --locked

npm run dev                 # React dev server only (no Tauri)
npm run tauri:dev           # full Tauri app
npm run build               # build the React frontend (ui workspace)

npm test                    # config regression tests (node --test test/*.mjs)
npm run cargo:test          # cargo test -p openwrap-core
npm run check               # UI build + core tests: run before reporting a change done
cargo check -p openwrap-app -p openwrap-helper -p openwrap-core
```

Default macOS backend setup:

```bash
cargo build -p openwrap-helper --release
sudo ./scripts/install-helper.sh
npm run tauri:dev            # or a normal unsigned tauri build
```

Optional Packet Tunnel (paid entitlements): `./scripts/build-network-extension.sh`, then `npm run tauri:build:signed`.

Releases: `scripts/release.sh <version> "notes"` bumps, tags and pushes; `.github/workflows/release.yml` builds, signs for the updater and publishes. See `docs/releases.md`. Only release when the user asks.

## Architecture

```
OpenWrap
├── ui/                    # React + Zustand + TypeScript; knows only the IPC contracts
├── src-tauri/             # Tauri commands, events, tray, AppState
│   └── native/macos/      # Host bridge and Packet Tunnel provider
└── crates/
    ├── openwrap-core/     # Business logic, traits, connection manager
    └── openwrap-helper/   # Default privileged OpenVPN launcher (hobby path)
```

- **`ui/`** only knows the IPC contracts in `ui/src/types/ipc.ts`. It calls commands through `invokeCommand()` (`ui/src/lib/tauri.ts`, wrapped per feature in `ui/src/features/*/api.ts`) and listens to events with `useConnectionEvents()`. State is a Zustand store in `ui/src/store/` split into `slices/`, `actions/` and `reducers/`.
- **`src-tauri/`** is a thin shell: commands in `commands/` (registered in `src-tauri/src/lib.rs`), events in `events.rs` (`connection://state-changed`, `log-line`, `credentials-requested`, `dns-observed`), tray in `tray/`, and `AppState` holding the `ConnectionManager` and repositories. It intercepts the `ExitRequested`/`Exit` run-loop events to call `AppState::shutdown()` for DNS reconciliation and runtime cleanup.
- **`crates/openwrap-core/`** holds all business logic: `connection/` (manager split into `connect.rs`, `events.rs`, `state.rs`, `runtime.rs`, `errors.rs`; states in `session.rs`; transitions in `state_machine.rs` via `transition(current, intent)`), `profiles/`, `config/` (OpenVPN parsing and rewriting), `secrets/`, `dns/`, `logging/`, `openvpn/`, `storage/` (SQLite). The `SecretStore` and `VpnBackend` traits in `lib.rs` keep the Tauri layer testable; add behavior behind them rather than in `src-tauri/`.
- Connection states: `Idle → ValidatingProfile → [AwaitingCredentials] → PreparingRuntime → StartingProcess → Connecting → Connected`, with `Reconnecting` on retry and `Disconnecting → Idle`.

## Rules and gotchas

- **Security:** imported `.ovpn` files are untrusted input; directives are allow-listed and unknown ones are blocked. OpenVPN is launched with structured argv and app-managed paths only, never a shell. Logs are sanitized before reaching the UI. The full model (what is stored where, helper restrictions, Windows) is `docs/security-model.md`; read it before touching profiles, secrets, the helper or DNS.
- **Secrets:** standard profiles keep only usernames, in the macOS Keychain. Opt-in PIN+TOTP profiles keep their PIN and TOTP secret in the app-local `openwrap-secrets.sqlite3`. Never log or display secrets.
- **Dev server:** Vite and the Tauri dev URL bind to `127.0.0.1`, not `localhost` (DNS differences between the webview and Vite).
- **React aliasing:** npm hoists `zustand` to the root `node_modules/` while `react` stays in `ui/node_modules/`, so `ui/vite.config.ts` aliases `react` and `react-dom` to the ui copies. Keep those aliases.
- **Theme init** in `ui/src/main.tsx` is fire-and-forget (`void initTheme().catch(...)`) so a font failure never blocks React from mounting (a blank white screen).
- `test/config-regression.mjs` guards the three items above; keep it passing and extend it when adding a similar constraint.
- **Data** lives under `~/Library/Application Support/OpenWrap/` (Windows: `%LOCALAPPDATA%\OpenWrap`): `openwrap.sqlite3` (profiles, settings), `openwrap-secrets.sqlite3`, and `logs/sessions/<date>/session-<uuid>/` with `metadata.json`, `openvpn.log`, `dns.log`, `core.log`, plus `logs/last-failed-openvpn.log`. Schema changes go through `crates/openwrap-core/src/storage/migrations`.
- **Naming:** Rust `snake_case` files and modules; TypeScript `kebab-case.tsx` components and `kebab-case.ts` utilities; `PascalCase` types in `ui/src/types/ipc.ts`.
