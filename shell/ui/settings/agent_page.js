// SPDX-License-Identifier: GPL-3.0-or-later
// Libadwaita Agent preferences tab for floating window geometry, shortcut, and launch args.

import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import { make_combo_row, make_spin_row, make_switch_row } from './rows.js';

const CLICK_ACTIONS = Object.freeze(['toggle-agent', 'new-window', 'open-menu', 'open-settings', 'none']);
const CLICK_LABELS = Object.freeze(['Toggle OODA Agent', 'Open New Window', 'Open Quick Menu', 'Open Settings', 'Do Nothing']);

const AGENT_KEYS = Object.freeze([
    'panel-order', 'toggle-shortcut', 'window-width-pct', 'window-height-pct', 'always-on-top',
    'agent-extra-args', 'left-click-action', 'right-click-action', 'middle-click-action',
]);

function make_entry_row(title, value, tooltip, state, on_apply) {
    const row = new Adw.EntryRow({ title, text: String(value || ''), show_apply_button: true });
    if (tooltip) row.set_tooltip_text(tooltip);
    row.connect('apply', () => {
        if (!state.syncing) on_apply(row.get_text());
    });
    return row;
}

function build_window_group(settings, state) {
    const group = new Adw.PreferencesGroup({
        title: 'Floating Window',
        description: 'Centered dimensions and stacking behavior for the OODA Agent terminal window',
    });
    const [w_row, w_spin] = make_spin_row(
        'Window Width (%)',
        'Percentage of active monitor work area width (40–95%)',
        settings.window_width_pct(), 40, 95, 1,
        (v) => { if (!state.syncing) settings.set_window_width_pct(v); },
    );
    const [h_row, h_spin] = make_spin_row(
        'Window Height (%)',
        'Percentage of active monitor work area height (40–95%)',
        settings.window_height_pct(), 40, 95, 1,
        (v) => { if (!state.syncing) settings.set_window_height_pct(v); },
    );
    const [top_row, top_sw] = make_switch_row(
        'Always on Top',
        'Keep the OODA Agent window above other normal windows while open',
        settings.always_on_top(),
        (v) => { if (!state.syncing) settings.set_always_on_top(v); },
    );
    for (const row of [w_row, h_row, top_row]) group.add(row);
    return { group, w_spin, h_spin, top_sw };
}

function build_launch_group(settings, state) {
    const group = new Adw.PreferencesGroup({
        title: 'Activation &amp; Launch',
        description: 'Global hotkey and arguments passed directly to ooda-ocode',
    });
    const shortcut_entry = make_entry_row(
        'Toggle Shortcut',
        settings.toggle_shortcut()[0] || '<Super>space',
        'GTK accelerator string (default: <Super>space; conflicting stock bindings are suppressed while active)',
        state,
        (val) => {
            const clean = String(val || '').trim();
            if (clean) settings.set_toggle_shortcut([clean]);
        },
    );
    const args_entry = make_entry_row(
        'ooda-ocode Arguments',
        settings.agent_extra_args(),
        'Whitespace-separated flags passed to ooda-ocode (default: --agent)',
        state,
        (val) => settings.set_agent_extra_args(val),
    );
    const [order_row, order_spin] = make_spin_row(
        'Status Area Icon Order (0–10)',
        'Position in the top-right status area (0 = beside Tile and tray icons)',
        settings.panel_order(), 0, 10, 1,
        (v) => { if (!state.syncing) settings.set_panel_order(v); },
    );
    group.add(order_row);
    group.add(shortcut_entry);
    group.add(args_entry);
    return { group, order_spin, shortcut_entry, args_entry };
}

