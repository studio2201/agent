// SPDX-License-Identifier: GPL-3.0-or-later
// Pure CSS builders and status badge formatting for the top-bar button and popover.

export const STATUS_COLORS = Object.freeze({
    online: '#2ec27e',
    fallback: '#f6d32d',
    busy: '#3584e4',
    offline: '#9a9996',
});

const DEFAULT_BORDER_COLOR = 'rgba(255, 0, 0, 1)';
const SAFE_COLOR_RE = /^(?:#[0-9a-fA-F]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\))$/;
const RGBA_PARTS_RE = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)$/;

function clamp_int(val, min, max, fallback) {
    const num = Number(val);
    const n = Number.isFinite(num) ? Math.round(num) : fallback;
    return Math.max(min, Math.min(max, n));
}

function sanitize_color(raw) {
    const text = String(raw ?? '').trim();
    return SAFE_COLOR_RE.test(text) ? text : DEFAULT_BORDER_COLOR;
}

function tint_color(color, alpha = 0.26) {
    const match = RGBA_PARTS_RE.exec(color);
    if (match) {
        return `rgba(${match[1]}, ${match[2]}, ${match[3]}, ${alpha})`;
    }
    return color;
}

export function build_status_dot_css(state) {
    const color = STATUS_COLORS[state] ?? STATUS_COLORS.offline;
    return `background-color: ${color};`;
}

export function build_popover_css({
    width = 460,
    show_border = true,
    border_color = DEFAULT_BORDER_COLOR,
    border_width = 2,
    border_radius = 12,
} = {}) {
    const w = clamp_int(width, 360, 720, 460);
    const bw = clamp_int(border_width, 1, 8, 2);
    const br = clamp_int(border_radius, 0, 24, 12);
    const color = sanitize_color(border_color);
    const border_css = show_border
        ? `border: ${bw}px solid ${color};`
        : 'border: 0px solid transparent;';
    return `width: ${w}px; border-radius: ${br}px; ${border_css}`;
}

export function build_active_seg_css(border_color) {
    const color = sanitize_color(border_color);
    const bg = tint_color(color, 0.26);
    return `border: 1px solid ${color}; background-color: ${bg};`;
}

export function format_status_badge(status) {
    if (!status || typeof status !== 'object') return 'Offline';
    const state = String(status.state ?? (status.ok ? 'online' : 'offline')).toLowerCase();
    if (state === 'busy') return 'Busy…';
    if (state === 'online') {
        const level = String(status.level || 'observe');
        const provider = String(status.provider || '').trim();
        return provider ? `Online · ${level} · ${provider}` : `Online · ${level}`;
    }
    if (state === 'fallback') {
        const model = String(status.model || '').trim();
        return model ? `Fallback · ${model}` : 'Fallback · HTTP';
    }
    return 'Offline';
}
