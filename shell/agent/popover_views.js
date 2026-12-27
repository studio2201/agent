// SPDX-License-Identifier: GPL-3.0-or-later
// Stack/Crons and Memory/SOUL.md tab views for the OODA Agent native GNOME Shell popover.

import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import St from 'gi://St';

function enable_label_wrap(label) {
    Object.assign(label.clutter_text, {
        line_wrap: true, line_wrap_mode: Pango.WrapMode.WORD_CHAR, ellipsize: Pango.EllipsizeMode.NONE,
    });
}

function format_gateway_line(gw) {
    if (!gw || typeof gw !== 'object') return 'Gateway: unavailable';
    const ep = `${gw.bind || '127.0.0.1'}:${gw.port || 18789}`;
    return `Gateway: ${gw.status || 'stopped'} (${ep}) · auth=${gw.auth || 'token'} · ` +
        `cap=${gw.capreg64 || '15'} · ifc=${gw.ifc_bits || '2'}`;
}

function format_stack_summary(state, probe) {
    const lines = [format_gateway_line(state?.gateway)];
    const cfg = state?.ocode_cfg;
    if (cfg?.ok) {
        lines.push(`ooda-ocode: ${cfg.conn || 'none'} / ${cfg.model || '—'} · effort=${cfg.effort || '—'}`);
    } else {
        const present = state?.ocode_present ? 'present' : 'absent';
        lines.push(`ooda-ocode: ${present} (no config.oot yet)`);
    }
    const stack = state?.stack ?? {};
    const names = ['ooda-ore', 'ooda-carts', 'ooda-knowledge', 'ooda-inference', 'ooda-torch'];
    const present_count = names.filter((n) => stack[n]).length;
    lines.push(`Stack (${present_count}/5): ${names.map((n) => `${n}=${stack[n] ? 'ok' : 'absent'}`).join(' ')}`);
    if (probe?.ok) {
        const list = Array.isArray(probe.models) && probe.models.length > 0
            ? probe.models.slice(0, 8).join(', ')
            : '(none listed)';
        lines.push(`API Models: ${list}`);
    } else {
        lines.push(`API Probe: offline (${probe?.error || 'unreachable'})`);
    }
    return lines.join('\n');
}

export class PopoverViews {
    constructor(callbacks = {}) {
        this._cb = callbacks;
        this._signals = [];
        this._destroyed = false;
        this.stack_box = this._build_stack_box();
        this.memory_box = this._build_memory_box();
    }

    _connect(obj, signal, fn) {
        const id = obj.connect(signal, fn);
        this._signals.push([obj, id]);
        return id;
    }

    _make_btn(label, cb) {
        const btn = new St.Button({
            label, style_class: 'agent-action-btn', can_focus: true, reactive: true,
        });
        this._connect(btn, 'clicked', () => { if (!this._destroyed) cb?.(); });
        return btn;
    }

