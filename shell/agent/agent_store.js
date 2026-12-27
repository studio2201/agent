// SPDX-License-Identifier: GPL-3.0-or-later
// Zero-subprocess async 0600 file store for ~/.openooda/agent/ and ooda-ocode state.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import {
    PRESENCE_MODES, has_secret_token, parse_crons_oot, parse_gateway_oot,
    parse_ocode_config, parse_soul_md, serialize_gateway_oot,
    update_soul_presence, validate_cron_entry,
} from '../../core/agent/protocol.js';

const ENCODER = new TextEncoder();
const DECODER = new TextDecoder('utf-8');
const MAX_RECEIPT_LINES = 16;

function query_symlink_async(path, cancel) {
    return new Promise((resolve) => {
        if (!path || cancel?.is_cancelled()) return resolve({ exists: false, is_symlink: false });
        const file = Gio.File.new_for_path(path);
        file.query_info_async(
            'standard::is-symlink', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
            GLib.PRIORITY_DEFAULT, cancel, (f, res) => {
                try {
                    const info = f.query_info_finish(res);
                    return resolve({ exists: true, is_symlink: Boolean(info.get_is_symlink()) });
                } catch (_err) {
                    return resolve({ exists: false, is_symlink: false });
                }
            },
        );
    });
}

function file_exists_async(path, cancel) {
    return new Promise((resolve) => {
        if (!path || cancel?.is_cancelled()) return resolve(false);
        const file = Gio.File.new_for_path(path);
        file.query_info_async(
            'standard::type', Gio.FileQueryInfoFlags.NONE,
            GLib.PRIORITY_DEFAULT, cancel, (f, res) => {
                try {
                    f.query_info_finish(res);
                    return resolve(true);
                } catch (_err) {
                    return resolve(false);
                }
            },
        );
    });
}

async function read_safe_text_async(path, cancel) {
    if (!path || cancel?.is_cancelled()) return '';
    const meta = await query_symlink_async(path, cancel);
    if (!meta.exists || meta.is_symlink || cancel?.is_cancelled()) return '';
    return new Promise((resolve) => {
        const file = Gio.File.new_for_path(path);
        file.load_contents_async(cancel, (f, res) => {
            try {
                const [ok, data] = f.load_contents_finish(res);
                if (!ok || !data || cancel?.is_cancelled()) return resolve('');
                return resolve(DECODER.decode(data));
            } catch (_err) {
                return resolve('');
            }
        });
    });
}

function set_mode_0600_async(file, cancel) {
    return new Promise((resolve) => {
        const info = new Gio.FileInfo();
        info.set_attribute_uint32('unix::mode', 0o600);
        file.set_attributes_async(
            info, Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
            GLib.PRIORITY_DEFAULT, cancel, (f, res) => {
                try {
                    f.set_attributes_finish(res);
                    return resolve(true);
                } catch (_err) {
                    return resolve(false);
                }
            },
        );
    });
}

