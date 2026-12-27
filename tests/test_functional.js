// SPDX-License-Identifier: GPL-3.0-or-later
// Headless behavioural test suite for OODA Agent codecs, store, API, settings, and prefs.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import * as PROTO from '../core/agent/protocol.js';
import * as OAI from '../core/agent/openai_format.js';
import * as STYLE from '../core/agent/panel_style.js';
import { ExtensionSettings, UINT_BOUNDS } from '../core/ui/settings/gsettings.js';
import { AgentStore } from '../shell/agent/agent_store.js';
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
    assert(PROTO.DEFAULT_GATEWAY_PORT === 18789, 'default gw port');
    assert(PROTO.PRESENCE_MODES.join(',') === 'ambient,always,quiet,off', 'presence modes');
    assert(PROTO.PROMPT_MODES.join(',') === 'ask,code,advisor', 'prompt modes');

    assert(PROTO.has_secret_token('key=sk-proj-12345'), 'secret sk-proj');
    assert(PROTO.has_secret_token('BEGIN PRIVATE KEY'), 'secret privkey');
    assert(PROTO.has_secret_token('token [VAULT_TAINT]'), 'secret vault taint');
    assert(!PROTO.has_secret_token('clean engineering note'), 'secret clean');

    const gw_raw = '# ooda-agent-gateway/1\nstatus=running\nbind=127.0.0.1\nport=18789\n' +
        'auth=token\nsessions=2\ncapreg64=15\nifC_bits=2\n';
    const gw = PROTO.parse_gateway_oot(gw_raw);
    assert(gw.ok && gw.status === 'running' && gw.port === 18789 && gw.sessions === 2, 'gw parse');
    const gw_ser = PROTO.serialize_gateway_oot({ ...gw, running: false });
    assert(gw_ser.includes('status=stopped') && gw_ser.includes('sessions=0'), 'gw serialize');
    assert(!PROTO.parse_gateway_oot('').ok, 'gw empty');

    const soul = PROTO.parse_soul_md('# SOUL.md\nname: Atlas\npresence: quiet\nvoice: crisp\nauto_delegate: false\n');
    assert(soul.name === 'Atlas' && soul.presence === 'quiet' && !soul.auto_delegate, 'soul parse');
    const updated = PROTO.update_soul_presence('# SOUL.md\nname: Atlas\npresence: quiet\nvoice: crisp\n', 'always');
    assert(updated.includes('presence: always') && updated.includes('name: Atlas'), 'soul update');
    assert(PROTO.update_soul_presence('', 'off').includes('presence: off'), 'soul seed');

    const crons = PROTO.parse_crons_oot('# comment\n@hourly doctor\n\n@daily consolidate\n');
    assert(crons.length === 2 && crons[0] === '@hourly doctor', 'crons parse');
    assert(PROTO.validate_cron_entry('@hourly doctor').ok, 'cron valid');
    assert(!PROTO.validate_cron_entry('').ok && !PROTO.validate_cron_entry('a;rm -rf /').ok, 'cron reject shell');
    assert(!PROTO.validate_cron_entry('../etc/passwd').ok && !PROTO.validate_cron_entry('sk-abc').ok, 'cron reject bad');

    const cfg = PROTO.parse_ocode_config('88000015\tollama\tlocal\tllama3\thigh\t1\t0\n');
    assert(cfg.ok && cfg.conn === 'ollama' && cfg.model === 'llama3' && cfg.thinking, 'ocode cfg parse');
    assert(!PROTO.parse_ocode_config('invalid').ok, 'ocode cfg bad');

    const sys = PROTO.build_system_prompt(soul, 'code');
    assert(sys.includes('Atlas') && sys.includes('crisp') && sys.includes('code'), 'system prompt');
}

