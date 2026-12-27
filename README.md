# Studio 2201: Agent (`agent@studio2201.github.io`)

Zero-subprocess, Wayland-native top-left GNOME Shell 51 panel for [`ooda-agent`](https://github.com/openOODA-system/ooda-agent) 0.5.0 and [`ooda-ocode`](https://github.com/openOODA-apps/ooda-ocode) 0.3.3.

## Features

- **Far-left top-bar button** (default index `0`, before Activities, configurable in Preferences) with live status dot (`online`, `ready`, `busy`, `offline`).
- **Inline native chat popover** (`Ask`, `Code`, `Advisor` system prompt modes) with `<Super>a` global toggle, scrollable transcript, Copy Last, Clear, and Cancel.
- **SOUL.md presence switcher** (`Ambient`, `Always`, `Quiet`, `Off`) persisted directly to `~/.openooda/agent/SOUL.md` with `0600` permissions and symlink/secret refusal.
- **Stack & Memory tabs**: inspect `gateway.oot`, `ooda-ocode` `config.oot`, the 5-component OODA stack, discovered `/v1/models`, `crons.oot`, and recent `receipts.oot`; edit `SOUL.md` and `MEMORY.md` directly.
- **Live TUI & Swarm launchers** for bare `ooda-ocode` and `ooda-ocode --swarm`, plus **Agent Dir** launcher for `~/.openooda/agent`.
- **OpenAI-compatible HTTP chat** via `Soup.Session` (`/v1/models` probe + `/v1/chat/completions`, optional API key read from an environment variable name only — zero raw secrets in GSettings).
- **3-tab Libadwaita Preferences** (`Agent`, `Appearance`, `About & Support`) with Studio 2201 suite-wide color and border geometry sync.

## Build, Verify & Install

```sh
xmllint --noout shell/schemas/*.xml && glib-compile-schemas --strict --dry-run shell/schemas
make test
make pack
make install
gnome-extensions enable agent@studio2201.github.io
```

## License

GPL-3.0-or-later