function tail_lines(raw, limit) {
    const lines = String(raw ?? '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
    return lines.length > limit ? lines.slice(lines.length - limit) : lines;
}

export class AgentStore {
    constructor(agent_dir = null, home_dir = null) {
        this._home = home_dir || GLib.get_home_dir();
        this._agent_dir = agent_dir || GLib.build_filenamev([this._home, '.openooda', 'agent']);
        this._ocode_cfg_path = GLib.build_filenamev([this._home, '.openooda', 'ooda-code', 'config.oot']);
        this._destroyed = false;
    }

    _path(name) {
        return GLib.build_filenamev([this._agent_dir, name]);
    }

    async write_private_async(name, content, cancel = null) {
        if (this._destroyed || cancel?.is_cancelled()) return { ok: false, error: 'Cancelled' };
        if (!name || name.includes('/') || name.includes('..')) {
            return { ok: false, error: 'Invalid filename' };
        }
        const text = String(content ?? '');
        if (has_secret_token(text)) {
            return { ok: false, error: 'Refused: content contains a secret-like token' };
        }
        const dir_meta = await query_symlink_async(this._agent_dir, cancel);
        if (dir_meta.is_symlink) return { ok: false, error: 'Refused: agent directory is a symlink' };
        if (!dir_meta.exists) {
            const rc = GLib.mkdir_with_parents(this._agent_dir, 0o700);
            if (rc !== 0) return { ok: false, error: 'Failed to create agent directory' };
        }
        const target = this._path(name);
        const file_meta = await query_symlink_async(target, cancel);
        if (file_meta.is_symlink) return { ok: false, error: `Refused: ${name} is a symlink` };
        if (this._destroyed || cancel?.is_cancelled()) return { ok: false, error: 'Cancelled' };

        const file = Gio.File.new_for_path(target);
        const bytes = new GLib.Bytes(ENCODER.encode(text));
        const wrote = await new Promise((resolve) => {
            file.replace_contents_bytes_async(
                bytes, null, false,
                Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION,
                cancel, (f, res) => {
                    try {
                        f.replace_contents_finish(res);
                        return resolve({ ok: true, error: '' });
                    } catch (err) {
                        return resolve({ ok: false, error: err?.message || `Failed to write ${name}` });
                    }
                },
            );
        });
        if (!wrote.ok) return wrote;
        const chmod_ok = await set_mode_0600_async(file, cancel);
        if (!chmod_ok) return { ok: false, error: `Failed to set 0600 permissions on ${name}` };
        return { ok: true, error: '' };
    }

    async read_state_async(cancel = null) {
        const bin_dir = GLib.build_filenamev([this._home, '.openooda', 'bin']);
        const dir_meta = await query_symlink_async(this._agent_dir, cancel);
        const safe_read = (name) => (
            dir_meta.is_symlink ? Promise.resolve('') : read_safe_text_async(this._path(name), cancel)
        );
        const [
            gw_raw, soul_raw, memory_raw, user_raw, crons_raw, receipts_raw, ocode_raw,
            has_ore, has_carts, has_know, has_inf, has_torch, has_ocode, has_agent,
        ] = await Promise.all([
            safe_read('gateway.oot'), safe_read('SOUL.md'), safe_read('MEMORY.md'),
            safe_read('USER.md'), safe_read('crons.oot'), safe_read('receipts.oot'),
            read_safe_text_async(this._ocode_cfg_path, cancel),
            file_exists_async('/var/lib/invokeai/ore-rsi/ckpts/ore-torch-latest.ooore1', cancel),
            file_exists_async('/var/lib/invokeai/ore-rsi/carts/ore-openooda/manifest.oot', cancel),
            file_exists_async(GLib.build_filenamev([bin_dir, 'ooda-database']), cancel),
            file_exists_async(GLib.build_filenamev([bin_dir, 'ooda-inference']), cancel),
            file_exists_async(GLib.build_filenamev([bin_dir, 'ooda-torch']), cancel),
            file_exists_async(GLib.build_filenamev([bin_dir, 'ooda-ocode']), cancel),
            file_exists_async(GLib.build_filenamev([bin_dir, 'ooda-agent']), cancel),
        ]);
        return {
            gateway: parse_gateway_oot(gw_raw),
            soul: parse_soul_md(soul_raw),
            soul_raw,
            memory_raw,
            user_raw,
            crons: parse_crons_oot(crons_raw),
            receipts: tail_lines(receipts_raw, MAX_RECEIPT_LINES),
            ocode_cfg: parse_ocode_config(ocode_raw),
            stack: {
                'ooda-ore': has_ore,
                'ooda-carts': has_carts,
                'ooda-knowledge': has_know,
                'ooda-inference': has_inf,
                'ooda-torch': has_torch,
            },
            ocode_present: has_ocode,
            agent_present: has_agent,
            agent_dir: this._agent_dir,
        };
    }

    async set_gateway_running_async(running, cancel = null) {
        const cur_raw = await read_safe_text_async(this._path('gateway.oot'), cancel);
        const cur = parse_gateway_oot(cur_raw);
        const next_raw = serialize_gateway_oot({ ...cur, running: Boolean(running) });
        return this.write_private_async('gateway.oot', next_raw, cancel);
    }

    async set_presence_async(mode, cancel = null) {
        const clean = String(mode ?? '').trim().toLowerCase();
        if (!PRESENCE_MODES.includes(clean)) return { ok: false, error: `Invalid presence mode: ${mode}` };
        const cur_raw = await read_safe_text_async(this._path('SOUL.md'), cancel);
        const next_raw = update_soul_presence(cur_raw, clean);
        return this.write_private_async('SOUL.md', next_raw, cancel);
    }

    async save_soul_async(text, cancel = null) {
        const raw = String(text ?? '');
        const body = raw.endsWith('\n') ? raw : `${raw}\n`;
        return this.write_private_async('SOUL.md', body, cancel);
    }

    async save_memory_async(text, cancel = null) {
        const raw = String(text ?? '');
        const body = raw.endsWith('\n') ? raw : `${raw}\n`;
        return this.write_private_async('MEMORY.md', body, cancel);
    }

    async append_cron_async(line, cancel = null) {
        const chk = validate_cron_entry(line);
        if (!chk.ok) return { ok: false, error: chk.error };
        const cur_raw = await read_safe_text_async(this._path('crons.oot'), cancel);
        const prefix = cur_raw ? (cur_raw.endsWith('\n') ? cur_raw : `${cur_raw}\n`) : '# crons.oot\n';
        return this.write_private_async('crons.oot', `${prefix}${chk.value}\n`, cancel);
    }

    destroy() {
        this._destroyed = true;
    }
}
