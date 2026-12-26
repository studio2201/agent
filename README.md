# Studio 2201: Agent (`agent@studio2201.github.io`)

Zero-subprocess, Wayland-native top-left GNOME Shell 51 panel for [`ooda-agent`](https://github.com/openOODA-system/ooda-agent) and the [`ooda-ocode`](https://github.com/openOODA-apps/ooda-ocode) resident daemon.

## Features

- **Far-left top-bar button** (default index `0`, before Activities, configurable in Preferences) with live status dot (`online`, `fallback`, `busy`, `offline`).
- **Inline native chat popover** (`Ask`, `Code`, `Advisor` modes) with `<Super>a` global toggle, scrollable transcript, Copy Last, Clear, and Cancel.
- **Authority-level switcher** (`Observe`, `Advise`, `Act`, `Auto`) wired straight to `ooda-ocode`'s loopback control channel.
- **Tasks & Memory tabs**: view recent tasks, assign a project goal, trigger `compact`/`dream`, edit `Soul` and `Ledger`, and inspect `ooda-agent` `gateway.oot` state.
- **Systemd user D-Bus control** (`ooda-ocode.service` start/stop/restart) plus **Open TUI** and **Open Web UI** launchers.
- **OpenAI-compatible HTTP fallback** via `Soup.Session` when `ooda-ocode` is offline (optional API key read from an environment variable name only — zero raw secrets in GSettings).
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
