// SPDX-License-Identifier: GPL-3.0-or-later
// Native GNOME Shell chat, tasks, and memory popover for the OODA Agent.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import { build_active_seg_css, build_popover_css } from '../../core/agent/panel_style.js';
import { AUTHORITY_LEVELS, PROMPT_MODES } from '../../core/agent/protocol.js';

const MAX_MESSAGES = 64;
const LEVEL_LABELS = { observe: 'Observe', advise: 'Advise', act: 'Act', autonomous: 'Auto' };
const MODE_LABELS = { ask: 'Ask', code: 'Code', advisor: 'Advisor' };
const ROLE_LABELS = { user: 'You', assistant: 'OODA', error: 'Error' };
const TAB_IDS = ['chat', 'tasks', 'memory'];
const TAB_LABELS = { chat: 'Chat', tasks: 'Tasks', memory: 'Memory' };
const VBOX = { orientation: Clutter.Orientation.VERTICAL, x_expand: true };

export class AgentChatPopover {
    constructor(menu, settings, views, callbacks = {}) {
        Object.assign(this, {
            _menu: menu, _settings: settings, _views: views ?? null, _callbacks: callbacks ?? {},
            _signals: [], _destroyed: false, _busy: false, _online: false, _scroll_idle_id: 0,
            _active_tab: 'chat', _active_level: '', _last_assistant: '',
            _active_mode: settings?.default_prompt_mode?.() || 'ask',
            _level_btns: new Map(), _tab_btns: new Map(), _mode_btns: new Map(),
        });
        this._item = new PopupMenu.PopupBaseMenuItem({ can_focus: false, reactive: false });
        this._root = new St.BoxLayout({ ...VBOX, style_class: 'agent-popover-root' });
        this._item.add_child(this._root);
        this._menu.addMenuItem(this._item);

        this._root.add_child(this._build_header());
        this._root.add_child(this._build_seg_bar(AUTHORITY_LEVELS, LEVEL_LABELS, this._level_btns, (lvl) => {
            if (this._online) this._callbacks?.on_set_level?.(lvl);
        }));
        this._root.add_child(this._build_seg_bar(TAB_IDS, TAB_LABELS, this._tab_btns, (t) => this._select_tab(t)));

        this._content_box = new St.BoxLayout(VBOX);
        this._chat_box = this._build_chat_view();
        this._content_box.add_child(this._chat_box);
        for (const box of [this._views?.tasks_box, this._views?.memory_box]) {
            if (!box || box.get_parent()) continue;
            box.visible = false;
            this._content_box.add_child(box);
        }
        this._root.add_child(this._content_box);
        this._root.add_child(this._build_footer());

        this.set_level('', false);
        this.set_mode(this._active_mode);
        this._sync_tabs();
        this.apply_style();
    }

