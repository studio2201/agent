// SPDX-License-Identifier: GPL-3.0-or-later
// Headless-testable async loopback TCP, gateway.oot, and systemd D-Bus client for ooda-ocode.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import {
    DEFAULT_DAEMON_PORT,
    MAX_RESPONSE_BYTES,
    parse_gateway_oot,
    parse_port_text,
    sanitize_frame,
} from '../../core/agent/protocol.js';

const ENCODER = new TextEncoder();
const DECODER = new TextDecoder('utf-8');
const LONG_VERBS = new Set(['ask', 'code', 'advisor', 'dream', 'assign']);
const SYSTEMD_DEST = 'org.freedesktop.systemd1';
const SYSTEMD_PATH = '/org/freedesktop/systemd1';
const SYSTEMD_MGR = 'org.freedesktop.systemd1.Manager';
const UNIT_NAME = 'ooda-ocode.service';
const ACTION_METHODS = Object.freeze({
    start: 'StartUnit',
    stop: 'StopUnit',
    restart: 'RestartUnit',
});

function concat_chunks(chunks, total) {
    const out = new Uint8Array(total);
    let offset = 0;
    for (const part of chunks) {
        out.set(part, offset);
        offset += part.length;
    }
    return out;
}

function read_file_text_async(path, cancel) {
    return new Promise((resolve) => {
        if (!path || cancel?.is_cancelled()) return resolve(null);
        const file = Gio.File.new_for_path(path);
        file.load_contents_async(cancel, (f, res) => {
            let bytes = null;
            try {
                const [ok, data] = f.load_contents_finish(res);
                if (ok) bytes = data;
            } catch (_err) {
                bytes = null;
            }
            if (!bytes || cancel?.is_cancelled()) return resolve(null);
            return resolve(DECODER.decode(bytes));
        });
    });
}

function read_bounded_async(stream, cancel, chunks, total, done) {
    if (cancel?.is_cancelled()) return done(null, 'Cancelled');
    return stream.read_bytes_async(4096, GLib.PRIORITY_DEFAULT, cancel, (_s, res) => {
        let gbytes = null;
        try {
            gbytes = stream.read_bytes_finish(res);
        } catch (err) {
            return done(null, err?.message || 'Read failed');
        }
        if (cancel?.is_cancelled()) return done(null, 'Cancelled');
        if (!gbytes || gbytes.get_size() === 0) return done(concat_chunks(chunks, total), '');
        const data = gbytes.get_data();
        const remaining = MAX_RESPONSE_BYTES - total;
        if (data.length >= remaining) {
            chunks.push(data.slice(0, remaining));
            return done(concat_chunks(chunks, MAX_RESPONSE_BYTES), '');
        }
        chunks.push(data);
        return read_bounded_async(stream, cancel, chunks, total + data.length, done);
    });
}

function dbus_session_call_async(path, iface, method, params, cancel) {
    return new Promise((resolve) => {
        if (cancel?.is_cancelled()) return resolve([null, 'Cancelled']);
        Gio.DBus.session.call(
            SYSTEMD_DEST, path, iface, method, params ?? null, null,
            Gio.DBusCallFlags.NONE, 5000, cancel, (conn, res) => {
                let result = null;
                let error = '';
                try {
                    result = conn.call_finish(res);
                } catch (err) {
                    error = err?.message || String(err);
                }
                if (cancel?.is_cancelled()) return resolve([null, 'Cancelled']);
                return resolve([result, error]);
            },
        );
    });
}

export class DaemonClient {
    constructor(settings) {
        this._settings = settings;
        this._destroyed = false;
    }

    async resolve_port_async(cancel = null) {
        if (this._destroyed || cancel?.is_cancelled()) return DEFAULT_DAEMON_PORT;
        const configured = this._settings?.daemon_port?.() ?? 0;
        if (Number.isInteger(configured) && configured >= 1 && configured <= 65535) {
            return configured;
        }
        const candidates = [];
        const runtime_dir = GLib.get_user_runtime_dir();
        if (runtime_dir) candidates.push(GLib.build_filenamev([runtime_dir, 'ooda-ocode', 'agent.port']));
        const cache_dir = GLib.get_user_cache_dir();
        if (cache_dir) candidates.push(GLib.build_filenamev([cache_dir, 'ooda-ocode', 'agent.port']));
        for (const path of candidates) {
            if (this._destroyed || cancel?.is_cancelled()) return DEFAULT_DAEMON_PORT;
            const raw = await read_file_text_async(path, cancel);
            const parsed = parse_port_text(raw);
            if (parsed !== null) return parsed;
        }
        return DEFAULT_DAEMON_PORT;
    }

