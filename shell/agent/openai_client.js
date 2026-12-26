// SPDX-License-Identifier: GPL-3.0-or-later
// Async Soup 3 OpenAI-compatible HTTP fallback client with bounded 128 KiB reads.

import GLib from 'gi://GLib';
import Soup from 'gi://Soup';
import {
    build_chat_payload,
    is_safe_env_name,
    parse_chat_response,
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
            return done(null, 'Fallback HTTP response exceeded 128 KiB limit');
        }
        chunks.push(data);
        return read_stream_capped(stream, cancel, chunks, total + data.length, done);
    });
}

export class OpenAIClient {
    constructor(settings) {
        this._settings = settings;
        this._session = new Soup.Session({ timeout: 30 });
        this._destroyed = false;
    }

    async chat_async(prompt, history = [], cancel = null) {
        if (this._destroyed || !this._session || cancel?.is_cancelled()) {
            return { ok: false, text: '', error: 'Cancelled' };
        }
        const base = validate_base_url(this._settings?.fallback_base_url?.());
        if (!base) {
            return { ok: false, text: '', error: 'Invalid fallback base URL (use https:// or loopback http://)' };
        }
        const url = build_endpoint_url(base);
        const msg = Soup.Message.new('POST', url);
        if (!msg) return { ok: false, text: '', error: 'Failed to construct HTTP request' };
        msg.set_flags(Soup.MessageFlags.NO_REDIRECT);
        const model = this._settings?.fallback_model?.() || 'ore-nano';
        const payload = build_chat_payload(model, prompt, history);
        msg.set_request_body_from_bytes('application/json', GLib.Bytes.new(ENCODER.encode(payload)));
        const env_name = this._settings?.fallback_api_key_env?.() || '';
        if (env_name && is_safe_env_name(env_name)) {
            const token = GLib.getenv(env_name)?.trim();
            if (token && !/[\r\n\0]/.test(token)) msg.request_headers.append('Authorization', `Bearer ${token}`);
        }
        return new Promise((resolve) => {
            this._session.send_async(msg, GLib.PRIORITY_DEFAULT, cancel, (sess, res) => {
                let stream = null;
                let send_err = '';
                try {
                    stream = sess.send_finish(res);
                } catch (err) {
                    send_err = err?.message || 'HTTP request failed';
                }
                if (!stream) return resolve({ ok: false, text: '', error: send_err });
                const close_and_resolve = (out) => {
                    stream.close_async(GLib.PRIORITY_DEFAULT, null, null);
                    resolve(out);
                };
                if (this._destroyed || cancel?.is_cancelled()) {
                    return close_and_resolve({ ok: false, text: '', error: 'Cancelled' });
                }
                return read_stream_capped(stream, cancel, [], 0, (buf, read_err) => {
                    if (!buf || read_err || this._destroyed || cancel?.is_cancelled()) {
                        return close_and_resolve({ ok: false, text: '', error: read_err || 'Cancelled' });
                    }
                    const status = msg.get_status();
                    const body = DECODER.decode(buf);
                    if (status < 200 || status >= 300) {
                        const parsed_err = parse_chat_response(body);
                        const detail = parsed_err.error || `HTTP ${status}`;
                        return close_and_resolve({ ok: false, text: '', error: `HTTP ${status}: ${detail}` });
                    }
                    return close_and_resolve(parse_chat_response(body));
                });
            });
        });
    }

    destroy() {
        this._destroyed = true;
        if (this._session) {
            this._session.abort();
            this._session = null;
        }
        this._settings = null;
    }
}
