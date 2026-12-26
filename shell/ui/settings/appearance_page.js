// SPDX-License-Identifier: GPL-3.0-or-later
// Libadwaita Appearance tab for popover width, accent border, and suite style sync.

import Adw from 'gi://Adw';
import GLib from 'gi://GLib';
import Gdk from 'gi://Gdk';
import Gtk from 'gi://Gtk';
import {
    format_rgba, parse_rgba, sync_color_across_suite, sync_geometry_across_suite,
} from './color.js';
import { make_combo_row, make_expander_switch_row, make_spin_row } from './rows.js';

const BORDER_PRESETS = Object.freeze([
    Object.freeze(['Gruvbox Amber', 'rgb(251,184,108)']),
    Object.freeze(['Tile Emerald', 'rgb(46,194,126)']),
    Object.freeze(['Ocean Cyan', 'rgb(106,215,225)']),
    Object.freeze(['Grid Red', 'rgb(255,0,0)']),
]);

const APPEARANCE_KEYS = Object.freeze([
    'popover-width', 'show-border', 'border-color-rgba', 'border-width', 'border-radius',
]);

function match_border_preset(color) {
    const norm = format_rgba(parse_rgba(color));
    return BORDER_PRESETS.findIndex(([, css]) => format_rgba(parse_rgba(css)) === norm);
}

function build_sizing_group(settings, state) {
    const group = new Adw.PreferencesGroup({
        title: 'Popover Sizing',
        description: 'Adjust the width of the top-left OODA Agent chat popover',
    });
    const [width_row, pop_spin] = make_spin_row(
        'Popover Width (px)',
        'Horizontal popover container width (360–720 px)',
        settings.popover_width(), 360, 720, 10,
        (v) => { if (!state.syncing) settings.set_popover_width(v); },
    );
    group.add(width_row);
    return { group, pop_spin };
}

function build_color_row(settings, state) {
    const row = new Adw.ActionRow({
        title: 'Accent Border Color',
        subtitle: 'Pick a custom RGBA color or select a Studio 2201 preset below',
    });
    const rgba = new Gdk.RGBA();
    if (!rgba.parse(settings.border_color_rgba())) rgba.parse('rgb(255,0,0)');
    const dialog = new Gtk.ColorDialog({ with_alpha: true });
    const button = new Gtk.ColorDialogButton({ dialog, rgba, valign: Gtk.Align.CENTER });
    button.connect('notify::rgba', () => {
        if (!state.syncing) {
            settings.set_border_color_rgba(format_rgba(parse_rgba(button.get_rgba().to_string())));
        }
    });
    row.add_suffix(button);
    row.activatable_widget = button;
    return [row, button];
}

function build_preset_row(settings, color_btn, state) {
    const labels = [...BORDER_PRESETS.map(([label]) => label), 'Custom Color'];
    const init_idx = match_border_preset(settings.border_color_rgba());
    return make_combo_row(
        'Quick Color Presets',
        'Match Tile, Dock, Grid, Desk, and Tray accent presets',
        labels,
        init_idx >= 0 ? init_idx : BORDER_PRESETS.length,
        (idx) => {
            if (!state.syncing && idx >= 0 && idx < BORDER_PRESETS.length) {
                const normalized = format_rgba(parse_rgba(BORDER_PRESETS[idx][1]));
                settings.set_border_color_rgba(normalized);
                const next_rgba = new Gdk.RGBA();
                if (next_rgba.parse(normalized)) color_btn.set_rgba(next_rgba);
            }
        },
    );
}

