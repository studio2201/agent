// SPDX-License-Identifier: GPL-3.0-or-later
// Three-tab GTK4 / Libadwaita preferences window for OODA Agent settings.

import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import { ExtensionSettings } from '../core/ui/settings/gsettings.js';
import { build_about_page } from './ui/settings/about_page.js';
import { build_agent_page } from './ui/settings/agent_page.js';
import { build_appearance_page } from './ui/settings/appearance_page.js';

export default class AgentPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = new ExtensionSettings(this.getSettings());
        const signals = [];
        const cleanups = [];
        window.set_default_size(760, 640);
        window.add(build_agent_page(settings, signals));
        window.add(build_appearance_page(settings, signals, cleanups));
        window.add(build_about_page(this.metadata?.['version-name']));

        const cleanup = () => {
            for (const [obj, sig] of signals) obj.disconnect(sig);
            signals.length = 0;
            while (cleanups.length > 0) {
                const fn = cleanups.pop();
                fn();
            }
            settings.destroy();
        };
        window.connect('close-request', () => {
            cleanup();
            return false;
        });
        window.connect('destroy', cleanup);
    }
}
