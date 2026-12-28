// SPDX-License-Identifier: GPL-3.0-or-later
// Controller wiring the icon-only top-bar button and Super+Space floating ooda-ocode window.

import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {
    compute_centered_rect, is_matching_terminal, parse_extra_args,
} from '../../core/agent/window_layout.js';
import { ExtensionSettings } from '../../core/ui/settings/gsettings.js';
import { AgentPanelButton } from '../ui/panel_button.js';
import { launch_agent_terminal } from './app_launcher.js';
import { WmOverrides } from './wm_overrides.js';

const KEYBINDING_NAME = 'toggle-shortcut';
const LAUNCH_TIMEOUT_SECS = 6;
const SETTLE_DELAY_MS = 150;

export class AgentManager {
    constructor(ext) {
        this._ext = ext;
        this._settings = new ExtensionSettings(ext.getSettings());
        this._wm_overrides = new WmOverrides(this._settings);
        Object.assign(this, {
            _signals: [], _win_signals: [], _watch_signals: [], _map_sigs: [], _destroyed: false,
            _keybinding_added: false, _agent_win: null, _pending_match_ids: null,
            _pending_timeout_id: 0, _settle_id: 0,
        });
        this._button = new AgentPanelButton({
            on_toggle_agent: () => this._toggle_agent(), on_new_window: () => this._launch_new_window(),
            on_open_prefs: () => this._ext?.openPreferences(),
            get_click_action: (slot) => (slot === 'left' ? this._settings.left_click_action()
                : (slot === 'right' ? this._settings.right_click_action() : this._settings.middle_click_action())),
        }, this._ext.path);
        Main.panel.addToStatusArea(this._ext.uuid, this._button, this._settings.panel_order(), 'right');
        this._button.set_window_visible(false);
        this._register_shortcut();
        this._signals.push([
            global.display, global.display.connect('window-created', (_d, win) => this._on_window_created(win)),
        ]);
        this._settings.watch_keys(['panel-order'], () => this._reanchor_button(), this._signals);
        this._settings.watch_keys(['toggle-shortcut'], () => this._on_shortcut_changed(), this._signals);
        this._settings.watch_keys(['window-width-pct', 'window-height-pct'], () => {
            if (this._agent_win?.mapped && !this._agent_win.minimized) this._center_window(this._agent_win);
        }, this._signals);
        this._settings.watch_keys(['always-on-top'], () => this._sync_above(), this._signals);
    }

    _reanchor_button() {
        const c = this._button?.container, box = Main.panel?._rightBox;
        if (!c || !box || c.get_parent() !== box) return;
        box.set_child_at_index(c, Math.min(this._settings.panel_order(), Math.max(0, box.get_n_children() - 1)));
    }

    _register_shortcut() {
        if (this._keybinding_added) {
            try { Main.wm.removeKeybinding(KEYBINDING_NAME); } catch (_e) { /* already removed */ }
            this._keybinding_added = false;
        }
        this._wm_overrides.apply(this._settings.toggle_shortcut());
        Main.wm.addKeybinding(
            KEYBINDING_NAME, this._settings.ext, Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
            Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW, () => this._toggle_agent(),
        );
        this._keybinding_added = true;
    }

    _on_shortcut_changed() {
        if (this._destroyed) return;
        this._wm_overrides.restore();
        this._register_shortcut();
    }

    _launch_new_window() {
        if (this._destroyed) return;
        if (Main.overview.visible) Main.overview.hide();
        launch_agent_terminal(parse_extra_args(this._settings.agent_extra_args()),
            (err) => console.error(`[agent] New window failed: ${err}`));
    }

