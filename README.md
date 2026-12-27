# Studio 2201: Agent (`agent@studio2201.github.io`)

Zero-subprocess, Wayland-native **icon-only status area button + Super+Space** launcher for [`ooda-ocode`](https://github.com/openOODA-apps/ooda-ocode) in agent mode (`ooda-ocode --agent`), opening centered as a floating window.

## Features

- **Icon-only top-right status area button** (next to Tile and tray icons, no `"OODA"` label, no status dot, configurable `0–10` order): left-click toggles the floating window; right-click opens a minimal quick menu (`Open/Hide OODA Agent`, `Agent Settings…`).
- **Global `<Super>space` toggle** (cleanly suppresses and restores GNOME's conflicting stock `switch-input-source` `<Super>space` binding while active):
  - Launches `ooda-ocode --agent` in a native Wayland terminal (Ptyxis, GNOME Console / `kgx`, GNOME Terminal, kitty, ghostty, alacritty, foot; `ooda-terminal` last fallback).
  - Centers the window on the active monitor work area (moving it to the active workspace on toggle), floats under `tile@studio2201.github.io`'s `^OODA Agent$` rule, and sets always-on-top if enabled.
  - Pressing `<Super>space` again (or clicking the top-bar icon) minimizes when focused, or restores, re-centers, and focuses when minimized or unfocused.
- **2-tab Libadwaita Preferences** (`Agent`, `About & Support`): customize floating window width/height percentages (`40–95%`), always-on-top, icon order, hotkey, and `ooda-ocode` CLI arguments.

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
