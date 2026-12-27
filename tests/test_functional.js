// SPDX-License-Identifier: GPL-3.0-or-later
// Headless behavioural test suite for OODA Agent window layout, settings, and prefs.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import * as LAY from '../core/agent/window_layout.js';
import { ExtensionSettings, UINT_BOUNDS } from '../core/ui/settings/gsettings.js';

const REPO_ROOT = Gio.File.new_for_uri(import.meta.url).get_parent().get_parent().get_path();

function assert(cond, msg) {
    if (!cond) throw new Error(`Verification failed: ${msg}`);
}

function rm_rf(path) {
    Gio.Subprocess.new(['rm', '-rf', path], Gio.SubprocessFlags.NONE).wait_check(null);
}

function create_test_env() {
    const tmp_dir = GLib.dir_make_tmp('agent-verify-XXXXXX');
    const xml = 'org.gnome.shell.extensions.agent.gschema.xml';
    const src_xml = Gio.File.new_for_path(GLib.build_filenamev([REPO_ROOT, 'shell', 'schemas', xml]));
    const dst_xml = Gio.File.new_for_path(GLib.build_filenamev([tmp_dir, xml]));
    src_xml.copy(dst_xml, Gio.FileCopyFlags.OVERWRITE, null, null);
    const compiled = Gio.Subprocess.new(
        ['glib-compile-schemas', tmp_dir], Gio.SubprocessFlags.NONE,
    ).wait_check(null);
    assert(compiled, 'glib-compile-schemas failed');
    const source = Gio.SettingsSchemaSource.new_from_directory(
        tmp_dir, Gio.SettingsSchemaSource.get_default(), false,
    );
    const schema = source.lookup('org.gnome.shell.extensions.agent', true);
    const mem_backend = Gio.memory_settings_backend_new();
    const ext_settings = new Gio.Settings({ settings_schema: schema, backend: mem_backend });
    return { tmp_dir, ext_settings, settings: new ExtensionSettings(ext_settings) };
}

function verify_window_layout() {
    assert(LAY.DEFAULT_WIDTH_PCT === 72 && LAY.DEFAULT_HEIGHT_PCT === 78, 'default pcts');
    assert(LAY.MIN_WIN_WIDTH === 480 && LAY.MIN_WIN_HEIGHT === 360, 'min win dims');

    const wa = { x: 100, y: 40, width: 1000, height: 800 };
    const rect = LAY.compute_centered_rect(wa, 70, 50);
    assert(rect.width === 700 && rect.height === 400, 'centered dims');
    assert(rect.x === 250 && rect.y === 240, 'centered coords');

    const clamped_lo = LAY.compute_centered_rect({ x: 0, y: 0, width: 600, height: 500 }, 10, 10);
    assert(clamped_lo.width === 480 && clamped_lo.height === 360, 'clamp min dims');
    const clamped_hi = LAY.compute_centered_rect({ x: 0, y: 0, width: 1000, height: 1000 }, 150, 150);
    assert(clamped_hi.width === 950 && clamped_hi.height === 950, 'clamp max pct');
    const tiny = LAY.compute_centered_rect({ x: 0, y: 0, width: 320, height: 240 }, 72, 78);
    assert(tiny.width === 320 && tiny.height === 240 && tiny.x === 0 && tiny.y === 0, 'clamp tiny wa');

    assert(LAY.is_matching_terminal('org.openooda.terminal', '', ['org.openooda.terminal', 'ooda-terminal']), 'match class');
    assert(LAY.is_matching_terminal('', 'org.gnome.Console.desktop', ['org.gnome.Console', 'kgx']), 'match desktop');
    assert(!LAY.is_matching_terminal('firefox', 'org.mozilla.firefox', ['org.openooda.terminal']), 'reject other');
    assert(!LAY.is_matching_terminal('', '', ['ooda-terminal']), 'reject empty');

    assert(LAY.parse_extra_args('').join('|') === '--agent', 'default extra args');
    assert(LAY.parse_extra_args('  --agent   --swarm  ').join('|') === '--agent|--swarm', 'parse clean args');
    assert(LAY.parse_extra_args('  --agent   --bad\x07  ').join('|') === '--agent', 'reject ctrl char arg');
    const many = Array.from({ length: 24 }, (_, i) => `--f${i}`).join(' ');
    assert(LAY.parse_extra_args(many).length === 16, 'cap extra args');

    assert(LAY.norm_accel('<Primary>space') === '<control>space', 'norm primary');
    assert(LAY.norm_accel('<Ctrl><Super>A') === '<control><super>a', 'norm ctrl');

    const stripped = LAY.strip_claimed_accels(['<Super>space', 'XF86Keyboard'], ['<super>space']);
    assert(stripped.join('|') === 'XF86Keyboard', 'strip claimed');
    const orig = ['<Super>space', 'XF86Keyboard'];
    assert(LAY.restore_claimed_accels(['XF86Keyboard'], orig, ['<Super>space'])?.join('|') === orig.join('|'),
        'restore unchanged');
    assert(LAY.restore_claimed_accels(['<Alt>space'], orig, ['<Super>space']) === null, 'preserve user change');
    assert(LAY.restore_claimed_accels(orig, orig, ['<Super>space']) === null, 'no-op when equal');
}

