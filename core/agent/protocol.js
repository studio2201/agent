// SPDX-License-Identifier: GPL-3.0-or-later
// Pure file codecs and policy checks for ooda-agent 0.5.0 and ooda-ocode 0.3.3.

export const DEFAULT_GATEWAY_PORT = 18789;
export const PRESENCE_MODES = Object.freeze(['ambient', 'always', 'quiet', 'off']);
export const PROMPT_MODES = Object.freeze(['ask', 'code', 'advisor']);

const MAX_CRON_LINES = 64;
const MAX_CRON_LEN = 256;
const SECRET_PATTERNS = Object.freeze([
    'sk-cp-', 'sk-proj-', 'sk-ant-', 'sk-or-', 'sk-',
    'ghp_', 'aiza', 'aq.ab8', 'private key', '[vault_taint]', 'secret_span',
]);
const MODE_HINTS = Object.freeze({
    ask: 'Answer concisely and clearly.',
    code: 'Focus on concrete code, patches, and engineering trade-offs.',
    advisor: 'Act as a critical engineering advisor; highlight risks and alternatives.',
});

function strip_quotes(val) {
    const text = String(val ?? '').trim();
    if (text.length >= 2) {
        const first = text[0];
        const last = text[text.length - 1];
        if ((first === '"' && last === '"') || (first === '\'' && last === '\'')) {
            return text.slice(1, -1);
        }
    }
    return text;
}

function to_uint(raw, fallback = 0) {
    if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) return Math.floor(raw);
    const text = String(raw ?? '').trim();
    if (!/^\d+$/.test(text)) return fallback;
    const num = Number(text);
    return Number.isSafeInteger(num) ? num : fallback;
}

function parse_port(raw, fallback = DEFAULT_GATEWAY_PORT) {
    const text = String(raw ?? '').trim();
    if (!/^\d{1,5}$/.test(text)) return fallback;
    const port = Number(text);
    return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : fallback;
}

