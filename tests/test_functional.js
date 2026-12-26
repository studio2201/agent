// SPDX-License-Identifier: GPL-3.0-or-later
// Headless behavioural test suite for OODA Agent protocol, fallback, settings, and prefs.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import * as PROTO from '../core/agent/protocol.js';
import * as OAI from '../core/agent/openai_format.js';
import * as STYLE from '../core/agent/panel_style.js';
import { ExtensionSettings, UINT_BOUNDS } from '../core/ui/settings/gsettings.js';
import * as COL from '../shell/ui/settings/color.js';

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
    return { tmp_dir, ext_settings, mem_backend, settings: new ExtensionSettings(ext_settings) };
}

function verify_protocol() {
    assert(PROTO.DEFAULT_DAEMON_PORT === 15355 && PROTO.MAX_FRAME_BYTES === 8192, 'proto consts');
    assert(PROTO.MAX_RESPONSE_BYTES === 65536 && PROTO.AUTHORITY_LEVELS.length === 4, 'proto caps');
    assert(PROTO.PROMPT_MODES.join(',') === 'ask,code,advisor', 'prompt modes');
    assert(PROTO.sanitize_frame('  hello\r\n\tworld\0\x07  ') === 'hello world', 'sanitize basic');
    assert(PROTO.sanitize_frame('   \n\t  ') === '', 'sanitize empty');
    const long_utf8 = 'é'.repeat(5000);
    const trunc = PROTO.sanitize_frame(long_utf8);
    assert(new TextEncoder().encode(trunc).length <= PROTO.MAX_FRAME_BYTES, 'sanitize utf8 cap');

    assert(PROTO.parse_port_text('15355') === 15355 && PROTO.parse_port_text(' 8080\n') === 8080, 'port valid');
    assert(PROTO.parse_port_text('0') === null && PROTO.parse_port_text('65536') === null, 'port bounds');
    assert(PROTO.parse_port_text('abc') === null && PROTO.parse_port_text('') === null, 'port invalid');

    const st = PROTO.parse_status_line(
        'OK level=advise soul="ready" ledger=42 turns=7 facts=12 timers=2 provider=local',
    );
    assert(st.ok && st.level === 'advise' && st.soul === 'ready' && st.ledger === 42, 'status fields');
    assert(st.turns === 7 && st.facts === 12 && st.timers === 2 && st.provider === 'local', 'status counts');
    assert(PROTO.parse_status_line('OK level=auto').level === 'autonomous', 'auto alias');
    assert(!PROTO.parse_status_line('ERR offline').ok && !PROTO.parse_status_line('').ok, 'status err');

    const gw = PROTO.parse_gateway_oot(
        '# comment\n[gateway]\nstatus = running\nbind = 127.0.0.1\nport = 15355\n' +
        'auth = token\nsessions = 3\ncapreg64 = 0xff\nifc_bits = 0x05\n',
    );
    assert(gw.ok && gw.status === 'running' && gw.bind === '127.0.0.1' && gw.port === 15355, 'gw core');
    assert(gw.auth === 'token' && gw.sessions === 3 && gw.capreg64 === '0xff' && gw.ifc_bits === '0x05', 'gw meta');
    assert(!PROTO.parse_gateway_oot('status = stopped\n').ok && !PROTO.parse_gateway_oot('').ok, 'gw offline');

    const tasks = PROTO.parse_tasks_response('tasks:\nnone\n#1 ship release\n(no tasks)\ntasks:none\n#2 run tests\nok\n');
    assert(tasks.length === 2 && tasks[0] === '#1 ship release' && tasks[1] === '#2 run tests', 'tasks parse');
    assert(PROTO.parse_tasks_response('tasks:none\n').length === 0, 'tasks:none empty');
    const many = Array.from({ length: 80 }, (_, i) => `task-${i}`).join('\n');
    assert(PROTO.parse_tasks_response(many).length === 64, 'tasks max cap');

    assert(PROTO.build_prompt_frame('code', 'fix\nbug') === 'code fix bug', 'prompt frame code');
    assert(PROTO.build_prompt_frame('unknown', 'hi') === 'ask hi', 'prompt frame fallback mode');
    assert(PROTO.build_prompt_frame('advisor', '  \n ') === '', 'prompt frame empty');
}