    _build_stack_box() {
        const root = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'agent-transcript-box', x_expand: true,
        });
        const top_row = new St.BoxLayout({ style_class: 'agent-header-row', x_expand: true });
        top_row.add_child(new St.Label({
            text: 'Stack, Crons & Receipts', style_class: 'agent-section-title',
            x_expand: true, y_align: Clutter.ActorAlign.CENTER,
        }));
        top_row.add_child(this._make_btn('Refresh', () => this._cb.on_refresh_stack?.()));
        root.add_child(top_row);

        this._stack_label = new St.Label({
            text: 'Probing local OODA stack and API endpoint…',
            style_class: 'agent-mono-box', x_expand: true,
        });
        enable_label_wrap(this._stack_label);
        root.add_child(this._stack_label);

        const cron_row = new St.BoxLayout({ style_class: 'agent-footer-row', x_expand: true });
        this._cron_entry = new St.Entry({
            hint_text: 'Add cron (e.g. @hourly doctor)…',
            style_class: 'agent-entry', can_focus: true, x_expand: true,
        });
        const submit_cron = () => {
            const line = this._cron_entry.get_text().trim();
            if (!line) return;
            this._cron_entry.set_text('');
            this._cb.on_add_cron?.(line);
        };
        this._connect(this._cron_entry.clutter_text, 'activate', submit_cron);
        cron_row.add_child(this._cron_entry);
        cron_row.add_child(this._make_btn('Add', submit_cron));
        root.add_child(cron_row);

        this._crons_list = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'agent-transcript-box', x_expand: true,
        });
        const scroll = new St.ScrollView({
            style_class: 'agent-transcript-scroll',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            x_expand: true,
        });
        scroll.set_child(this._crons_list);
        root.add_child(scroll);
        this.update_stack(null, null);
        return root;
    }

    _build_memory_box() {
        const root = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'agent-transcript-box', x_expand: true,
        });
        const top_row = new St.BoxLayout({ style_class: 'agent-header-row', x_expand: true });
        top_row.add_child(new St.Label({
            text: 'SOUL.md, MEMORY.md & USER.md', style_class: 'agent-section-title',
            x_expand: true, y_align: Clutter.ActorAlign.CENTER,
        }));
        top_row.add_child(this._make_btn('Refresh', () => this._cb.on_refresh_memory?.()));
        root.add_child(top_row);

        this._summary_label = new St.Label({
            text: 'Reading ~/.openooda/agent/…',
            style_class: 'agent-mono-box', x_expand: true,
        });
        enable_label_wrap(this._summary_label);
        root.add_child(this._summary_label);

        this._soul_entry = this._add_multiline_editor(
            root, 'SOUL.md', 'name: OODA\npresence: ambient',
            () => this._cb.on_save_soul?.(this._soul_entry.get_text()),
        );
        this._memory_entry = this._add_multiline_editor(
            root, 'MEMORY.md', '# MEMORY.md',
            () => this._cb.on_save_memory?.(this._memory_entry.get_text()),
        );
        return root;
    }

    _add_multiline_editor(parent, title, hint, on_save) {
        const row = new St.BoxLayout({ style_class: 'agent-header-row', x_expand: true });
        row.add_child(new St.Label({
            text: title, style_class: 'agent-section-title',
            x_expand: true, y_align: Clutter.ActorAlign.CENTER,
        }));
        row.add_child(this._make_btn(`Save ${title}`, on_save));
        parent.add_child(row);
        const entry = new St.Entry({
            hint_text: hint, style_class: 'agent-entry agent-multiline-entry',
            can_focus: true, x_expand: true,
        });
        Object.assign(entry.clutter_text, {
            single_line_mode: false, activatable: false,
            line_wrap: true, line_wrap_mode: Pango.WrapMode.WORD_CHAR,
        });
        parent.add_child(entry);
        return entry;
    }

    update_stack(state, probe) {
        if (this._destroyed || !this._stack_label || !this._crons_list) return;
        this._stack_label.set_text(format_stack_summary(state, probe));
        this._crons_list.destroy_all_children();
        const crons = Array.isArray(state?.crons) ? state.crons : [];
        const receipts = Array.isArray(state?.receipts) ? state.receipts : [];
        if (crons.length === 0) {
            this._crons_list.add_child(new St.Label({ text: 'No crons configured.', style_class: 'agent-muted' }));
        } else {
            for (const line of crons) {
                const lbl = new St.Label({ text: `cron: ${line}`, style_class: 'agent-mono-box', x_expand: true });
                enable_label_wrap(lbl);
                this._crons_list.add_child(lbl);
            }
        }
        if (receipts.length > 0) {
            this._crons_list.add_child(new St.Label({
                text: 'Recent Receipts', style_class: 'agent-section-title',
            }));
            for (const line of receipts.slice(-6)) {
                const lbl = new St.Label({ text: String(line), style_class: 'agent-mono-box', x_expand: true });
                enable_label_wrap(lbl);
                this._crons_list.add_child(lbl);
            }
        }
    }

    update_memory(state = {}) {
        if (this._destroyed || !this._summary_label) return;
        const user_preview = String(state?.user_raw ?? '').trim() || '(empty USER.md)';
        const parts = [format_gateway_line(state?.gateway), `USER.md: ${user_preview.slice(0, 240)}`];
        this._summary_label.set_text(parts.join('\n'));
        if (typeof state?.soul_raw === 'string' && !this._soul_entry.clutter_text.has_key_focus()) {
            this._soul_entry.set_text(state.soul_raw);
        }
        if (typeof state?.memory_raw === 'string' && !this._memory_entry.clutter_text.has_key_focus()) {
            this._memory_entry.set_text(state.memory_raw);
        }
    }

    destroy() {
        if (this._destroyed) return;
        this._destroyed = true;
        for (const [obj, id] of this._signals) {
            try { obj.disconnect(id); } catch (_err) { /* already finalized */ }
        }
        this._signals = [];
        this.stack_box = this.memory_box = null;
        this._stack_label = this._crons_list = this._cron_entry = null;
        this._summary_label = this._soul_entry = this._memory_entry = null;
        this._cb = {};
    }
}