    _connect(obj, sig, fn) { if (obj) this._signals.push([obj, obj.connect(sig, fn)]); }
    _make_btn(label, style_class, on_click, x_expand = false) {
        const btn = new St.Button({ label, style_class, reactive: true, can_focus: true, x_expand });
        this._connect(btn, 'clicked', () => { if (!this._destroyed) on_click(); });
        return btn;
    }
    _build_header() {
        const row = new St.BoxLayout({ style_class: 'agent-header-row', x_expand: true });
        const title = new St.Label({
            text: 'OODA Agent', style_class: 'agent-header-title', y_align: Clutter.ActorAlign.CENTER,
        });
        this._status_pill = new St.Label({
            text: 'Offline', style_class: 'agent-status-pill', y_align: Clutter.ActorAlign.CENTER,
        });
        this._daemon_btn = this._make_btn('Start', 'agent-action-btn', () => this._callbacks?.on_daemon_toggle?.());
        this._refresh_btn = this._make_btn('Refresh', 'agent-action-btn', () => this._callbacks?.on_refresh?.());
        for (const c of [title, this._status_pill, new St.Widget({ x_expand: true }), this._daemon_btn, this._refresh_btn]) {
            row.add_child(c);
        }
        return row;
    }
    _build_seg_bar(ids, labels, map, on_select) {
        const row = new St.BoxLayout({ style_class: 'agent-seg-row', x_expand: true });
        for (const id of ids) {
            const btn = this._make_btn(labels[id] ?? id, 'agent-seg-btn', () => on_select(id), true);
            map.set(id, btn);
            row.add_child(btn);
        }
        return row;
    }
    _build_chat_view() {
        const box = new St.BoxLayout({ ...VBOX, style: 'spacing: 6px;' });
        const mode_row = new St.BoxLayout({ style_class: 'agent-seg-row', x_expand: true });
        for (const mode of PROMPT_MODES) {
            const btn = this._make_btn(MODE_LABELS[mode] ?? mode, 'agent-seg-btn', () => {
                this.set_mode(mode);
                this._callbacks?.on_set_mode?.(mode);
            });
            this._mode_btns.set(mode, btn);
            mode_row.add_child(btn);
        }
        mode_row.add_child(new St.Widget({ x_expand: true }));
        mode_row.add_child(this._make_btn('Copy Last', 'agent-action-btn', () => this._callbacks?.on_copy_last?.()));
        mode_row.add_child(this._make_btn('Clear', 'agent-action-btn', () => this._callbacks?.on_clear?.()));
        box.add_child(mode_row);

        this._scroll = new St.ScrollView({
            style_class: 'agent-transcript-scroll', overlay_scrollbars: true, x_expand: true,
            hscrollbar_policy: St.PolicyType.NEVER, vscrollbar_policy: St.PolicyType.AUTOMATIC,
        });
        this._transcript_box = new St.BoxLayout({ ...VBOX, style_class: 'agent-transcript-box' });
        this._scroll.set_child(this._transcript_box);
        box.add_child(this._scroll);

        const input_row = new St.BoxLayout({ style_class: 'agent-seg-row', x_expand: true });
        this._entry = new St.Entry({
            style_class: 'agent-entry', hint_text: 'Ask OODA Agent…', can_focus: true, x_expand: true,
        });
        this._connect(this._entry.clutter_text, 'activate', () => this._submit_entry());
        this._send_btn = this._make_btn('Send', 'agent-action-btn', () => this._submit_entry());
        this._cancel_btn = this._make_btn('Cancel', 'agent-action-btn', () => this._callbacks?.on_cancel?.());
        this._cancel_btn.visible = false;
        for (const child of [this._entry, this._send_btn, this._cancel_btn]) input_row.add_child(child);
        box.add_child(input_row);
        return box;
    }
    _build_footer() {
        const row = new St.BoxLayout({ style_class: 'agent-footer-row', x_expand: true });
        row.add_child(this._make_btn('Open TUI', 'agent-action-btn', () => this._callbacks?.on_open_tui?.()));
        row.add_child(this._make_btn('Web UI', 'agent-action-btn', () => this._callbacks?.on_open_wui?.()));
        row.add_child(new St.Widget({ x_expand: true }));
        row.add_child(this._make_btn('Settings…', 'agent-action-btn', () => this._callbacks?.on_open_prefs?.()));
        return row;
    }
    _select_tab(tab_name) {
        if (this._destroyed || this._active_tab === tab_name) return;
        this._active_tab = tab_name;
        this._sync_tabs();
        this._callbacks?.on_tab_change?.(tab_name);
    }
    _sync_tabs() {
        if (this._chat_box) this._chat_box.visible = this._active_tab === 'chat';
        if (this._views?.tasks_box) this._views.tasks_box.visible = this._active_tab === 'tasks';
        if (this._views?.memory_box) this._views.memory_box.visible = this._active_tab === 'memory';
        this._apply_seg_group(this._tab_btns, this._active_tab);
    }
    _apply_seg_group(map, active_id) {
        const active_css = build_active_seg_css(this._settings?.border_color_rgba?.());
        for (const [id, btn] of map) {
            const on = id === active_id;
            if (on) btn.add_style_class_name('agent-seg-btn-active');
            else btn.remove_style_class_name('agent-seg-btn-active');
            btn.style = on ? active_css : '';
        }
    }
    _submit_entry() {
        if (this._destroyed || this._busy || !this._entry) return;
        const text = (this._entry.text || '').trim();
        if (text.length === 0) return;
        this._entry.text = '';
        this._callbacks?.on_send?.(text);
    }
    _cancel_scroll_idle() {
        if (this._scroll_idle_id === 0) return;
        GLib.Source.remove(this._scroll_idle_id);
        this._scroll_idle_id = 0;
    }

