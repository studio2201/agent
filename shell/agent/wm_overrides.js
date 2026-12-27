// SPDX-License-Identifier: GPL-3.0-or-later
// Suppresses and restores conflicting stock GNOME accelerators without Gio.Settings.delay().

import Gio from 'gi://Gio';
import { norm_accel, restore_claimed_accels, strip_claimed_accels } from '../../core/agent/window_layout.js';

const CLAIMED_SCHEMA_KEYS = Object.freeze({
    'org.gnome.desktop.wm.keybindings': Object.freeze([
        'switch-input-source', 'switch-input-source-backward',
    ]),
    'org.gnome.shell.keybindings': Object.freeze(['toggle-application-view']),
});

function same_accels(a, b) {
    return a.length === b.length && a.every((v, i) => v === b[i]);
}

export class WmOverrides {
    constructor(settings) {
        this._settings = settings;
        this._schemas = new Map();
    }

    _schema(id) {
        if (!this._schemas.has(id)) {
            try {
                this._schemas.set(id, new Gio.Settings({ schema_id: id }));
            } catch (err) {
                console.warn(`[agent] Stock schema ${id} unavailable: ${err}`);
                this._schemas.set(id, null);
            }
        }
        return this._schemas.get(id);
    }

    _read_snapshot() {
        try {
            const parsed = JSON.parse(this._settings.wm_overrides() || '{}');
            return parsed && typeof parsed === 'object' ? parsed : {};
        } catch (_err) {
            return {};
        }
    }

    _write_snapshot(snap) {
        this._settings.set_wm_overrides(JSON.stringify(snap));
    }

    apply(shortcuts) {
        const claimed = (Array.isArray(shortcuts) ? shortcuts : []).map((s) => String(s || '').trim()).filter(Boolean);
        if (claimed.length === 0) {
            this.restore();
            return;
        }
        const claimed_set = new Set(claimed.map(norm_accel));
        const prior = this._read_snapshot();
        const next_snap = {};
        const pending_writes = [];

        for (const [id, keys] of Object.entries(CLAIMED_SCHEMA_KEYS)) {
            const gs = this._schema(id);
            if (!gs) continue;
            for (const key of keys) {
                const live = gs.get_strv(key);
                const prev_orig = prior[id]?.[key];
                const stripped = strip_claimed_accels(live, claimed);
                const hit = live.some((accel) => claimed_set.has(norm_accel(accel)));
                if (!hit && !Array.isArray(prev_orig)) continue;
                const orig = Array.isArray(prev_orig) ? prev_orig : live;
                if (same_accels(live, stripped) && !Array.isArray(prev_orig)) continue;
                next_snap[id] ??= {};
                next_snap[id][key] = orig;
                if (!same_accels(live, stripped)) pending_writes.push([gs, key, stripped]);
            }
        }
        // Snapshot first so a crash cannot lose the user's original bindings.
        this._write_snapshot(next_snap);
        for (const [gs, key, val] of pending_writes) gs.set_strv(key, val);
    }

    restore() {
        const snap = this._read_snapshot();
        const ids = Object.keys(snap);
        if (ids.length === 0) return;
        const current_claimed = this._settings.toggle_shortcut();
        for (const id of ids) {
            const gs = this._schema(id);
            if (!gs || !snap[id] || typeof snap[id] !== 'object') continue;
            for (const [key, orig] of Object.entries(snap[id])) {
                const live = gs.get_strv(key);
                const restored = restore_claimed_accels(live, orig, current_claimed);
                if (restored !== null) gs.set_strv(key, restored);
            }
        }
        this._write_snapshot({});
    }

    destroy() {
        this._schemas.clear();
        this._settings = null;
    }
}
