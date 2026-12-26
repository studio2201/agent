// SPDX-License-Identifier: GPL-3.0-or-later
// Architectural lint and refusal assertions enforcing Studio 2201 invariants.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

const DECODER = new TextDecoder('utf-8');
const REPO_ROOT = Gio.File.new_for_uri(import.meta.url).get_parent().get_parent().get_path();
const IGNORED = new Set(['dist', 'target', 'snip_summary.md']);
const BANNED_STEMS = new Set([
    'util', 'utils', 'lib', 'helper', 'helpers', 'common', 'misc', 'shared', 'base', 'core', 'types', 'mod',
]);
const CODE_ROOTS = ['core', 'shell'].map((n) => GLib.build_filenamev([REPO_ROOT, n]));
const is_code = (f) => CODE_ROOTS.some((r) => f.startsWith(`${r}/`));
const COMPOSITOR_IMPORTS = ['gi://Meta', 'gi://Clutter', 'gi://St', 'gi://Shell', 'resource:///org/gnome/shell/'];
const FORBIDDEN_EGO = [
    'imports.gi', 'imports.ui', 'imports.misc', 'ExtensionUtils', 'Meta.LaterType',
    'Clutter.Container', 'add_actor', 'remove_actor', '.is_destroyed',
    'Gio.Subprocess', 'GLib.spawn_', 'new Function', 'eval(',
];

function assert(cond, msg) {
    if (!cond) throw new Error(`Verification failed: ${msg}`);
}

function read_text(path) {
    const [ok, bytes] = GLib.file_get_contents(path);
    assert(ok, `failed to read ${path}`);
    return DECODER.decode(bytes);
}

function walk_repo(dir_path, js_files, dirs) {
    dirs.push(dir_path);
    const enumerator = Gio.File.new_for_path(dir_path).enumerate_children(
        'standard::name,standard::type', Gio.FileQueryInfoFlags.NONE, null,
    );
    for (let info; (info = enumerator.next_file(null)) !== null;) {
        const name = info.get_name();
        if (name.startsWith('.') || IGNORED.has(name)) continue;
        const full = GLib.build_filenamev([dir_path, name]);
        if (info.get_file_type() === Gio.FileType.DIRECTORY) walk_repo(full, js_files, dirs);
        else if (name.endsWith('.js')) js_files.push(full);
    }
    enumerator.close(null);
}

