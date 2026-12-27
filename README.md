# Studio 2201: Agent (`agent@studio2201.github.io`)

Zero-subprocess, Wayland-native **Super+Space** launcher for [`ooda-ocode`](https://github.com/openOODA-apps/ooda-ocode) in agent mode (`ooda-ocode --agent`), opening centered as a floating window with zero top-bar footprint.

## Features

- **Zero top-bar clutter**: no panel button, no popover, no stylesheet overhead.
- **Global `<Super>space` toggle** (cleanly suppresses and restores GNOME's conflicting stock `switch-input-source` `<Super>space` binding while active):
  - First press launches `ooda-ocode --agent` in `ooda-terminal` (or the first available fallback terminal: Ptyxis, Console, GNOME Terminal, kitty, ghostty, alacritty, foot).
  - Centers the window on the active monitor work area, pins it across workspaces (`win.stick()`) so `tile@studio2201.github.io` floats it, and sets always-on-top if enabled.
  - Pressing `<Super>space` again minimizes when focused, or restores, re-centers, and focuses when minimized or unfocused.
- **2-tab Libadwaita Preferences** (`Agent`, `About & Support`): customize floating window width/height percentages (`40–95%`), always-on-top, hotkey, and `ooda-ocode` CLI arguments.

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