function verify_settings(env) {
    const { settings: s, ext_settings } = env;
    assert(Object.keys(UINT_BOUNDS).length === 3, 'uint bounds count');
    assert(s.panel_order() === 0 && s.toggle_shortcut().join('|') === '<Super>space', 'top & shortcut defaults');
    assert(s.window_width_pct() === 72 && s.window_height_pct() === 78, 'size defaults');
    assert(s.always_on_top() === true && s.agent_extra_args() === '--agent', 'flag defaults');
    assert(s.wm_overrides() === '{}', 'overrides default');

    const watched = [];
    const sigs = s.watch_keys(['window-width-pct', 'always-on-top'], (k) => watched.push(k));
    s.set_panel_order(99);
    s.set_window_width_pct(10);
    s.set_window_height_pct(150);
    s.set_always_on_top(false);
    s.set_toggle_shortcut(['<Super><Shift>space']);
    s.set_agent_extra_args('--agent --swarm');
    s.set_wm_overrides('{"a":1}');
    assert(s.panel_order() === 10 && s.window_width_pct() === 40 && s.window_height_pct() === 95, 'uint clamps');
    assert(s.always_on_top() === false && s.toggle_shortcut()[0] === '<Super><Shift>space', 'bool & shortcut');
    assert(s.agent_extra_args() === '--agent --swarm' && s.wm_overrides() === '{"a":1}', 'str setters');
    assert(watched.includes('window-width-pct') && watched.includes('always-on-top'), 'watch fired');
    for (const [obj, id] of sigs) obj.disconnect(id);

    s.reset_defaults();
    assert(s.panel_order() === 0 && s.toggle_shortcut()[0] === '<Super>space' && s.window_width_pct() === 72,
        'reset defaults');
    assert(s.window_height_pct() === 78 && s.always_on_top() === true && s.agent_extra_args() === '--agent', 'reset all');
    assert(!ext_settings.get_has_unapplied(), 'no delay-apply unapplied changes');
}

async function verify_gtk_prefs(env) {
    const Gtk = (await import('gi://Gtk?version=4.0')).default;
    const Adw = (await import('gi://Adw?version=1')).default;
    if (!Gtk.init_check()) return;
    Adw.init();
    const { build_agent_page } = await import('../shell/ui/settings/agent_page.js');
    const { build_about_page } = await import('../shell/ui/settings/about_page.js');
    const signals = [];
    const pages = [
        build_agent_page(env.settings, signals),
        build_about_page('1.0.0'),
    ];
    assert(pages.map((p) => p.get_title()).join('|') === 'Agent|About & Support', '2 tab titles');
    let has_shortcut = false;
    let has_args = false;
    const walk = (w) => {
        if (w instanceof Adw.EntryRow && w.get_title() === 'Toggle Shortcut') has_shortcut = true;
        if (w instanceof Adw.EntryRow && w.get_title() === 'ooda-ocode Arguments') has_args = true;
        if (w instanceof Gtk.Label) assert(!(w.get_text() || '').includes('&amp;'), 'no raw &amp; in Gtk.Label');
        for (let c = w?.get_first_child?.(); c; c = c.get_next_sibling?.()) walk(c);
    };
    for (const p of pages) walk(p);
    assert(has_shortcut && has_args, 'prefs entry rows');
    for (const [obj, sig] of signals) obj.disconnect(sig);
}

const env = create_test_env();
try {
    verify_window_layout();
    verify_settings(env);
    await verify_gtk_prefs(env);
} finally {
    env.settings.destroy();
    rm_rf(env.tmp_dir);
}
print('OK: the headless behavioural suite passed.');