function build_mouse_group(settings, state) {
    const group = new Adw.PreferencesGroup({
        title: 'Mouse Actions',
        description: 'Top-bar icon button actions for left, right, and middle clicks',
    });
    const left_row = make_combo_row('Left-Click', 'Primary click action', CLICK_LABELS,
        Math.max(0, CLICK_ACTIONS.indexOf(settings.left_click_action())),
        (i) => { if (!state.syncing && CLICK_ACTIONS[i]) settings.set_left_click_action(CLICK_ACTIONS[i]); });
    const right_row = make_combo_row('Right-Click', 'Secondary click action', CLICK_LABELS,
        Math.max(0, CLICK_ACTIONS.indexOf(settings.right_click_action())),
        (i) => { if (!state.syncing && CLICK_ACTIONS[i]) settings.set_right_click_action(CLICK_ACTIONS[i]); });
    const mid_row = make_combo_row('Middle-Click', 'Middle button click action', CLICK_LABELS,
        Math.max(0, CLICK_ACTIONS.indexOf(settings.middle_click_action())),
        (i) => { if (!state.syncing && CLICK_ACTIONS[i]) settings.set_middle_click_action(CLICK_ACTIONS[i]); });
    for (const r of [left_row, right_row, mid_row]) group.add(r);
    return { group, left_row, right_row, mid_row };
}

function build_reset_group(settings) {
    const group = new Adw.PreferencesGroup();
    const row = new Adw.ActionRow({
        title: 'Reset to Defaults',
        subtitle: 'Restore default floating window dimensions, Super+Space shortcut, and --agent flag',
    });
    const btn = new Gtk.Button({
        label: 'Reset Defaults',
        valign: Gtk.Align.CENTER,
        css_classes: ['destructive-action', 'pill'],
    });
    btn.connect('clicked', () => settings.reset_defaults());
    row.add_suffix(btn);
    row.activatable_widget = btn;
    group.add(row);
    return group;
}

function sync_agent_widgets(settings, widgets, state) {
    if (state.syncing) return;
    state.syncing = true;
    try {
        const { w_spin, h_spin, top_sw, order_spin, shortcut_entry, args_entry } = widgets;
        if (w_spin.get_value_as_int() !== settings.window_width_pct()) {
            w_spin.set_value(settings.window_width_pct());
        }
        if (h_spin.get_value_as_int() !== settings.window_height_pct()) {
            h_spin.set_value(settings.window_height_pct());
        }
        if (top_sw.active !== settings.always_on_top()) top_sw.active = settings.always_on_top();
        if (order_spin.get_value_as_int() !== settings.panel_order()) {
            order_spin.set_value(settings.panel_order());
        }
        const accel = settings.toggle_shortcut()[0] || '<Super>space';
        if (!shortcut_entry.has_focus && shortcut_entry.get_text() !== accel) shortcut_entry.set_text(accel);
        const args = settings.agent_extra_args();
        if (!args_entry.has_focus && args_entry.get_text() !== args) args_entry.set_text(args);
        const { left_row, right_row, mid_row } = widgets;
        const li = Math.max(0, CLICK_ACTIONS.indexOf(settings.left_click_action()));
        const ri = Math.max(0, CLICK_ACTIONS.indexOf(settings.right_click_action()));
        const mi = Math.max(0, CLICK_ACTIONS.indexOf(settings.middle_click_action()));
        if (left_row.selected !== li) left_row.selected = li;
        if (right_row.selected !== ri) right_row.selected = ri;
        if (mid_row.selected !== mi) mid_row.selected = mi;
    } finally {
        state.syncing = false;
    }
}

export function build_agent_page(settings, signals = null) {
    const page = new Adw.PreferencesPage({
        title: 'Agent',
        icon_name: 'utilities-terminal-symbolic',
    });
    const state = { syncing: false };
    const win_group = build_window_group(settings, state);
    const launch_group = build_launch_group(settings, state);
    const mouse_group = build_mouse_group(settings, state);
    page.add(win_group.group);
    page.add(launch_group.group);
    page.add(mouse_group.group);
    page.add(build_reset_group(settings));

    const widgets = {
        w_spin: win_group.w_spin,
        h_spin: win_group.h_spin,
        top_sw: win_group.top_sw,
        order_spin: launch_group.order_spin,
        shortcut_entry: launch_group.shortcut_entry,
        args_entry: launch_group.args_entry,
        left_row: mouse_group.left_row,
        right_row: mouse_group.right_row,
        mid_row: mouse_group.mid_row,
    };
    settings.watch_keys(
        AGENT_KEYS,
        () => sync_agent_widgets(settings, widgets, state),
        signals,
    );
    return page;
}