function verify_openai_format() {
    assert(OAI.validate_base_url('http://127.0.0.1:11434/v1/') === 'http://127.0.0.1:11434/v1', 'loopback ip');
    assert(OAI.validate_base_url('https://api.example.com/v1') === 'https://api.example.com/v1', 'https ok');
    assert(OAI.validate_base_url('http://example.com/v1') === null, 'reject remote http');
    assert(OAI.validate_base_url('https://user@api.example.com/v1') === null, 'reject userinfo');
    assert(OAI.build_models_url('http://127.0.0.1:11434/v1') === 'http://127.0.0.1:11434/v1/models', 'models v1');
    assert(OAI.build_models_url('http://127.0.0.1:11434') === 'http://127.0.0.1:11434/v1/models', 'models root');
    assert(
        OAI.build_models_url('http://127.0.0.1:11434/v1/chat/completions') === 'http://127.0.0.1:11434/v1/models',
        'models chat suffix',
    );
    const oai_models = OAI.parse_models_response(JSON.stringify({ data: [{ id: 'm1' }, { id: 'm1' }, { id: 'm2' }] }));
    assert(oai_models.join(',') === 'm1,m2', 'parse openai models');
    assert(OAI.parse_models_response({ models: [{ name: 'ollama-a' }] })[0] === 'ollama-a', 'parse ollama models');
    assert(OAI.parse_models_response('{bad').length === 0, 'parse bad models');

    assert(OAI.is_safe_env_name('OPENAI_API_KEY') && !OAI.is_safe_env_name('1BAD'), 'env name check');
    const hist = Array.from({ length: 20 }, (_, i) => ({
        role: i % 2 === 0 ? 'user' : 'assistant', content: `m${i}`,
    }));
    const payload = JSON.parse(OAI.build_chat_payload('', 'final prompt', hist, 'sys hint'));
    assert(payload.model === 'ore-nano' && payload.stream === false, 'payload defaults');
    assert(payload.messages[0].role === 'system' && payload.messages[0].content === 'sys hint', 'payload sys');
    assert(payload.messages[payload.messages.length - 1].content === 'final prompt', 'prompt last');

    assert(OAI.parse_chat_response({ choices: [{ message: { content: '  done!  ' } }] }).text === 'done!', 'parse ok');
    assert(!OAI.parse_chat_response('{bad json').ok, 'parse bad json');
    assert(!OAI.parse_chat_response({ error: { message: 'quota' } }).ok, 'parse api err');
    assert(OAI.trim_transcript([1, 2, 3, 4], 2).join(',') === '3,4', 'trim transcript');
}

function verify_panel_style() {
    assert(STYLE.STATUS_COLORS.online === '#2ec27e' && STYLE.STATUS_COLORS.ready === '#f6d32d', 'status colors');
    assert(STYLE.build_status_dot_css('ready').includes('#f6d32d'), 'dot ready');
    assert(STYLE.build_status_dot_css('busy').includes('#3584e4'), 'dot busy');
    assert(STYLE.build_status_dot_css('unknown').includes('#9a9996'), 'dot offline fallback');
    const pop = STYLE.build_popover_css({
        width: 999, show_border: true, border_color: 'rgba(46, 194, 126, 1)', border_width: 99, border_radius: 99,
    });
    assert(pop.includes('width: 720px;') && pop.includes('border: 8px solid rgba(46, 194, 126, 1);'), 'pop clamp hi');
    assert(STYLE.build_active_seg_css('bad').includes('rgba(255, 0, 0, 1)'), 'seg fallback');
    assert(STYLE.format_status_badge({ state: 'busy' }) === 'Busy…', 'badge busy');
    assert(STYLE.format_status_badge({ state: 'online', model: 'm1', presence: 'quiet' }) === 'Online · m1 · quiet',
        'badge online');
    assert(STYLE.format_status_badge({ state: 'ready', presence: 'ambient' }) === 'Ready · ambient', 'badge ready');
    assert(STYLE.format_status_badge(null) === 'Offline', 'badge null');
}

async function verify_agent_store(tmp_dir) {
    const fake_home = GLib.build_filenamev([tmp_dir, 'home']);
    const agent_dir = GLib.build_filenamev([fake_home, '.openooda', 'agent']);
    const store = new AgentStore(agent_dir, fake_home);
    try {
        assert((await store.set_gateway_running_async(true)).ok, 'store write gateway');
        assert((await store.save_soul_async('# SOUL.md\nname: Nova\npresence: quiet\n')).ok, 'store write soul');
        assert((await store.set_presence_async('always')).ok, 'store set presence');
        assert((await store.save_memory_async('# MEMORY.md\nfact=one\n')).ok, 'store write memory');
        assert((await store.append_cron_async('@hourly doctor')).ok, 'store append cron');

        assert(!(await store.save_memory_async('leaked sk-proj-99999')).ok, 'store refuse secret');
        assert(!(await store.append_cron_async('echo hi; ls')).ok, 'store refuse cron shell');

        const link_path = GLib.build_filenamev([agent_dir, 'SOUL.md.link']);
        Gio.File.new_for_path(link_path).make_symbolic_link(GLib.build_filenamev([agent_dir, 'SOUL.md']), null);
        assert(!(await store.write_private_async('SOUL.md.link', 'test')).ok, 'store refuse symlink');

        const info = Gio.File.new_for_path(GLib.build_filenamev([agent_dir, 'SOUL.md'])).query_info(
            'unix::mode', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null,
        );
        assert((info.get_attribute_uint32('unix::mode') & 0o777) === 0o600, 'store mode 0600');

        const state = await store.read_state_async();
        assert(state.gateway.ok && state.soul.name === 'Nova' && state.soul.presence === 'always', 'store state soul');
        assert(state.memory_raw.includes('fact=one') && state.crons[0] === '@hourly doctor', 'store state mem/cron');
    } finally {
        store.destroy();
    }
}

