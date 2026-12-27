// SPDX-License-Identifier: GPL-3.0-or-later
// Main GNOME Shell controller wiring panel button, popover, AgentStore, HTTP API, and settings.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { trim_transcript } from '../../core/agent/openai_format.js';
import { format_status_badge } from '../../core/agent/panel_style.js';
import { build_system_prompt } from '../../core/agent/protocol.js';
import { ExtensionSettings } from '../../core/ui/settings/gsettings.js';
import { AgentChatPopover } from '../ui/chat_popover.js';
import { AgentPanelButton } from '../ui/panel_button.js';
import { AgentStore } from './agent_store.js';
import { open_agent_dir, open_tui } from './app_launcher.js';
import { OpenAIClient } from './openai_client.js';
import { PopoverViews } from './popover_views.js';

const KEYBINDING_NAME = 'toggle-shortcut';
const STYLE_KEYS = ['popover-width', 'show-border', 'border-color-rgba', 'border-width', 'border-radius'];
const NET_KEYS = ['api-base-url', 'api-model', 'api-key-env'];

export class AgentManager {
    constructor(ext) {
        this._ext = ext;
        this._settings = new ExtensionSettings(ext.getSettings());
        this._store = new AgentStore();
        this._openai = new OpenAIClient(this._settings);
        Object.assign(this, {
            _signals: [], _destroyed: false, _cancel: new Gio.Cancellable(), _req_cancel: null,
            _poll_id: 0, _focus_idle_id: 0, _status_seq: 0, _current_style: null, _current_theme: null,
            _loading_theme: false, _scale_factor: 1, _history: [], _state: null, _probe: null,
            _gateway_running: false, _active_tab: 'chat',
            _mode: this._settings.default_prompt_mode(),
            _status: { state: 'offline', presence: 'ambient', model: '' },
        });
        this._init_theme(); this._init_ui(); this._bind_settings();
        Main.wm.addKeybinding(KEYBINDING_NAME, this._settings.ext, Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
            Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW | Shell.ActionMode.POPUP, () => this._toggle_popover());
        this._refresh_status(); this._schedule_poll(60);
    }
    _connect(obj, sig, fn) { if (obj) this._signals.push([obj, obj.connect(sig, fn)]); }
    _init_theme() {
        this._set_theme(true);
        const ctx = St.ThemeContext.get_for_stage(global.stage);
        this._scale_factor = ctx.scale_factor || 1;
        this._connect(ctx, 'changed', () => {
            if (this._loading_theme || this._destroyed) return;
            const theme = ctx.get_theme();
            const ok = this._current_style && theme?.get_custom_stylesheets().some((f) => f.equal(this._current_style));
            if (ok) this._current_theme = theme;
            else this._set_theme(true);
            this._popover?.apply_style();
        });
        this._connect(ctx, 'notify::scale-factor', () => {
            if (!this._destroyed) { this._scale_factor = ctx.scale_factor || 1; this._popover?.apply_style(); }
        });
    }
    _set_theme(load) {
        if (this._loading_theme) return;
        const was_loading = this._loading_theme;
        this._loading_theme = true;
        try {
            const ctx = St.ThemeContext.get_for_stage(global.stage);
            if (this._current_style) (this._current_theme ?? ctx.get_theme())?.unload_stylesheet(this._current_style);
            this._current_style = this._current_theme = null;
            if (!load) return;
            const file = Gio.File.new_for_path(`${this._ext.path}/ui/stylesheet.css`);
            const theme = ctx.get_theme();
            if (theme && file.query_exists(null)) {
                theme.load_stylesheet(file); this._current_style = file; this._current_theme = theme;
            }
        } catch (err) { console.error('[agent] Stylesheet sync failed:', err); }
        finally { this._loading_theme = was_loading; }
    }
    _init_ui() {
        const close_and = (fn) => () => { this._button?.get_popover_menu()?.close({ animate: false }); fn(); };
        const on_err = (err) => this._popover?.append_message('error', err);
        const shared = {
            on_gateway_toggle: () => this._toggle_gateway(),
            on_open_tui: close_and(() => open_tui(on_err)),
            on_open_swarm: close_and(() => open_tui(on_err, ['--swarm'])),
            on_open_dir: close_and(() => open_agent_dir(on_err)),
            on_open_prefs: close_and(() => this._ext?.openPreferences()),
        };
        this._views = new PopoverViews({
            on_refresh_stack: () => this._refresh_status(),
            on_add_cron: (line) => this._save_action(() => this._store.append_cron_async(line, this._cancel)),
            on_save_soul: (text) => this._save_action(() => this._store.save_soul_async(text, this._cancel)),
            on_save_memory: (text) => this._save_action(() => this._store.save_memory_async(text, this._cancel)),
            on_refresh_memory: () => this._refresh_status(),
        });
        this._button = new AgentPanelButton({ ...shared, on_toggle_popover: () => this._toggle_popover() }, this._ext.path);
        const menu = this._button.get_popover_menu();
        this._popover = new AgentChatPopover(menu, this._settings, this._views, {
            ...shared, on_refresh: () => this._refresh_status(), on_cancel: () => this._cancel_request(),
            on_set_presence: (mode) => this._save_action(() => this._store.set_presence_async(mode, this._cancel)),
            on_set_mode: (m) => { this._mode = m; }, on_send: (text) => this._send_prompt(text),
            on_clear: () => { this._history = []; this._popover?.clear_transcript(); },
            on_tab_change: (tab) => { this._active_tab = tab; this._refresh_status(); },
            on_copy_last: () => {
                const t = this._popover?.get_last_assistant();
                if (t) St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, t);
            },
        });
        Main.panel.addToStatusArea(this._ext.uuid, this._button, this._settings.panel_order(), 'left');
        this._button.set_label_visible(this._settings.show_label());
        this._connect(menu, 'open-state-changed', (_m, is_open) => this._on_popover_toggled(is_open));
    }
    _bind_settings() {
        const s = this._settings;
        s.watch_keys(['panel-order'], () => this._reanchor_button(), this._signals);
        s.watch_keys(['show-label'], () => this._button?.set_label_visible(s.show_label()), this._signals);
        s.watch_keys(['default-prompt-mode'], () => {
            this._mode = s.default_prompt_mode(); this._popover?.set_mode(this._mode);
        }, this._signals);
        s.watch_keys(STYLE_KEYS, () => this._popover?.apply_style(), this._signals);
        s.watch_keys(NET_KEYS, () => this._refresh_status(), this._signals);
    }
    _reanchor_button() {
        const [c, box] = [this._button?.container, Main.panel?._leftBox];
        if (!c || !box || c.get_parent() !== box) return;
        box.set_child_at_index(c, Math.min(this._settings.panel_order(), Math.max(0, box.get_n_children() - 1)));
    }
    _toggle_popover() { if (!this._destroyed) this._button?.get_popover_menu()?.toggle(); }
    _on_popover_toggled(is_open) {
        if (this._focus_idle_id) { GLib.Source.remove(this._focus_idle_id); this._focus_idle_id = 0; }
        if (this._destroyed) return;
        this._schedule_poll(is_open ? 15 : 60);
        if (!is_open) return;
        this._button?.close_quick_menu?.();
        this._refresh_status();
        this._focus_idle_id = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._focus_idle_id = 0; if (!this._destroyed) this._popover?.focus_entry(); return GLib.SOURCE_REMOVE;
        });
        GLib.Source.set_name_by_id(this._focus_idle_id, '[agent] focus-entry');
    }
    _schedule_poll(secs) {
        if (this._poll_id) GLib.Source.remove(this._poll_id);
        this._poll_id = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, secs, () => {
            if (this._destroyed) { this._poll_id = 0; return GLib.SOURCE_REMOVE; }
            this._refresh_status(); return GLib.SOURCE_CONTINUE;
        });
        GLib.Source.set_name_by_id(this._poll_id, '[agent] status-poll');
    }
    _apply_status_ui(state, status_obj) {
        if (this._destroyed) return;
        const badge = format_status_badge({ ...status_obj, state });
        this._button?.set_status(state, `OODA Agent · ${badge}`);
        this._button?.set_gateway_running(this._gateway_running);
        this._popover?.set_status(state, badge, this._gateway_running);
        this._popover?.set_presence(status_obj.presence);
    }
    async _refresh_status() {
        if (this._destroyed || this._cancel.is_cancelled()) return;
        const seq = ++this._status_seq;
        const [agent_state, probe] = await Promise.all([
            this._store.read_state_async(this._cancel),
            this._openai.probe_async(this._cancel),
        ]);
        if (this._destroyed || this._cancel.is_cancelled() || seq !== this._status_seq) return;
        this._state = agent_state;
        this._probe = probe;
        this._gateway_running = Boolean(agent_state?.gateway?.ok);
        const ready = this._gateway_running || Boolean(agent_state?.ocode_present || agent_state?.agent_present);
        const state = probe?.ok ? 'online' : (ready ? 'ready' : 'offline');
        const presence = agent_state?.soul?.presence || 'ambient';
        this._status = { state, presence, model: this._settings.api_model() };
        this._apply_status_ui(this._req_cancel ? 'busy' : state, this._status);
        this._views?.update_stack(agent_state, probe);
        this._views?.update_memory(agent_state);
    }
    async _save_action(fn) {
        if (this._destroyed) return;
        const res = await fn();
        if (this._destroyed) return;
        if (!res?.ok) this._popover?.append_message('error', res?.error || 'Failed to update agent file');
        await this._refresh_status();
    }
    async _toggle_gateway() {
        await this._save_action(() => this._store.set_gateway_running_async(!this._gateway_running, this._cancel));
    }
    async _send_prompt(text) {
        const clean = String(text ?? '').trim();
        if (!clean || this._destroyed) return;
        this._cancel_request();
        const req_cancel = new Gio.Cancellable(); this._req_cancel = req_cancel;
        this._popover?.append_message('user', clean); this._popover?.set_busy(true);
        this._apply_status_ui('busy', this._status);
        try {
            const sys_prompt = build_system_prompt(this._state?.soul, this._mode);
            const reply = await this._openai.chat_async(clean, this._history, req_cancel, sys_prompt);
            if (this._destroyed || req_cancel.is_cancelled()) return;
            if (reply.ok && reply.text) {
                this._popover?.append_message('assistant', reply.text);
                this._history = trim_transcript(
                    [...this._history, { role: 'user', content: clean }, { role: 'assistant', content: reply.text }],
                );
            } else {
                const detail = reply.error || 'Chat endpoint unreachable';
                this._popover?.append_message(
                    'error', `${detail}. Configure an OpenAI-compatible API in Settings or click Open TUI.`,
                );
            }
        } finally {
            const is_current = this._req_cancel === req_cancel;
            if (is_current) {
                this._req_cancel = null;
                if (!this._destroyed) { this._popover?.set_busy(false); this._refresh_status(); }
            }
        }
    }
    _cancel_request() {
        if (!this._req_cancel) return;
        this._req_cancel.cancel(); this._req_cancel = null;
        this._popover?.set_busy(false); this._apply_status_ui(this._status.state, this._status);
    }
    destroy() {
        if (this._destroyed) return;
        this._destroyed = true;
        this._req_cancel?.cancel(); this._req_cancel = null; this._cancel.cancel();
        if (this._focus_idle_id) { GLib.Source.remove(this._focus_idle_id); this._focus_idle_id = 0; }
        if (this._poll_id) { GLib.Source.remove(this._poll_id); this._poll_id = 0; }
        try { Main.wm.removeKeybinding(KEYBINDING_NAME); } catch (_e) { /* removed */ }
        this._set_theme(false);
        for (const [obj, id] of this._signals) { try { obj.disconnect(id); } catch (_e) { /* finalized */ } }
        this._signals.length = 0;
        this._views?.destroy(); this._popover?.destroy(); this._button?.destroy_button();
        this._store?.destroy(); this._openai?.destroy(); this._settings?.destroy();
        this._popover = this._views = this._button = this._store = this._openai = this._settings = this._ext = null;
    }
}
