// SPDX-License-Identifier: GPL-3.0-or-later
// Main GNOME Shell controller wiring panel button, popover, daemon, fallback, and settings.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { trim_transcript, validate_base_url } from '../../core/agent/openai_format.js';
import { format_status_badge } from '../../core/agent/panel_style.js';
import { DEFAULT_DAEMON_PORT, build_prompt_frame, parse_status_line, parse_tasks_response } from '../../core/agent/protocol.js';
import { ExtensionSettings } from '../../core/ui/settings/gsettings.js';
import { AgentChatPopover } from '../ui/chat_popover.js';
import { AgentPanelButton } from '../ui/panel_button.js';
import { open_tui, open_wui } from './app_launcher.js';
import { DaemonClient } from './daemon_client.js';
import { OpenAIClient } from './openai_client.js';
import { PopoverViews } from './popover_views.js';

const KEYBINDING_NAME = 'toggle-shortcut';
const STYLE_KEYS = ['popover-width', 'show-border', 'border-color-rgba', 'border-width', 'border-radius'];
const NET_KEYS = ['daemon-port', 'fallback-enabled', 'fallback-base-url', 'fallback-model'];

export class AgentManager {
    constructor(ext) {
        this._ext = ext;
        this._settings = new ExtensionSettings(ext.getSettings());
        this._daemon = new DaemonClient(this._settings);
        this._openai = new OpenAIClient(this._settings);
        Object.assign(this, {
            _signals: [], _destroyed: false, _cancel: new Gio.Cancellable(), _req_cancel: null,
            _poll_id: 0, _focus_idle_id: 0, _status_seq: 0, _current_style: null, _current_theme: null,
            _loading_theme: false, _scale_factor: 1, _history: [], _online: false,
            _daemon_running: false, _last_port: DEFAULT_DAEMON_PORT, _active_tab: 'chat',
            _mode: this._settings.default_prompt_mode(),
            _status: { state: 'offline', level: 'observe', provider: '' },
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
            on_daemon_toggle: () => this._toggle_daemon(), on_open_tui: close_and(() => open_tui(on_err)),
            on_open_wui: close_and(() => open_wui(this._last_port, on_err)),
            on_open_prefs: close_and(() => this._ext?.openPreferences()),
        };
        this._views = new PopoverViews({
            on_action: (cmd) => (cmd === 'tasks' ? this._refresh_active() : this._run_daemon_cmd(cmd, 'tasks')),
            on_assign: (goal) => this._run_daemon_cmd(`assign ${goal}`, 'tasks'),
            on_save_soul: (text) => this._run_daemon_cmd(`soul set ${text}`, 'memory'),
            on_save_ledger: (text) => this._run_daemon_cmd(`ledger set ${text}`, 'memory'),
            on_refresh_memory: () => this._refresh_active(),
        });
        this._button = new AgentPanelButton({ ...shared, on_toggle_popover: () => this._toggle_popover() }, this._ext.path);
        const menu = this._button.get_popover_menu();
        this._popover = new AgentChatPopover(menu, this._settings, this._views, {
            ...shared, on_refresh: () => this._refresh_active(), on_cancel: () => this._cancel_request(),
            on_set_level: (lvl) => this._run_daemon_cmd(`level ${lvl}`, 'status'),
            on_set_mode: (m) => { this._mode = m; }, on_send: (text) => this._send_prompt(text),
            on_clear: () => { this._history = []; this._popover?.clear_transcript(); },
            on_tab_change: (tab) => { this._active_tab = tab; this._refresh_active(); },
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
        this._refresh_active();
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
        this._button?.set_daemon_running(this._daemon_running);
        this._popover?.set_status(state, badge, this._daemon_running);
        this._popover?.set_level(this._online ? status_obj.level : '', this._online);
    }
    async _refresh_status() {
        if (this._destroyed || this._cancel.is_cancelled()) return;
        const seq = ++this._status_seq;
        const [res, svc] = await Promise.all([
            this._daemon.request_async('status', this._cancel),
            this._daemon.service_action_async('status', this._cancel),
        ]);
        if (this._destroyed || this._cancel.is_cancelled() || seq !== this._status_seq) return;
        if (res.port > 0) this._last_port = res.port;
        const parsed = parse_status_line(res.ok ? res.text : '');
        this._online = Boolean(res.ok && parsed.ok);
        this._daemon_running = Boolean(this._online || svc?.ok);
        const fb = this._settings.fallback_enabled() && Boolean(validate_base_url(this._settings.fallback_base_url()));
        const state = this._online ? 'online' : (fb ? 'fallback' : 'offline');
        this._status = { ...parsed, state, model: this._settings.fallback_model() };
        this._apply_status_ui(this._req_cancel ? 'busy' : state, this._status);
    }
    async _refresh_active() {
        await this._refresh_status();
        if (this._destroyed) return;
        if (this._active_tab === 'tasks') await this._refresh_tasks();
        else if (this._active_tab === 'memory') await this._refresh_memory();
    }
    async _refresh_tasks() {
        const res = this._online ? await this._daemon.request_async('tasks', this._cancel) : { ok: false, text: '' };
        if (!this._destroyed) this._views?.update_tasks(res.ok ? parse_tasks_response(res.text) : [], this._online);
    }
    async _refresh_memory() {
        const cmds = this._online ? ['memory', 'models', 'soul', 'ledger'] : [];
        const [gateway, ...res] = await Promise.all([
            this._daemon.read_gateway_async(this._cancel), ...cmds.map((c) => this._daemon.request_async(c, this._cancel)),
        ]);
        if (this._destroyed) return;
        this._views?.update_memory({
            gateway, memory: res[0]?.ok ? res[0].text : '', models: res[1]?.ok ? res[1].text : '',
            soul: res[2]?.ok ? res[2].text : undefined, ledger: res[3]?.ok ? res[3].text : undefined,
        }, this._online);
    }
    async _run_daemon_cmd(cmd, after) {
        if (this._destroyed) return;
        const res = await this._daemon.request_async(cmd, this._cancel);
        if (this._destroyed) return;
        if (!res.ok) this._popover?.append_message('error', res.error || 'Daemon command failed');
        if (after === 'tasks') await this._refresh_tasks();
        else if (after === 'memory') await this._refresh_memory();
        else await this._refresh_status();
    }
    async _send_prompt(text) {
        const frame = build_prompt_frame(this._mode, text);
        if (!frame || this._destroyed) return;
        this._cancel_request();
        const req_cancel = new Gio.Cancellable(); this._req_cancel = req_cancel;
        this._popover?.append_message('user', text); this._popover?.set_busy(true);
        this._apply_status_ui('busy', this._status);
        try {
            let reply = await this._daemon.request_async(frame, req_cancel);
            if (!reply.ok && !req_cancel.is_cancelled() && this._settings.fallback_enabled()) {
                reply = await this._openai.chat_async(text, this._history, req_cancel);
            }
            if (this._destroyed || req_cancel.is_cancelled()) return;
            if (reply.ok && reply.text) {
                this._popover?.append_message('assistant', reply.text);
                this._history = trim_transcript(
                    [...this._history, { role: 'user', content: text }, { role: 'assistant', content: reply.text }],
                );
            } else { this._popover?.append_message('error', reply.error || 'No response from agent'); }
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
    async _toggle_daemon() {
        if (this._destroyed) return;
        const act = this._daemon_running ? 'stop' : 'start';
        const res = await this._daemon.service_action_async(act, this._cancel);
        if (!this._destroyed && !res.ok && res.error) this._popover?.append_message('error', `Daemon ${act}: ${res.error}`);
        if (!this._destroyed) await this._refresh_status();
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
        this._daemon?.destroy(); this._openai?.destroy(); this._settings?.destroy();
        this._popover = this._views = this._button = this._daemon = this._openai = this._settings = this._ext = null;
    }
}