function parse_kv_lines(raw) {
    const kv = new Map();
    for (const line of String(raw ?? '').split(/\r?\n/)) {
        const clean = line.replace(/#.*$/, '').trim();
        if (!clean || (clean.startsWith('[') && clean.endsWith(']'))) continue;
        const m = /^([A-Za-z][A-Za-z0-9_-]*)\s*[:=]\s*(.+)$/.exec(clean);
        if (!m) continue;
        kv.set(m[1].toLowerCase().replace(/-/g, '_'), strip_quotes(m[2]));
    }
    return kv;
}

export function has_secret_token(text) {
    const norm = String(text ?? '').toLowerCase().replace(/[\t\r\n\x0b\x0c]+/g, ' ');
    if (!norm) return false;
    return SECRET_PATTERNS.some((pat) => norm.includes(pat));
}

export function parse_gateway_oot(raw) {
    const kv = parse_kv_lines(raw);
    const status = String(kv.get('status') ?? 'stopped').toLowerCase();
    const ok = kv.size > 0 && status === 'running';
    return {
        status: kv.size > 0 ? status : 'stopped',
        bind: String(kv.get('bind') ?? kv.get('host') ?? '127.0.0.1'),
        port: parse_port(kv.get('port'), DEFAULT_GATEWAY_PORT),
        auth: String(kv.get('auth') ?? 'token'),
        sessions: to_uint(kv.get('sessions'), ok ? 1 : 0),
        capreg64: kv.has('capreg64') ? String(kv.get('capreg64')) : '15',
        ifc_bits: kv.has('ifc_bits') ? String(kv.get('ifc_bits')) : (kv.has('ifc') ? String(kv.get('ifc')) : '2'),
        ok,
    };
}

export function serialize_gateway_oot(gw = {}) {
    const is_running = typeof gw.running === 'boolean'
        ? gw.running
        : (gw.ok === true || gw.status === 'running');
    const status = is_running ? 'running' : 'stopped';
    const bind = String(gw.bind || '127.0.0.1').trim() || '127.0.0.1';
    const port = parse_port(gw.port, DEFAULT_GATEWAY_PORT);
    const auth = String(gw.auth || 'token').trim() || 'token';
    const sessions = status === 'running' ? Math.max(1, to_uint(gw.sessions, 1)) : 0;
    const capreg64 = String(gw.capreg64 ?? '15').trim() || '15';
    const ifc_bits = String(gw.ifc_bits ?? '2').trim() || '2';
    return [
        '# ooda-agent-gateway/1',
        `status=${status}`,
        `bind=${bind}`,
        `port=${port}`,
        `auth=${auth}`,
        `sessions=${sessions}`,
        `capreg64=${capreg64}`,
        `ifc_bits=${ifc_bits}`,
    ].join('\n') + '\n';
}

export function parse_soul_md(raw) {
    const kv = parse_kv_lines(raw);
    const raw_presence = String(kv.get('presence') ?? 'ambient').toLowerCase();
    const presence = PRESENCE_MODES.includes(raw_presence) ? raw_presence : 'ambient';
    const raw_auto = String(kv.get('auto_delegate') ?? 'true').toLowerCase();
    const auto_delegate = raw_auto !== 'false';
    return {
        name: String(kv.get('name') ?? 'OODA').trim() || 'OODA',
        presence,
        avatar_style: String(kv.get('avatar_style') ?? 'minimal').trim() || 'minimal',
        voice: String(kv.get('voice') ?? 'terse-engineering').trim() || 'terse-engineering',
        auto_delegate,
    };
}

export function update_soul_presence(raw, mode) {
    const clean_mode = String(mode ?? '').trim().toLowerCase();
    const next = PRESENCE_MODES.includes(clean_mode) ? clean_mode : 'ambient';
    const text = String(raw ?? '').trim();
    if (!text) {
        return [
            '# SOUL.md',
            'name: OODA',
            `presence: ${next}`,
            'avatar_style: minimal',
            'voice: terse-engineering',
            'auto_delegate: true',
        ].join('\n') + '\n';
    }
    const lines = text.split(/\r?\n/);
    let replaced = false;
    const out = [];
    for (const line of lines) {
        if (/^\s*presence\s*:/i.test(line)) {
            if (!replaced) {
                out.push(`presence: ${next}`);
                replaced = true;
            }
        } else {
            out.push(line);
        }
    }
    if (!replaced) out.push(`presence: ${next}`);
    return `${out.join('\n')}\n`;
}

export function parse_crons_oot(raw) {
    const out = [];
    for (const line of String(raw ?? '').split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        out.push(trimmed);
        if (out.length >= MAX_CRON_LINES) break;
    }
    return out;
}

export function validate_cron_entry(raw) {
    const text = String(raw ?? '').trim();
    if (!text) return { ok: false, value: '', error: 'Cron entry cannot be empty' };
    if (text.length > MAX_CRON_LEN) return { ok: false, value: '', error: 'Cron entry exceeds 256 characters' };
    if (/[\x00-\x1f\x7f]/.test(text)) return { ok: false, value: '', error: 'Control characters are not allowed' };
    if (text.includes('..')) return { ok: false, value: '', error: 'Path traversal (..) is not allowed' };
    if (/[;|&$`]/.test(text)) return { ok: false, value: '', error: 'Shell metacharacters are not allowed' };
    if (has_secret_token(text)) return { ok: false, value: '', error: 'Secret-like tokens are not allowed' };
    return { ok: true, value: text, error: '' };
}

export function parse_ocode_config(raw) {
    const empty = { ok: false, conn: '', conn_kind: '', model: '', effort: '', thinking: false };
    const first = String(raw ?? '').split(/\r?\n/).find((l) => l.trim().length > 0) ?? '';
    if (!first) return empty;
    const parts = first.split('\t');
    if (parts.length < 6 || parts[0].trim() !== '88000015') return empty;
    return {
        ok: true,
        conn: String(parts[1] ?? '').trim(),
        conn_kind: String(parts[2] ?? '').trim(),
        model: String(parts[3] ?? '').trim(),
        effort: String(parts[4] ?? '').trim(),
        thinking: String(parts[5] ?? '').trim() === '1',
    };
}

export function build_system_prompt(soul = null, mode = 'ask') {
    const name = String(soul?.name ?? 'OODA').trim() || 'OODA';
    const voice = String(soul?.voice ?? 'terse-engineering').trim() || 'terse-engineering';
    const safe_mode = PROMPT_MODES.includes(mode) ? mode : 'ask';
    return `You are ${name}. Style: ${voice}. ${MODE_HINTS[safe_mode]}`;
}
