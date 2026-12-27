// SPDX-License-Identifier: GPL-3.0-or-later
// Icon-only top-right status area button toggling the floating OODA Agent window.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

export const AgentPanelButton = GObject.registerClass(
class AgentPanelButton extends PanelMenu.Button {
    _init(callbacks = {}, ext_path = '') {
        super._init(0.0, 'OODA Agent', false);
        this._clickGesture?.set_enabled(false);
        if (this._clickGesture?.get_actor?.() === this) this.remove_action(this._clickGesture);
        this._callbacks = callbacks ?? {};
        this._destroyed = false;
        this._evt_id = 0;
        this._quick_menu = null;
        this._quick_mgr = null;
        this._toggle_item = null;

        this.accessible_name = 'OODA Agent';
        const box = new St.BoxLayout({ style_class: 'panel-status-menu-box' });
        box.add_child(this._build_icon(ext_path));
        this.add_child(box);

        this._build_quick_menu();
        this._evt_id = this.connect('event', (_actor, event) => this._on_event(event));
    }

    _build_icon(ext_path) {
        const props = {
            style_class: 'system-status-icon',
            fallback_icon_name: 'utilities-terminal-symbolic',
        };
        if (ext_path) {
            const file = Gio.File.new_for_path(`${ext_path}/icons/agent-ooda-symbolic.svg`);
            if (file.query_exists(null)) {
                props.gicon = new Gio.FileIcon({ file });
                return new St.Icon(props);
            }
        }
        props.icon_name = 'utilities-terminal-symbolic';
        return new St.Icon(props);
    }

    _build_quick_menu() {
        this._quick_mgr = new PopupMenu.PopupMenuManager(this);
        this._quick_menu = new PopupMenu.PopupMenu(this, 0.5, St.Side.TOP);
        if (this._quick_menu._keyController) this.remove_action(this._quick_menu._keyController);
        Main.uiGroup.add_child(this._quick_menu.actor);
        this._quick_menu.actor.hide();
        this._quick_mgr.addMenu(this._quick_menu);

        this._toggle_item = this._add_quick_item('Open OODA Agent', () => {
            this._callbacks?.on_toggle_agent?.();
        });
        this._add_quick_item('New Agent Window', () => {
            this._callbacks?.on_new_window?.();
        });
        this._quick_menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this._add_quick_item('Agent Settings…', () => this._callbacks?.on_open_prefs?.());
    }

    _add_quick_item(label, action) {
        const item = new PopupMenu.PopupMenuItem(label);
        item.connect('activate', () => {
            this._quick_menu?.close({ animate: true });
            action();
        });
        this._quick_menu.addMenuItem(item);
        return item;
    }

    _run_action(action) {
        if (action === 'toggle-agent') {
            this._close_quick_menu();
            this._callbacks?.on_toggle_agent?.();
        } else if (action === 'new-window') {
            this._close_quick_menu();
            this._callbacks?.on_new_window?.();
        } else if (action === 'open-menu') {
            this._toggle_quick_menu();
        } else if (action === 'open-settings') {
            this._close_quick_menu();
            this._callbacks?.on_open_prefs?.();
        }
        return Clutter.EVENT_STOP;
    }

    _on_event(event) {
        if (this._destroyed) return Clutter.EVENT_PROPAGATE;
        const etype = event.type();
        if (etype === Clutter.EventType.BUTTON_PRESS || etype === Clutter.EventType.TOUCH_BEGIN) {
            const btn = etype === Clutter.EventType.BUTTON_PRESS ? event.get_button() : Clutter.BUTTON_PRIMARY;
            const slot = btn === Clutter.BUTTON_PRIMARY ? 'left'
                : (btn === Clutter.BUTTON_SECONDARY ? 'right'
                    : (btn === Clutter.BUTTON_MIDDLE ? 'middle' : ''));
            if (!slot) return Clutter.EVENT_PROPAGATE;
            const fallback = slot === 'left' ? 'toggle-agent' : (slot === 'right' ? 'open-menu' : 'new-window');
            const action = this._callbacks?.get_click_action?.(slot) || fallback;
            return this._run_action(action);
        } else if (etype === Clutter.EventType.KEY_RELEASE) {
            const sym = event.get_key_symbol();
            if (sym === Clutter.KEY_Return || sym === Clutter.KEY_KP_Enter || sym === Clutter.KEY_space) {
                return this._run_action('toggle-agent');
            }
        }
        return Clutter.EVENT_PROPAGATE;
    }

    _close_quick_menu() {
        if (this._quick_menu?.isOpen) this._quick_menu.close({ animate: false });
    }

    _toggle_quick_menu() {
        if (!this._quick_menu) return;
        if (this._quick_menu.isOpen) {
            this._quick_menu.close({ animate: true });
            return;
        }
        this._quick_menu._boxPointer.setPosition(this, 0.5);
        this._quick_menu.open({ animate: true });
    }

    set_window_visible(visible) {
        if (this._destroyed || !this._toggle_item) return;
        this._toggle_item.label.text = visible ? 'Hide OODA Agent' : 'Open OODA Agent';
    }

    destroy_button() {
        if (this._destroyed) return;
        this.destroy();
    }

    _onDestroy() {
        if (this._destroyed) return;
        this._destroyed = true;
        if (this._evt_id) {
            this.disconnect(this._evt_id);
            this._evt_id = 0;
        }
        if (this._quick_menu) {
            this._quick_mgr?.removeMenu(this._quick_menu);
            this._quick_menu.destroy();
            this._quick_menu = null;
        }
        this._quick_mgr = null;
        this._toggle_item = null;
        this._callbacks = null;
        super._onDestroy();
    }
});