function verify_settings_and_color(env) {
    const { settings: s, ext_settings, tmp_dir, mem_backend } = env;
    assert(Object.keys(UINT_BOUNDS).length === 4, 'uint bounds count');
    assert(s.panel_order() === 0 && s.show_label() === true && s.toggle_shortcut()[0] === '<Super>a', 'top defaults');
    assert(s.api_base_url() === 'http://127.0.0.1:11434/v1' && s.api_model() === 'ore-nano', 'api defaults');
    assert(s.api_key_env() === '' && s.default_prompt_mode() === 'ask', 'env & mode defaults');
    assert(s.popover_width() === 460 && s.show_border() === true, 'popover defaults');
    assert(s.border_color_rgba() === 'rgba(255, 0, 0, 1)' && s.border_width() === 2 && s.border_radius() === 12,
        'border defaults');

    const watched = [];
    const sigs = s.watch_keys(['panel-order', 'show-border'], (k) => watched.push(k));
    s.set_panel_order(99);
    s.set_popover_width(120);
    s.set_border_width(99);
    s.set_border_radius(99);
    s.set_default_prompt_mode('invalid');
    s.set_api_key_env('sk-not-an-env-name');
    assert(s.panel_order() === 10 && s.popover_width() === 360 && s.border_width() === 8, 'uint clamps');
    assert(s.border_radius() === 24 && s.default_prompt_mode() === 'ask' && s.api_key_env() === '', 'enum clamp');
    assert(watched.includes('panel-order'), 'watch fired');
    for (const [obj, id] of sigs) obj.disconnect(id);

    const suite_dir = GLib.build_filenamev([tmp_dir, 'agent@studio2201.github.io', 'schemas']);
    GLib.mkdir_with_parents(suite_dir, 0o755);
    Gio.File.new_for_path(GLib.build_filenamev([tmp_dir, 'gschemas.compiled'])).copy(
        Gio.File.new_for_path(GLib.build_filenamev([suite_dir, 'gschemas.compiled'])),
        Gio.FileCopyFlags.OVERWRITE, null, null,
    );
    assert(COL.parse_rgba('#f008').red === 255 && COL.format_rgba(COL.parse_rgba('#2ec27e')) === 'rgba(46, 194, 126, 1)',
        'rgba helpers');
    assert(COL.sync_color_across_suite('#6ad7e1', tmp_dir, mem_backend) === 1, 'suite color sync');
    assert(s.border_color_rgba() === 'rgba(106, 215, 225, 1)', 'suite color applied');
    assert(COL.sync_geometry_across_suite(6, 20, tmp_dir, mem_backend) === 1, 'suite geom sync');
    assert(s.border_width() === 6 && s.border_radius() === 20, 'suite geom applied');
    s.reset_defaults();
    assert(s.panel_order() === 0 && s.popover_width() === 460 && !ext_settings.get_has_unapplied(), 'reset defaults');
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
    const walk = (w) => {
        if (w instanceof Gtk.Button && w.get_label() === 'Sync Style Across Suite') sync_btn = true;
        if (w instanceof Adw.ExpanderRow && w.get_title() === 'Popover Accent Border') border_exp = w;
        if (w instanceof Gtk.Label) assert(!(w.get_text() || '').includes('&amp;'), 'no raw &amp; in Gtk.Label');
        for (let c = w?.get_first_child?.(); c; c = c.get_next_sibling?.()) walk(c);
    };
    for (const p of pages) walk(p);
    assert(sync_btn && border_exp?.show_enable_switch, 'prefs widgets');
    env.settings.set_show_border(false);
    assert(!border_exp.enable_expansion && !border_exp.expanded, 'border expander collapses');
    env.settings.reset_defaults();
    for (const [obj, sig] of signals) obj.disconnect(sig);
    for (const fn of cleanups) fn();
}

const env = create_test_env();
try {
    verify_protocol();
    verify_openai_format();
    verify_panel_style();
    await verify_agent_store(env.tmp_dir);
    verify_settings_and_color(env);
    await verify_gtk_prefs(env);
} finally {
    env.settings.destroy();
    rm_rf(env.tmp_dir);
}
print('OK: the headless behavioural suite passed.');
