// SPDX-License-Identifier: GPL-3.0-or-later
// Pure OpenAI-compatible HTTP payload formatting, URL validation, and response parsing.

const MAX_HISTORY_MESSAGES = 16;
const MAX_MESSAGE_CHARS = 8192;
const MAX_TRANSCRIPT_CAP = 256;
const MAX_MODELS = 32;
const SAFE_ENV_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const HTTPS_URL_RE = /^https:\/\/[A-Za-z0-9.-]+(?::\d{1,5})?(?:\/[^\s]*)?$/;
const LOOPBACK_HTTP_RE = /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?(?:\/[^\s]*)?$/i;

export function validate_base_url(url) {
    const trimmed = String(url ?? '').trim();
    if (!trimmed || trimmed.length > 512) return null;
    if (/[\x00-\x1f\x7f\s@]/.test(trimmed)) return null;
    const stripped = trimmed.replace(/\/+$/, '');
    if (HTTPS_URL_RE.test(stripped) || LOOPBACK_HTTP_RE.test(stripped)) {
        return stripped;
    }
    return null;
}

export function is_safe_env_name(name) {
    if (typeof name !== 'string') return false;
    if (name.length === 0 || name.length > 128) return false;
    return SAFE_ENV_RE.test(name);
}

export function build_models_url(base) {
    const clean = String(base ?? '').trim().replace(/\/+$/, '');
    if (!clean) return '';
    if (clean.endsWith('/chat/completions')) {
        return `${clean.slice(0, -'/chat/completions'.length)}/models`;
    }
    if (clean.endsWith('/v1')) return `${clean}/models`;
    return `${clean}/v1/models`;
}

export function parse_models_response(raw) {
    let data = null;
    try {
        data = typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch (_err) {
        return [];
    }
    if (!data || typeof data !== 'object') return [];
    const list = Array.isArray(data.data) ? data.data : (Array.isArray(data.models) ? data.models : []);
    const out = [];
    for (const item of list) {
        const id = typeof item === 'string' ? item : String(item?.id ?? item?.name ?? '').trim();
        if (!id || out.includes(id)) continue;
        out.push(id);
        if (out.length >= MAX_MODELS) break;
    }
    return out;
}

function clamp_text(raw) {
    const text = String(raw ?? '').trim();
    return text.length > MAX_MESSAGE_CHARS ? text.slice(0, MAX_MESSAGE_CHARS) : text;
}

export function build_chat_payload(model, prompt, history = [], system_prompt = '') {
    const clean_model = String(model ?? '').trim() || 'ore-nano';
    const messages = [];
    const clean_sys = clamp_text(system_prompt);
    if (clean_sys) messages.push({ role: 'system', content: clean_sys });
    const recent = Array.isArray(history) ? history.slice(-MAX_HISTORY_MESSAGES) : [];
    for (const item of recent) {
        if (!item || typeof item !== 'object') continue;
        const role = item.role === 'assistant' ? 'assistant' : (item.role === 'user' ? 'user' : '');
        const content = clamp_text(item.content ?? item.text ?? '');
        if (!role || !content) continue;
        messages.push({ role, content });
    }
    const clean_prompt = clamp_text(prompt);
    if (clean_prompt) messages.push({ role: 'user', content: clean_prompt });
    return JSON.stringify({ model: clean_model, stream: false, messages });
}

export function parse_chat_response(raw) {
    let data = null;
    try {
        data = typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch (_err) {
        return { ok: false, text: '', error: 'Invalid JSON response from chat endpoint' };
    }
    if (!data || typeof data !== 'object') {
        return { ok: false, text: '', error: 'Empty response from chat endpoint' };
    }
    if (data.error) {
        const err_msg = typeof data.error === 'string'
            ? data.error
            : String(data.error.message ?? JSON.stringify(data.error));
        return { ok: false, text: '', error: err_msg || 'Chat endpoint error' };
    }
    const choice = Array.isArray(data.choices) ? data.choices[0] : null;
    const raw_text = choice?.message?.content ?? choice?.text ?? data.message?.content ?? '';
    const text = typeof raw_text === 'string' ? raw_text.trim() : '';
    if (!text) return { ok: false, text: '', error: 'Chat response contained no assistant message' };
    return { ok: true, text, error: '' };
}

export function trim_transcript(items, max = 64) {
    if (!Array.isArray(items)) return [];
    const num = Number(max);
    const cap = Number.isFinite(num) && num >= 1 ? Math.min(MAX_TRANSCRIPT_CAP, Math.floor(num)) : 64;
    return items.length > cap ? items.slice(items.length - cap) : items.slice();
}
