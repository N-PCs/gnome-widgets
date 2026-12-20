import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {THEMES, THEME_CATEGORIES} from './themes.js';

function esc(str) {
    return GLib.markup_escape_text(String(str ?? ''), -1);
}

function bindCombo(combo, settings, key, values) {
    const current = settings.get_string(key);
    const idx = Math.max(0, values.indexOf(current));
    combo.set_selected(idx);
    combo.connect('notify::selected', () => {
        const chosen = values[combo.get_selected()];
        if (chosen !== undefined && settings.get_string(key) !== chosen)
            settings.set_string(key, chosen);
    });
    const sigId = settings.connect(`changed::${key}`, () => {
        const updated = values.indexOf(settings.get_string(key));
        if (updated >= 0 && combo.get_selected() !== updated)
            combo.set_selected(updated);
    });
    combo.connect('destroy', () => {
        try {
            settings.disconnect(sigId);
        } catch (_e) {
            // Ignore
        }
    });
}

function addSwitch(group, settings, key, title, subtitle = '') {
    const row = new Adw.SwitchRow({
        title: esc(title),
        subtitle: esc(subtitle),
    });
    settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
    group.add(row);
    return row;
}

export default class GnomeWidgetsPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window.set_default_size(700, 740);

        // ============================================================
        // Page 1: Appearance & Theme Gallery
        // ============================================================
        const appearancePage = new Adw.PreferencesPage({
            title: 'Appearance',
            icon_name: 'applications-graphics-symbolic',
        });

        const galleryGroup = new Adw.PreferencesGroup({
            title: esc(`Theme Gallery & UI Previews (${THEMES.length} Themes)`),
            description: esc('Preview and choose from Nothing OS, macOS, Material You, Catppuccin, Dracula, Nord, Linux DEs, Android launchers, and Retro/Web UIs'),
        });

        const filterBar = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL,
            spacing: 8,
            margin_bottom: 10,
        });
        const themeSearch = new Gtk.SearchEntry({
            placeholder_text: `Search ${THEMES.length} themes (e.g. Catppuccin, WhiteSur, 98.css, Dracula)...`,
            hexpand: true,
        });
        filterBar.append(themeSearch);

        const catScroll = new Gtk.ScrolledWindow({
            hscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
            vscrollbar_policy: Gtk.PolicyType.NEVER,
        });
        const catBox = new Gtk.Box({
            orientation: Gtk.Orientation.HORIZONTAL,
            spacing: 6,
        });
        let activeCat = 'all';
        const catBtns = {};

        const flowBox = new Gtk.FlowBox({
            selection_mode: Gtk.SelectionMode.NONE,
            max_children_per_line: 2,
            min_children_per_line: 2,
            column_spacing: 12,
            row_spacing: 12,
            homogeneous: true,
        });

        const previewsDir = this.dir.get_child('assets').get_child('previews');
        const themeCards = {};

        const applyGalleryFilter = () => {
            const q = themeSearch.get_text().trim().toLowerCase();
            for (const [id, c] of Object.entries(catBtns)) {
                c.set_css_classes(id === activeCat ? ['suggested-action', 'pill'] : ['pill']);
            }
            for (const theme of THEMES) {
                const entry = themeCards[theme.id];
                if (!entry)
                    continue;
                const matchCat = activeCat === 'all' || theme.category === activeCat;
                const matchQuery = !q || theme.name.toLowerCase().includes(q)
                    || theme.badge.toLowerCase().includes(q)
                    || theme.id.toLowerCase().includes(q);
                const flowChild = entry.btn.get_parent();
                if (flowChild)
                    flowChild.set_visible(matchCat && matchQuery);
            }
        };

        for (const cat of THEME_CATEGORIES) {
            const b = new Gtk.Button({
                label: cat.label,
                css_classes: cat.id === 'all' ? ['suggested-action', 'pill'] : ['pill'],
            });
            b.connect('clicked', () => {
                activeCat = cat.id;
                applyGalleryFilter();
            });
            catBox.append(b);
            catBtns[cat.id] = b;
        }
        catScroll.set_child(catBox);
        filterBar.append(catScroll);
        themeSearch.connect('search-changed', applyGalleryFilter);
        galleryGroup.add(filterBar);

        const syncThemeCards = () => {
            const activeId = settings.get_string('flavour');
            for (const [id, entry] of Object.entries(themeCards)) {
                const isActive = id === activeId;
                entry.checkIcon.set_visible(isActive);
                entry.btn.set_css_classes(isActive ? ['suggested-action'] : ['card']);
            }
        };

        for (const theme of THEMES) {
            const btn = new Gtk.Button({
                css_classes: ['card'],
                hexpand: true,
            });
            const cardBox = new Gtk.Box({
                orientation: Gtk.Orientation.VERTICAL,
                spacing: 6,
                margin_top: 8,
                margin_bottom: 8,
                margin_start: 8,
                margin_end: 8,
            });

            const previewFile = previewsDir.get_child(`${theme.id}.svg`);
            const picture = Gtk.Picture.new_for_file(previewFile);
            picture.set_content_fit(Gtk.ContentFit.CONTAIN);
            picture.set_can_shrink(true);
            picture.set_size_request(250, 140);
            cardBox.append(picture);

            const metaRow = new Gtk.Box({
                orientation: Gtk.Orientation.HORIZONTAL,
                spacing: 6,
            });
            const textCol = new Gtk.Box({
                orientation: Gtk.Orientation.VERTICAL,
                hexpand: true,
            });
            const titleLbl = new Gtk.Label({
                label: theme.name,
                xalign: 0,
                css_classes: ['heading'],
            });
            const subLbl = new Gtk.Label({
                label: theme.badge,
                xalign: 0,
                css_classes: ['dim-label', 'caption'],
            });
            textCol.append(titleLbl);
            textCol.append(subLbl);

            const checkIcon = new Gtk.Image({
                icon_name: 'emblem-ok-symbolic',
                valign: Gtk.Align.CENTER,
                visible: false,
            });

            metaRow.append(textCol);
            metaRow.append(checkIcon);
            cardBox.append(metaRow);
            btn.set_child(cardBox);

            btn.connect('clicked', () => {
                settings.set_string('flavour', theme.id);
                if (theme.style)
                    settings.set_string('widget-style', theme.style);
            });

            flowBox.append(btn);
            themeCards[theme.id] = {btn, checkIcon};
        }

        syncThemeCards();
        const flavourGallerySigId = settings.connect('changed::flavour', syncThemeCards);
        window.connect('close-request', () => {
            settings.disconnect(flavourGallerySigId);
            return false;
        });

        galleryGroup.add(flowBox);
        appearancePage.add(galleryGroup);

        const styleGroup = new Adw.PreferencesGroup({
            title: esc('Theme & Shape Details'),
            description: esc('Fine-tune the active theme flavour and widget typography/corner style'),
        });

        const flavourValues = THEMES.map(t => t.id);
        const flavourCombo = new Adw.ComboRow({
            title: esc('Active Theme Flavour'),
            model: Gtk.StringList.new(THEMES.map(t => `${t.name} — ${t.badge}`)),
        });
        bindCombo(flavourCombo, settings, 'flavour', flavourValues);
        styleGroup.add(flavourCombo);

        const shapeValues = ['rounded', 'dot-matrix', 'compact', 'macos-squircle', 'material-expressive'];
        const shapeCombo = new Adw.ComboRow({
            title: esc('Widget Shape & Typography'),
            subtitle: esc('Mix and match corner radii and fonts with any theme'),
            model: Gtk.StringList.new([
                'Standard Rounded',
                'Dot Matrix / Mono (Nothing OS)',
                'Compact Sharp',
                'macOS Squircle & Sans',
                'Material You Expressive',
            ]),
        });
        bindCombo(shapeCombo, settings, 'widget-style', shapeValues);
        styleGroup.add(shapeCombo);

        const opacityRow = new Adw.ActionRow({
            title: 'Card Background Opacity',
            subtitle: 'Adjust transparency of desktop widget cards',
        });
        const opacityAdj = new Gtk.Adjustment({
            lower: 0.25,
            upper: 1.0,
            step_increment: 0.05,
            page_increment: 0.1,
            value: settings.get_double('widget-opacity'),
        });
        const opacitySlider = new Gtk.Scale({
            orientation: Gtk.Orientation.HORIZONTAL,
            adjustment: opacityAdj,
            digits: 2,
            draw_value: true,
            value_pos: Gtk.PositionType.LEFT,
            hexpand: true,
            width_request: 180,
            valign: Gtk.Align.CENTER,
        });
        opacityAdj.connect('value-changed', () => {
            const v = Math.round(opacityAdj.get_value() * 100) / 100;
            if (Math.abs(settings.get_double('widget-opacity') - v) > 0.001)
                settings.set_double('widget-opacity', v);
        });
        opacityRow.add_suffix(opacitySlider);
        styleGroup.add(opacityRow);

        const radiusRow = new Adw.SpinRow({
            title: 'Custom Corner Radius (px)',
            subtitle: 'Set 0 to use the active theme default, or 8–36px',
            adjustment: new Gtk.Adjustment({
                lower: 0,
                upper: 36,
                step_increment: 2,
                value: settings.get_int('widget-corner-radius'),
            }),
        });
        settings.bind('widget-corner-radius', radiusRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        styleGroup.add(radiusRow);

        addSwitch(
            styleGroup,
            settings,
            'custom-accent-enabled',
            'Use Custom Accent Color',
            'Override the theme accent color on clocks, system card, and badges'
        );

        const accentRow = new Adw.ActionRow({
            title: 'Custom Accent Color',
            subtitle: 'Pick any accent color for your widgets',
        });
        if (Gtk.ColorDialog && Gtk.ColorDialogButton) {
            const dialog = new Gtk.ColorDialog({with_alpha: false});
            const colorBtn = new Gtk.ColorDialogButton({dialog, valign: Gtk.Align.CENTER});
            const rgba = new Gdk.RGBA();
            if (rgba.parse(settings.get_string('custom-accent-color') || '#d71921'))
                colorBtn.set_rgba(rgba);
            colorBtn.connect('notify::rgba', () => {
                const c = colorBtn.get_rgba();
                const toHex = n => Math.round(Math.max(0, Math.min(1, n)) * 255).toString(16).padStart(2, '0');
                const hex = `#${toHex(c.red)}${toHex(c.green)}${toHex(c.blue)}`;
                settings.set_string('custom-accent-color', hex);
            });
            accentRow.add_suffix(colorBtn);
        }
        styleGroup.add(accentRow);

        addSwitch(styleGroup, settings, 'show-widget-borders', 'Show Card Borders');
        addSwitch(styleGroup, settings, 'show-widget-shadows', 'Show Card Shadows');

        appearancePage.add(styleGroup);

        const layoutGroup = new Adw.PreferencesGroup({
            title: esc('Desktop Placement, Alignment & Live Sizing'),
            description: esc('Drag widgets on the desktop with smart snap guides, or resize in real time'),
        });

        addSwitch(
            layoutGroup,
            settings,
            'lock-positions',
            'Lock Widget Positions',
            'Prevent accidental dragging or resizing on the desktop'
        );

        addSwitch(
            layoutGroup,
            settings,
            'snap-to-align',
            'Snap & Alignment Guides',
            'Show guide lines and snap edges, centers, and spacing while dragging'
        );

        const gapRow = new Adw.SpinRow({
            title: 'Preferred Spacing Gap (px)',
            subtitle: 'Consistent gap used by snap guides and layout presets',
            adjustment: new Gtk.Adjustment({
                lower: 4,
                upper: 48,
                step_increment: 2,
                value: settings.get_int('snap-gap'),
            }),
        });
        settings.bind('snap-gap', gapRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        layoutGroup.add(gapRow);

        const presetValues = ['default', 'left-stack', 'right-stack', 'centered'];
        const presetCombo = new Adw.ComboRow({
            title: esc('Proportion & Layout Preset'),
            subtitle: esc('Arrange all widgets into a balanced proportional layout'),
            model: Gtk.StringList.new([
                'Default Split (Left & Right)',
                'Left Stack',
                'Right Stack',
                'Centered Grid',
            ]),
        });
        bindCombo(presetCombo, settings, 'layout-preset', presetValues);
        const applyPresetBtn = new Gtk.Button({
            label: 'Apply',
            valign: Gtk.Align.CENTER,
            css_classes: ['suggested-action'],
        });
        applyPresetBtn.connect('clicked', () => {
            settings.set_int('apply-preset-nonce', settings.get_int('apply-preset-nonce') + 1);
        });
        presetCombo.add_suffix(applyPresetBtn);
        layoutGroup.add(presetCombo);

        const scaleRow = new Adw.ActionRow({
            title: 'Global Widget Scale',
            subtitle: 'Resize all widgets in real time (or drag any corner grip on desktop)',
        });
        const scaleAdj = new Gtk.Adjustment({
            lower: 0.65,
            upper: 1.60,
            step_increment: 0.05,
            page_increment: 0.1,
            value: settings.get_double('global-scale'),
        });
        const scaleSlider = new Gtk.Scale({
            orientation: Gtk.Orientation.HORIZONTAL,
            adjustment: scaleAdj,
            digits: 2,
            draw_value: true,
            value_pos: Gtk.PositionType.LEFT,
            hexpand: true,
            width_request: 180,
            valign: Gtk.Align.CENTER,
        });
        scaleAdj.connect('value-changed', () => {
            const v = Math.round(scaleAdj.get_value() * 100) / 100;
            if (Math.abs(settings.get_double('global-scale') - v) > 0.001)
                settings.set_double('global-scale', v);
        });
        const scaleSigId = settings.connect('changed::global-scale', () => {
            const v = settings.get_double('global-scale');
            if (Math.abs(scaleAdj.get_value() - v) > 0.001)
                scaleAdj.set_value(v);
        });
        window.connect('close-request', () => {
            settings.disconnect(scaleSigId);
            return false;
        });
        scaleRow.add_suffix(scaleSlider);
        layoutGroup.add(scaleRow);

        const resetSizesRow = new Adw.ActionRow({
            title: 'Reset Widget Sizes',
            subtitle: 'Restore global scale and all per-widget corner resizes to 1.0x',
        });
        const resetSizesBtn = new Gtk.Button({
            label: 'Reset Sizes',
            valign: Gtk.Align.CENTER,
        });
        resetSizesBtn.connect('clicked', () => {
            settings.set_int('reset-sizes-nonce', settings.get_int('reset-sizes-nonce') + 1);
        });
        resetSizesRow.add_suffix(resetSizesBtn);
        layoutGroup.add(resetSizesRow);

        const resetRow = new Adw.ActionRow({
            title: 'Reset Widget Positions',
            subtitle: 'Restore all widgets to their default grid layout',
        });
        const resetBtn = new Gtk.Button({
            label: 'Reset',
            valign: Gtk.Align.CENTER,
            css_classes: ['destructive-action'],
        });
        resetBtn.connect('clicked', () => {
            settings.set_int('reset-positions-nonce', settings.get_int('reset-positions-nonce') + 1);
        });
        resetRow.add_suffix(resetBtn);
        layoutGroup.add(resetRow);

        appearancePage.add(layoutGroup);

        const visibilityGroup = new Adw.PreferencesGroup({
            title: 'Enabled Widgets',
            description: 'Turn desktop widgets on or off individually or all at once',
        });
        addSwitch(
            visibilityGroup,
            settings,
            'widgets-enabled',
            'Show Desktop Widgets',
            'Master switch for all desktop widgets'
        );
        addSwitch(visibilityGroup, settings, 'show-analog', 'Analog Clock');
        addSwitch(visibilityGroup, settings, 'show-digital', 'Digital Clock');
        addSwitch(visibilityGroup, settings, 'show-date', 'Date Card');
        addSwitch(visibilityGroup, settings, 'show-system', 'System Monitor');
        addSwitch(visibilityGroup, settings, 'show-weather', 'Weather');
        addSwitch(visibilityGroup, settings, 'show-media', 'Media Player');
        addSwitch(visibilityGroup, settings, 'show-todo', 'Daily Tasks');
        appearancePage.add(visibilityGroup);

        window.add(appearancePage);

        // ============================================================
        // Page 2: Weather & Media
        // ============================================================
        const weatherMediaPage = new Adw.PreferencesPage({
            title: 'Weather & Media',
            icon_name: 'weather-few-clouds-symbolic',
        });

        const weatherGroup = new Adw.PreferencesGroup({
            title: 'Weather Widget',
            description: 'Set a custom city or leave blank to auto-detect from IP',
        });

        addSwitch(weatherGroup, settings, 'show-weather', 'Show Weather Widget');

        const locRow = new Adw.EntryRow({
            title: 'Location (City, e.g. Tokyo, London, New Delhi)',
            show_apply_button: true,
        });
        locRow.set_text(settings.get_string('weather-location'));
        locRow.connect('apply', () => {
            settings.set_string('weather-location', locRow.get_text().trim());
        });
        weatherGroup.add(locRow);

        const unitValues = ['C', 'F'];
        const unitCombo = new Adw.ComboRow({
            title: 'Temperature Unit',
            model: Gtk.StringList.new(['Celsius (°C)', 'Fahrenheit (°F)']),
        });
        bindCombo(unitCombo, settings, 'weather-unit', unitValues);
        weatherGroup.add(unitCombo);

        addSwitch(weatherGroup, settings, 'weather-show-forecast', 'Show 3-Day Mini Forecast');
        addSwitch(weatherGroup, settings, 'weather-show-details', 'Show Feels Like, Humidity & Wind');

        const weatherIntRow = new Adw.SpinRow({
            title: 'Weather Refresh Interval (minutes)',
            adjustment: new Gtk.Adjustment({
                lower: 10,
                upper: 180,
                step_increment: 5,
                value: settings.get_int('weather-interval'),
            }),
        });
        settings.bind('weather-interval', weatherIntRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        weatherGroup.add(weatherIntRow);

        const refreshRow = new Adw.ActionRow({
            title: 'Refresh Weather Now',
            subtitle: 'Immediately fetch latest weather for the configured location',
        });
        const refreshBtn = new Gtk.Button({
            label: 'Refresh',
            valign: Gtk.Align.CENTER,
            css_classes: ['suggested-action'],
        });
        refreshBtn.connect('clicked', () => {
            settings.set_string('weather-location', locRow.get_text().trim());
            settings.set_int('weather-refresh-nonce', settings.get_int('weather-refresh-nonce') + 1);
        });
        refreshRow.add_suffix(refreshBtn);
        weatherGroup.add(refreshRow);

        weatherMediaPage.add(weatherGroup);

        const mediaGroup = new Adw.PreferencesGroup({
            title: esc('Media Player (MPRIS Sync & Lyrics)'),
            description: esc('Syncs with Spotify, YouTube, Chrome, Firefox, VLC, and mpv'),
        });
        addSwitch(mediaGroup, settings, 'show-media', 'Show Media Player Widget');

        const mediaVisValues = ['playing', 'active', 'always'];
        const mediaVisCombo = new Adw.ComboRow({
            title: 'Desktop Media Widget Visibility',
            subtitle: 'Control when the desktop media card is shown',
            model: Gtk.StringList.new([
                'Only When Playing',
                'When Player Open (Playing or Paused)',
                'Always Visible',
            ]),
        });
        bindCombo(mediaVisCombo, settings, 'media-visibility-mode', mediaVisValues);
        mediaGroup.add(mediaVisCombo);

        const topMediaVisCombo = new Adw.ComboRow({
            title: 'Top Bar Media Pill Visibility',
            subtitle: 'Keep pill visible while any media app is open, and hide when closed',
            model: Gtk.StringList.new([
                'Only When Playing',
                'While Media App Is Open (Playing, Paused or Stopped)',
                'Always Visible',
            ]),
        });
        bindCombo(topMediaVisCombo, settings, 'topbar-media-visibility-mode', mediaVisValues);
        mediaGroup.add(topMediaVisCombo);

        addSwitch(mediaGroup, settings, 'media-show-art', 'Show Album Art / Song Icon');
        addSwitch(mediaGroup, settings, 'media-show-platform', 'Show Platform Badge & App Icon');
        addSwitch(mediaGroup, settings, 'media-platform-accent', 'Sync Accent Color to Platform (e.g. Spotify Green)');
        addSwitch(mediaGroup, settings, 'media-show-progress', 'Show Progress Bar & Seek');
        addSwitch(mediaGroup, settings, 'media-enable-lyrics', 'Enable Synced Lyrics When Tapped');
        weatherMediaPage.add(mediaGroup);

        window.add(weatherMediaPage);

        // ============================================================
        // Page 3: Clocks, Date & System
        // ============================================================
        const widgetsPage = new Adw.PreferencesPage({
            title: 'Clocks & System',
            icon_name: 'preferences-system-time-symbolic',
        });

        const analogGroup = new Adw.PreferencesGroup({title: 'Analog Clock'});
        addSwitch(analogGroup, settings, 'show-analog', 'Show Analog Clock');
        addSwitch(analogGroup, settings, 'analog-show-seconds', 'Show Second Hand');

        const analogSizeValues = ['small', 'medium', 'large'];
        const analogSizeCombo = new Adw.ComboRow({
            title: 'Clock Size',
            model: Gtk.StringList.new(['Small (156px)', 'Medium (186px)', 'Large (220px)']),
        });
        bindCombo(analogSizeCombo, settings, 'analog-size', analogSizeValues);
        analogGroup.add(analogSizeCombo);

        const dialValues = ['ticks', 'dots', 'numbers', 'minimal'];
        const dialCombo = new Adw.ComboRow({
            title: 'Dial Style',
            model: Gtk.StringList.new(['Classic Ticks', 'Dot Matrix Ring', 'Numbers (1–12)', 'Minimal Clean']),
        });
        bindCombo(dialCombo, settings, 'analog-dial-style', dialValues);
        analogGroup.add(dialCombo);
        widgetsPage.add(analogGroup);

        const digitalGroup = new Adw.PreferencesGroup({title: 'Digital Clock'});
        addSwitch(digitalGroup, settings, 'show-digital', 'Show Digital Clock');
        addSwitch(digitalGroup, settings, 'digital-24h', 'Use 24-Hour Format');
        addSwitch(digitalGroup, settings, 'digital-show-seconds', 'Show Seconds');
        addSwitch(digitalGroup, settings, 'digital-show-date', 'Show Date Subtitle');
        widgetsPage.add(digitalGroup);

        const dateGroup = new Adw.PreferencesGroup({title: 'Date Card'});
        addSwitch(dateGroup, settings, 'show-date', 'Show Date Card');
        addSwitch(dateGroup, settings, 'date-show-month', 'Show Month Label');
        widgetsPage.add(dateGroup);

        const sysGroup = new Adw.PreferencesGroup({title: 'System Monitor'});
        addSwitch(sysGroup, settings, 'show-system', 'Show System Monitor Card');
        addSwitch(sysGroup, settings, 'system-show-bat', 'Show Battery');
        addSwitch(sysGroup, settings, 'system-show-cpu', 'Show CPU Usage');
        addSwitch(sysGroup, settings, 'system-show-ram', 'Show RAM Usage');
        addSwitch(sysGroup, settings, 'system-show-disk', 'Show Root Disk Usage');
        addSwitch(sysGroup, settings, 'system-show-bars', 'Show Usage Progress Bars');

        const intervalRow = new Adw.SpinRow({
            title: 'Update Interval (seconds)',
            adjustment: new Gtk.Adjustment({
                lower: 1,
                upper: 10,
                step_increment: 1,
                value: settings.get_int('system-interval'),
            }),
        });
        settings.bind('system-interval', intervalRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        sysGroup.add(intervalRow);
        widgetsPage.add(sysGroup);

        window.add(widgetsPage);

        // ============================================================
        // Page 4: Daily Tasks / Todo
        // ============================================================
        const todoPage = new Adw.PreferencesPage({
            title: 'Daily Tasks',
            icon_name: 'emblem-ok-symbolic',
        });

        const todoSettingsGroup = new Adw.PreferencesGroup({
            title: 'Todo Widget Options',
            description: 'Add and manage your daily tasks directly on your desktop or here',
        });
        addSwitch(todoSettingsGroup, settings, 'show-todo', 'Show Todo Widget');
        addSwitch(todoSettingsGroup, settings, 'todo-hide-completed', 'Hide Completed Tasks');

        const addTaskRow = new Adw.EntryRow({
            title: 'Add New Task',
            show_apply_button: true,
        });
        const loadItems = () => {
            try {
                const parsed = JSON.parse(settings.get_string('todo-items'));
                return Array.isArray(parsed) ? parsed : [];
            } catch (_e) {
                return [];
            }
        };
        const saveItems = items => settings.set_string('todo-items', JSON.stringify(items));

        addTaskRow.connect('apply', () => {
            const txt = addTaskRow.get_text().trim();
            if (!txt)
                return;
            const items = loadItems();
            items.push({text: txt, done: false});
            addTaskRow.set_text('');
            saveItems(items);
        });
        todoSettingsGroup.add(addTaskRow);

        const clearDoneRow = new Adw.ActionRow({
            title: 'Clear Completed Tasks',
            subtitle: 'Remove all checked tasks from the list',
        });
        const clearDoneBtn = new Gtk.Button({
            label: 'Clear Done',
            valign: Gtk.Align.CENTER,
        });
        clearDoneBtn.connect('clicked', () => {
            saveItems(loadItems().filter(i => i && !i.done));
        });
        clearDoneRow.add_suffix(clearDoneBtn);
        todoSettingsGroup.add(clearDoneRow);
        todoPage.add(todoSettingsGroup);

        const todoListGroup = new Adw.PreferencesGroup({title: "Today's Tasks"});
        let renderedRows = [];
        const rebuildTodoRows = () => {
            for (const r of renderedRows)
                todoListGroup.remove(r);
            renderedRows = [];

            const items = loadItems();
            if (items.length === 0) {
                const emptyRow = new Adw.ActionRow({
                    title: 'No tasks yet',
                    subtitle: 'Type a task above and press Apply',
                });
                todoListGroup.add(emptyRow);
                renderedRows.push(emptyRow);
                return;
            }

            items.forEach((item, idx) => {
                const row = new Adw.ActionRow({title: esc(item.text || '')});
                const check = new Gtk.CheckButton({
                    active: Boolean(item.done),
                    valign: Gtk.Align.CENTER,
                });
                check.connect('toggled', () => {
                    const current = loadItems();
                    if (current[idx]) {
                        current[idx].done = check.get_active();
                        saveItems(current);
                    }
                });
                const delBtn = new Gtk.Button({
                    icon_name: 'user-trash-symbolic',
                    valign: Gtk.Align.CENTER,
                    css_classes: ['flat'],
                });
                delBtn.connect('clicked', () => {
                    const current = loadItems();
                    current.splice(idx, 1);
                    saveItems(current);
                });
                row.add_prefix(check);
                row.add_suffix(delBtn);
                todoListGroup.add(row);
                renderedRows.push(row);
            });
        };

        rebuildTodoRows();
        const todoSigId = settings.connect('changed::todo-items', rebuildTodoRows);
        window.connect('close-request', () => {
            settings.disconnect(todoSigId);
            return false;
        });

        todoPage.add(todoListGroup);
        window.add(todoPage);

        // ============================================================
        // Page 5: Top Bar Suite
        // ============================================================
        const topBarPage = new Adw.PreferencesPage({
            title: 'Top Bar Suite',
            icon_name: 'view-app-grid-symbolic',
        });

        const topBarModulesGroup = new Adw.PreferencesGroup({
            title: 'Top Bar Utilities',
            description: 'All-in-one top bar modules managed by GNOME Widgets',
        });
        addSwitch(
            topBarModulesGroup,
            settings,
            'topbar-show-hub',
            'GNOME Widgets Hub (Control Center)',
            'Quick menu to switch themes, presets, scale, and toggle modules'
        );
        addSwitch(
            topBarModulesGroup,
            settings,
            'topbar-show-clipboard',
            'Clipboard Manager',
            'Searchable clipboard history with pin and quick copy'
        );
        addSwitch(
            topBarModulesGroup,
            settings,
            'topbar-show-shell',
            'Quick Shell Access',
            'Run bash commands and preset actions directly from the top bar'
        );
        addSwitch(
            topBarModulesGroup,
            settings,
            'topbar-show-emoji',
            'Emoji & Symbol Picker',
            'Searchable emoji and symbol grid with recent history'
        );
        addSwitch(
            topBarModulesGroup,
            settings,
            'topbar-show-sys',
            'System Monitor Pill',
            'Compact live CPU & RAM indicator with uptime & battery popup'
        );
        addSwitch(
            topBarModulesGroup,
            settings,
            'topbar-show-media',
            'Media Player Pill',
            'Compact MPRIS track title and inline playback controls'
        );
        addSwitch(
            topBarModulesGroup,
            settings,
            'topbar-show-weather',
            'Weather Pill (Next to Center Clock)',
            'Show live temperature and condition next to the date and time, with forecast popup'
        );

        const posValues = ['left', 'center', 'right'];
        const posCombo = new Adw.ComboRow({
            title: 'Top Bar Placement',
            subtitle: 'Choose where the GNOME Widgets Suite icons appear on the panel',
            model: Gtk.StringList.new(['Left', 'Center', 'Right']),
        });
        bindCombo(posCombo, settings, 'topbar-position', posValues);
        topBarModulesGroup.add(posCombo);
        addSwitch(
            topBarModulesGroup,
            settings,
            'topbar-compact-mode',
            'Compact Top Bar Pills',
            'Show icon-only / ultra-compact labels in the top bar'
        );

        const editTopLayoutRow = new Adw.ActionRow({
            title: esc('Rearrange Top Bar Live'),
            subtitle: esc('Enter safe Edit Mode to drag icons across Left, Center, or Right boxes, then click Done'),
        });
        const editTopLayoutBtn = new Gtk.Button({
            label: 'Edit Layout',
            valign: Gtk.Align.CENTER,
            css_classes: ['suggested-action'],
        });
        editTopLayoutBtn.connect('clicked', () => {
            settings.set_int('topbar-edit-mode-nonce', settings.get_int('topbar-edit-mode-nonce') + 1);
        });
        editTopLayoutRow.add_suffix(editTopLayoutBtn);
        topBarModulesGroup.add(editTopLayoutRow);

        const resetTopLayoutRow = new Adw.ActionRow({
            title: esc('Reset Top Bar Order & Placements'),
            subtitle: esc('Restore default module order and panel placement'),
        });
        const resetTopLayoutBtn = new Gtk.Button({
            label: 'Reset',
            valign: Gtk.Align.CENTER,
            css_classes: ['destructive-action'],
        });
        resetTopLayoutBtn.connect('clicked', () => {
            settings.set_string('topbar-order', JSON.stringify(['hub', 'shell', 'clipboard', 'emoji', 'sys', 'media', 'weather']));
            settings.set_string('topbar-custom-placements', '{}');
        });
        resetTopLayoutRow.add_suffix(resetTopLayoutBtn);
        topBarModulesGroup.add(resetTopLayoutRow);
        topBarPage.add(topBarModulesGroup);

        const topBarOrderGroup = new Adw.PreferencesGroup({
            title: esc('Top Bar Module Order & Placement'),
            description: esc('Reorder icons left-to-right or place any module in Left, Center, or Right panel box'),
        });
        const MODULE_LABELS = {
            hub: 'GNOME Widgets Hub',
            shell: 'Quick Shell',
            clipboard: 'Clipboard Manager',
            emoji: 'Emoji & Symbols',
            sys: 'System Monitor Pill',
            media: 'Media Player Pill',
            weather: 'Weather Pill',
        };
        const DEFAULT_ORDER = ['hub', 'shell', 'clipboard', 'emoji', 'sys', 'media', 'weather'];
        const loadOrder = () => {
            try {
                const parsed = JSON.parse(settings.get_string('topbar-order'));
                if (Array.isArray(parsed)) {
                    const valid = parsed.filter(id => DEFAULT_ORDER.includes(id));
                    for (const id of DEFAULT_ORDER) {
                        if (!valid.includes(id))
                            valid.push(id);
                    }
                    return valid;
                }
            } catch (_e) {
                // Fallback
            }
            return [...DEFAULT_ORDER];
        };
        const loadPlacements = () => {
            try {
                const parsed = JSON.parse(settings.get_string('topbar-custom-placements'));
                return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
            } catch (_e) {
                return {};
            }
        };

        let renderedOrderRows = [];
        const rebuildOrderRows = () => {
            for (const r of renderedOrderRows)
                topBarOrderGroup.remove(r);
            renderedOrderRows = [];

            const order = loadOrder();
            const placements = loadPlacements();
            const boxChoices = ['default', 'left', 'center', 'right'];
            const boxLabels = ['Default', 'Left', 'Center', 'Right'];

            order.forEach((id, idx) => {
                const custom = placements[id];
                const subtitle = custom && custom.box
                    ? `Placed in ${custom.box} box (slot ${(Number(custom.index) || 0) + 1})`
                    : `Follows default (${settings.get_string('topbar-position')})`;
                const row = new Adw.ActionRow({
                    title: esc(MODULE_LABELS[id] || id),
                    subtitle: esc(subtitle),
                });

                const boxDrop = new Gtk.DropDown({
                    model: Gtk.StringList.new(boxLabels),
                    valign: Gtk.Align.CENTER,
                });
                const curBoxIdx = custom && boxChoices.includes(custom.box) ? boxChoices.indexOf(custom.box) : 0;
                boxDrop.set_selected(curBoxIdx);
                boxDrop.connect('notify::selected', () => {
                    const chosen = boxChoices[boxDrop.get_selected()];
                    const nextPlacements = loadPlacements();
                    if (chosen === 'default') {
                        delete nextPlacements[id];
                    } else {
                        const curOrder = loadOrder();
                        nextPlacements[id] = {box: chosen, index: curOrder.indexOf(id)};
                    }
                    settings.set_string('topbar-custom-placements', JSON.stringify(nextPlacements));
                });

                const moveOrder = (fromIdx, toIdx) => {
                    const cur = loadOrder();
                    const aId = cur[fromIdx];
                    const bId = cur[toIdx];
                    if (!aId || !bId)
                        return;
                    [cur[fromIdx], cur[toIdx]] = [cur[toIdx], cur[fromIdx]];
                    settings.set_string('topbar-order', JSON.stringify(cur));

                    const nextP = loadPlacements();
                    if (nextP[aId] && nextP[bId] && nextP[aId].box === nextP[bId].box) {
                        const tmpIdx = nextP[aId].index;
                        nextP[aId].index = nextP[bId].index;
                        nextP[bId].index = tmpIdx;
                        settings.set_string('topbar-custom-placements', JSON.stringify(nextP));
                    }
                };

                const upBtn = new Gtk.Button({
                    icon_name: 'go-up-symbolic',
                    valign: Gtk.Align.CENTER,
                    css_classes: ['flat'],
                    sensitive: idx > 0,
                });
                upBtn.connect('clicked', () => moveOrder(idx, idx - 1));

                const downBtn = new Gtk.Button({
                    icon_name: 'go-down-symbolic',
                    valign: Gtk.Align.CENTER,
                    css_classes: ['flat'],
                    sensitive: idx < order.length - 1,
                });
                downBtn.connect('clicked', () => moveOrder(idx, idx + 1));

                row.add_suffix(boxDrop);
                row.add_suffix(upBtn);
                row.add_suffix(downBtn);
                topBarOrderGroup.add(row);
                renderedOrderRows.push(row);
            });
        };
        rebuildOrderRows();
        const orderSigId = settings.connect('changed::topbar-order', rebuildOrderRows);
        const placeSigId = settings.connect('changed::topbar-custom-placements', rebuildOrderRows);
        const topPosSigId = settings.connect('changed::topbar-position', rebuildOrderRows);
        window.connect('close-request', () => {
            settings.disconnect(orderSigId);
            settings.disconnect(placeSigId);
            settings.disconnect(topPosSigId);
            return false;
        });
        topBarPage.add(topBarOrderGroup);

        const topBarOptsGroup = new Adw.PreferencesGroup({
            title: esc('Clipboard, Emoji & Quick Shell Options'),
        });
        const clipLimitRow = new Adw.SpinRow({
            title: 'Clipboard History Limit',
            adjustment: new Gtk.Adjustment({
                lower: 5,
                upper: 100,
                step_increment: 5,
                value: settings.get_int('topbar-clipboard-limit'),
            }),
        });
        settings.bind('topbar-clipboard-limit', clipLimitRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        topBarOptsGroup.add(clipLimitRow);
        addSwitch(topBarOptsGroup, settings, 'topbar-clipboard-show-meta', 'Show Clipboard Type Badges & Timestamps');
        addSwitch(topBarOptsGroup, settings, 'topbar-clipboard-auto-close', 'Auto-Close Clipboard Menu After Copy');
        addSwitch(
            topBarOptsGroup,
            settings,
            'topbar-clipboard-auto-paste',
            'Auto-Paste Clipboard & Emoji on Tap',
            'Paste selected text, image, file, or emoji directly into the focused app'
        );
        addSwitch(topBarOptsGroup, settings, 'topbar-emoji-keep-open', 'Keep Emoji Picker Open (Multi-Pick)');

        const shellTimeoutRow = new Adw.SpinRow({
            title: 'Quick Shell Command Timeout (seconds)',
            adjustment: new Gtk.Adjustment({
                lower: 5,
                upper: 120,
                step_increment: 5,
                value: settings.get_int('topbar-shell-timeout'),
            }),
        });
        settings.bind('topbar-shell-timeout', shellTimeoutRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        topBarOptsGroup.add(shellTimeoutRow);

        const loadShellCmds = () => {
            try {
                const parsed = JSON.parse(settings.get_string('topbar-shell-commands'));
                return Array.isArray(parsed) ? parsed : [];
            } catch (_e) {
                return [];
            }
        };
        const saveShellCmds = cmds => settings.set_string('topbar-shell-commands', JSON.stringify(cmds));

        const newCmdLabelRow = new Adw.EntryRow({title: 'New Quick Command Label (e.g. Git Status)'});
        const newCmdExecRow = new Adw.EntryRow({
            title: 'Shell Command (e.g. git status)',
            show_apply_button: true,
        });
        newCmdExecRow.connect('apply', () => {
            const label = newCmdLabelRow.get_text().trim();
            const cmd = newCmdExecRow.get_text().trim();
            if (!label || !cmd)
                return;
            const list = loadShellCmds();
            list.push({label, cmd});
            newCmdLabelRow.set_text('');
            newCmdExecRow.set_text('');
            saveShellCmds(list);
        });
        topBarOptsGroup.add(newCmdLabelRow);
        topBarOptsGroup.add(newCmdExecRow);
        topBarPage.add(topBarOptsGroup);

        const shellListGroup = new Adw.PreferencesGroup({
            title: 'Saved Quick Shell Commands',
            description: 'Shown as 1-click buttons inside the Quick Shell popup',
        });
        let renderedCmdRows = [];
        const rebuildShellRows = () => {
            for (const r of renderedCmdRows)
                shellListGroup.remove(r);
            renderedCmdRows = [];
            const cmds = loadShellCmds();
            if (cmds.length === 0) {
                const empty = new Adw.ActionRow({title: 'No quick commands configured'});
                shellListGroup.add(empty);
                renderedCmdRows.push(empty);
                return;
            }
            cmds.forEach((entry, idx) => {
                const row = new Adw.ActionRow({
                    title: esc(entry.label || ''),
                    subtitle: esc(entry.cmd || ''),
                });
                const del = new Gtk.Button({
                    icon_name: 'user-trash-symbolic',
                    valign: Gtk.Align.CENTER,
                    css_classes: ['flat'],
                });
                del.connect('clicked', () => {
                    const current = loadShellCmds();
                    current.splice(idx, 1);
                    saveShellCmds(current);
                });
                row.add_suffix(del);
                shellListGroup.add(row);
                renderedCmdRows.push(row);
            });
        };
        rebuildShellRows();
        const shellSigId = settings.connect('changed::topbar-shell-commands', rebuildShellRows);
        window.connect('close-request', () => {
            settings.disconnect(shellSigId);
            return false;
        });
        topBarPage.add(shellListGroup);

        window.add(topBarPage);
    }
}
