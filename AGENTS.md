# AGENTS.md — Agent Architectural Invariants & Engineering Standards

## 1. Global Engineering Philosophy

Agent (`agent@studio2201.github.io`) is built on four engineering pillars:

1. **Good Taste**: Normalize `ooda-ocode` TCP frames, `gateway.oot` state, and OpenAI-compatible responses into small immutable records with zero special-case branching.
2. **UNIX Philosophy**: Each module ("page") does one thing well, composes cleanly via explicit ES2022 imports, and avoids hidden global state.
3. **NASA JPL Safety Rules**:
   - Explicit upper bounds on frames (`MAX_FRAME_BYTES = 8192`), responses (`MAX_RESPONSE_BYTES = 65536`), and transcript entries (`64`).
   - Zero dynamic code evaluation (`eval`, `Function`) and zero external subprocesses (`Gio.Subprocess`, `GLib.spawn_*`).
   - All `GLib.timeout_add` / `GLib.idle_add` sources are deterministically named via `GLib.Source.set_name_by_id` and removed on teardown.
4. **Zero-Trust Security**:
   - Talks to `ooda-ocode` strictly over loopback (`127.0.0.1`) via async `Gio.SocketClient` and systemd user D-Bus (`Gio.DBusCallFlags.NONE` for read-only calls).
   - Never stores raw API keys in GSettings; only reads an optional validated environment variable name for OpenAI-compatible fallback.
   - Integrates cleanly with `disable()` / lock-screen cycles: destroys actors, cancels `Gio.Cancellable` handles, removes keybindings and timers, and unloads stylesheets.

## 2. The Page Rule & Directory Density (Enforced by `tests/test_refusal.js`)

- Every `.js` file in `core/`, `shell/`, `tests/` must be **16..=256 lines** and **<= 128 characters/line**.
- Every directory must contain **<= 8 visible entries** (`dist`, `target`, `snip_summary.md` ignored); total `.js` files **<= 32**.
- Banned generic filenames: `util`, `utils`, `lib`, `helper`, `helpers`, `common`, `misc`, `shared`, `base`, `core`, `types`, `mod`.
- Line 1: `// SPDX-License-Identifier: GPL-3.0-or-later`; Line 2: concise single-line module description.

## 3. Process-Boundary & EGO Lifecycle Invariants

- Zero `var` declarations; strict `===` / `!==` only; zero `.delay()` on persistent `Gio.Settings` instances.
- `shell/prefs.js` and its entire import chain must never import compositor typelibs (`gi://Meta`, `gi://Clutter`, `gi://St`, `gi://Shell`, `resource:///org/gnome/shell/*`).
- Zero top-level side effects in `shell/extension.js`.
