// SPDX-License-Identifier: GPL-3.0-or-later
// Zero-subprocess GIO launchers for bare ooda-ocode TUI and the ~/.openooda/agent folder.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

const TERMINAL_CANDIDATES = Object.freeze([
    { id: 'ooda-terminal', desktop: 'ooda-terminal.desktop', bins: ['ooda-terminal'], flag: '-e' },
    { id: 'org.gnome.Ptyxis', desktop: 'org.gnome.Ptyxis.desktop', bins: ['ptyxis'], flag: '--' },
    { id: 'org.gnome.Console', desktop: 'org.gnome.Console.desktop', bins: ['kgx'], flag: '--' },
    { id: 'org.gnome.Terminal', desktop: 'org.gnome.Terminal.desktop', bins: ['gnome-terminal'], flag: '--' },
    { id: 'kitty', desktop: 'kitty.desktop', bins: ['kitty'], flag: '--' },
    { id: 'ghostty', desktop: 'com.mitchellh.ghostty.desktop', bins: ['ghostty'], flag: '-e' },
    { id: 'alacritty', desktop: 'Alacritty.desktop', bins: ['alacritty'], flag: '-e' },
    { id: 'foot', desktop: 'foot.desktop', bins: ['foot'], flag: '--' },
]);

function file_exists(path) {
    return Boolean(path && Gio.File.new_for_path(path).query_exists(null));
}

function get_launch_context() {
    if (typeof global !== 'undefined' && typeof global.create_app_launch_context === 'function') {
        return global.create_app_launch_context(0, -1);
    }
    return null;
}

function resolve_agent_command(extra_args = []) {
    const home = GLib.get_home_dir();
    const tail = Array.isArray(extra_args) ? extra_args.map((a) => String(a)).filter(Boolean) : [];
    const local_ocode = GLib.build_filenamev([home, '.openooda', 'bin', 'ooda-ocode']);
    if (file_exists(local_ocode)) return [local_ocode, ...tail];
    const path_ocode = GLib.find_program_in_path('ooda-ocode');
    if (path_ocode) return [path_ocode, ...tail];
    const local_agent = GLib.build_filenamev([home, '.openooda', 'bin', 'ooda-agent']);
    if (file_exists(local_agent)) return [local_agent];
    const path_agent = GLib.find_program_in_path('ooda-agent');
    if (path_agent) return [path_agent];
    return null;
}

function resolve_terminal() {
    const home = GLib.get_home_dir();
    for (const cand of TERMINAL_CANDIDATES) {
        if (cand.id === 'ooda-terminal') {
            const local_term = GLib.build_filenamev([home, '.openooda', 'bin', 'ooda-terminal']);
            if (file_exists(local_term)) return { exec: local_term, flag: cand.flag };
        }
        for (const bin of cand.bins) {
            const found = GLib.find_program_in_path(bin);
            if (found) return { exec: found, flag: cand.flag };
        }
        const desktop = Gio.DesktopAppInfo.new(cand.desktop);
        if (desktop) {
            const exec = desktop.get_executable();
            if (exec) return { exec, flag: cand.flag };
        }
    }
    return null;
}

export function open_tui(on_error = null, extra_args = []) {
    const agent_cmd = resolve_agent_command(extra_args);
    if (!agent_cmd) {
        on_error?.('Could not find ooda-ocode or ooda-agent in ~/.openooda/bin or PATH');
        return false;
    }
    const term = resolve_terminal();
    if (!term) {
        on_error?.('No supported terminal found (ooda-terminal, Ptyxis, Console, Terminal, kitty, ghostty, alacritty, foot)');
        return false;
    }
    try {
        const quoted_args = agent_cmd.map((part) => GLib.shell_quote(part)).join(' ');
        const is_ooda_term = term.exec.endsWith('/ooda-terminal') || term.exec === 'ooda-terminal';
        const args_part = is_ooda_term
            ? `--gui ${GLib.shell_quote(agent_cmd[0])}${agent_cmd.length > 1
                ? ` -- ${agent_cmd.slice(1).map((p) => GLib.shell_quote(p)).join(' ')}` : ''}`
            : `${term.flag} ${quoted_args}`;
        const cmdline = `${GLib.shell_quote(term.exec)} ${args_part}`;
        const app_info = Gio.AppInfo.create_from_commandline(
            cmdline, 'OODA Agent TUI', Gio.AppInfoCreateFlags.NONE,
        );
        app_info.launch([], get_launch_context());
        return true;
    } catch (err) {
        on_error?.(err?.message || String(err));
        return false;
    }
}

export function open_agent_dir(on_error = null) {
    const dir = GLib.build_filenamev([GLib.get_home_dir(), '.openooda', 'agent']);
    const uri = Gio.File.new_for_path(dir).get_uri();
    try {
        Gio.AppInfo.launch_default_for_uri_async(uri, get_launch_context(), null, (_src, res) => {
            try {
                Gio.AppInfo.launch_default_for_uri_finish(res);
            } catch (err) {
                on_error?.(err?.message || String(err));
            }
        });
        return true;
    } catch (err) {
        on_error?.(err?.message || String(err));
        return false;
    }
}
