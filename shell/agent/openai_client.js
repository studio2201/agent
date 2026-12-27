// SPDX-License-Identifier: GPL-3.0-or-later
// Async Soup 3 OpenAI-compatible HTTP client for /v1/models probe and /v1/chat/completions.

import GLib from 'gi://GLib';
import Soup from 'gi://Soup';
import {
    build_chat_payload,
    build_models_url,
    is_safe_env_name,
    parse_chat_response,
    parse_models_response,
    validate_base_url,
} from '../../core/agent/openai_format.js';

const ENCODER = new TextEncoder();
const DECODER = new TextDecoder('utf-8');
const MAX_HTTP_BYTES = 131072;

function concat_chunks(chunks, total) {
    const out = new Uint8Array(total);
    let offset = 0;
    for (const part of chunks) {
        out.set(part, offset);
        offset += part.length;
    }
    return out;
}

function build_endpoint_url(base) {
    if (base.endsWith('/chat/completions')) return base;
    if (base.endsWith('/v1')) return `${base}/chat/completions`;
    return `${base}/v1/chat/completions`;
}

function read_stream_capped(stream, cancel, chunks, total, done) {
    if (cancel?.is_cancelled()) return done(null, 'Cancelled');
    return stream.read_bytes_async(8192, GLib.PRIORITY_DEFAULT, cancel, (_s, res) => {
        let gbytes = null;
        try {
            gbytes = stream.read_bytes_finish(res);
        } catch (err) {
            return done(null, err?.message || 'HTTP read failed');
        }
        if (cancel?.is_cancelled()) return done(null, 'Cancelled');
        if (!gbytes || gbytes.get_size() === 0) return done(concat_chunks(chunks, total), '');
        const data = gbytes.get_data();
        const remaining = MAX_HTTP_BYTES - total;
        if (data.length > remaining) {
            return done(null, 'HTTP response exceeded 128 KiB limit');
        }
        chunks.push(data);
        return read_stream_capped(stream, cancel, chunks, total + data.length, done);
    });
}

function apply_auth_header(msg, settings) {
    const env_name = settings?.api_key_env?.() || '';
    if (!env_name || !is_safe_env_name(env_name)) return;
    const token = GLib.getenv(env_name)?.trim();
    if (token && !/[\r\n\0]/.test(token)) {
        msg.request_headers.append('Authorization', `Bearer ${token}`);
    }
}

export class OpenAIClient {
    constructor(settings) {
        this._settings = settings;
        this._session = new Soup.Session({ timeout: 30 });
        this._probe_session = new Soup.Session({ timeout: 3 });
        this._destroyed = false;
    }

    _send_bounded(session, msg, cancel) {
        return new Promise((resolve) => {
            session.send_async(msg, GLib.PRIORITY_DEFAULT, cancel, (sess, res) => {
                let stream = null;
                let send_err = '';
                try {
                    stream = sess.send_finish(res);
                } catch (err) {
                    send_err = err?.message || 'HTTP request failed';
                }
                if (!stream) return resolve({ ok: false, status: 0, body: '', error: send_err });
                const close_and_resolve = (out) => {
                    stream.close_async(GLib.PRIORITY_DEFAULT, null, null);
                    resolve(out);
                };
                if (this._destroyed || cancel?.is_cancelled()) {
                    return close_and_resolve({ ok: false, status: 0, body: '', error: 'Cancelled' });
                }
                return read_stream_capped(stream, cancel, [], 0, (buf, read_err) => {
                    if (!buf || read_err || this._destroyed || cancel?.is_cancelled()) {
                        return close_and_resolve({ ok: false, status: 0, body: '', error: read_err || 'Cancelled' });
                    }
                    const status = msg.get_status();
                    const body = DECODER.decode(buf);
                    return close_and_resolve({ ok: status >= 200 && status < 300, status, body, error: '' });
                });
            });
        });
    }

    async probe_async(cancel = null) {
        if (this._destroyed || !this._probe_session || cancel?.is_cancelled()) {
            return { ok: false, models: [], error: 'Cancelled' };
        }
        const base = validate_base_url(this._settings?.api_base_url?.());
        if (!base) return { ok: false, models: [], error: 'Invalid API base URL' };
        const msg = Soup.Message.new('GET', build_models_url(base));
        if (!msg) return { ok: false, models: [], error: 'Failed to construct probe request' };
        msg.set_flags(Soup.MessageFlags.NO_REDIRECT);
        apply_auth_header(msg, this._settings);
        const res = await this._send_bounded(this._probe_session, msg, cancel);
        if (!res.ok) return { ok: false, models: [], error: res.error || `HTTP ${res.status}` };
        return { ok: true, models: parse_models_response(res.body), error: '' };
    }

    async chat_async(prompt, history = [], cancel = null, system_prompt = '') {
        if (this._destroyed || !this._session || cancel?.is_cancelled()) {
            return { ok: false, text: '', error: 'Cancelled' };
        }
        const base = validate_base_url(this._settings?.api_base_url?.());
        if (!base) {
            return { ok: false, text: '', error: 'Invalid API base URL (use https:// or loopback http://)' };
        }
        const msg = Soup.Message.new('POST', build_endpoint_url(base));
        if (!msg) return { ok: false, text: '', error: 'Failed to construct HTTP request' };
        msg.set_flags(Soup.MessageFlags.NO_REDIRECT);
        const model = this._settings?.api_model?.() || 'ore-nano';
        const payload = build_chat_payload(model, prompt, history, system_prompt);
        msg.set_request_body_from_bytes('application/json', GLib.Bytes.new(ENCODER.encode(payload)));
        apply_auth_header(msg, this._settings);
        const res = await this._send_bounded(this._session, msg, cancel);
        if (!res.ok) {
            if (!res.status) return { ok: false, text: '', error: res.error || 'Chat endpoint unreachable' };
            const parsed_err = parse_chat_response(res.body);
            const detail = parsed_err.error || `HTTP ${res.status}`;
            return { ok: false, text: '', error: `HTTP ${res.status}: ${detail}` };
        }
        return parse_chat_response(res.body);
    }

    destroy() {
        this._destroyed = true;
        if (this._session) {
            this._session.abort();
            this._session = null;
        }
        if (this._probe_session) {
            this._probe_session.abort();
            this._probe_session = null;
        }
        this._settings = null;
    }
}