    _toggle_agent() {
        if (this._destroyed) return;
        const win = this._agent_win;
        if (win) {
            if (global.display.focus_window === win && !win.minimized) {
                win.minimize();
                this._button?.set_window_visible(false);
                return;
            }
            if (Main.overview.visible) Main.overview.hide();
            win.unminimize();
            if (win.mapped) {
                const ws = global.workspace_manager?.get_active_workspace?.();
                if (ws && !win.located_on_workspace?.(ws)) win.change_workspace(ws);
                this._sync_above();
                this._center_window(win);
                win.activate(global.get_current_time());
            }
            this._button?.set_window_visible(true);
            return;
        }
        if (Main.overview.visible) Main.overview.hide();
        this._clear_pending();
        const extra = parse_extra_args(this._settings.agent_extra_args());
        const res = launch_agent_terminal(extra, (err) => console.error(`[agent] Launch failed: ${err}`));
        if (!res.ok) return;
        this._pending_match_ids = res.match_ids;
        this._pending_timeout_id = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, LAUNCH_TIMEOUT_SECS, () => {
            this._pending_timeout_id = 0;
            this._clear_pending();
            return GLib.SOURCE_REMOVE;
        });
        GLib.Source.set_name_by_id(this._pending_timeout_id, '[agent] launch-timeout');
    }

    _on_window_created(win) {
        if (this._destroyed || !this._pending_match_ids || !win) return;
        if (win.get_window_type() !== Meta.WindowType.NORMAL || this._try_claim(win)) return;
        const on_meta = () => { if (!this._destroyed && this._pending_match_ids) this._try_claim(win); };
        for (const sig of ['notify::wm-class', 'notify::gtk-application-id', 'notify::title']) {
            this._watch_signals.push([win, win.connect(sig, on_meta)]);
        }
        for (const sig of ['unmanaging', 'unmanaged']) {
            this._watch_signals.push([win, win.connect(sig, () => this._drop_watchers(win))]);
        }
    }

    _drop_watchers(target) {
        const keep = [];
        for (const pair of this._watch_signals) {
            if (!target || pair[0] === target) {
                try { pair[0].disconnect(pair[1]); } catch (_e) { /* finalized */ }
            } else keep.push(pair);
        }
        this._watch_signals = keep;
    }

    _try_claim(win) {
        if (!this._pending_match_ids) return false;
        const matched = win.get_title() === 'OODA Agent' ||
            is_matching_terminal(win.get_wm_class(), win.get_gtk_application_id(), this._pending_match_ids);
        if (!matched) return false;
        this._claim_window(win);
        return true;
    }

    _claim_window(win) {
        this._clear_pending();
        this._release_window();
        this._agent_win = win;
        this._win_signals.push(
            [win, win.connect('notify::minimized', () => this._button?.set_window_visible(!win.minimized))],
            [win, win.connect('unmanaging', () => this._release_window())],
            [win, win.connect('unmanaged', () => this._release_window())],
        );
        const finish_place = () => {
            if (this._destroyed || this._agent_win !== win || !win.mapped) return;
            this._clear_map_sigs();
            this._sync_above();
            this._center_window(win);
            win.activate(global.get_current_time());
            this._button?.set_window_visible(!win.minimized);
            this._schedule_settle(win);
        };
        if (win.mapped) {
            finish_place();
            return;
        }
        this._map_sigs.push([win, win.connect('shown', finish_place)]);
        if (global.window_manager) {
            const id = global.window_manager.connect('map', (_wm, a) => {
                if (a?.get_meta_window?.() === win) finish_place();
            });
            this._map_sigs.push([global.window_manager, id]);
        }
    }

    _schedule_settle(win) {
        if (this._settle_id) GLib.Source.remove(this._settle_id);
        this._settle_id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, SETTLE_DELAY_MS, () => {
            this._settle_id = 0;
            if (!this._destroyed && this._agent_win === win && win.mapped && !win.minimized) {
                this._sync_above();
                this._center_window(win);
                win.activate(global.get_current_time());
            }
            return GLib.SOURCE_REMOVE;
        });
        GLib.Source.set_name_by_id(this._settle_id, '[agent] window-settle');
    }

    _center_window(win) {
        if (!win) return;
        const mon = global.display.get_current_monitor();
        const safe_mon = mon >= 0 ? mon : Main.layoutManager.primaryIndex;
        const work_area = Main.layoutManager.getWorkAreaForMonitor(safe_mon);
        if (!work_area) return;
        const rect = compute_centered_rect(
            work_area, this._settings.window_width_pct(), this._settings.window_height_pct(),
        );
        if (win.get_monitor() !== safe_mon) win.move_to_monitor(safe_mon);
        if (win.is_maximized?.()) win.unmaximize();
        const cur = win.get_frame_rect?.();
        if (cur && Math.abs(cur.x - rect.x) <= 1 && Math.abs(cur.y - rect.y) <= 1
            && Math.abs(cur.width - rect.width) <= 1 && Math.abs(cur.height - rect.height) <= 1) return;
        win.move_resize_frame(true, rect.x, rect.y, rect.width, rect.height);
    }

    _sync_above() {
        const win = this._agent_win;
        if (!win || !win.mapped) return;
        if (this._settings.always_on_top()) win.make_above();
        else win.unmake_above();
    }

    _clear_pending() {
        this._pending_match_ids = null;
        if (this._pending_timeout_id) {
            GLib.Source.remove(this._pending_timeout_id);
            this._pending_timeout_id = 0;
        }
        this._drop_watchers(null);
    }

    _clear_map_sigs() {
        for (const [obj, id] of this._map_sigs) { try { obj.disconnect(id); } catch (_e) { /* destroyed */ } }
        this._map_sigs.length = 0;
    }

    _release_window() {
        this._clear_map_sigs();
        if (this._settle_id) { GLib.Source.remove(this._settle_id); this._settle_id = 0; }
        for (const [obj, id] of this._win_signals) { try { obj.disconnect(id); } catch (_e) { /* finalized */ } }
        this._win_signals.length = 0; this._agent_win = null; this._button?.set_window_visible(false);
    }

    destroy() {
        if (this._destroyed) return;
        this._destroyed = true;
        this._clear_pending();
        this._release_window();
        if (this._keybinding_added) {
            try { Main.wm.removeKeybinding(KEYBINDING_NAME); } catch (_e) { /* removed */ }
            this._keybinding_added = false;
        }
        this._wm_overrides?.restore();
        for (const [obj, id] of this._signals) {
            try { obj.disconnect(id); } catch (_e) { /* finalized */ }
        }
        this._signals.length = 0;
        this._button?.destroy_button();
        this._wm_overrides?.destroy();
        this._settings?.destroy();
        this._button = this._wm_overrides = this._settings = this._ext = null;
    }
}
