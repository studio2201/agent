// SPDX-License-Identifier: GPL-3.0-or-later
// Tasks and Memory/Gateway tab views for the OODA Agent native GNOME Shell popover.

import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import St from 'gi://St';

function enable_label_wrap(label) {
    Object.assign(label.clutter_text, {
        line_wrap: true, line_wrap_mode: Pango.WrapMode.WORD_CHAR, ellipsize: Pango.EllipsizeMode.NONE,
    });
}

function format_gateway_summary(gw) {
    if (!gw || typeof gw !== 'object') return 'Gateway: unavailable';
    const endpoint = gw.bind ? `${gw.bind}${gw.port ? `:${gw.port}` : ''}` : (gw.port ? `127.0.0.1:${gw.port}` : '—');
    const parts = [
        `Gateway: ${gw.status || 'unknown'} (${endpoint})`,
        `Auth: ${gw.auth || '—'} · Sessions: ${gw.sessions ?? 0}`,
    ];
    if (gw.capreg64 || gw.ifc_bits) {
        parts.push(`CapReg64: ${gw.capreg64 || '—'} · IFC: ${gw.ifc_bits || '—'}`);
    }
    return parts.join('\n');
}

export class PopoverViews {
    constructor(callbacks = {}) {
        this._cb = callbacks;
        this._signals = [];
        this._destroyed = false;
        this._online = false;
        this._online_buttons = [];
        this.tasks_box = this._build_tasks_box();
        this.memory_box = this._build_memory_box();
    }

    _connect(obj, signal, fn) {
        const id = obj.connect(signal, fn);
        this._signals.push([obj, id]);
        return id;
    }

    _make_btn(label, cb, online_only = false) {
        const btn = new St.Button({
            label,
            style_class: 'agent-action-btn',
            can_focus: true,
            reactive: true,
        });
        this._connect(btn, 'clicked', () => cb?.());
        if (online_only) this._online_buttons.push(btn);
        return btn;
    }