function build_suite_sync_row(settings, cleanups) {
    const btn_label = 'Sync Style Across Suite';
    const row = new Adw.ActionRow({
        title: btn_label,
        subtitle: 'Apply border color, width, and radius across installed Studio 2201 extensions',
    });
    const btn = new Gtk.Button({
        label: btn_label, valign: Gtk.Align.CENTER, css_classes: ['pill'],
    });
    let reset_id = 0;
    const clear_reset = (restore = false) => {
        if (reset_id !== 0) {
            GLib.Source.remove(reset_id);
            reset_id = 0;
        }
        if (restore) btn.set_label(btn_label);
    };
    btn.connect('clicked', () => {
        clear_reset(false);
        const c_cnt = sync_color_across_suite(settings.border_color_rgba());
        const g_cnt = sync_geometry_across_suite(settings.border_width(), settings.border_radius());
        btn.set_label(`Synced (${Math.max(c_cnt, g_cnt)})`);
        reset_id = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 3, () => {
            reset_id = 0;
            btn.set_label(btn_label);
            return GLib.SOURCE_REMOVE;
        });
        GLib.Source.set_name_by_id(reset_id, '[agent] suite-sync-reset');
    });
    row.connect('unmap', () => clear_reset(true));
    row.connect('destroy', () => clear_reset(false));
    if (Array.isArray(cleanups)) cleanups.push(() => clear_reset(false));
    row.add_suffix(btn);
    row.activatable_widget = btn;
    return row;
}

function sync_appearance_widgets(settings, widgets, state) {
    if (state.syncing) return;
    state.syncing = true;
    try {
        const { pop_spin, border_exp, color_btn, preset_combo, bw_spin, br_spin } = widgets;
        if (pop_spin.get_value_as_int() !== settings.popover_width()) {
            pop_spin.set_value(settings.popover_width());
        }
        const show = settings.show_border();
        if (border_exp.enable_expansion !== show) border_exp.enable_expansion = show;
        if (!show && border_exp.expanded) border_exp.expanded = false;
        if (bw_spin.get_value_as_int() !== settings.border_width()) {
            bw_spin.set_value(settings.border_width());
        }
        if (br_spin.get_value_as_int() !== settings.border_radius()) {
            br_spin.set_value(settings.border_radius());
        }
        const next_color = settings.border_color_rgba();
        const next_rgba = new Gdk.RGBA();
        if (next_rgba.parse(next_color) && !color_btn.get_rgba().equal(next_rgba)) {
            color_btn.set_rgba(next_rgba);
        }
        const idx = match_border_preset(next_color);
        const target = idx >= 0 ? idx : BORDER_PRESETS.length;
        if (preset_combo.selected !== target) preset_combo.selected = target;
    } finally {
        state.syncing = false;
    }
}

export function build_appearance_page(settings, signals = null, cleanups = null) {
    const page = new Adw.PreferencesPage({
        title: 'Appearance',
        icon_name: 'applications-graphics-symbolic',
    });
    const state = { syncing: false };
    const sizing = build_sizing_group(settings, state);
    page.add(sizing.group);

    const borders = new Adw.PreferencesGroup({
        title: 'Border',
        description: 'Match the popover accent border with Tile, Dock, Grid, and Desk',
    });
    const border_exp = make_expander_switch_row(
        'Popover Accent Border',
        'Draw a Studio 2201 accent border around the OODA Agent popover',
        settings.show_border(),
        (on) => { if (!state.syncing) settings.set_show_border(on); },
    );
    const [color_row, color_btn] = build_color_row(settings, state);
    const [preset_row, preset_combo] = build_preset_row(settings, color_btn, state);
    const [bw_row, bw_spin] = make_spin_row(
        'Border Width (px)', 'Border thickness (1–8 px)',
        settings.border_width(), 1, 8, 1,
        (v) => { if (!state.syncing) settings.set_border_width(v); },
    );
    const [br_row, br_spin] = make_spin_row(
        'Border Corner Radius (px)', 'Corner rounding (0–24 px)',
        settings.border_radius(), 0, 24, 2,
        (v) => { if (!state.syncing) settings.set_border_radius(v); },
    );
    const sync_row = build_suite_sync_row(settings, cleanups);
    for (const r of [color_row, preset_row, bw_row, br_row, sync_row]) border_exp.add_row(r);
    borders.add(border_exp);
    page.add(borders);

    const widgets = {
        pop_spin: sizing.pop_spin, border_exp, color_btn, preset_combo, bw_spin, br_spin,
    };
    settings.watch_keys(
        APPEARANCE_KEYS,
        () => sync_appearance_widgets(settings, widgets, state),
        signals,
    );
    return page;
}
