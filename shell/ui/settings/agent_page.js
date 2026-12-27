// SPDX-License-Identifier: GPL-3.0-or-later
// Libadwaita Agent preferences tab for top-bar placement and OpenAI-compatible chat API.

import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import { PROMPT_MODES } from '../../../core/agent/protocol.js';
import { make_combo_row, make_spin_row, make_switch_row } from './rows.js';

const PROMPT_LABELS = Object.freeze(['Ask', 'Code', 'Advisor']);
const AGENT_KEYS = Object.freeze([
    'panel-order', 'show-label', 'default-prompt-mode',
    'api-base-url', 'api-model', 'api-key-env',
]);

function make_entry_row(title, value, tooltip, state, on_change) {
    const row = new Adw.EntryRow({ title, text: String(value || ''), show_apply_button: true });
    if (tooltip) row.set_tooltip_text(tooltip);
    row.connect('apply', () => {
        if (!state.syncing) on_change(row.get_text());
    });
    return row;
}

function build_top_bar_group(settings, state) {
    const group = new Adw.PreferencesGroup({
        title: 'Top Bar',
        description: 'Placement, label visibility, and default prompt mode in the top bar',
    });
    const [order_row, order_spin] = make_spin_row(
        'Top-Left Order Index (0–10)',
        'Position in the left top-bar box (0 = far left before Activities)',
        settings.panel_order(), 0, 10, 1,
        (v) => { if (!state.syncing) settings.set_panel_order(v); },
    );
    const [label_row, label_sw] = make_switch_row(
        'Show "OODA" Label',
        'Display the compact OODA label beside the top-bar icon',
        settings.show_label(),
        (v) => { if (!state.syncing) settings.set_show_label(v); },
    );
    const mode_idx = Math.max(0, PROMPT_MODES.indexOf(settings.default_prompt_mode()));
    const [mode_row, mode_combo] = make_combo_row(
        'Default Prompt Mode',
        'Initial system prompt mode selected when opening the chat popover',
        PROMPT_LABELS, mode_idx,
        (idx) => {
            if (!state.syncing && idx >= 0 && idx < PROMPT_MODES.length) {
                settings.set_default_prompt_mode(PROMPT_MODES[idx]);
            }
        },
    );
    for (const row of [order_row, label_row, mode_row]) group.add(row);
    return { group, order_spin, label_sw, mode_combo };
}

function build_api_group(settings, state) {
    const group = new Adw.PreferencesGroup({
        title: 'Chat API (OpenAI-Compatible)',
        description: 'Endpoint used for popover chat and /v1/models probing (raw secrets are never stored)',
    });
    const url_entry = make_entry_row(
        'Base URL',
        settings.api_base_url(),
        'Loopback HTTP or HTTPS /v1 endpoint base URL',
        state,
        (v) => settings.set_api_base_url(v),
    );
    const model_entry = make_entry_row(
        'Model',
        settings.api_model(),
        'Model identifier sent in /v1/chat/completions requests',
        state,
        (v) => settings.set_api_model(v),
    );
    const key_env_entry = make_entry_row(
        'API Key Env Variable (env name only — raw secrets are never stored)',
        settings.api_key_env(),
        'Environment variable name holding a bearer token; raw secrets are never stored in GSettings',
        state,
        (v) => settings.set_api_key_env(v),
    );
    for (const row of [url_entry, model_entry, key_env_entry]) group.add(row);
    return { group, url_entry, model_entry, key_env_entry };
}

function build_reset_group(settings) {
    const group = new Adw.PreferencesGroup();
    const row = new Adw.ActionRow({
        title: 'Reset to Defaults',
        subtitle: 'Restore default top-bar, API endpoint, and appearance settings',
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
        const { order_spin, label_sw, mode_combo, url_entry, model_entry, key_env_entry } = widgets;
        if (order_spin.get_value_as_int() !== settings.panel_order()) {
            order_spin.set_value(settings.panel_order());
        }
        if (label_sw.active !== settings.show_label()) label_sw.active = settings.show_label();
        const mode_idx = Math.max(0, PROMPT_MODES.indexOf(settings.default_prompt_mode()));
        if (mode_combo.selected !== mode_idx) mode_combo.selected = mode_idx;
        const url = settings.api_base_url();
        if (!url_entry.has_focus && url_entry.get_text() !== url) url_entry.set_text(url);
        const model = settings.api_model();
        if (!model_entry.has_focus && model_entry.get_text() !== model) model_entry.set_text(model);
        const env_name = settings.api_key_env();
        if (!key_env_entry.has_focus && key_env_entry.get_text() !== env_name) key_env_entry.set_text(env_name);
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
    const top_bar = build_top_bar_group(settings, state);
    const api = build_api_group(settings, state);
    page.add(top_bar.group);
    page.add(api.group);
    page.add(build_reset_group(settings));

    const widgets = {
        order_spin: top_bar.order_spin,
        label_sw: top_bar.label_sw,
        mode_combo: top_bar.mode_combo,
        url_entry: api.url_entry,
        model_entry: api.model_entry,
        key_env_entry: api.key_env_entry,
    };
    settings.watch_keys(
        AGENT_KEYS,
        () => sync_agent_widgets(settings, widgets, state),
        signals,
    );
    return page;
}
