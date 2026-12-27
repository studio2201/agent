// SPDX-License-Identifier: GPL-3.0-or-later
// Top-bar OODA Agent panel button with status dot and right-click quick menu.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import { build_status_dot_css } from '../../core/agent/panel_style.js';

export const AgentPanelButton = GObject.registerClass(
class AgentPanelButton extends PanelMenu.Button {
    _init(callbacks = {}, ext_path = '') {
        super._init(0.0, 'OODA Agent', false);
        this._clickGesture?.set_enabled(false);
        this._callbacks = callbacks ?? {};
        this._destroyed = false;
        this._gateway_running = false;
        this._evt_id = 0;
        this._quick_menu = null;
        this._quick_mgr = null;
        this._gateway_item = null;

        this.accessible_name = 'OODA Agent';
        const box = new St.BoxLayout({ style_class: 'panel-status-menu-box agent-panel-box' });
        this._icon = this._build_icon(ext_path);
        this._label = new St.Label({
            text: 'OODA',
            style_class: 'agent-panel-label',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._dot = new St.Widget({
            style_class: 'agent-status-dot',
            y_align: Clutter.ActorAlign.CENTER,
            style: build_status_dot_css('offline'),
        });
        box.add_child(this._icon);
        box.add_child(this._label);
        box.add_child(this._dot);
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

        this._gateway_item = this._add_quick_item('Activate Agent Gateway', () => {
            this._callbacks?.on_gateway_toggle?.();
        });
        this._add_quick_item('Open ooda-ocode TUI', () => this._callbacks?.on_open_tui?.());
        this._add_quick_item('Open ooda-ocode Swarm', () => this._callbacks?.on_open_swarm?.());
        this._add_quick_item('Open Agent Folder', () => this._callbacks?.on_open_dir?.());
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

    _on_event(event) {
        if (this._destroyed) return Clutter.EVENT_PROPAGATE;
        const etype = event.type();
        if (etype === Clutter.EventType.BUTTON_PRESS || etype === Clutter.EventType.TOUCH_BEGIN) {
            const btn = etype === Clutter.EventType.BUTTON_PRESS ? event.get_button() : Clutter.BUTTON_PRIMARY;
            if (btn === Clutter.BUTTON_PRIMARY) {
                this._toggle_primary();
                return Clutter.EVENT_STOP;
            }
            if (btn === Clutter.BUTTON_SECONDARY) {
                this._toggle_quick_menu();
                return Clutter.EVENT_STOP;
            }
        } else if (etype === Clutter.EventType.KEY_RELEASE) {
            const sym = event.get_key_symbol();
            if (sym === Clutter.KEY_Return || sym === Clutter.KEY_KP_Enter || sym === Clutter.KEY_space) {
                this._toggle_primary();
                return Clutter.EVENT_STOP;
            }
        }
        return Clutter.EVENT_PROPAGATE;
    }

    close_quick_menu() {
        if (this._quick_menu?.isOpen) this._quick_menu.close({ animate: false });
    }

    _toggle_primary() {
        this.close_quick_menu();
        if (this._callbacks?.on_toggle_popover) this._callbacks.on_toggle_popover();
        else this.menu?.toggle();
    }

    _toggle_quick_menu() {
        if (!this._quick_menu) return;
        if (this.menu?.isOpen) this.menu.close({ animate: false });
        if (this._quick_menu.isOpen) {
            this._quick_menu.close({ animate: true });
            return;
        }
        this._quick_menu._boxPointer.setPosition(this, 0.5);
        this._quick_menu.open({ animate: true });
    }

    set_label_visible(show) {
        if (this._destroyed || !this._label) return;
        this._label.visible = Boolean(show);
    }

    set_status(state, tooltip_text) {
        if (this._destroyed) return;
        if (this._dot) this._dot.style = build_status_dot_css(state);
        this.accessible_name = tooltip_text || 'OODA Agent';
    }

    set_gateway_running(running) {
        if (this._destroyed) return;
        this._gateway_running = Boolean(running);
        if (this._gateway_item) {
            this._gateway_item.label.text = this._gateway_running
                ? 'Pause Agent Gateway'
                : 'Activate Agent Gateway';
        }
    }

    get_popover_menu() {
        return this.menu;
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
        this._gateway_item = null;
        this._icon = null;
        this._label = null;
        this._dot = null;
        this._callbacks = null;
        super._onDestroy();
    }
});