function verify_openai_format() {
    assert(OAI.validate_base_url('http://127.0.0.1:11434/v1/') === 'http://127.0.0.1:11434/v1', 'loopback ip');
    assert(OAI.validate_base_url('http://localhost:8000/v1') === 'http://localhost:8000/v1', 'localhost');
    assert(OAI.validate_base_url('http://[::1]:8080/v1/') === 'http://[::1]:8080/v1', 'ipv6 loopback');
    assert(OAI.validate_base_url('https://api.example.com/v1') === 'https://api.example.com/v1', 'https ok');
    assert(OAI.validate_base_url('http://example.com/v1') === null, 'reject remote http');
    assert(OAI.validate_base_url('https://user@api.example.com/v1') === null, 'reject userinfo');
    assert(OAI.validate_base_url('file:///etc/passwd') === null && OAI.validate_base_url('') === null, 'reject bad');

    assert(OAI.is_safe_env_name('OPENAI_API_KEY') && OAI.is_safe_env_name('_LOCAL_KEY_1'), 'safe env');
    assert(!OAI.is_safe_env_name('') && !OAI.is_safe_env_name('1BAD') && !OAI.is_safe_env_name('sk-abc'), 'bad env');
    assert(!OAI.is_safe_env_name('A B') && !OAI.is_safe_env_name(null), 'bad env types');

    const hist = Array.from({ length: 20 }, (_, i) => ({
        role: i % 2 === 0 ? 'user' : 'assistant', content: `m${i}`,
    }));
    hist.push({ role: 'system', content: 'ignored' });
    const parsed_payload = JSON.parse(OAI.build_chat_payload('', 'final prompt', hist));
    assert(parsed_payload.model === 'ore-nano' && parsed_payload.stream === false, 'payload defaults');
    assert(parsed_payload.messages.length === 16, 'history clamped + prompt');
    assert(parsed_payload.messages[parsed_payload.messages.length - 1].content === 'final prompt', 'prompt last');

    const ok_resp = OAI.parse_chat_response(JSON.stringify({
        choices: [{ message: { content: '  done!  ' } }],
    }));
    assert(ok_resp.ok && ok_resp.text === 'done!' && ok_resp.error === '', 'parse ok');
    assert(OAI.parse_chat_response({ choices: [{ text: 'legacy' }] }).text === 'legacy', 'parse text');
    assert(!OAI.parse_chat_response('{bad json').ok, 'parse bad json');
    assert(!OAI.parse_chat_response({ error: { message: 'quota' } }).ok, 'parse api err');
    assert(!OAI.parse_chat_response({ choices: [] }).ok, 'parse empty choices');

    const src_list = [1, 2, 3, 4, 5];
    const trimmed = OAI.trim_transcript(src_list, 3);
    assert(trimmed.join(',') === '3,4,5' && OAI.trim_transcript(null).length === 0, 'trim transcript');
    assert(OAI.trim_transcript(Array.from({ length: 300 }, (_, i) => i), 999).length === 256, 'trim cap');
}

function verify_panel_style() {
    assert(STYLE.STATUS_COLORS.online === '#2ec27e', 'status colors');
    assert(STYLE.build_status_dot_css('online').includes('#2ec27e'), 'dot online');
    assert(STYLE.build_status_dot_css('fallback').includes('#f6d32d'), 'dot fallback');
    assert(STYLE.build_status_dot_css('busy').includes('#3584e4'), 'dot busy');
    assert(STYLE.build_status_dot_css('unknown').includes('#9a9996'), 'dot offline fallback');

    const pop = STYLE.build_popover_css({
        width: 999, show_border: true, border_color: 'rgba(46, 194, 126, 1)',
        border_width: 99, border_radius: 99,
    });
    assert(pop.includes('width: 720px;') && pop.includes('border: 8px solid rgba(46, 194, 126, 1);'), 'pop clamp hi');
    assert(pop.includes('border-radius: 24px;'), 'pop radius hi');
    const pop_off = STYLE.build_popover_css({
        width: 100, show_border: false, border_color: 'javascript:bad', border_width: 0, border_radius: -5,
    });
    assert(pop_off.includes('width: 360px;') && pop_off.includes('0px solid transparent;'), 'pop off');
    assert(pop_off.includes('border-radius: 0px;'), 'pop radius lo');

    const seg = STYLE.build_active_seg_css('rgba(255, 0, 0, 1)');
    assert(seg.includes('border: 1px solid rgba(255, 0, 0, 1);') && seg.includes('rgba(255, 0, 0, 0.26)'), 'seg');
    assert(STYLE.build_active_seg_css('bad').includes('rgba(255, 0, 0, 1)'), 'seg fallback');

    assert(STYLE.format_status_badge({ state: 'busy' }) === 'Busy…', 'badge busy');
    assert(STYLE.format_status_badge({ state: 'online', level: 'act', provider: 'vllm' }) === 'Online · act · vllm',
        'badge online');
    assert(STYLE.format_status_badge({ state: 'fallback', model: 'ore-nano' }) === 'Fallback · ore-nano',
        'badge fallback');
    assert(STYLE.format_status_badge(null) === 'Offline', 'badge null');
}