function verify_page_rules_and_lint(js_files) {
    assert(js_files.length <= 32, `page budget exceeded: ${js_files.length} .js files (max 32)`);
    for (const file of js_files) {
        const content = read_text(file);
        const lines = content.endsWith('\n') ? content.slice(0, -1).split('\n') : content.split('\n');
        assert(lines.length >= 16 && lines.length <= 256, `Page Rule: ${file} has ${lines.length} lines`);
        assert(lines[0] === '// SPDX-License-Identifier: GPL-3.0-or-later', `Missing SPDX header in ${file}`);
        assert(lines[1].startsWith('// ') && lines[1].length >= 12, `Missing description on line 2 of ${file}`);
        if (is_code(file)) {
            const stripped = lines.map((l) => l.split('//')[0]).join('\n');
            for (const sym of FORBIDDEN_EGO) assert(!stripped.includes(sym), `Forbidden '${sym}' in ${file}`);
            assert(!/St\.BoxLayout\s*\(\s*\{[^}]*\bvertical\s*:/s.test(stripped), `Forbidden vertical: in ${file}`);
            if (/GLib\.(?:timeout_add|timeout_add_seconds|idle_add)\s*\(/.test(stripped)) {
                assert(stripped.includes('GLib.Source.set_name_by_id('), `Unnamed GLib timer in ${file}`);
                assert(stripped.includes('GLib.Source.remove('), `Unremoved GLib timer in ${file}`);
            }
        }
        for (let idx = 0; idx < lines.length; idx += 1) {
            const raw = lines[idx];
            const ln = idx + 1;
            const code = raw.split('//')[0];
            assert(raw.length <= 128, `Line ${ln} of ${file} exceeds 128 chars (${raw.length})`);
            if (!is_code(file)) continue;
            assert(!code.includes('.delay('), `Forbidden Gio.Settings.delay() in ${file}:${ln}`);
            assert(
                !code.trimStart().startsWith('var ') && !code.includes(' var ') && !code.includes('(var '),
                `Forbidden var in ${file}:${ln}`,
            );
            for (let i = 0; i < code.length - 1; i += 1) {
                const prev = i > 0 ? code[i - 1] : '';
                const prev_eq = prev === '=' || prev === '!' || prev === '<' || prev === '>';
                const next_eq = i + 2 < code.length && code[i + 2] === '=';
                assert(!(code[i] === '=' && code[i + 1] === '=' && !prev_eq && !next_eq), `Loose == in ${file}:${ln}`);
                assert(!(code[i] === '!' && code[i + 1] === '=' && !next_eq), `Loose != in ${file}:${ln}`);
            }
        }
    }
}

function verify_dir_density(dirs) {
    for (const dir_path of dirs) {
        const enumerator = Gio.File.new_for_path(dir_path).enumerate_children(
            'standard::name', Gio.FileQueryInfoFlags.NONE, null,
        );
        const visible = [];
        for (let info; (info = enumerator.next_file(null)) !== null;) {
            const name = info.get_name();
            if (!name.startsWith('.') && !IGNORED.has(name)) visible.push(name);
        }
        enumerator.close(null);
        assert(visible.length <= 8, `Directory density: ${dir_path} has ${visible.length} visible entries (max 8)`);
        for (const name of visible) {
            if (dir_path === REPO_ROOT && name === 'core') continue;
            const stem = (name.includes('.') ? name.slice(0, name.lastIndexOf('.')) : name).toLowerCase();
            assert(!BANNED_STEMS.has(stem), `Banned generic name '${name}' in ${dir_path}`);
        }
    }
}

function extract_named_exports(content) {
    const names = [];
    for (const m of content.matchAll(/^export\s+(?:async\s+)?(?:function|class|const|let)\s+([A-Za-z_$][\w$]*)/gm)) {
        names.push(m[1]);
    }
    for (const m of content.matchAll(/^export\s*\{([^}]+)\}/gm)) {
        for (const part of m[1].split(',')) {
            const tokens = part.trim().split(/\s+as\s+/);
            const exported = (tokens[tokens.length - 1] || '').trim();
            if (exported) names.push(exported);
        }
    }
    return names;
}

function verify_no_dead_exports(js_files) {
    const contents = new Map(js_files.map((f) => [f, read_text(f)]));
    for (const file of js_files) {
        if (!is_code(file)) continue;
        const exported = extract_named_exports(contents.get(file));
        for (const sym of exported) {
            const re = new RegExp(`\\b${sym}\\b`);
            let used = false;
            for (const [other, txt] of contents) {
                if (other === file) continue;
                if (re.test(txt)) {
                    used = true;
                    break;
                }
            }
            assert(used, `Dead export '${sym}' in ${file}`);
        }
    }
}

function verify_prefs_process_boundary(js_files) {
    const core_root = `${GLib.build_filenamev([REPO_ROOT, 'core'])}/`;
    const start = GLib.build_filenamev([REPO_ROOT, 'shell', 'prefs.js']);
    const visited = new Set();
    const queue = [start, ...js_files.filter((f) => f.startsWith(core_root))];
    const rel_re = /(?:from|import\()\s*['"](\.[^'"]+)['"]/g;
    while (queue.length > 0) {
        const cur = queue.pop();
        if (visited.has(cur)) continue;
        visited.add(cur);
        const text = read_text(cur);
        for (const raw of text.split('\n')) {
            const code = raw.split('//')[0];
            for (const sym of COMPOSITOR_IMPORTS) {
                assert(!code.includes(sym), `Process-boundary violation in prefs chain: ${cur} references '${sym}'`);
            }
        }
        const parent = Gio.File.new_for_path(cur).get_parent();
        for (const m of text.matchAll(rel_re)) {
            const resolved = parent.resolve_relative_path(m[1]).get_path();
            if (!visited.has(resolved)) queue.push(resolved);
        }
    }
    assert(visited.size >= 6, `Expected prefs import chain >= 6 files, got ${visited.size}`);
}

function verify_schema_and_metadata() {
    const meta = JSON.parse(read_text(GLib.build_filenamev([REPO_ROOT, 'metadata.json'])));
    assert(meta.uuid === 'agent@studio2201.github.io', 'metadata uuid');
    assert(meta['version-name'] === '1.0.0' && meta.version === 100, 'metadata version 1.0.0 / 100');
    assert(Array.isArray(meta['shell-version']) && meta['shell-version'].includes('51'), 'shell-version 51');
    assert(meta['settings-schema'] === 'org.gnome.shell.extensions.agent', 'metadata settings-schema');

    const schema_path = GLib.build_filenamev([
        REPO_ROOT, 'shell', 'schemas', 'org.gnome.shell.extensions.agent.gschema.xml',
    ]);
    const xml = read_text(schema_path);
    const req_keys = [
        'panel-order', 'show-label', 'toggle-shortcut', 'daemon-port', 'fallback-enabled',
        'fallback-base-url', 'fallback-model', 'fallback-api-key-env', 'default-prompt-mode',
        'popover-width', 'show-border', 'border-color-rgba', 'border-width', 'border-radius',
    ];
    for (const k of req_keys) assert(xml.includes(`name="${k}"`), `Schema missing key ${k}`);
    const req_ranges = [
        '<range min="0" max="10"/>', '<range min="0" max="65535"/>',
        '<range min="360" max="720"/>', '<range min="1" max="8"/>', '<range min="0" max="24"/>',
    ];
    for (const r of req_ranges) assert(xml.includes(r), `Schema missing ${r}`);

    const about_src = read_text(GLib.build_filenamev([REPO_ROOT, 'shell', 'ui', 'settings', 'about_page.js']));
    assert(about_src.includes('1.0.0') && about_src.includes('GPL-3.0-or-later'), 'about version/license');
    assert(about_src.includes('https://github.com/studio2201/agent'), 'about github');
    assert(about_src.includes('https://studio2201.github.io/agent/'), 'about website');
    assert(about_src.includes('https://ubermetroid.github.io/tuition-not-coffee'), 'about tuition link');

    for (const rel of ['agent_page.js', 'appearance_page.js', 'about_page.js']) {
        const src = read_text(GLib.build_filenamev([REPO_ROOT, 'shell', 'ui', 'settings', rel]));
        assert(!/new Gtk\.Label\(\{[^}]*&amp;/s.test(src), `No raw &amp; in Gtk.Label of ${rel}`);
    }
}

function verify_installed_layout() {
    const dist = GLib.build_filenamev([REPO_ROOT, 'dist']);
    if (!Gio.File.new_for_path(dist).query_exists(null)) return;
    const pattern = /(?:from|import\()\s*['"](\.[^'"]+)['"]/g;
    const stack = [dist];
    while (stack.length > 0) {
        const dir = stack.pop();
        const enumerator = Gio.File.new_for_path(dir).enumerate_children(
            'standard::name,standard::type', Gio.FileQueryInfoFlags.NONE, null,
        );
        for (let info; (info = enumerator.next_file(null)) !== null;) {
            const name = info.get_name();
            if (name.startsWith('.')) continue;
            const full = GLib.build_filenamev([dir, name]);
            if (info.get_file_type() === Gio.FileType.DIRECTORY) {
                stack.push(full);
                continue;
            }
            if (!name.endsWith('.js')) continue;
            for (const m of read_text(full).matchAll(pattern)) {
                const target = Gio.File.new_for_path(full).get_parent().resolve_relative_path(m[1]);
                assert(target.query_exists(null), `dist layout does not resolve ${m[1]} from ${name}`);
            }
        }
        enumerator.close(null);
    }
}

const js_files = [];
const dirs = [];
walk_repo(REPO_ROOT, js_files, dirs);
verify_page_rules_and_lint(js_files);
verify_dir_density(dirs);
verify_no_dead_exports(js_files);
verify_prefs_process_boundary(js_files);
verify_schema_and_metadata();
verify_installed_layout();
print(`OK: verified ${js_files.length} JS pages across ${dirs.length} directories against the shape ladder.`);
