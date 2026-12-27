// SPDX-License-Identifier: GPL-3.0-or-later
// Pure window geometry, terminal matching, CLI arg parsing, and accelerator helpers.

export const DEFAULT_WIDTH_PCT = 72;
export const DEFAULT_HEIGHT_PCT = 78;
export const MIN_WIN_WIDTH = 480;
export const MIN_WIN_HEIGHT = 360;

const MAX_EXTRA_ARGS = 16;

function clamp_int(val, min, max, fallback) {
    const num = Number(val);
    const n = Number.isFinite(num) ? Math.round(num) : fallback;
    return Math.max(min, Math.min(max, n));
}

export function compute_centered_rect(work_area, width_pct = DEFAULT_WIDTH_PCT, height_pct = DEFAULT_HEIGHT_PCT) {
    const wa_x = Number.isFinite(work_area?.x) ? Math.round(work_area.x) : 0;
    const wa_y = Number.isFinite(work_area?.y) ? Math.round(work_area.y) : 0;
    const wa_w = Math.max(1, Number.isFinite(work_area?.width) ? Math.round(work_area.width) : 1280);
    const wa_h = Math.max(1, Number.isFinite(work_area?.height) ? Math.round(work_area.height) : 720);

    const wp = clamp_int(width_pct, 40, 95, DEFAULT_WIDTH_PCT);
    const hp = clamp_int(height_pct, 40, 95, DEFAULT_HEIGHT_PCT);

    const width = Math.min(wa_w, Math.max(Math.min(MIN_WIN_WIDTH, wa_w), Math.round((wa_w * wp) / 100)));
    const height = Math.min(wa_h, Math.max(Math.min(MIN_WIN_HEIGHT, wa_h), Math.round((wa_h * hp) / 100)));
    const x = wa_x + Math.round((wa_w - width) / 2);
    const y = wa_y + Math.round((wa_h - height) / 2);
    return { x, y, width, height };
}

function norm_id(raw) {
    const s = String(raw ?? '').trim().toLowerCase();
    return s.endsWith('.desktop') ? s.slice(0, -'.desktop'.length) : s;
}

export function is_matching_terminal(wm_class, app_id, expected_ids) {
    if (!Array.isArray(expected_ids) || expected_ids.length === 0) return false;
    const candidates = [norm_id(wm_class), norm_id(app_id)].filter(Boolean);
    if (candidates.length === 0) return false;
    const expected = new Set(expected_ids.map(norm_id).filter(Boolean));
    return candidates.some((id) => expected.has(id));
}

export function parse_extra_args(raw) {
    const text = String(raw ?? '').trim();
    if (!text) return ['--agent'];
    const tokens = [];
    for (const part of text.split(/\s+/)) {
        if (!part || /[\x00-\x1f\x7f]/.test(part)) continue;
        tokens.push(part);
        if (tokens.length >= MAX_EXTRA_ARGS) break;
    }
    return tokens.length > 0 ? tokens : ['--agent'];
}

export function norm_accel(raw) {
    return String(raw ?? '')
        .trim()
        .replace(/<(?:Primary|Ctrl)>/gi, '<Control>')
        .replace(/<Super>/gi, '<Super>')
        .replace(/<Shift>/gi, '<Shift>')
        .replace(/<Alt>/gi, '<Alt>')
        .toLowerCase();
}

export function strip_claimed_accels(live, claimed) {
    const live_arr = Array.isArray(live) ? live : [];
    const claimed_set = new Set((Array.isArray(claimed) ? claimed : []).map(norm_accel).filter(Boolean));
    if (claimed_set.size === 0) return live_arr.slice();
    return live_arr.filter((accel) => !claimed_set.has(norm_accel(accel)));
}

export function restore_claimed_accels(live, original, claimed) {
    const orig_arr = Array.isArray(original) ? original : [];
    const live_arr = Array.isArray(live) ? live : [];
    const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
    if (same(live_arr, orig_arr)) return null;
    const expected_stripped = strip_claimed_accels(orig_arr, claimed);
    if (!same(live_arr, expected_stripped)) return null;
    return orig_arr.slice();
}
