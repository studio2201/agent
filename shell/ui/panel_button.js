// SPDX-License-Identifier: GPL-3.0-or-later
// Icon-only top-right status area button toggling the floating OODA Agent window.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import St from 'gi://St';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

export const AgentPanelButton = GObject.registerClass(
class AgentPanelButton extends PanelMenu.Button {
    _init(callbacks = {}, ext_path = '') {
        super._init(0.0, 'OODA Agent', false);
        this._disable_click_gesture();
        this._callbacks = callbacks ?? {};
        this._destroyed = false;
        this._button_press_id = 0;
        this._touch_id = 0;
        this._key_release_id = 0;
        this._toggle_item = null;

        this.accessible_name = 'OODA Agent';
        const box = new St.BoxLayout({ style_class: 'panel-status-menu-box' });
        this.icon = this._build_icon(ext_path);
        box.add_child(this.icon);
        this.add_child(box);

        this._build_menu();
        this._button_press_id = this.connect('button-press-event', (_actor, event) => this._on_button_press(event));
        this._touch_id = this.connect('touch-event', (_actor, event) => this._on_touch_event(event));
        this._key_release_id = this.connect('key-release-event', (_actor, event) => this._on_key_release(event));
    }

    _disable_click_gesture() {
        this._clickGesture?.set_enabled(false);
        if (this._clickGesture?.get_actor?.() === this) this.remove_action(this._clickGesture);
    }

    setMenu(menu) {
        super.setMenu(menu);
        this._disable_click_gesture();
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

    _build_menu() {
        this._toggle_item = this._add_menu_item('Open OODA Agent', () => {
            this._callbacks?.on_toggle_agent?.();
        });
        this._add_menu_item('New Agent Window', () => {
            this._callbacks?.on_new_window?.();
        });
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this._add_menu_item('Agent Settings…', () => this._callbacks?.on_open_prefs?.());
    }

    _add_menu_item(label, action) {
        const item = new PopupMenu.PopupMenuItem(label);
        item.connect('activate', () => {
            this.menu?.close(true);
            action();
        });
        this.menu.addMenuItem(item);
        return item;
    }

    _run_action(action) {
        if (action === 'open-menu') {
            this.menu?.toggle();
            return Clutter.EVENT_STOP;
        }
        this.menu?.close(true);
        if (action === 'toggle-agent') {
            this._callbacks?.on_toggle_agent?.();
        } else if (action === 'new-window') {
            this._callbacks?.on_new_window?.();
        } else if (action === 'open-settings') {
            this._callbacks?.on_open_prefs?.();
        }
        return Clutter.EVENT_STOP;
    }

    _dispatch_slot(slot) {
        const fallback = slot === 'left' ? 'toggle-agent' : (slot === 'right' ? 'open-menu' : 'new-window');
        const action = this._callbacks?.get_click_action?.(slot) || fallback;
        return this._run_action(action);
    }

    _on_button_press(event) {
        if (this._destroyed) return Clutter.EVENT_PROPAGATE;
        const btn = event.get_button();
        if (btn === Clutter.BUTTON_PRIMARY) return this._dispatch_slot('left');
        if (btn === Clutter.BUTTON_MIDDLE) return this._dispatch_slot('middle');
        if (btn === Clutter.BUTTON_SECONDARY) return this._dispatch_slot('right');
        return Clutter.EVENT_PROPAGATE;
    }

    _on_touch_event(event) {
        if (this._destroyed || event.type() !== Clutter.EventType.TOUCH_BEGIN) return Clutter.EVENT_PROPAGATE;
        return this._dispatch_slot('left');
    }

    _on_key_release(event) {
        if (this._destroyed) return Clutter.EVENT_PROPAGATE;
        const sym = event.get_key_symbol();
        if (sym === Clutter.KEY_Return || sym === Clutter.KEY_KP_Enter || sym === Clutter.KEY_space) {
            return this._run_action('toggle-agent');
        }
        return Clutter.EVENT_PROPAGATE;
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
        if (this._button_press_id) {
            this.disconnect(this._button_press_id);
            this._button_press_id = 0;
        }
        if (this._touch_id) {
            this.disconnect(this._touch_id);
            this._touch_id = 0;
        }
        if (this._key_release_id) {
            this.disconnect(this._key_release_id);
            this._key_release_id = 0;
        }
        this._toggle_item = null;
        this._callbacks = null;
        super._onDestroy();
    }
});
