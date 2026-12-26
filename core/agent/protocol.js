// SPDX-License-Identifier: GPL-3.0-or-later
// Pure protocol framers and parsers for ooda-ocode TCP and ooda-agent gateway.oot.

export const DEFAULT_DAEMON_PORT = 15355;
export const MAX_FRAME_BYTES = 8192;
export const MAX_RESPONSE_BYTES = 65536;
export const AUTHORITY_LEVELS = Object.freeze(['observe', 'advise', 'act', 'autonomous']);
export const PROMPT_MODES = Object.freeze(['ask', 'code', 'advisor']);

const MAX_TASK_LINES = 64;
const EMPTY_TASK_MARKERS = new Set(['none', '(none)', 'no tasks', '(no tasks)', 'empty', 'ok']);

function utf8_codepoint_bytes(cp) {
    if (cp <= 0x7f) return 1;
    if (cp <= 0x7ff) return 2;
    if (cp <= 0xffff) return 3;
    return 4;
}

function truncate_utf8(str, max_bytes) {
    let bytes = 0;
    let out = '';
    for (const ch of str) {
        const size = utf8_codepoint_bytes(ch.codePointAt(0));
        if (bytes + size > max_bytes) break;
        out += ch;
        bytes += size;
    }
    return out;
}

export function sanitize_frame(text) {
    const cleaned = String(text ?? '')
        .replace(/[\r\n\t\0]+/g, ' ')
        .replace(/[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')
        .trim();
    if (!cleaned) return '';
    return truncate_utf8(cleaned, MAX_FRAME_BYTES).trim();
}

export function parse_port_text(raw) {
    const text = String(raw ?? '').trim();
    if (!/^\d{1,5}$/.test(text)) return null;
    const port = Number(text);
    return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null;
}

function to_uint(raw, fallback = 0) {
    if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) return Math.floor(raw);
    const text = String(raw ?? '').trim();
    if (!/^\d+$/.test(text)) return fallback;
    const num = Number(text);
    return Number.isSafeInteger(num) ? num : fallback;
}

function parse_scalar(raw) {
    const text = String(raw ?? '').trim();
    if (/^\d+$/.test(text)) return Number(text);
    return text;
}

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

function parse_kv_tokens(raw) {
    const map = new Map();
    const token_re = /([A-Za-z][A-Za-z0-9_-]*)\s*[:=]\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\S+)/g;
    for (const match of raw.matchAll(token_re)) {
        const key = match[1].toLowerCase().replace(/-/g, '_');
        map.set(key, strip_quotes(match[2]));
    }
    return map;
}

function normalize_level(raw) {
    const low = String(raw ?? '').trim().toLowerCase();
    if (low === 'auto') return 'autonomous';
    return AUTHORITY_LEVELS.includes(low) ? low : 'observe';
}

export function parse_status_line(raw) {
    const text = String(raw ?? '').trim();
    const empty = {
        ok: false, level: 'observe', soul: '', ledger: '',
        turns: 0, facts: 0, timers: 0, provider: '', raw: text,
    };
    if (!text || /^(err|error)\b/i.test(text)) return empty;
    const kv = parse_kv_tokens(text);
    const known = ['level', 'authority', 'soul', 'ledger', 'turns', 'facts', 'timers', 'provider', 'status'];
    const has_known = known.some((k) => kv.has(k));
    if (!has_known && !/^ok\b/i.test(text)) return empty;
    const status_val = String(kv.get('status') ?? '').toLowerCase();
    const ok = !['error', 'err', 'offline', 'stopped'].includes(status_val);
    return {
        ok,
        level: normalize_level(kv.get('level') ?? kv.get('authority')),
        soul: kv.has('soul') ? parse_scalar(kv.get('soul')) : '',
        ledger: kv.has('ledger') ? parse_scalar(kv.get('ledger')) : '',
        turns: to_uint(kv.get('turns'), 0),
        facts: to_uint(kv.get('facts'), 0),
        timers: to_uint(kv.get('timers'), 0),
        provider: String(kv.get('provider') ?? ''),
        raw: text,
    };
}

export function parse_gateway_oot(raw) {
    const text = String(raw ?? '');
    const kv = new Map();
    for (const line of text.split(/\r?\n/)) {
        const clean = line.replace(/#.*$/, '').trim();
        if (!clean || (clean.startsWith('[') && clean.endsWith(']'))) continue;
        const m = /^([A-Za-z][A-Za-z0-9_-]*)\s*(?:=|:|\s)\s*(.+)$/.exec(clean);
        if (!m) continue;
        kv.set(m[1].toLowerCase().replace(/-/g, '_'), strip_quotes(m[2]));
    }
    const status = String(kv.get('status') ?? 'unknown');
    const bad = ['unknown', 'offline', 'stopped', 'error', 'down'];
    const ok = kv.size > 0 && !bad.includes(status.toLowerCase());
    return {
        status,
        bind: String(kv.get('bind') ?? kv.get('host') ?? ''),
        port: parse_port_text(kv.get('port')) ?? 0,
        auth: String(kv.get('auth') ?? ''),
        sessions: to_uint(kv.get('sessions'), 0),
        capreg64: String(kv.get('capreg64') ?? ''),
        ifc_bits: String(kv.get('ifc_bits') ?? kv.get('ifc') ?? ''),
        ok,
    };
}

export function parse_tasks_response(raw) {
    const out = [];
    for (const line of String(raw ?? '').split(/\r?\n/)) {
        const trimmed = line.trim();
        const low = trimmed.toLowerCase();
        if (!trimmed || low === 'tasks:' || low === 'tasks:none' || EMPTY_TASK_MARKERS.has(low)) continue;
        out.push(trimmed);
        if (out.length >= MAX_TASK_LINES) break;
    }
    return out;
}

export function build_prompt_frame(mode, text) {
    const m = PROMPT_MODES.includes(mode) ? mode : 'ask';
    const sanitized = sanitize_frame(text);
    if (!sanitized) return '';
    return sanitize_frame(`${m} ${sanitized}`);
}
