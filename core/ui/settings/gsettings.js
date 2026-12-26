// SPDX-License-Identifier: GPL-3.0-or-later
// Typed wrapper (ExtensionSettings) around Agent GSettings schema keys and defaults.

import { PROMPT_MODES } from '../../agent/protocol.js';
import { is_safe_env_name } from '../../agent/openai_format.js';

const DEFAULT_FALLBACK_URL = 'http://127.0.0.1:11434/v1';
const DEFAULT_FALLBACK_MODEL = 'ore-nano';
const DEFAULT_BORDER_COLOR = 'rgba(255, 0, 0, 1)';
const DEFAULT_SHORTCUT = Object.freeze(['<Super>a']);

const BOOL_KEYS = Object.freeze([
    'show-label',
    'fallback-enabled',
    'show-border',
]);

export const UINT_BOUNDS = Object.freeze({
    'panel-order': Object.freeze([0, 10, 0]),
    'daemon-port': Object.freeze([0, 65535, 0]),
    'popover-width': Object.freeze([360, 720, 460]),
    'border-width': Object.freeze([1, 8, 2]),
    'border-radius': Object.freeze([0, 24, 12]),
});

export class ExtensionSettings {
    constructor(gio_settings) {
        this.ext = gio_settings;
        this._cache = new Map();
        this._changed_id = this.ext.connect('changed', (_gs, key) => {
            if (key) this._cache.delete(key);
            else this._cache.clear();
        });
        this._bind_bools();
        this._bind_uints();
    }

    _bind_bools() {
        for (const key of BOOL_KEYS) {
            const prop = key.replace(/-/g, '_');
            this[prop] = () => {
                if (!this._cache.has(key)) this._cache.set(key, Boolean(this.ext.get_boolean(key)));
                return this._cache.get(key);
            };
            this[`set_${prop}`] = (v) => {
                const next = Boolean(v);
                if (this[prop]() !== next) this.ext.set_boolean(key, next);
            };
        }
    }

    _bind_uints() {
        for (const [key, [min, max, def]] of Object.entries(UINT_BOUNDS)) {
            const prop = key.replace(/-/g, '_');
            this[prop] = () => {
                if (!this._cache.has(key)) {
                    const raw = Number(this.ext.get_uint(key));
                    const val = Number.isFinite(raw) ? Math.max(min, Math.min(max, Math.round(raw))) : def;
                    this._cache.set(key, val);
                }
                return this._cache.get(key);
            };
            this[`set_${prop}`] = (v) => {
                const num = Number(v);
                const n = Math.round(Number.isFinite(num) ? num : def);
                const clamped = Math.max(min, Math.min(max, n));
                if (this.ext.get_uint(key) !== clamped) this.ext.set_uint(key, clamped);
            };
        }
    }

    _get_str(key, fallback) {
        if (!this._cache.has(key)) {
            const raw = String(this.ext.get_string(key) ?? '').trim();
            this._cache.set(key, raw || fallback);
        }
        return this._cache.get(key);
    }

    _set_str(key, value) {
        if (this.ext.get_string(key) !== value) this.ext.set_string(key, value);
    }

    toggle_shortcut() {
        if (!this._cache.has('toggle-shortcut')) {
            const raw = this.ext.get_strv('toggle-shortcut');
            const list = Array.isArray(raw) ? raw.map((s) => String(s || '').trim()).filter(Boolean) : [];
            this._cache.set('toggle-shortcut', list);
        }
        return this._cache.get('toggle-shortcut').slice();
    }

    set_toggle_shortcut(list) {
        const next = Array.isArray(list) ? list.map((s) => String(s || '').trim()).filter(Boolean) : [];
        const cur = this.toggle_shortcut();
        if (next.length === cur.length && next.every((v, i) => v === cur[i])) return;
        this.ext.set_strv('toggle-shortcut', next);
    }

    fallback_base_url() { return this._get_str('fallback-base-url', DEFAULT_FALLBACK_URL); }
    set_fallback_base_url(v) {
        const next = String(v ?? '').trim() || DEFAULT_FALLBACK_URL;
        this._set_str('fallback-base-url', next);
    }

    fallback_model() { return this._get_str('fallback-model', DEFAULT_FALLBACK_MODEL); }
    set_fallback_model(v) {
        const next = String(v ?? '').trim() || DEFAULT_FALLBACK_MODEL;
        this._set_str('fallback-model', next);
    }

    fallback_api_key_env() {
        if (!this._cache.has('fallback-api-key-env')) {
            const raw = String(this.ext.get_string('fallback-api-key-env') ?? '').trim();
            this._cache.set('fallback-api-key-env', is_safe_env_name(raw) ? raw : '');
        }
        return this._cache.get('fallback-api-key-env');
    }

    set_fallback_api_key_env(v) {
        const raw = String(v ?? '').trim();
        const next = is_safe_env_name(raw) ? raw : '';
        this._set_str('fallback-api-key-env', next);
    }

    default_prompt_mode() {
        if (!this._cache.has('default-prompt-mode')) {
            const raw = String(this.ext.get_string('default-prompt-mode') ?? '').trim().toLowerCase();
            this._cache.set('default-prompt-mode', PROMPT_MODES.includes(raw) ? raw : 'ask');
        }
        return this._cache.get('default-prompt-mode');
    }

    set_default_prompt_mode(v) {
        const raw = String(v ?? '').trim().toLowerCase();
        const next = PROMPT_MODES.includes(raw) ? raw : 'ask';
        this._set_str('default-prompt-mode', next);
    }

    border_color_rgba() { return this._get_str('border-color-rgba', DEFAULT_BORDER_COLOR); }
    set_border_color_rgba(v) {
        const next = String(v ?? '').trim() || DEFAULT_BORDER_COLOR;
        this._set_str('border-color-rgba', next);
    }

    reset_defaults() {
        this.set_panel_order(0);
        this.set_show_label(true);
        this.set_toggle_shortcut(DEFAULT_SHORTCUT);
        this.set_daemon_port(0);
        this.set_fallback_enabled(true);
        this.set_fallback_base_url(DEFAULT_FALLBACK_URL);
        this.set_fallback_model(DEFAULT_FALLBACK_MODEL);
        this.set_fallback_api_key_env('');
        this.set_default_prompt_mode('ask');
        this.set_popover_width(460);
        this.set_show_border(true);
        this.set_border_color_rgba(DEFAULT_BORDER_COLOR);
        this.set_border_width(2);
        this.set_border_radius(12);
    }

    watch_keys(keys, cb, signals = null) {
        const connected = [];
        for (const key of keys) {
            const id = this.ext.connect(`changed::${key}`, () => cb(key));
            const pair = [this.ext, id];
            connected.push(pair);
            if (Array.isArray(signals)) signals.push(pair);
        }
        return connected;
    }

    destroy() {
        if (this._changed_id && this.ext) {
            this.ext.disconnect(this._changed_id);
            this._changed_id = 0;
        }
        this._cache.clear();
    }
}
