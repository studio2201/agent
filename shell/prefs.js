// SPDX-License-Identifier: GPL-3.0-or-later
// Two-tab GTK4 / Libadwaita preferences window for OODA Agent floating launcher settings.

import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import { ExtensionSettings } from '../core/ui/settings/gsettings.js';
import { build_about_page } from './ui/settings/about_page.js';
import { build_agent_page } from './ui/settings/agent_page.js';

export default class AgentPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = new ExtensionSettings(this.getSettings());
        const signals = [];
        window.set_default_size(700, 560);
        window.add(build_agent_page(settings, signals));
        window.add(build_about_page(this.metadata?.['version-name']));

        const cleanup = () => {
            for (const [obj, sig] of signals) obj.disconnect(sig);
            signals.length = 0;
            settings.destroy();
        };
        window.connect('close-request', () => {
            cleanup();
            return false;
        });
        window.connect('destroy', cleanup);
    }
}
