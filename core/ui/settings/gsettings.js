// SPDX-License-Identifier: GPL-3.0-or-later
// Typed wrapper (ExtensionSettings) around Agent GSettings schema keys and defaults.

import { DEFAULT_HEIGHT_PCT, DEFAULT_WIDTH_PCT } from '../../agent/window_layout.js';

const DEFAULT_SHORTCUT = Object.freeze(['<Super>space']);
const DEFAULT_EXTRA_ARGS = '--agent';
const DEFAULT_WM_OVERRIDES = '{}';

const BOOL_KEYS = Object.freeze(['always-on-top']);

export const UINT_BOUNDS = Object.freeze({
    'panel-order': Object.freeze([0, 10, 0]),
    'window-width-pct': Object.freeze([40, 95, DEFAULT_WIDTH_PCT]),
    'window-height-pct': Object.freeze([40, 95, DEFAULT_HEIGHT_PCT]),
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

    agent_extra_args() { return this._get_str('agent-extra-args', DEFAULT_EXTRA_ARGS); }
    set_agent_extra_args(v) {
        const next = String(v ?? '').trim() || DEFAULT_EXTRA_ARGS;
        this._set_str('agent-extra-args', next);
    }

    wm_overrides() { return this._get_str('wm-overrides', DEFAULT_WM_OVERRIDES); }
    set_wm_overrides(v) {
        const next = String(v ?? '').trim() || DEFAULT_WM_OVERRIDES;
        this._set_str('wm-overrides', next);
    }

    left_click_action() { return this._get_str('left-click-action', 'toggle-agent'); }
    set_left_click_action(v) { this._set_str('left-click-action', String(v || 'toggle-agent')); }

    right_click_action() { return this._get_str('right-click-action', 'open-menu'); }
    set_right_click_action(v) { this._set_str('right-click-action', String(v || 'open-menu')); }

    middle_click_action() { return this._get_str('middle-click-action', 'new-window'); }
    set_middle_click_action(v) { this._set_str('middle-click-action', String(v || 'new-window')); }

    reset_defaults() {
        this.set_panel_order(0);
        this.set_toggle_shortcut(DEFAULT_SHORTCUT);
        this.set_window_width_pct(DEFAULT_WIDTH_PCT);
        this.set_window_height_pct(DEFAULT_HEIGHT_PCT);
        this.set_always_on_top(true);
        this.set_agent_extra_args(DEFAULT_EXTRA_ARGS);
        this.set_left_click_action('toggle-agent');
        this.set_right_click_action('open-menu');
        this.set_middle_click_action('new-window');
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
