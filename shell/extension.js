// SPDX-License-Identifier: GPL-3.0-or-later
// GNOME Shell extension entrypoint managing the OODA Agent lifecycle.

import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';
import { AgentManager } from './agent/agent_manager.js';

export default class AgentExtension extends Extension {
    constructor(metadata) {
        super(metadata);
        this._manager = null;
    }

    enable() {
        if (this._manager !== null) return;
        this._manager = new AgentManager(this);
    }

    disable() {
        this._manager?.destroy();
        this._manager = null;
    }
}