    async request_async(command, cancel = null) {
        if (this._destroyed || cancel?.is_cancelled()) {
            return { ok: false, text: '', port: 0, error: 'Cancelled' };
        }
        const frame = sanitize_frame(command);
        if (!frame) return { ok: false, text: '', port: 0, error: 'Empty command' };
        const port = await this.resolve_port_async(cancel);
        if (this._destroyed || cancel?.is_cancelled()) {
            return { ok: false, text: '', port, error: 'Cancelled' };
        }
        const verb = frame.split(' ')[0].toLowerCase();
        const timeout = LONG_VERBS.has(verb) ? 15 : 4;
        return new Promise((resolve) => {
            const client = new Gio.SocketClient();
            client.set_timeout(timeout);
            const addr = Gio.InetSocketAddress.new_from_string('127.0.0.1', port);
            client.connect_async(addr, cancel, (_c, res) => {
                let conn = null;
                let conn_err = '';
                try {
                    conn = client.connect_finish(res);
                } catch (err) {
                    conn_err = err?.message || 'Connection failed';
                }
                if (!conn) return resolve({ ok: false, text: '', port, error: conn_err });
                const finish = (out) => {
                    conn.close_async(GLib.PRIORITY_DEFAULT, null, null);
                    resolve(out);
                };
                if (this._destroyed || cancel?.is_cancelled()) {
                    return finish({ ok: false, text: '', port, error: 'Cancelled' });
                }
                const payload = ENCODER.encode(`${frame}\n`);
                conn.get_output_stream().write_all_async(payload, GLib.PRIORITY_DEFAULT, cancel, (out_s, wres) => {
                    let wrote = false;
                    let write_err = '';
                    try {
                        const [ok] = out_s.write_all_finish(wres);
                        wrote = Boolean(ok);
                    } catch (err) {
                        write_err = err?.message || 'Write failed';
                    }
                    if (!wrote || this._destroyed || cancel?.is_cancelled()) {
                        return finish({ ok: false, text: '', port, error: write_err || 'Cancelled' });
                    }
                    return read_bounded_async(conn.get_input_stream(), cancel, [], 0, (buf, read_err) => {
                        if (!buf || read_err || this._destroyed || cancel?.is_cancelled()) {
                            return finish({ ok: false, text: '', port, error: read_err || 'Cancelled' });
                        }
                        const text = DECODER.decode(buf).trim();
                        if (!text) return finish({ ok: false, text: '', port, error: 'Empty response from daemon' });
                        return finish({ ok: true, text, port, error: '' });
                    });
                });
            });
        });
    }

    async read_gateway_async(cancel = null) {
        if (this._destroyed || cancel?.is_cancelled()) return parse_gateway_oot('');
        const path = GLib.build_filenamev([GLib.get_home_dir(), '.openooda', 'agent', 'gateway.oot']);
        const raw = await read_file_text_async(path, cancel);
        return parse_gateway_oot(raw ?? '');
    }

    async service_action_async(action, cancel = null) {
        if (this._destroyed || cancel?.is_cancelled()) {
            return { ok: false, action, active_state: 'unknown', error: 'Cancelled' };
        }
        if (action === 'status') {
            const [load_res, load_err] = await dbus_session_call_async(
                SYSTEMD_PATH, SYSTEMD_MGR, 'LoadUnit', new GLib.Variant('(s)', [UNIT_NAME]), cancel,
            );
            const obj_path = load_res?.get_child_value(0)?.deep_unpack();
            if (!obj_path || load_err) {
                return { ok: false, action, active_state: 'inactive', error: load_err || 'Unit unavailable' };
            }
            const [prop_res, prop_err] = await dbus_session_call_async(
                obj_path, 'org.freedesktop.DBus.Properties', 'GetAll',
                new GLib.Variant('(s)', ['org.freedesktop.systemd1.Unit']), cancel,
            );
            const props = prop_res?.get_child_value(0)?.deep_unpack();
            if (!props || prop_err) {
                return { ok: false, action, active_state: 'unknown', error: prop_err || 'Properties unavailable' };
            }
            const unpack_str = (v, def = '') => (typeof v?.unpack === 'function' ? String(v.unpack()) : String(v ?? def));
            const active_state = unpack_str(props.ActiveState, 'inactive');
            return {
                ok: active_state === 'active',
                action,
                active_state,
                sub_state: unpack_str(props.SubState),
                load_state: unpack_str(props.LoadState),
                error: '',
            };
        }
        const method = ACTION_METHODS[action];
        if (!method) return { ok: false, action, active_state: 'unknown', error: `Unknown action: ${action}` };
        const [res, err] = await dbus_session_call_async(
            SYSTEMD_PATH, SYSTEMD_MGR, method, new GLib.Variant('(ss)', [UNIT_NAME, 'replace']), cancel,
        );
        return {
            ok: Boolean(res && !err),
            action,
            active_state: action === 'stop' ? 'inactive' : 'activating',
            error: err,
        };
    }

    destroy() {
        this._destroyed = true;
        this._settings = null;
    }
}