    _build_tasks_box() {
        const root = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'agent-transcript-box',
            x_expand: true,
        });
        const top_row = new St.BoxLayout({ style_class: 'agent-header-row', x_expand: true });
        top_row.add_child(new St.Label({
            text: 'Tasks & Maintenance',
            style_class: 'agent-section-title',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        }));
        top_row.add_child(this._make_btn('Refresh', () => this._cb.on_action?.('tasks')));
        top_row.add_child(this._make_btn('Compact', () => this._cb.on_action?.('compact'), true));
        top_row.add_child(this._make_btn('Dream', () => this._cb.on_action?.('dream'), true));
        root.add_child(top_row);

        const assign_row = new St.BoxLayout({ style_class: 'agent-footer-row', x_expand: true });
        this._assign_entry = new St.Entry({
            hint_text: 'Assign a project goal…',
            style_class: 'agent-entry',
            can_focus: true,
            x_expand: true,
        });
        const submit_goal = () => {
            if (!this._online) return;
            const goal = this._assign_entry.get_text().trim();
            if (!goal) return;
            this._assign_entry.set_text('');
            this._cb.on_assign?.(goal);
        };
        this._connect(this._assign_entry.clutter_text, 'activate', submit_goal);
        assign_row.add_child(this._assign_entry);
        assign_row.add_child(this._make_btn('Assign', submit_goal, true));
        root.add_child(assign_row);

        this._tasks_list = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'agent-transcript-box',
            x_expand: true,
        });
        const scroll = new St.ScrollView({
            style_class: 'agent-transcript-scroll',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            x_expand: true,
        });
        scroll.set_child(this._tasks_list);
        root.add_child(scroll);
        this.update_tasks([], false);
        return root;
    }

    _build_memory_box() {
        const root = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'agent-transcript-box',
            x_expand: true,
        });
        const top_row = new St.BoxLayout({ style_class: 'agent-header-row', x_expand: true });
        top_row.add_child(new St.Label({
            text: 'Memory, Models & Gateway',
            style_class: 'agent-section-title',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        }));
        top_row.add_child(this._make_btn('Refresh', () => this._cb.on_refresh_memory?.()));
        root.add_child(top_row);

        this._summary_label = new St.Label({
            text: 'Loading daemon memory and gateway state…',
            style_class: 'agent-mono-box',
            x_expand: true,
        });
        enable_label_wrap(this._summary_label);
        const sum_scroll = new St.ScrollView({
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            x_expand: true,
            style: 'max-height: 110px;',
        });
        const sum_wrap = new St.BoxLayout({ orientation: Clutter.Orientation.VERTICAL, x_expand: true });
        sum_wrap.add_child(this._summary_label);
        sum_scroll.set_child(sum_wrap);
        root.add_child(sum_scroll);

        this._soul_entry = this._add_editor_block(
            root, 'Soul', 'Soul directives…', () => this._cb.on_save_soul?.(this._soul_entry.get_text()),
        );
        this._ledger_entry = this._add_editor_block(
            root, 'Ledger', 'Ledger notes…', () => this._cb.on_save_ledger?.(this._ledger_entry.get_text()),
        );
        this._set_online_state(false);
        return root;
    }

    _add_editor_block(parent, title, hint, on_save) {
        const row = new St.BoxLayout({ style_class: 'agent-header-row', x_expand: true });
        row.add_child(new St.Label({
            text: title,
            style_class: 'agent-section-title',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        }));
        row.add_child(this._make_btn(`Save ${title}`, on_save, true));
        parent.add_child(row);
        const entry = new St.Entry({
            hint_text: hint,
            style_class: 'agent-entry',
            can_focus: true,
            x_expand: true,
        });
        parent.add_child(entry);
        return entry;
    }

    _set_online_state(online) {
        this._online = Boolean(online);
        for (const btn of this._online_buttons) {
            btn.reactive = this._online;
            btn.can_focus = this._online;
            btn.opacity = this._online ? 255 : 128;
        }
        if (this._assign_entry) this._assign_entry.clutter_text.set_editable(this._online);
    }

    update_tasks(lines, online) {
        if (this._destroyed || !this._tasks_list) return;
        this._set_online_state(online);
        this._tasks_list.destroy_all_children();
        const items = Array.isArray(lines) ? lines : [];
        if (items.length === 0) {
            this._tasks_list.add_child(new St.Label({
                text: online ? 'No active tasks.' : 'Daemon offline — start ooda-ocode to inspect tasks.',
                style_class: 'agent-muted',
            }));
            return;
        }
        for (const line of items) {
            const lbl = new St.Label({ text: String(line), style_class: 'agent-mono-box', x_expand: true });
            enable_label_wrap(lbl);
            this._tasks_list.add_child(lbl);
        }
    }

    update_memory(data = {}, online = false) {
        if (this._destroyed || !this._summary_label) return;
        this._set_online_state(online);
        const parts = [format_gateway_summary(data.gateway)];
        if (data.models) parts.push(`Models: ${String(data.models).trim()}`);
        if (data.memory) parts.push(`Memory: ${String(data.memory).trim()}`);
        this._summary_label.set_text(parts.join('\n'));
        if (typeof data.soul === 'string' && !this._soul_entry.clutter_text.has_key_focus()) {
            this._soul_entry.set_text(data.soul);
        }
        if (typeof data.ledger === 'string' && !this._ledger_entry.clutter_text.has_key_focus()) {
            this._ledger_entry.set_text(data.ledger);
        }
    }

    destroy() {
        if (this._destroyed) return;
        this._destroyed = true;
        for (const [obj, id] of this._signals) {
            try { obj.disconnect(id); } catch (_err) { /* already finalized */ }
        }
        this._signals = [];
        this._online = false;
        this._online_buttons = [];
        this.tasks_box = null;
        this.memory_box = null;
        this._tasks_list = null;
        this._assign_entry = null;
        this._summary_label = null;
        this._soul_entry = null;
        this._ledger_entry = null;
        this._cb = {};
    }
}
