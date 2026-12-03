# AGENTS.md

This file provides guidance to Codex (Codex.ai/code) when working with code in this repository.

## Project Overview

OpenWrap is a macOS desktop client for OpenVPN profiles built with Tauri 2. It combines a React frontend (`ui/`) with a Rust backend (`src-tauri/` and `crates/openwrap-core/`).

## Hobby constraint (intentional — not a bug)

OpenWrap is a **personal hobby project**. The maintainer **will not pay** the Apple Developer Program annual fee just to ship a Network Extension / Packet Tunnel.

**Implications (do not “fix” or reverse these in reviews):**

| Decision | Why |
|----------|-----|
| **Default backend = setuid helper** (`HelperOpenVpnBackend`) | Works without paid NE entitlements or a Developer ID signature |
| **Packet Tunnel is opt-in only** (`OPENWRAP_VPN_BACKEND=packet-tunnel`) | System extensions require paid Apple entitlements; there is no free workaround on modern macOS |
| **Unsigned / ad-hoc `tauri build` is a supported product path** | Hobby install: build → install helper with sudo → connect |
| **Missing `com.apple.developer.system-extension.install` on default builds** | Expected when not using a paid, provisioned Packet Tunnel build |

Code lives in `src-tauri/src/app_state/backend_factory.rs` (module docs). Human docs: `docs/helper-setup.md`, `docs/packet-tunnel-setup.md`.

When reviewing or implementing changes: prefer keeping the helper path solid. Do **not** make Packet Tunnel the default, require paid signing for normal connect, or treat “helper instead of NE” as incomplete work.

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
./scripts/build-network-extension.sh  # Packet Tunnel + OpenVPN 3 Core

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

## macOS VPN backends

**Default (hobby / no paid Apple fee):** setuid `openwrap-helper` launching the OpenVPN community binary.

```bash
cargo build -p openwrap-helper --release
sudo ./scripts/install-helper.sh
npm run tauri:dev   # or a normal unsigned tauri build
```

**Optional Packet Tunnel:** requires Apple Developer Program Network Extension entitlements and a signed/provisioned app. Opt in with `OPENWRAP_VPN_BACKEND=packet-tunnel`.

```bash
./scripts/build-network-extension.sh
npm run tauri:build:signed
```

See `docs/helper-setup.md` and `docs/packet-tunnel-setup.md`.

## Architecture

```
OpenWrap
├── ui/                    # React frontend (IPC contracts only)
├── src-tauri/             # Tauri commands, events, tray lifecycle
│   └── native/macos/      # Host bridge and Packet Tunnel provider
└── crates/
    ├── openwrap-core/     # Business logic, traits, connection manager
    └── openwrap-helper/   # Default privileged OpenVPN launcher (hobby path)
```

### Layer Responsibilities

1. **ui/** — React + Zustand + TypeScript. Only knows about IPC contracts defined in `ui/src/types/ipc.ts`. Calls Tauri commands via `invokeCommand()` in `ui/src/lib/tauri.ts`.

2. **src-tauri/** — Thin shell exposing Tauri commands (in `commands/`), emitting events (in `events.rs`), and managing tray lifecycle (in `tray/`). On macOS, the **default** backend is `HelperOpenVpnBackend` (setuid helper + OpenVPN community client) — intentional hobby choice; see “Hobby constraint” above. Optional `NetworkExtensionBackend` (opt-in only via `OPENWRAP_VPN_BACKEND=packet-tunnel`) is for paid/provisioned Packet Tunnel builds. App shutdown requests a disconnect and runtime cleanup.

3. **crates/openwrap-core/** — All business logic including:
   - `connection/manager/` — ConnectionManager orchestrating VPN sessions via state machine (split into `connect.rs`, `events.rs`, `state.rs`, `runtime.rs`, `errors.rs`)
   - `connection/state_machine.rs` — State transitions (Idle → Validating → Connecting → Connected, etc.)
   - `profiles/` — Profile import, validation, storage
   - `config/` — OpenVPN config parsing and rewriting
   - `secrets/` — macOS Keychain integration
   - `dns/` — DNS intent, observation, and legacy external-backend reconciliation
   - `logging/` — Session-based file logging for debugging
   - `openvpn/` — Backend contracts plus legacy helper/direct launchers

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
