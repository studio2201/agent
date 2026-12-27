// SPDX-License-Identifier: GPL-3.0-or-later
// Zero-subprocess GIO launcher spawning bare ooda-ocode in a native Wayland terminal.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import GioUnix from 'gi://GioUnix';

const TERMINAL_CANDIDATES = Object.freeze([
    {
        id: 'org.gnome.Ptyxis', desktop: 'org.gnome.Ptyxis.desktop', bins: ['ptyxis'],
        flag: '--', match_ids: ['org.gnome.Ptyxis', 'ptyxis'],
    },
    {
        id: 'org.gnome.Console', desktop: 'org.gnome.Console.desktop', bins: ['kgx'],
        flag: '--', match_ids: ['org.gnome.Console', 'kgx'],
    },
    {
        id: 'org.gnome.Terminal', desktop: 'org.gnome.Terminal.desktop', bins: ['gnome-terminal'],
        flag: '--', match_ids: ['org.gnome.Terminal', 'gnome-terminal-server', 'gnome-terminal'],
    },
    {
        id: 'kitty', desktop: 'kitty.desktop', bins: ['kitty'],
        flag: '--', match_ids: ['kitty'],
    },
    {
        id: 'ghostty', desktop: 'com.mitchellh.ghostty.desktop', bins: ['ghostty'],
        flag: '-e', match_ids: ['com.mitchellh.ghostty', 'ghostty'],
    },
    {
        id: 'alacritty', desktop: 'Alacritty.desktop', bins: ['alacritty'],
        flag: '-e', match_ids: ['Alacritty', 'alacritty'],
    },
    {
        id: 'foot', desktop: 'foot.desktop', bins: ['foot'],
        flag: '--', match_ids: ['foot'],
    },
    {
        id: 'ooda-terminal', desktop: 'ooda-terminal.desktop', bins: ['ooda-terminal'],
        flag: '-e', match_ids: ['org.openooda.terminal', 'ooda-terminal'],
    },
]);

function file_exists(path) {
    return Boolean(path && Gio.File.new_for_path(path).query_exists(null));
}

function append_colon_paths(cur, extras) {
    const parts = String(cur || '').split(':').filter(Boolean);
    for (const p of extras) {
        if (p && !parts.includes(p)) parts.push(p);
    }
    return parts.join(':');
}

function get_launch_context() {
    if (typeof global !== 'undefined' && typeof global.create_app_launch_context === 'function') {
        const ctx = global.create_app_launch_context(0, -1);
        if (ctx?.setenv) {
            const home = GLib.get_home_dir();
            const runtime = GLib.get_user_runtime_dir?.() || '';
            const cur_path = GLib.getenv('PATH') || '/usr/local/bin:/usr/bin:/bin';
            const cur_ro = GLib.getenv('OODA_FS_READDIR') || `${home}/.openooda:/etc:/usr`;
            const cur_rw = GLib.getenv('OODA_FS_WRITEDIR') || `${home}/.openooda`;
            ctx.setenv('PATH', append_colon_paths(cur_path, [
                `${home}/.minimax-code/bin`, `${home}/.openooda/bin`, `${home}/.local/bin`,
            ]));
            ctx.setenv('OODA_FS_READDIR', append_colon_paths(cur_ro, [
                `${home}/.openooda`, `${home}/.minimax-code`, `${home}/.minimax`,
                `${home}/.config/ooda-ocode`, `${home}/.local`, `${home}/Projects`, '/etc', '/usr', '/tmp',
            ]));
            ctx.setenv('OODA_FS_WRITEDIR', append_colon_paths(cur_rw, [
                `${home}/.openooda`, `${home}/.minimax-code`, `${home}/.minimax`, `${home}/.config/ooda-ocode`,
                `${home}/Projects`, '/tmp', runtime,
            ]));
        }
        return ctx;
    }
    return null;
}

function resolve_agent_command(extra_args = ['--agent']) {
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
            if (file_exists(local_term)) return { exec: local_term, cand };
        }
        for (const bin of cand.bins) {
            const found = GLib.find_program_in_path(bin);
            if (found) return { exec: found, cand };
        }
        const desktop = GioUnix.DesktopAppInfo.new(cand.desktop);
        if (desktop) {
            const exec = desktop.get_executable();
            if (exec) return { exec, cand };
        }
    }
    return null;
}

function build_env_prefix() {
    const home = GLib.get_home_dir();
    const runtime = GLib.get_user_runtime_dir?.() || '';
    const p = append_colon_paths(GLib.getenv('PATH') || '/usr/local/bin:/usr/bin:/bin', [
        `${home}/.minimax-code/bin`, `${home}/.openooda/bin`, `${home}/.local/bin`,
    ]);
    const ro = append_colon_paths(GLib.getenv('OODA_FS_READDIR') || `${home}/.openooda:/etc:/usr`, [
        `${home}/.openooda`, `${home}/.minimax-code`, `${home}/.minimax`,
        `${home}/.config/ooda-ocode`, `${home}/.local`, `${home}/Projects`, '/etc', '/usr', '/tmp',
    ]);
    const rw = append_colon_paths(GLib.getenv('OODA_FS_WRITEDIR') || `${home}/.openooda`, [
        `${home}/.openooda`, `${home}/.minimax-code`, `${home}/.minimax`,
        `${home}/.config/ooda-ocode`, `${home}/Projects`, '/tmp', runtime,
    ]);
    return ['/usr/bin/env', `PATH=${p}`, `OODA_FS_READDIR=${ro}`, `OODA_FS_WRITEDIR=${rw}`];
}

function build_terminal_args(term, agent_cmd) {
    const full_cmd = [...build_env_prefix(), ...agent_cmd];
    const quoted_args = full_cmd.map((part) => GLib.shell_quote(part)).join(' ');
    if (term.cand.id === 'org.gnome.Console') {
        return `-T ${GLib.shell_quote('OODA Agent')} -- ${quoted_args}`;
    }
    if (term.cand.id === 'ooda-terminal') {
        const tail = full_cmd.length > 1
            ? ` -- ${full_cmd.slice(1).map((p) => GLib.shell_quote(p)).join(' ')}`
            : '';
        return `--gui ${GLib.shell_quote(full_cmd[0])}${tail}`;
    }
    return `${term.cand.flag} ${quoted_args}`;
}

export function launch_agent_terminal(extra_args = ['--agent'], on_error = null) {
    const agent_cmd = resolve_agent_command(extra_args);
    if (!agent_cmd) {
        const error = 'Could not find ooda-ocode or ooda-agent in ~/.openooda/bin or PATH';
        on_error?.(error);
        return { ok: false, match_ids: [], terminal_id: '', error };
    }
    const term = resolve_terminal();
    if (!term) {
        const error = 'No supported terminal found (Ptyxis, Console, Terminal, kitty, ghostty, alacritty, foot, ooda-terminal)';
        on_error?.(error);
        return { ok: false, match_ids: [], terminal_id: '', error };
    }
    try {
        const cmdline = `${GLib.shell_quote(term.exec)} ${build_terminal_args(term, agent_cmd)}`;
        const app_info = Gio.AppInfo.create_from_commandline(
            cmdline, 'OODA Agent', Gio.AppInfoCreateFlags.NONE,
        );
        app_info.launch([], get_launch_context());
        return { ok: true, match_ids: term.cand.match_ids.slice(), terminal_id: term.cand.id, error: '' };
    } catch (err) {
        const error = err?.message || String(err);
        on_error?.(error);
        return { ok: false, match_ids: [], terminal_id: '', error };
    }
}