    apply_style() {
        if (this._destroyed || !this._root || !this._settings) return;
        this._root.style = build_popover_css({
            width: this._settings.popover_width(), show_border: this._settings.show_border(),
            border_color: this._settings.border_color_rgba(),
            border_width: this._settings.border_width(), border_radius: this._settings.border_radius(),
        });
        this._apply_seg_group(this._level_btns, this._active_level);
        this._apply_seg_group(this._tab_btns, this._active_tab);
        this._apply_seg_group(this._mode_btns, this._active_mode);
    }
    set_status(state, label, daemon_running) {
        if (this._destroyed) return;
        if (this._status_pill) this._status_pill.text = label || state || 'Offline';
        if (this._daemon_btn) this._daemon_btn.label = daemon_running ? 'Stop' : 'Start';
    }
    set_level(level, online) {
        if (this._destroyed) return;
        this._active_level = level || '';
        this._online = Boolean(online);
        for (const btn of this._level_btns.values()) {
            btn.reactive = btn.can_focus = this._online;
            btn.opacity = this._online ? 255 : 115;
        }
        this._apply_seg_group(this._level_btns, this._active_level);
    }
    set_mode(mode) {
        if (this._destroyed) return;
        this._active_mode = mode || 'ask';
        this._apply_seg_group(this._mode_btns, this._active_mode);
    }
    set_busy(busy) {
        if (this._destroyed) return;
        this._busy = Boolean(busy);
        if (this._send_btn) this._send_btn.visible = !this._busy;
        if (this._cancel_btn) this._cancel_btn.visible = this._busy;
    }
    append_message(role, text) {
        if (this._destroyed || !this._transcript_box) return;
        const safe_role = ROLE_LABELS[role] ? role : 'assistant';
        const body_text = String(text ?? '');
        if (safe_role === 'assistant') this._last_assistant = body_text;
        const card = new St.BoxLayout({ ...VBOX, style_class: `agent-msg-card agent-msg-${safe_role}` });
        card.add_child(new St.Label({ text: ROLE_LABELS[safe_role], style_class: 'agent-msg-role' }));
        const body = new St.Label({ text: body_text, style_class: 'agent-msg-body', x_expand: true });
        Object.assign(body.clutter_text, {
            line_wrap: true, line_wrap_mode: Pango.WrapMode.WORD_CHAR, ellipsize: Pango.EllipsizeMode.NONE,
        });
        card.add_child(body);
        this._transcript_box.add_child(card);
        while (this._transcript_box.get_n_children() > MAX_MESSAGES) this._transcript_box.get_first_child()?.destroy();
        this._cancel_scroll_idle();
        this._scroll_idle_id = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._scroll_idle_id = 0;
            const adj = !this._destroyed ? (this._scroll?.vadjustment ?? this._scroll?.get_vadjustment?.()) : null;
            if (adj) adj.value = Math.max(0, adj.upper - adj.page_size);
            return GLib.SOURCE_REMOVE;
        });
        GLib.Source.set_name_by_id(this._scroll_idle_id, '[agent] popover-scroll');
    }
    clear_transcript() {
        if (this._destroyed || !this._transcript_box) return;
        this._transcript_box.destroy_all_children();
        this._last_assistant = '';
    }
    focus_entry() {
        if (this._destroyed || !this._entry || this._active_tab !== 'chat') return;
        if (!this._menu?.isOpen || !this._entry.mapped) return;
        try { global.stage.set_key_focus(this._entry); } catch (_e) { /* unmapped */ }
    }
    get_last_assistant() { return this._last_assistant || ''; }
    destroy() {
        if (this._destroyed) return;
        this._destroyed = true;
        this._cancel_scroll_idle();
        for (const [obj, id] of this._signals) { try { obj.disconnect(id); } catch (_e) { /* disposed */ } }
        this._signals.length = 0;
        for (const m of [this._level_btns, this._tab_btns, this._mode_btns]) m.clear();
        this._item?.destroy();
        this._item = this._root = this._content_box = this._chat_box = this._scroll = this._transcript_box = null;
        this._entry = this._send_btn = this._cancel_btn = this._daemon_btn = this._refresh_btn = null;
        this._status_pill = this._menu = this._settings = this._views = this._callbacks = null;
    }
}
