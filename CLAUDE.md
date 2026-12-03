# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

OpenWrap is a macOS desktop client for OpenVPN profiles built with Tauri 2. It combines a React frontend (`ui/`) with a Rust backend (`src-tauri/` and `crates/openwrap-core/`).

## Hobby constraint (intentional — not a bug)

OpenWrap is a **personal hobby project**. The maintainer **will not pay** the Apple Developer Program fee for Network Extension / Packet Tunnel signing.

- **Default backend:** setuid `openwrap-helper` + OpenVPN community client (free path).
- **Packet Tunnel:** optional code only; opt-in via `OPENWRAP_VPN_BACKEND=packet-tunnel`; needs paid Apple NE entitlements.
- Do **not** make Packet Tunnel the default, require paid signing for connect, or flag “helper instead of NE” as incomplete in reviews.

Full detail: `AGENTS.md` (“Hobby constraint”), `src-tauri/src/app_state/backend_factory.rs`.

**Windows (experimental):** no helper. The app runs elevated (`requireAdministrator` manifest in `src-tauri/windows/`) and uses `DirectOpenVpnBackend` with `openvpn.exe`. All Windows code sits behind `cfg(windows)`; macOS behavior must not change. See `docs/windows-setup.md`.

## Development Commands

```bash
# Install dependencies
npm install
cargo install tauri-cli --version "^2.0.0" --locked

# Development
npm run dev              # React dev server only (UI only, no Tauri)
npm run tauri:dev        # Full Tauri development server

# Build
npm run build            # Build React frontend
npm run build --workspace ui  # Same as above

# Tests
npm test                 # Config regression tests (Node.js built-in runner)
npm run cargo:test       # Run openwrap-core tests
cargo test -p openwrap-core   # Direct

# Combined check
npm run check            # Build UI + run Rust tests

# Individual crate compilation
cargo check -p openwrap-app
cargo check -p openwrap-helper
cargo check -p openwrap-core
```

## Privileged Helper Setup

The helper is required for OpenVPN execution with root privileges:

```bash
cargo build -p openwrap-helper
sudo chown root:wheel target/debug/openwrap-helper
sudo chmod 4755 target/debug/openwrap-helper
source .env  # Sets OPENWRAP_HELPER_PATH
```

## Architecture

```
OpenWrap
├── ui/                    # React frontend (IPC contracts only)
├── src-tauri/             # Tauri commands, events, tray lifecycle
└── crates/
    ├── openwrap-core/     # Business logic, traits, connection manager
    └── openwrap-helper/   # Privileged OpenVPN wrapper (setuid binary)
```

### Layer Responsibilities

1. **ui/** — React + Zustand + TypeScript. Only knows about IPC contracts defined in `ui/src/types/ipc.ts`. Calls Tauri commands via `invokeCommand()` in `ui/src/lib/tauri.ts`.

2. **src-tauri/** — Thin shell exposing Tauri commands (in `commands/`), emitting events (in `events.rs`), and managing tray lifecycle (in `tray/`). Uses `AppState` (in `app_state/`) to hold `ConnectionManager` and repositories. Intercepts Tauri `ExitRequested` and `Exit` run loop events to invoke `AppState::shutdown()` for DNS reconciliation and runtime directory cleanup.

3. **crates/openwrap-core/** — All business logic including:
   - `connection/manager/` — ConnectionManager orchestrating VPN sessions via state machine (split into `connect.rs`, `events.rs`, `state.rs`, `runtime.rs`, `errors.rs`)
   - `connection/state_machine.rs` — State transitions (Idle → Validating → Connecting → Connected, etc.)
   - `profiles/` — Profile import, validation, storage
   - `config/` — OpenVPN config parsing and rewriting
   - `secrets/` — macOS Keychain integration
   - `dns/` — DNS observation and reconciliation
   - `logging/` — Session-based file logging for debugging
   - `openvpn/` — Process launching via helper or direct

## IPC Patterns

### Dev Server Configuration

The Vite dev server and Tauri dev URL are explicitly bound to `127.0.0.1` (not `localhost`) to avoid DNS resolution differences between Tauri's webview and Vite.

Because npm hoists `zustand` to root `node_modules/` while `react` stays in `ui/node_modules/`, the Vite config includes aliases that bridge this gap:

```ts
// ui/vite.config.ts
resolve: {
  alias: {
    react: './ui/node_modules/react',
    'react-dom': './ui/node_modules/react-dom',
  },
},
```

Theme initialization in `ui/src/main.tsx` is fire-and-forget (`void initTheme().catch(...)`) so that a font loading failure never blocks React from mounting (which causes a blank white screen).

Regression tests in `test/config-regression.mjs` guard all three of these constraints.

### Commands (Frontend → Backend)

Frontend calls commands via `invokeCommand<T>('command_name', { args })` defined in `ui/src/features/*/api.ts`.

Commands are registered in `src-tauri/src/lib.rs`.

### Events (Backend → Frontend)

Event names are the constants in `src-tauri/src/events.rs`.

Frontend listens via `useConnectionEvents()` hook in `ui/src/features/connection/useConnectionEvents.ts`.

## Frontend State Management

- **Zustand** (`ui/src/store/`): slices in `slices/`, actions in `actions/`, backend event handlers in `reducers/`.

## Connection State Machine

States defined in `crates/openwrap-core/src/connection/session.rs`:
```
Idle → ValidatingProfile → [AwaitingCredentials] → PreparingRuntime → StartingProcess → Connecting → Connected
                                                                                                      ↓
                                                                                               Reconnecting ← (on retry)
                                                                                                      ↓
                                                                                              Disconnecting → Idle
```

Transitions are handled by `state_machine.rs` via `transition(current, intent)` function.

## Security Model

- Imported `.ovpn` files are treated as untrusted input
- Unknown directives are blocked by default
- Passwords are **never** stored — only usernames via macOS Keychain
- OpenVPN is launched with structured argv and app-managed paths only
- Logs are sanitized before emission to UI

## Data Storage

OpenWrap stores application data under the base directory `~/Library/Application Support/OpenWrap/`:

- **SQLite Databases**:
  - `openwrap.sqlite3` — Profiles, settings (split into `profile_queries.rs`, `mappers.rs`, `codec.rs`, `schema.rs` under `crates/openwrap-core/src/storage/sqlite/`)
  - `openwrap-secrets.sqlite3` — Local secrets store for PIN+TOTP accounts (under `crates/openwrap-core/src/secrets/local_db.rs`)
- **macOS Keychain** (`crates/openwrap-core/src/secrets/keychain.rs`) — Usernames only for standard profiles
- **Session Logs** (`crates/openwrap-core/src/logging/`) — Connection debugging logs


Session logs live under `logs/sessions/<date>/session-<uuid>/` (`metadata.json`, `openvpn.log`, `dns.log`, `core.log`); the latest failure is `logs/last-failed-openvpn.log`. Verbose logging in Settings flushes every line immediately.

## File Naming Conventions

- **Rust**: `snake_case.rs` files, `snake_case` modules
- **TypeScript/React**: `kebab-case.tsx` for components, `kebab-case.ts` for utilities
- **Types**: `PascalCase` for interfaces/types in `types/ipc.ts`