function verify_settings_and_color(env) {
    const { settings: s, ext_settings, tmp_dir, mem_backend } = env;
    assert(Object.keys(UINT_BOUNDS).length === 5, 'uint bounds count');
    assert(s.panel_order() === 0 && s.show_label() === true && s.daemon_port() === 0, 'top defaults');
    assert(s.toggle_shortcut()[0] === '<Super>a' && s.fallback_enabled() === true, 'shortcut & fb');
    assert(s.fallback_base_url() === 'http://127.0.0.1:11434/v1' && s.fallback_model() === 'ore-nano', 'fb defaults');
    assert(s.fallback_api_key_env() === '' && s.default_prompt_mode() === 'ask', 'env & mode defaults');
    assert(s.popover_width() === 460 && s.show_border() === true, 'popover defaults');
    assert(s.border_color_rgba() === 'rgba(255, 0, 0, 1)' && s.border_width() === 2 && s.border_radius() === 12,
        'border defaults');

    const watched = [];
    const sigs = s.watch_keys(['panel-order', 'show-border'], (k) => watched.push(k));
    s.set_panel_order(99);
    s.set_daemon_port(70000);
    s.set_popover_width(120);
    s.set_border_width(99);
    s.set_border_radius(99);
    s.set_default_prompt_mode('invalid');
    s.set_fallback_api_key_env('sk-not-an-env-name');
    assert(s.panel_order() === 10 && s.daemon_port() === 65535 && s.popover_width() === 360, 'uint clamps');
    assert(s.border_width() === 8 && s.border_radius() === 24 && s.default_prompt_mode() === 'ask', 'enum clamp');
    assert(s.fallback_api_key_env() === '' && watched.includes('panel-order'), 'env clamp & watch');
    for (const [obj, id] of sigs) obj.disconnect(id);

    const suite_dir = GLib.build_filenamev([tmp_dir, 'agent@studio2201.github.io', 'schemas']);
    GLib.mkdir_with_parents(suite_dir, 0o755);
    Gio.File.new_for_path(GLib.build_filenamev([tmp_dir, 'gschemas.compiled'])).copy(
        Gio.File.new_for_path(GLib.build_filenamev([suite_dir, 'gschemas.compiled'])),
        Gio.FileCopyFlags.OVERWRITE, null, null,
    );
    assert(COL.parse_rgba('#f008').red === 255 && COL.parse_rgba('rgba(10, 20, 30, 50%)').alpha === 0.5, 'rgba parse');
    assert(COL.format_rgba(COL.parse_rgba('#2ec27e')) === 'rgba(46, 194, 126, 1)', 'rgba format');
    assert(COL.sync_color_across_suite('#6ad7e1', tmp_dir, mem_backend) === 1, 'suite color sync');
    assert(s.border_color_rgba() === 'rgba(106, 215, 225, 1)', 'suite color applied');
    assert(COL.sync_geometry_across_suite(6, 20, tmp_dir, mem_backend) === 1, 'suite geom sync');
    assert(s.border_width() === 6 && s.border_radius() === 20, 'suite geom applied');
    assert(COL.sync_geometry_across_suite(0, 99, tmp_dir, mem_backend) === 1, 'suite geom clamp');
    assert(s.border_width() === 1 && s.border_radius() === 24, 'suite geom range');

    s.reset_defaults();
    assert(s.panel_order() === 0 && s.popover_width() === 460 && s.border_width() === 2, 'reset defaults');
    assert(ext_settings.get_has_unapplied() === false, 'no delay-apply unapplied changes');
}

async function verify_gtk_prefs(env) {
    const Gtk = (await import('gi://Gtk?version=4.0')).default;
    const Adw = (await import('gi://Adw?version=1')).default;
    if (!Gtk.init_check()) return;
    Adw.init();
    const { build_agent_page } = await import('../shell/ui/settings/agent_page.js');
    const { build_appearance_page } = await import('../shell/ui/settings/appearance_page.js');
    const { build_about_page } = await import('../shell/ui/settings/about_page.js');
    const signals = [];
    const cleanups = [];
    const pages = [
        build_agent_page(env.settings, signals),
        build_appearance_page(env.settings, signals, cleanups),
        build_about_page('1.0.0'),
    ];
    assert(pages.map((p) => p.get_title()).join('|') === 'Agent|Appearance|About & Support', '3 tab titles');
    let sync_btn = false;
    let border_exp = null;
    let fb_exp = null;
    const walk = (w) => {
        if (w instanceof Gtk.Button && w.get_label() === 'Sync Style Across Suite') sync_btn = true;
        if (w instanceof Adw.ExpanderRow && w.get_title() === 'Popover Accent Border') border_exp = w;
        if (w instanceof Adw.ExpanderRow && w.get_title() === 'OpenAI-Compatible Fallback') fb_exp = w;
        if (w instanceof Gtk.Label) assert(!(w.get_text() || '').includes('&amp;'), 'no raw &amp; in Gtk.Label');
        for (let c = w?.get_first_child?.(); c; c = c.get_next_sibling?.()) walk(c);
    };
    for (const p of pages) walk(p);
    assert(sync_btn && border_exp?.show_enable_switch && fb_exp?.show_enable_switch, 'prefs widgets');
    env.settings.set_show_border(false);
    assert(!border_exp.enable_expansion && !border_exp.expanded, 'border expander collapses');
    env.settings.set_fallback_enabled(false);
    assert(!fb_exp.enable_expansion && !fb_exp.expanded, 'fallback expander collapses');
    env.settings.reset_defaults();
    for (const [obj, sig] of signals) obj.disconnect(sig);
    for (const fn of cleanups) fn();
}

const env = create_test_env();
try {
    verify_protocol();
    verify_openai_format();
    verify_panel_style();
    verify_settings_and_color(env);
    await verify_gtk_prefs(env);
} finally {
    env.settings.destroy();
    rm_rf(env.tmp_dir);
}
print('OK: the headless behavioural suite passed.');
