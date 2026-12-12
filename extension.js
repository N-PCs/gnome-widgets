import Cairo from 'gi://cairo';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import Soup from 'gi://Soup?version=3.0';
import St from 'gi://St';

import {Extension, InjectionManager} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {MediaSyncManager, findActiveLyricIndex, formatDuration} from './media.js';
import {GnomeWidgetsTopBarManager} from './topbar.js';

const POSITIONS_FILE = GLib.build_filenamev([
    GLib.get_user_config_dir(),
    'gnome-widgets-positions.json',
]);

const LEGACY_POSITIONS_FILE = GLib.build_filenamev([
    GLib.get_user_config_dir(),
    'nothing-widgets-positions.json',
]);

const ANALOG_SIZES = {
    small: 156,
    medium: 186,
    large: 220,
};

function readTextFile(path) {
    try {
        const [ok, bytes] = GLib.file_get_contents(path);
        if (ok)
            return new TextDecoder().decode(bytes).trim();
    } catch (_e) {
        // Ignore missing/unreadable sysfs or procfs files
    }
    return null;
}

export default class GnomeWidgetsExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._cancellable = new Gio.Cancellable();
        this._timers = [];
        this._sysTimerId = 0;
        this._signals = [];
        this._settingsSignals = [];
        this._stageSignals = [];
        this._startupId = 0;
        this._injectionManager = new InjectionManager();
        this._widgets = {};
        this._defaultPositions = {};
        this._positions = this._loadPositions();
        this._soupSession = new Soup.Session({timeout: 15});
        this._mediaManager = null;
        this._mediaUnsub = null;
        this._weatherTimerId = 0;
        this._prevCpu = null;
        this._mediaState = null;
        this._mediaLyricsOpen = false;
        this._mediaLyricsTrackKey = '';
        this._mediaLyricsData = null;
        this._mediaLyricRows = [];
        this._container = null;
        this._guideLayer = null;
        this._resizeHandle = null;
        this._hoveredWidget = null;
        this._isResizing = false;
        this._topBar = null;

        if (Main.layoutManager._startingUp) {
            this._startupId = Main.layoutManager.connect('startup-complete', () => {
                if (this._startupId) {
                    Main.layoutManager.disconnect(this._startupId);
                    this._startupId = 0;
                }
                this._buildUI();
            });
        } else {
            this._buildUI();
        }
    }

    disable() {
        if (this._startupId) {
            Main.layoutManager.disconnect(this._startupId);
            this._startupId = 0;
        }

        if (this._injectionManager) {
            this._injectionManager.clear();
            this._injectionManager = null;
        }

        if (this._cancellable) {
            this._cancellable.cancel();
            this._cancellable = null;
        }

        for (const id of this._timers)
            GLib.source_remove(id);
        this._timers = [];

        if (this._sysTimerId) {
            GLib.source_remove(this._sysTimerId);
            this._sysTimerId = 0;
        }

        if (this._weatherTimerId) {
            GLib.source_remove(this._weatherTimerId);
            this._weatherTimerId = 0;
        }

        if (this._mediaUnsub) {
            this._mediaUnsub();
            this._mediaUnsub = null;
        }
        if (this._mediaManager) {
            this._mediaManager.destroy();
            this._mediaManager = null;
        }

        for (const [obj, id] of this._signals) {
            try {
                obj.disconnect(id);
            } catch (_e) {
                // Ignore
            }
        }
        this._signals = [];

        for (const id of this._settingsSignals) {
            try {
                this._settings.disconnect(id);
            } catch (_e) {
                // Ignore
            }
        }
        this._settingsSignals = [];

        this._clearStageSignals();

        if (this._soupSession) {
            this._soupSession.abort();
            this._soupSession = null;
        }

        if (this._topBar) {
            this._topBar.destroy();
            this._topBar = null;
        }

        if (this._container) {
            this._container.destroy();
            this._container = null;
        }

        this._widgets = {};
        this._defaultPositions = {};
        this._analogArea = null;
        this._digitalBox = null;
        this._digitalDateLabel = null;
        this._todoListBox = null;
        this._todoEntry = null;
        this._mediaState = null;
        this._mediaLyricRows = [];
        this._guideLayer = null;
        this._resizeHandle = null;
        this._hoveredWidget = null;
        this._isResizing = false;
        this._settings = null;
    }

    _clearStageSignals() {
        for (const id of this._stageSignals) {
            try {
                global.stage.disconnect(id);
            } catch (_e) {
                // Ignore
            }
        }
        this._stageSignals = [];
    }

    _buildUI() {
        try {
            if (!this._cancellable || this._cancellable.is_cancelled() || this._container)
                return;

            this._container = new St.Widget({
                name: 'gnome-desktop-widgets',
                reactive: false,
            });

            const monitor = Main.layoutManager.primaryMonitor || {x: 0, y: 0, width: 1920, height: 1080};
            const rightX = Math.max(40, monitor.width - 400);
            const topY = 56;

            this._registerWidget('analog', this._createAnalogClock(), 48, topY);
            this._registerWidget('digital', this._createDigitalClock(), 48, topY + 202);
            this._registerWidget('todo', this._createTodoCard(), 48, topY + 272);
            this._registerWidget('date', this._createDateCard(), rightX, topY);
            this._registerWidget('system', this._createSystemCard(), rightX + 186, topY);
            this._registerWidget('weather', this._createWeatherCard(), rightX, topY + 186);
            this._registerWidget('media', this._createMediaCard(), rightX, topY + 372);

            this._guideLayer = new St.Widget({
                name: 'nothing-align-guides',
                reactive: false,
            });
            this._container.add_child(this._guideLayer);

            this._initResizeHandle();

            const attachToBackground = () => {
                const bgGroup = Main.layoutManager._backgroundGroup;
                if (!this._container || !bgGroup)
                    return;
                if (this._container.get_parent() !== bgGroup)
                    bgGroup.add_child(this._container);
            };

            this._injectionManager.overrideMethod(
                Object.getPrototypeOf(Main.layoutManager),
                '_updateBackgrounds',
                originalMethod => {
                    const ext = this;
                    return function (...args) {
                        const bgGroup = Main.layoutManager._backgroundGroup;
                        if (ext._container && bgGroup && ext._container.get_parent() === bgGroup)
                            bgGroup.remove_child(ext._container);
                        originalMethod.apply(this, args);
                        attachToBackground();
                        ext._syncMonitorGeometry();
                    };
                }
            );

            attachToBackground();
            this._syncMonitorGeometry();

            this._signals.push([
                Main.layoutManager,
                Main.layoutManager.connect('monitors-changed', () => this._syncMonitorGeometry()),
            ]);

            this._signals.push([
                Main.overview,
                Main.overview.connect('showing', () => this._updateContainerVisibility()),
            ]);
            this._signals.push([
                Main.overview,
                Main.overview.connect('hidden', () => this._updateContainerVisibility()),
            ]);

            if (Main.screenShield) {
                this._signals.push([
                    Main.screenShield,
                    Main.screenShield.connect('active-changed', () => this._updateContainerVisibility()),
                ]);
            }

            this._mediaManager = new MediaSyncManager(this._settings, this._soupSession, this._cancellable);
            this._mediaUnsub = this._mediaManager.subscribe(state => this._onMediaStateChanged(state));

            this._bindSettings();
            this._applyAllSettings();
            this._updateContainerVisibility();
            try {
                this._topBar = new GnomeWidgetsTopBarManager(this, this._settings, this._mediaManager);
            } catch (topBarErr) {
                console.error('[gnome-widgets] TopBar initialization error:', topBarErr);
            }
            this._startTimers();
        } catch (e) {
            console.error('[gnome-widgets] Failed to initialize UI:', e);
        }
    }

    _updateContainerVisibility() {
        if (!this._container)
            return;
        const widgetsEnabled = !this._settings || this._settings.get_boolean('widgets-enabled');
        const hidden = !widgetsEnabled || Main.overview.visible || (Main.screenShield && Main.screenShield.locked);
        if (hidden) {
            this._clearStageSignals();
            this._clearGuideLines();
            this._resizeHandle?.hide();
            this._container.hide();
        } else {
            this._container.show();
        }
    }

    _syncMonitorGeometry() {
        if (!this._container)
            return;
        const monitor = Main.layoutManager.primaryMonitor || {x: 0, y: 0, width: 1920, height: 1080};
        this._container.set_size(monitor.width, monitor.height);
        this._container.set_position(monitor.x, monitor.y);
    }

    _bindSettings() {
        const watch = (key, fn) => {
            this._settingsSignals.push(this._settings.connect(`changed::${key}`, fn));
        };

        watch('flavour', () => this._applyThemeClasses());
        watch('widget-style', () => this._applyThemeClasses());
        watch('widget-opacity', () => this._applyVisualCustomization());
        watch('widget-corner-radius', () => this._applyVisualCustomization());
        watch('custom-accent-enabled', () => {
            this._applyVisualCustomization();
            this._analogArea?.queue_repaint();
        });
        watch('custom-accent-color', () => {
            this._applyVisualCustomization();
            this._analogArea?.queue_repaint();
        });
        watch('show-widget-borders', () => this._applyVisualCustomization());
        watch('show-widget-shadows', () => this._applyVisualCustomization());
        watch('widgets-enabled', () => this._updateContainerVisibility());
        watch('lock-positions', () => {
            if (this._settings?.get_boolean('lock-positions'))
                this._resizeHandle?.hide();
        });
        watch('reset-positions-nonce', () => this._resetPositions());
        watch('global-scale', () => this._applyAllWidgetScales());
        watch('apply-preset-nonce', () => this._applyLayoutPreset());
        watch('reset-sizes-nonce', () => this._resetSizes());

        watch('show-analog', () => this._applyWidgetVisibility());
        watch('analog-size', () => this._applyAnalogSize());
        watch('analog-show-seconds', () => this._analogArea?.queue_repaint());
        watch('analog-dial-style', () => this._analogArea?.queue_repaint());

        watch('show-digital', () => this._applyWidgetVisibility());
        watch('digital-24h', () => this._updateClockAndDate());
        watch('digital-show-seconds', () => this._updateClockAndDate());
        watch('digital-show-date', () => this._updateClockAndDate());

        watch('show-date', () => this._applyWidgetVisibility());
        watch('date-show-month', () => this._applyDateOptions());

        watch('show-weather', () => this._applyWidgetVisibility());
        watch('weather-location', () => this._updateWeather());
        watch('weather-unit', () => this._updateWeather());
        watch('weather-show-forecast', () => this._applyWeatherOptions());
        watch('weather-show-details', () => this._applyWeatherOptions());
        watch('weather-interval', () => this._restartWeatherTimer());
        watch('weather-refresh-nonce', () => this._updateWeather());

        watch('show-system', () => this._applyWidgetVisibility());
        watch('system-show-bat', () => this._applySystemOptions());
        watch('system-show-cpu', () => this._applySystemOptions());
        watch('system-show-ram', () => this._applySystemOptions());
        watch('system-show-disk', () => this._applySystemOptions());
        watch('system-show-bars', () => this._applySystemOptions());
        watch('system-interval', () => this._restartSystemTimer());

        watch('show-media', () => {
            this._applyWidgetVisibility();
            if (this._settings?.get_boolean('show-media'))
                this._mediaManager?.poll();
        });
        watch('media-hide-idle', () => this._applyWidgetVisibility());
        watch('media-visibility-mode', () => this._applyWidgetVisibility());
        watch('media-show-art', () => this._onMediaStateChanged(this._mediaManager?.getState()));
        watch('media-show-progress', () => this._onMediaStateChanged(this._mediaManager?.getState()));
        watch('media-show-platform', () => this._onMediaStateChanged(this._mediaManager?.getState()));
        watch('media-platform-accent', () => this._onMediaStateChanged(this._mediaManager?.getState()));
        watch('media-enable-lyrics', () => this._syncDesktopLyricsVisibility());
        watch('media-preferred-player', () => this._mediaManager?.poll());

        watch('show-todo', () => this._applyWidgetVisibility());
        watch('todo-hide-completed', () => this._renderTodoList());
        watch('todo-items', () => this._renderTodoList());
    }

    _applyAllSettings() {
        this._applyThemeClasses();
        this._applyVisualCustomization();
        this._applyAnalogSize();
        this._applyDateOptions();
        this._applyWeatherOptions();
        this._applySystemOptions();
        this._renderTodoList();
        this._applyWidgetVisibility();
        this._applyAllWidgetScales();
    }

    _parseHexRgb(hex) {
        const clean = String(hex || '').trim().replace('#', '');
        if (!/^[0-9a-fA-F]{6}$/.test(clean))
            return null;
        return [
            parseInt(clean.slice(0, 2), 16) / 255,
            parseInt(clean.slice(2, 4), 16) / 255,
            parseInt(clean.slice(4, 6), 16) / 255,
        ];
    }

    _applyThemeClasses() {
        if (!this._container || !this._settings)
            return;
        const flavour = this._settings.get_string('flavour') || 'nothing-dark';
        const style = this._settings.get_string('widget-style') || 'rounded';
        this._container.set_style_class_name(`flavour-${flavour} style-${style}`);
        this._applyVisualCustomization();
        this._analogArea?.queue_repaint();
    }

    _applyVisualCustomization() {
        if (!this._container || !this._settings)
            return;
        const flavour = this._settings.get_string('flavour') || 'nothing-dark';
        const opacity = Math.max(0.25, Math.min(1.0, this._settings.get_double('widget-opacity') ?? 0.93));
        const radius = this._settings.get_int('widget-corner-radius') || 0;
        const showBorders = this._settings.get_boolean('show-widget-borders');
        const showShadows = this._settings.get_boolean('show-widget-shadows');
        const customAccentOn = this._settings.get_boolean('custom-accent-enabled');
        const customAccent = this._settings.get_string('custom-accent-color') || '#d71921';

        const isLight = ['nothing-light', 'macos-light', 'material-light'].includes(flavour);
        const baseBg = flavour === 'oled-black'
            ? [0, 0, 0]
            : flavour === 'nothing-glass'
                ? [16, 16, 16]
                : flavour.startsWith('macos-')
                    ? (isLight ? [246, 247, 250] : [30, 32, 38])
                    : flavour === 'material-dark'
                        ? [36, 34, 42]
                        : flavour === 'material-light'
                            ? [247, 242, 250]
                            : flavour === 'material-sage'
                                ? [29, 36, 29]
                                : (isLight ? [242, 242, 242] : [20, 20, 20]);

        const effOpacity = flavour === 'nothing-glass' ? Math.min(opacity, 0.72) : opacity;

        for (const [id, actor] of Object.entries(this._widgets)) {
            if (!actor)
                continue;
            const parts = [
                `background-color: rgba(${baseBg[0]}, ${baseBg[1]}, ${baseBg[2]}, ${effOpacity.toFixed(2)});`,
            ];
            if (radius > 0 && id !== 'analog' && id !== 'digital')
                parts.push(`border-radius: ${radius}px;`);
            if (!showBorders)
                parts.push('border-width: 0px;');
            if (!showShadows)
                parts.push('box-shadow: none;');
            actor.set_style(parts.join(' '));
        }

        if (customAccentOn) {
            if (this._dateDayLabel)
                this._dateDayLabel.set_style(`color: ${customAccent};`);
            if (this._batVal)
                this._batVal.set_style(`color: ${customAccent};`);
            if (this._todoCountLabel)
                this._todoCountLabel.set_style(`color: ${customAccent};`);
            if (this._batBarFill)
                this._batBarFill.set_style(`background-color: ${customAccent};`);
        } else {
            this._dateDayLabel?.set_style(null);
            this._batVal?.set_style(null);
            this._todoCountLabel?.set_style(null);
            this._batBarFill?.set_style(null);
        }
    }

    _applyWidgetVisibility() {
        if (!this._container || !this._settings)
            return;
        this._widgets.analog.visible = this._settings.get_boolean('show-analog');
        this._widgets.digital.visible = this._settings.get_boolean('show-digital');
        this._widgets.date.visible = this._settings.get_boolean('show-date');
        this._widgets.system.visible = this._settings.get_boolean('show-system');
        this._widgets.weather.visible = this._settings.get_boolean('show-weather');
        this._widgets.todo.visible = this._settings.get_boolean('show-todo');

        const showMedia = this._settings.get_boolean('show-media');
        const mode = this._settings.get_string('media-visibility-mode') || 'playing';
        const status = this._mediaState?.status || 'Stopped';
        let mediaVisible = showMedia;
        if (mediaVisible) {
            if (mode === 'playing')
                mediaVisible = status === 'Playing';
            else if (mode === 'active')
                mediaVisible = status === 'Playing' || status === 'Paused';
        }
        this._widgets.media.visible = mediaVisible;
    }

    _applyAnalogSize() {
        if (!this._widgets.analog || !this._analogArea || !this._settings)
            return;
        const sizeKey = this._settings.get_string('analog-size') || 'medium';
        const px = ANALOG_SIZES[sizeKey] || 186;
        this._widgets.analog.set_size(px, px);
        this._analogArea.set_size(px - 18, px - 18);
        this._analogArea.queue_repaint();
    }

    _applyDateOptions() {
        if (!this._dateMonthLabel || !this._settings)
            return;
        this._dateMonthLabel.visible = this._settings.get_boolean('date-show-month');
    }

    _applyWeatherOptions() {
        if (!this._forecastRow || !this._settings)
            return;
        this._forecastRow.visible = this._settings.get_boolean('weather-show-forecast');
        if (this._weatherDetailsLabel)
            this._weatherDetailsLabel.visible = this._settings.get_boolean('weather-show-details');
    }

    _applySystemOptions() {
        if (!this._settings)
            return;
        this._batRow.visible = this._settings.get_boolean('system-show-bat');
        this._cpuRow.visible = this._settings.get_boolean('system-show-cpu');
        this._ramRow.visible = this._settings.get_boolean('system-show-ram');
        if (this._diskRow)
            this._diskRow.visible = this._settings.get_boolean('system-show-disk');
        const showBars = this._settings.get_boolean('system-show-bars');
        for (const bar of [this._batBarBg, this._cpuBarBg, this._ramBarBg, this._diskBarBg]) {
            if (bar)
                bar.visible = showBars;
        }
    }

    _loadPositions() {
        const raw = readTextFile(POSITIONS_FILE) || readTextFile(LEGACY_POSITIONS_FILE);
        if (!raw)
            return {};
        try {
            return JSON.parse(raw);
        } catch (_e) {
            return {};
        }
    }

    _savePositions() {
        try {
            GLib.file_set_contents(POSITIONS_FILE, JSON.stringify(this._positions, null, 2));
        } catch (_e) {
            // Ignore write errors
        }
    }

    _resetPositions() {
        for (const [id, actor] of Object.entries(this._widgets)) {
            const def = this._defaultPositions[id];
            if (def) {
                actor.set_position(def.x, def.y);
                const prev = this._positions[id] || {};
                this._positions[id] = {...prev, x: def.x, y: def.y};
            }
        }
        this._savePositions();
    }

    _getGlobalScale() {
        if (!this._settings)
            return 1.0;
        const g = this._settings.get_double('global-scale');
        return Number.isFinite(g) ? Math.max(0.65, Math.min(1.6, g)) : 1.0;
    }

    _getItemScale(id) {
        const s = this._positions[id]?.scale;
        return typeof s === 'number' && Number.isFinite(s) ? Math.max(0.65, Math.min(1.8, s)) : 1.0;
    }

    _getEffectiveScale(id) {
        return Math.max(0.55, Math.min(2.0, this._getItemScale(id) * this._getGlobalScale()));
    }

    _getScaledSize(id, actor) {
        const scale = this._getEffectiveScale(id);
        return {
            w: Math.round(actor.width * scale),
            h: Math.round(actor.height * scale),
            scale,
        };
    }

    _applyWidgetScale(id, actor) {
        if (!actor)
            return;
        const scale = this._getEffectiveScale(id);
        actor.set_pivot_point(0, 0);
        actor.set_scale(scale, scale);
    }

    _applyAllWidgetScales() {
        for (const [id, actor] of Object.entries(this._widgets))
            this._applyWidgetScale(id, actor);
        if (this._hoveredWidget)
            this._positionResizeHandle(this._hoveredWidget.id, this._hoveredWidget.actor);
    }

    _resetSizes() {
        if (this._settings && this._settings.get_double('global-scale') !== 1.0)
            this._settings.set_double('global-scale', 1.0);
        for (const id of Object.keys(this._positions)) {
            if (this._positions[id])
                delete this._positions[id].scale;
        }
        this._savePositions();
        this._applyAllWidgetScales();
    }

    _clearGuideLines() {
        this._guideLayer?.destroy_all_children();
    }

    _showGuideLines(vLines, hLines) {
        if (!this._guideLayer || !this._container)
            return;
        this._guideLayer.destroy_all_children();

        for (const x of vLines) {
            const line = new St.Widget({
                style_class: 'nothing-align-guide',
                x: Math.round(x),
                y: 0,
                width: 1,
                height: this._container.height,
            });
            this._guideLayer.add_child(line);
        }

        for (const y of hLines) {
            const line = new St.Widget({
                style_class: 'nothing-align-guide',
                x: 0,
                y: Math.round(y),
                width: this._container.width,
                height: 1,
            });
            this._guideLayer.add_child(line);
        }

        this._container.set_child_above_sibling(this._guideLayer, null);
    }

    _snapPosition(id, actor, rawX, rawY) {
        if (!this._settings || !this._settings.get_boolean('snap-to-align') || !this._container) {
            this._clearGuideLines();
            return {x: rawX, y: rawY};
        }

        const threshold = 8;
        const gap = Math.max(0, Math.min(48, this._settings.get_int('snap-gap') ?? 16));
        const {w, h} = this._getScaledSize(id, actor);

        const xCandidates = [];
        const yCandidates = [];

        const monCenterX = Math.round(this._container.width / 2);
        const monCenterY = Math.round(this._container.height / 2);
        xCandidates.push({pos: Math.round(monCenterX - w / 2), guide: monCenterX});
        yCandidates.push({pos: Math.round(monCenterY - h / 2), guide: monCenterY});

        for (const [otherId, other] of Object.entries(this._widgets)) {
            if (otherId === id || !other.visible)
                continue;
            const ox = other.x;
            const oy = other.y;
            const {w: ow, h: oh} = this._getScaledSize(otherId, other);

            xCandidates.push(
                {pos: ox, guide: ox},
                {pos: ox + ow - w, guide: ox + ow},
                {pos: Math.round(ox + (ow - w) / 2), guide: Math.round(ox + ow / 2)},
                {pos: ox + ow, guide: ox + ow},
                {pos: ox - w, guide: ox},
                {pos: ox + ow + gap, guide: ox + ow + gap},
                {pos: ox - w - gap, guide: ox - gap}
            );

            yCandidates.push(
                {pos: oy, guide: oy},
                {pos: oy + oh - h, guide: oy + oh},
                {pos: Math.round(oy + (oh - h) / 2), guide: Math.round(oy + oh / 2)},
                {pos: oy + oh, guide: oy + oh},
                {pos: oy - h, guide: oy},
                {pos: oy + oh + gap, guide: oy + oh + gap},
                {pos: oy - h - gap, guide: oy - gap}
            );
        }

        let bestX = rawX;
        let bestDistX = threshold + 1;
        let bestGuideX = null;
        for (const c of xCandidates) {
            const d = Math.abs(rawX - c.pos);
            if (d < bestDistX) {
                bestDistX = d;
                bestX = c.pos;
                bestGuideX = c.guide;
            }
        }

        let bestY = rawY;
        let bestDistY = threshold + 1;
        let bestGuideY = null;
        for (const c of yCandidates) {
            const d = Math.abs(rawY - c.pos);
            if (d < bestDistY) {
                bestDistY = d;
                bestY = c.pos;
                bestGuideY = c.guide;
            }
        }

        const vLines = bestGuideX !== null ? [bestGuideX] : [];
        const hLines = bestGuideY !== null ? [bestGuideY] : [];
        this._showGuideLines(vLines, hLines);
        return {x: bestX, y: bestY};
    }

    _applyLayoutPreset() {
        if (!this._container || !this._settings)
            return;
        const preset = this._settings.get_string('layout-preset') || 'default';
        const gap = Math.max(8, Math.min(48, this._settings.get_int('snap-gap') ?? 16));
        const monW = this._container.width || 1920;
        const monH = this._container.height || 1080;
        const marginX = 48;
        const topY = 56;

        const sizeOf = id => {
            const a = this._widgets[id];
            return a ? this._getScaledSize(id, a) : {w: 180, h: 180};
        };

        const place = (id, x, y) => {
            const a = this._widgets[id];
            if (!a)
                return;
            const {w, h} = sizeOf(id);
            const cx = Math.min(Math.max(0, monW - w), Math.max(0, Math.round(x)));
            const cy = Math.min(Math.max(0, monH - h), Math.max(0, Math.round(y)));
            a.set_position(cx, cy);
            const prev = this._positions[id] || {};
            this._positions[id] = {...prev, x: cx, y: cy};
        };

        const aSize = sizeOf('analog');
        const dSize = sizeOf('digital');
        const tSize = sizeOf('todo');
        const dtSize = sizeOf('date');
        const sSize = sizeOf('system');
        const wSize = sizeOf('weather');
        const mSize = sizeOf('media');

        if (preset === 'left-stack') {
            place('analog', marginX, topY);
            place('digital', marginX + aSize.w + gap, topY);
            place('date', marginX + aSize.w + gap, topY + dSize.h + gap);
            place('system', marginX + aSize.w + gap + dtSize.w + gap, topY + dSize.h + gap);
            const row2Y = topY + Math.max(aSize.h, dSize.h + gap + dtSize.h) + gap;
            place('weather', marginX, row2Y);
            place('media', marginX, row2Y + wSize.h + gap);
            place('todo', marginX + Math.max(wSize.w, mSize.w) + gap, row2Y);
        } else if (preset === 'right-stack') {
            const colW = Math.max(wSize.w, mSize.w, dtSize.w + gap + sSize.w);
            const rx = monW - marginX - colW;
            place('date', rx, topY);
            place('system', rx + dtSize.w + gap, topY);
            const y2 = topY + Math.max(dtSize.h, sSize.h) + gap;
            place('weather', rx, y2);
            const y3 = y2 + wSize.h + gap;
            place('media', rx, y3);
            const lx = rx - gap - Math.max(aSize.w, tSize.w);
            place('analog', lx, topY);
            place('digital', lx, topY + aSize.h + gap);
            place('todo', lx, topY + aSize.h + gap + dSize.h + gap);
        } else if (preset === 'centered') {
            const leftColW = Math.max(aSize.w, dSize.w, tSize.w);
            const rightColW = Math.max(wSize.w, mSize.w, dtSize.w + gap + sSize.w);
            const totalW = leftColW + gap * 2 + rightColW;
            const startX = Math.round((monW - totalW) / 2);
            const leftH = aSize.h + gap + dSize.h + gap + tSize.h;
            const rightH = Math.max(dtSize.h, sSize.h) + gap + wSize.h + gap + mSize.h;
            const startY = Math.max(40, Math.round((monH - Math.max(leftH, rightH)) / 2));

            place('analog', startX, startY);
            place('digital', startX, startY + aSize.h + gap);
            place('todo', startX, startY + aSize.h + gap + dSize.h + gap);

            const rx = startX + leftColW + gap * 2;
            place('date', rx, startY);
            place('system', rx + dtSize.w + gap, startY);
            place('weather', rx, startY + Math.max(dtSize.h, sSize.h) + gap);
            place('media', rx, startY + Math.max(dtSize.h, sSize.h) + gap + wSize.h + gap);
        } else {
            place('analog', marginX, topY);
            place('digital', marginX, topY + aSize.h + gap);
            place('todo', marginX, topY + aSize.h + gap + dSize.h + gap);

            const rightColW = Math.max(wSize.w, mSize.w, dtSize.w + gap + sSize.w);
            const rx = Math.max(marginX, monW - marginX - rightColW);
            place('date', rx, topY);
            place('system', rx + dtSize.w + gap, topY);
            place('weather', rx, topY + Math.max(dtSize.h, sSize.h) + gap);
            place('media', rx, topY + Math.max(dtSize.h, sSize.h) + gap + wSize.h + gap);
        }

        this._savePositions();
    }

    _positionResizeHandle(id, actor) {
        if (!this._resizeHandle || !actor || !actor.visible)
            return;
        const {w, h} = this._getScaledSize(id, actor);
        this._resizeHandle.set_position(
            Math.round(actor.x + w - 18),
            Math.round(actor.y + h - 18)
        );
        this._container?.set_child_above_sibling(this._resizeHandle, null);
    }

    _initResizeHandle() {
        if (!this._container)
            return;
        this._resizeHandle = new St.Widget({
            name: 'nothing-resize-handle',
            style_class: 'nothing-resize-handle',
            reactive: true,
            width: 16,
            height: 16,
            visible: false,
        });
        this._container.add_child(this._resizeHandle);

        this._resizeHandle.connect('leave-event', () => {
            if (!this._isResizing && !this._hoveredWidget?.actor?.has_pointer)
                this._resizeHandle?.hide();
            return Clutter.EVENT_PROPAGATE;
        });

        this._resizeHandle.connect('button-press-event', (_h, event) => {
            if (event.get_button() !== 1 || !this._hoveredWidget || !this._container || !this._settings)
                return Clutter.EVENT_PROPAGATE;
            if (this._settings.get_boolean('lock-positions'))
                return Clutter.EVENT_PROPAGATE;

            const {id, actor} = this._hoveredWidget;
            const [startX, startY] = event.get_coords();
            const startItemScale = this._getItemScale(id);
            const globalScale = this._getGlobalScale();
            this._isResizing = true;
            this._clearStageSignals();

            const finishResize = () => {
                this._isResizing = false;
                this._clearStageSignals();
                this._savePositions();
                if (!actor.has_pointer && !this._resizeHandle?.has_pointer)
                    this._resizeHandle?.hide();
            };

            const capturedId = global.stage.connect('captured-event', (_stage, ev) => {
                const type = ev.type();
                if (type === Clutter.EventType.BUTTON_RELEASE && ev.get_button() === 1) {
                    finishResize();
                    return Clutter.EVENT_STOP;
                }
                if (type === Clutter.EventType.TOUCH_END) {
                    finishResize();
                    return Clutter.EVENT_STOP;
                }
                if (type === Clutter.EventType.MOTION) {
                    if (!this._container) {
                        finishResize();
                        return Clutter.EVENT_PROPAGATE;
                    }
                    if ((ev.get_state() & Clutter.ModifierType.BUTTON1_MASK) === 0) {
                        finishResize();
                        return Clutter.EVENT_PROPAGATE;
                    }
                    const [curX, curY] = ev.get_coords();
                    const baseW = Math.max(40, actor.width);
                    const baseH = Math.max(40, actor.height);
                    const deltaScale = (((curX - startX) / baseW) + ((curY - startY) / baseH)) * 0.5 / globalScale;
                    const newItemScale = Math.round(Math.max(0.65, Math.min(1.8, startItemScale + deltaScale)) * 100) / 100;

                    const prev = this._positions[id] || {x: actor.x, y: actor.y};
                    this._positions[id] = {...prev, x: actor.x, y: actor.y, scale: newItemScale};
                    this._applyWidgetScale(id, actor);

                    const {w, h} = this._getScaledSize(id, actor);
                    const maxX = Math.max(0, this._container.width - w);
                    const maxY = Math.max(0, this._container.height - h);
                    if (actor.x > maxX || actor.y > maxY) {
                        const cx = Math.min(maxX, actor.x);
                        const cy = Math.min(maxY, actor.y);
                        actor.set_position(cx, cy);
                        this._positions[id].x = cx;
                        this._positions[id].y = cy;
                    }

                    this._positionResizeHandle(id, actor);
                    return Clutter.EVENT_STOP;
                }
                return Clutter.EVENT_PROPAGATE;
            });

            this._stageSignals.push(capturedId);
            return Clutter.EVENT_STOP;
        });
    }

    _registerWidget(id, actor, defaultX, defaultY) {
        this._defaultPositions[id] = {x: defaultX, y: defaultY};
        const saved = this._positions[id];
        const x = saved && typeof saved.x === 'number' ? saved.x : defaultX;
        const y = saved && typeof saved.y === 'number' ? saved.y : defaultY;

        actor.set_position(x, y);
        actor.reactive = true;
        this._applyWidgetScale(id, actor);
        this._makeDraggable(id, actor);

        actor.connect('enter-event', () => {
            if (this._isResizing || !this._settings || this._settings.get_boolean('lock-positions'))
                return Clutter.EVENT_PROPAGATE;
            this._hoveredWidget = {id, actor};
            this._positionResizeHandle(id, actor);
            this._resizeHandle?.show();
            return Clutter.EVENT_PROPAGATE;
        });

        actor.connect('leave-event', () => {
            if (this._isResizing)
                return Clutter.EVENT_PROPAGATE;
            GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                if (!this._isResizing && !this._resizeHandle?.has_pointer && !actor.has_pointer)
                    this._resizeHandle?.hide();
                return GLib.SOURCE_REMOVE;
            });
            return Clutter.EVENT_PROPAGATE;
        });

        this._widgets[id] = actor;
        this._container.add_child(actor);
    }

    _makeDraggable(id, actor) {
        actor.connect('button-press-event', (_a, event) => {
            if (event.get_button() !== 1 || !this._container || !this._settings)
                return Clutter.EVENT_PROPAGATE;
            if (this._settings.get_boolean('lock-positions'))
                return Clutter.EVENT_PROPAGATE;

            let src = event.get_source();
            while (src && src !== actor) {
                if (src instanceof St.Button || src instanceof St.Entry)
                    return Clutter.EVENT_PROPAGATE;
                src = src.get_parent();
            }

            this._clearStageSignals();
            const [startX, startY] = event.get_coords();
            const [origX, origY] = actor.get_position();
            let moved = false;

            const finishDrag = () => {
                this._clearStageSignals();
                this._clearGuideLines();
                if (moved) {
                    const [x, y] = actor.get_position();
                    const prev = this._positions[id] || {};
                    this._positions[id] = {...prev, x, y};
                    this._savePositions();
                }
            };

            const capturedId = global.stage.connect('captured-event', (_stage, ev) => {
                const type = ev.type();

                if (type === Clutter.EventType.BUTTON_RELEASE) {
                    if (ev.get_button() !== 1)
                        return Clutter.EVENT_PROPAGATE;
                    const wasMoved = moved;
                    finishDrag();
                    return wasMoved ? Clutter.EVENT_STOP : Clutter.EVENT_PROPAGATE;
                }

                if (type === Clutter.EventType.TOUCH_END) {
                    const wasMoved = moved;
                    finishDrag();
                    return wasMoved ? Clutter.EVENT_STOP : Clutter.EVENT_PROPAGATE;
                }

                if (type === Clutter.EventType.MOTION) {
                    if (!this._container) {
                        this._clearStageSignals();
                        return Clutter.EVENT_PROPAGATE;
                    }
                    if ((ev.get_state() & Clutter.ModifierType.BUTTON1_MASK) === 0) {
                        finishDrag();
                        return Clutter.EVENT_PROPAGATE;
                    }

                    const [curX, curY] = ev.get_coords();
                    const dx = curX - startX;
                    const dy = curY - startY;
                    if (!moved && Math.abs(dx) < 4 && Math.abs(dy) < 4)
                        return Clutter.EVENT_PROPAGATE;
                    moved = true;

                    const {w, h} = this._getScaledSize(id, actor);
                    const maxX = Math.max(0, this._container.width - w);
                    const maxY = Math.max(0, this._container.height - h);
                    const rawX = Math.min(maxX, Math.max(0, Math.round(origX + dx)));
                    const rawY = Math.min(maxY, Math.max(0, Math.round(origY + dy)));
                    const snapped = this._snapPosition(id, actor, rawX, rawY);
                    const nx = Math.min(maxX, Math.max(0, snapped.x));
                    const ny = Math.min(maxY, Math.max(0, snapped.y));
                    actor.set_position(nx, ny);
                    this._positionResizeHandle(id, actor);
                    return Clutter.EVENT_STOP;
                }

                return Clutter.EVENT_PROPAGATE;
            });

            this._stageSignals.push(capturedId);
            return Clutter.EVENT_PROPAGATE;
        });
    }

    _createAnalogClock() {
        const box = new St.Bin({
            style_class: 'nothing-widget-circle',
            width: 186,
            height: 186,
        });

        const area = new St.DrawingArea({width: 168, height: 168});
        area.connect('repaint', (drawingArea) => {
            const cr = drawingArea.get_context();
            try {
                const [w, h] = drawingArea.get_surface_size();
                if (w <= 0 || h <= 0 || !this._settings)
                    return;

                const cx = w / 2;
                const cy = h / 2;
                const r = Math.min(cx, cy) - 6;

                const flavour = this._settings.get_string('flavour') || 'nothing-dark';
                const dialStyle = this._settings.get_string('analog-dial-style') || 'ticks';
                const showSec = this._settings.get_boolean('analog-show-seconds');
                const isLight = ['nothing-light', 'macos-light', 'material-light'].includes(flavour);
                const isMono = flavour === 'monochrome';
                const isMac = flavour.startsWith('macos-');
                const isMaterial = flavour.startsWith('material-');

                let fg = isLight ? [0.08, 0.08, 0.08] : [0.96, 0.96, 0.96];
                let accent = [0.843, 0.098, 0.129]; // Nothing Red

                if (isMono) {
                    accent = fg;
                } else if (isMac) {
                    fg = isLight ? [0.11, 0.11, 0.12] : [0.96, 0.96, 0.97];
                    accent = isLight ? [1.0, 0.584, 0.0] : [1.0, 0.624, 0.039];
                } else if (flavour === 'material-dark') {
                    fg = [0.918, 0.867, 1.0];
                    accent = [0.816, 0.737, 1.0];
                } else if (flavour === 'material-light') {
                    fg = [0.129, 0.0, 0.365];
                    accent = [0.404, 0.314, 0.643];
                } else if (flavour === 'material-sage') {
                    fg = [0.847, 0.953, 0.820];
                    accent = [0.651, 0.827, 0.612];
                }

                if (this._settings.get_boolean('custom-accent-enabled')) {
                    const customRgb = this._parseHexRgb(this._settings.get_string('custom-accent-color'));
                    if (customRgb)
                        accent = customRgb;
                }

                const now = GLib.DateTime.new_now_local();
                const sec = now.get_seconds();
                const min = now.get_minute() + sec / 60;
                const hr = (now.get_hour() % 12) + min / 60;

                if (isMaterial) {
                    // Pixel / Material You pill-hour ring
                    for (let i = 0; i < 12; i++) {
                        const angle = (i * Math.PI) / 6 - Math.PI / 2;
                        const isMajor = i % 3 === 0;
                        cr.setSourceRGBA(accent[0], accent[1], accent[2], isMajor ? 0.95 : 0.45);
                        cr.arc(
                            cx + Math.cos(angle) * (r - 8),
                            cy + Math.sin(angle) * (r - 8),
                            isMajor ? 4.0 : 2.2,
                            0,
                            2 * Math.PI
                        );
                        cr.fill();
                    }
                } else if (dialStyle === 'ticks') {
                    for (let i = 0; i < 60; i++) {
                        const angle = (i * Math.PI) / 30 - Math.PI / 2;
                        const isHour = i % 5 === 0;
                        const inner = isHour ? r - 12 : r - 5;
                        cr.setSourceRGBA(fg[0], fg[1], fg[2], isHour ? 0.85 : 0.28);
                        cr.setLineWidth(isHour ? 2.2 : 1.0);
                        cr.moveTo(cx + Math.cos(angle) * inner, cy + Math.sin(angle) * inner);
                        cr.lineTo(cx + Math.cos(angle) * r, cy + Math.sin(angle) * r);
                        cr.stroke();
                    }
                } else if (dialStyle === 'dots') {
                    for (let i = 0; i < 12; i++) {
                        const angle = (i * Math.PI) / 6 - Math.PI / 2;
                        cr.setSourceRGBA(fg[0], fg[1], fg[2], i % 3 === 0 ? 0.95 : 0.45);
                        cr.arc(
                            cx + Math.cos(angle) * (r - 6),
                            cy + Math.sin(angle) * (r - 6),
                            i % 3 === 0 ? 3.0 : 1.8,
                            0,
                            2 * Math.PI
                        );
                        cr.fill();
                    }
                } else if (dialStyle === 'numbers') {
                    cr.setSourceRGBA(fg[0], fg[1], fg[2], 0.85);
                    cr.selectFontFace('Sans', Cairo.FontSlant.NORMAL, Cairo.FontWeight.BOLD);
                    cr.setFontSize(Math.max(10, Math.round(r * 0.17)));
                    for (let i = 1; i <= 12; i++) {
                        const angle = (i * Math.PI) / 6 - Math.PI / 2;
                        const label = String(i);
                        const ext = cr.textExtents(label);
                        const tx = cx + Math.cos(angle) * (r - 12) - ext.width / 2 - ext.xBearing;
                        const ty = cy + Math.sin(angle) * (r - 12) + ext.height / 2;
                        cr.moveTo(tx, ty);
                        cr.showText(label);
                    }
                } else {
                    for (let i = 0; i < 4; i++) {
                        const angle = (i * Math.PI) / 2 - Math.PI / 2;
                        cr.setSourceRGBA(fg[0], fg[1], fg[2], 0.85);
                        cr.setLineWidth(2.4);
                        cr.moveTo(cx + Math.cos(angle) * (r - 10), cy + Math.sin(angle) * (r - 10));
                        cr.lineTo(cx + Math.cos(angle) * r, cy + Math.sin(angle) * r);
                        cr.stroke();
                    }
                }

                const hrAngle = (hr * Math.PI) / 6 - Math.PI / 2;
                cr.setSourceRGBA(fg[0], fg[1], fg[2], 1);
                cr.setLineWidth(isMaterial ? 6.0 : 4.2);
                cr.setLineCap(Cairo.LineCap.ROUND);
                cr.moveTo(cx, cy);
                cr.lineTo(cx + Math.cos(hrAngle) * (r * 0.50), cy + Math.sin(hrAngle) * (r * 0.50));
                cr.stroke();

                const minAngle = (min * Math.PI) / 30 - Math.PI / 2;
                cr.setSourceRGBA(isMaterial ? accent[0] : fg[0], isMaterial ? accent[1] : fg[1], isMaterial ? accent[2] : fg[2], 1);
                cr.setLineWidth(isMaterial ? 4.2 : 2.8);
                cr.moveTo(cx, cy);
                cr.lineTo(cx + Math.cos(minAngle) * (r * 0.74), cy + Math.sin(minAngle) * (r * 0.74));
                cr.stroke();

                if (showSec) {
                    const secAngle = (sec * Math.PI) / 30 - Math.PI / 2;
                    cr.setSourceRGBA(accent[0], accent[1], accent[2], 1);
                    cr.setLineWidth(1.6);
                    cr.moveTo(cx - Math.cos(secAngle) * 14, cy - Math.sin(secAngle) * 14);
                    cr.lineTo(cx + Math.cos(secAngle) * (r * 0.84), cy + Math.sin(secAngle) * (r * 0.84));
                    cr.stroke();
                }

                cr.setSourceRGBA(accent[0], accent[1], accent[2], 1);
                cr.arc(cx, cy, isMaterial ? 5 : 4, 0, 2 * Math.PI);
                cr.fill();
            } finally {
                cr.$dispose();
            }
        });

        this._analogArea = area;
        box.set_child(area);
        return box;
    }

    _createDigitalClock() {
        const box = new St.Bin({
            style_class: 'nothing-widget-pill',
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const outer = new St.BoxLayout({
            vertical: true,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const inner = new St.BoxLayout({
            vertical: false,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._digitalTimeLabel = new St.Label({
            style_class: 'nothing-digital-time',
            text: '--:--',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._digitalTimeLabel.clutter_text.set_ellipsize(Pango.EllipsizeMode.NONE);

        this._digitalAmPmLabel = new St.Label({
            style_class: 'nothing-digital-ampm',
            text: '',
            y_align: Clutter.ActorAlign.END,
        });
        this._digitalAmPmLabel.clutter_text.set_ellipsize(Pango.EllipsizeMode.NONE);

        inner.add_child(this._digitalTimeLabel);
        inner.add_child(this._digitalAmPmLabel);
        outer.add_child(inner);

        this._digitalDateLabel = new St.Label({
            style_class: 'nothing-digital-date',
            text: '',
            x_align: Clutter.ActorAlign.CENTER,
            visible: false,
        });
        outer.add_child(this._digitalDateLabel);

        box.set_child(outer);
        this._digitalBox = box;
        return box;
    }

    _createTodoCard() {
        const card = new St.BoxLayout({
            style_class: 'nothing-widget-card',
            vertical: true,
            width: 310,
        });

        const header = new St.BoxLayout({
            vertical: false,
            style: 'margin-bottom: 10px;',
        });
        const todoHeaderLbl = new St.Label({
            style_class: 'nothing-todo-header',
            text: "TODAY'S TASKS",
            x_expand: true,
            x_align: Clutter.ActorAlign.START,
        });
        todoHeaderLbl.clutter_text.set_ellipsize(Pango.EllipsizeMode.NONE);
        header.add_child(todoHeaderLbl);
        this._todoCountLabel = new St.Label({
            style_class: 'nothing-todo-count',
            text: '0/0',
            x_align: Clutter.ActorAlign.END,
        });
        header.add_child(this._todoCountLabel);
        card.add_child(header);

        this._todoListBox = new St.BoxLayout({
            vertical: true,
            style: 'margin-bottom: 8px;',
        });
        card.add_child(this._todoListBox);

        const inputRow = new St.BoxLayout({vertical: false});
        this._todoEntry = new St.Entry({
            style_class: 'nothing-todo-entry',
            hint_text: 'Add task for today...',
            can_focus: true,
            reactive: true,
            x_expand: true,
        });
        this._todoEntry.connect('button-press-event', () => {
            this._todoEntry.grab_key_focus();
            return Clutter.EVENT_STOP;
        });
        this._todoEntry.clutter_text.connect('activate', () => this._addTodoFromEntry());

        const addBtn = new St.Button({
            style_class: 'nothing-todo-add-btn',
            label: '+',
        });
        addBtn.connect('clicked', () => this._addTodoFromEntry());

        inputRow.add_child(this._todoEntry);
        inputRow.add_child(addBtn);
        card.add_child(inputRow);
        return card;
    }

    _loadTodoItems() {
        if (!this._settings)
            return [];
        try {
            const parsed = JSON.parse(this._settings.get_string('todo-items'));
            return Array.isArray(parsed) ? parsed : [];
        } catch (_e) {
            return [];
        }
    }

    _saveTodoItems(items) {
        if (!this._settings)
            return;
        this._settings.set_string('todo-items', JSON.stringify(items));
    }

    _addTodoFromEntry() {
        if (!this._todoEntry)
            return;
        const text = this._todoEntry.get_text().trim();
        if (!text)
            return;
        const items = this._loadTodoItems();
        items.push({text, done: false});
        this._todoEntry.set_text('');
        this._saveTodoItems(items);
    }

    _renderTodoList() {
        if (!this._todoListBox || !this._settings)
            return;
        this._todoListBox.destroy_all_children();

        const items = this._loadTodoItems();
        const hideDone = this._settings.get_boolean('todo-hide-completed');
        const doneCount = items.filter(i => i && i.done).length;
        this._todoCountLabel.set_text(`${doneCount}/${items.length}`);

        const visibleItems = items
            .map((item, idx) => ({item, idx}))
            .filter(({item}) => item && (!hideDone || !item.done))
            .slice(0, 6);

        if (visibleItems.length === 0) {
            this._todoListBox.add_child(new St.Label({
                style_class: 'nothing-weather-cond',
                text: items.length === 0 ? 'No tasks yet — add one below' : 'All tasks completed',
                style: 'margin: 4px 0 6px 2px;',
            }));
            return;
        }

        for (const {item, idx} of visibleItems) {
            const row = new St.BoxLayout({
                style_class: 'nothing-todo-row',
                vertical: false,
                reactive: true,
            });

            const toggleBtn = new St.Button({
                x_expand: true,
                x_align: Clutter.ActorAlign.START,
            });
            const inner = new St.BoxLayout({vertical: false});
            const check = new St.Widget({
                style_class: item.done ? 'nothing-todo-check nothing-todo-check-done' : 'nothing-todo-check',
                y_align: Clutter.ActorAlign.CENTER,
            });
            const lbl = new St.Label({
                style_class: item.done ? 'nothing-todo-text-done' : 'nothing-todo-text',
                text: String(item.text).slice(0, 34),
                y_align: Clutter.ActorAlign.CENTER,
            });
            inner.add_child(check);
            inner.add_child(lbl);
            toggleBtn.set_child(inner);
            toggleBtn.connect('clicked', () => {
                const updated = this._loadTodoItems();
                if (updated[idx]) {
                    updated[idx].done = !updated[idx].done;
                    this._saveTodoItems(updated);
                }
            });

            const delBtn = new St.Button({
                style_class: 'nothing-todo-del',
                label: '×',
                y_align: Clutter.ActorAlign.CENTER,
            });
            delBtn.connect('clicked', () => {
                const updated = this._loadTodoItems();
                updated.splice(idx, 1);
                this._saveTodoItems(updated);
            });

            row.add_child(toggleBtn);
            row.add_child(delBtn);
            this._todoListBox.add_child(row);
        }
    }

    _createDateCard() {
        const card = new St.BoxLayout({
            style_class: 'nothing-widget-card',
            vertical: true,
            width: 170,
            height: 170,
        });

        const topRow = new St.BoxLayout({vertical: false});
        this._dateMonthLabel = new St.Label({
            style_class: 'nothing-date-month',
            text: 'DEC',
            x_expand: true,
            x_align: Clutter.ActorAlign.START,
        });
        this._dateDayLabel = new St.Label({
            style_class: 'nothing-date-day',
            text: 'Sat',
            x_align: Clutter.ActorAlign.END,
        });
        topRow.add_child(this._dateMonthLabel);
        topRow.add_child(this._dateDayLabel);

        this._dateNumLabel = new St.Label({
            style_class: 'nothing-date-num',
            text: '12',
            x_expand: true,
            y_expand: true,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });

        card.add_child(topRow);
        card.add_child(this._dateNumLabel);
        return card;
    }

    _createSystemCard() {
        const card = new St.BoxLayout({
            style_class: 'nothing-widget-card',
            vertical: true,
            width: 184,
        });

        card.add_child(new St.Label({
            style_class: 'nothing-sys-title',
            text: 'SYSTEM',
            style: 'margin-bottom: 8px;',
        }));

        const makeRow = (name, isAccent = false) => {
            const row = new St.BoxLayout({
                style_class: 'nothing-sys-row',
                vertical: true,
                style: 'margin-bottom: 6px; spacing: 4px;',
            });
            const top = new St.BoxLayout({vertical: false});
            top.add_child(new St.Label({
                style_class: 'nothing-sys-label',
                text: name,
                x_expand: true,
                x_align: Clutter.ActorAlign.START,
            }));
            const val = new St.Label({
                style_class: isAccent ? 'nothing-sys-value-red' : 'nothing-sys-value',
                text: '--%',
                x_align: Clutter.ActorAlign.END,
            });
            top.add_child(val);
            row.add_child(top);

            const barBg = new St.Widget({
                style_class: 'nothing-sys-bar-bg',
                height: 3,
                x_expand: true,
            });
            const barFill = new St.Widget({
                style_class: isAccent ? 'nothing-sys-bar-fill-accent' : 'nothing-sys-bar-fill',
                height: 3,
                width: 0,
            });
            barBg.add_child(barFill);
            row.add_child(barBg);

            card.add_child(row);
            return {row, val, barBg, barFill};
        };

        const bat = makeRow('BAT', true);
        const cpu = makeRow('CPU');
        const ram = makeRow('RAM');
        const disk = makeRow('DISK');
        this._batRow = bat.row;
        this._batVal = bat.val;
        this._batBarBg = bat.barBg;
        this._batBarFill = bat.barFill;
        this._cpuRow = cpu.row;
        this._cpuVal = cpu.val;
        this._cpuBarBg = cpu.barBg;
        this._cpuBarFill = cpu.barFill;
        this._ramRow = ram.row;
        this._ramVal = ram.val;
        this._ramBarBg = ram.barBg;
        this._ramBarFill = ram.barFill;
        this._diskRow = disk.row;
        this._diskVal = disk.val;
        this._diskBarBg = disk.barBg;
        this._diskBarFill = disk.barFill;
        return card;
    }

    _createWeatherCard() {
        const card = new St.BoxLayout({
            style_class: 'nothing-widget-card',
            vertical: true,
            width: 356,
        });

        const top = new St.BoxLayout({vertical: false, style: 'margin-bottom: 6px;'});
        const left = new St.BoxLayout({vertical: false, x_expand: true});
        this._weatherIcon = new St.Icon({
            icon_name: 'weather-few-clouds-symbolic',
            icon_size: 36,
            style: 'margin-right: 10px;',
        });
        this._weatherTemp = new St.Label({
            style_class: 'nothing-weather-temp',
            text: '--°',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._weatherTemp.clutter_text.set_ellipsize(Pango.EllipsizeMode.NONE);

        this._weatherHL = new St.Label({
            style_class: 'nothing-weather-hl',
            text: '',
            style: 'margin-left: 10px;',
            y_align: Clutter.ActorAlign.CENTER,
        });
        left.add_child(this._weatherIcon);
        left.add_child(this._weatherTemp);
        left.add_child(this._weatherHL);

        const right = new St.BoxLayout({vertical: true, x_align: Clutter.ActorAlign.END});
        this._weatherCity = new St.Label({
            style_class: 'nothing-weather-city',
            text: 'Loading...',
            x_align: Clutter.ActorAlign.END,
        });
        this._weatherCond = new St.Label({
            style_class: 'nothing-weather-cond',
            text: 'Weather',
            x_align: Clutter.ActorAlign.END,
        });
        right.add_child(this._weatherCity);
        right.add_child(this._weatherCond);

        top.add_child(left);
        top.add_child(right);
        card.add_child(top);

        this._weatherDetailsLabel = new St.Label({
            style_class: 'nothing-weather-details',
            text: '',
            style: 'margin-bottom: 10px;',
        });
        card.add_child(this._weatherDetailsLabel);

        this._forecastRow = new St.BoxLayout({
            vertical: false,
            x_expand: true,
        });
        card.add_child(this._forecastRow);
        return card;
    }

    _createMediaCard() {
        const card = new St.BoxLayout({
            style_class: 'nothing-widget-card',
            vertical: true,
            width: 368,
            style: 'spacing: 10px;',
        });

        // Top row: Album art + platform badge + title/artist (tap to open lyrics!)
        const topRowBtn = new St.Button({
            x_expand: true,
            style_class: 'nothing-media-header-btn',
        });
        const topRow = new St.BoxLayout({
            vertical: false,
            style: 'spacing: 10px;',
            x_expand: true,
        });

        this._mediaArtBin = new St.Bin({
            style_class: 'nothing-media-art-md',
            width: 54,
            height: 54,
            child: new St.Icon({icon_name: 'audio-x-generic-symbolic', icon_size: 24}),
        });

        const info = new St.BoxLayout({
            vertical: true,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
            style: 'spacing: 2px;',
        });

        this._mediaPlatformRow = new St.BoxLayout({vertical: false, style: 'spacing: 5px;'});
        this._mediaPlatformIcon = new St.Icon({
            icon_name: 'audio-x-generic-symbolic',
            icon_size: 13,
        });
        this._mediaPlatformLabel = new St.Label({
            style_class: 'nothing-media-platform-lbl',
            text: 'MEDIA · TAP FOR LYRICS',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._mediaPlatformRow.add_child(this._mediaPlatformIcon);
        this._mediaPlatformRow.add_child(this._mediaPlatformLabel);

        this._mediaTitle = new St.Label({
            style_class: 'nothing-media-title',
            text: 'Nothing Playing',
        });
        this._mediaTitle.clutter_text.set_ellipsize(Pango.EllipsizeMode.END);
        this._mediaArtist = new St.Label({
            style_class: 'nothing-media-artist',
            text: 'No active media player',
        });
        this._mediaArtist.clutter_text.set_ellipsize(Pango.EllipsizeMode.END);

        info.add_child(this._mediaPlatformRow);
        info.add_child(this._mediaTitle);
        info.add_child(this._mediaArtist);

        topRow.add_child(this._mediaArtBin);
        topRow.add_child(info);
        topRowBtn.set_child(topRow);
        topRowBtn.connect('clicked', () => {
            if (!this._settings?.get_boolean('media-enable-lyrics'))
                return;
            this._mediaLyricsOpen = !this._mediaLyricsOpen;
            this._syncDesktopLyricsVisibility();
        });
        card.add_child(topRowBtn);

        // Progress bar + time
        this._mediaProgressWrap = new St.BoxLayout({vertical: true, style: 'spacing: 4px;'});
        const progTrackBtn = new St.Button({
            style_class: 'nothing-media-progress-track',
            x_expand: true,
        });
        const progBg = new St.Widget({
            style_class: 'nothing-media-progress-bg',
            height: 4,
            x_expand: true,
        });
        this._mediaProgressFill = new St.Widget({
            style_class: 'nothing-media-progress-fill',
            height: 4,
            width: 0,
        });
        progBg.add_child(this._mediaProgressFill);
        progTrackBtn.set_child(progBg);
        this._mediaProgressBg = progBg;
        progTrackBtn.connect('clicked', () => {
            if (this._mediaState?.canSeek && this._mediaState.lengthMs > 0) {
                const [, px] = global.get_pointer();
                const [ax] = progBg.get_transformed_position();
                const w = progBg.width || 1;
                const frac = Math.max(0, Math.min(1, (px - ax) / w));
                this._mediaManager?.seekToMs(frac * this._mediaState.lengthMs);
            }
        });
        this._mediaTimeLabel = new St.Label({
            style_class: 'nothing-topbar-muted',
            text: '0:00 / 0:00',
            x_align: Clutter.ActorAlign.END,
        });
        this._mediaProgressWrap.add_child(progTrackBtn);
        this._mediaProgressWrap.add_child(this._mediaTimeLabel);
        card.add_child(this._mediaProgressWrap);

        // Controls row
        const controls = new St.BoxLayout({
            vertical: false,
            y_align: Clutter.ActorAlign.CENTER,
            style: 'spacing: 6px;',
        });

        this._mediaShuffleBtn = new St.Button({
            style_class: 'nothing-topbar-mini-btn',
            child: new St.Icon({icon_name: 'media-playlist-shuffle-symbolic', icon_size: 13}),
        });
        this._mediaShuffleBtn.connect('clicked', () => this._mediaManager?.toggleShuffle());

        const prevBtn = new St.Button({
            style_class: 'nothing-media-btn',
            child: new St.Icon({icon_name: 'media-skip-backward-symbolic', icon_size: 15}),
        });
        prevBtn.connect('clicked', () => this._mediaManager?.callMethod('Previous'));

        this._playIcon = new St.Icon({icon_name: 'media-playback-start-symbolic', icon_size: 17});
        this._mediaPlayBtn = new St.Button({
            style_class: 'nothing-media-btn-play',
            child: this._playIcon,
        });
        this._mediaPlayBtn.connect('clicked', () => this._mediaManager?.callMethod('PlayPause'));

        const nextBtn = new St.Button({
            style_class: 'nothing-media-btn',
            child: new St.Icon({icon_name: 'media-skip-forward-symbolic', icon_size: 15}),
        });
        nextBtn.connect('clicked', () => this._mediaManager?.callMethod('Next'));

        this._mediaLoopBtn = new St.Button({
            style_class: 'nothing-topbar-mini-btn',
            child: new St.Icon({icon_name: 'media-playlist-repeat-symbolic', icon_size: 13}),
        });
        this._mediaLoopBtn.connect('clicked', () => this._mediaManager?.cycleLoopStatus());

        const spacer = new St.Widget({x_expand: true});

        this._mediaRaiseBtn = new St.Button({
            label: 'Open',
            style_class: 'nothing-topbar-mini-btn',
        });
        this._mediaRaiseBtn.connect('clicked', () => this._mediaManager?.raisePlayer());

        this._mediaLyricsBtn = new St.Button({
            label: 'Lyrics',
            style_class: 'nothing-topbar-mini-btn',
        });
        this._mediaLyricsBtn.connect('clicked', () => {
            this._mediaLyricsOpen = !this._mediaLyricsOpen;
            this._syncDesktopLyricsVisibility();
        });

        controls.add_child(this._mediaShuffleBtn);
        controls.add_child(prevBtn);
        controls.add_child(this._mediaPlayBtn);
        controls.add_child(nextBtn);
        controls.add_child(this._mediaLoopBtn);
        controls.add_child(spacer);
        controls.add_child(this._mediaRaiseBtn);
        controls.add_child(this._mediaLyricsBtn);
        card.add_child(controls);

        // Expandable Synced Lyrics Drawer
        this._mediaLyricsWrap = new St.BoxLayout({
            vertical: true,
            style_class: 'nothing-lyrics-panel',
            visible: false,
        });
        this._mediaLyricsScroll = new St.ScrollView({
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            style: 'max-height: 165px;',
        });
        this._mediaLyricsBox = new St.BoxLayout({
            vertical: true,
            style: 'spacing: 4px;',
            x_expand: true,
        });
        this._mediaLyricsScroll.set_child(this._mediaLyricsBox);
        this._mediaLyricsWrap.add_child(this._mediaLyricsScroll);
        card.add_child(this._mediaLyricsWrap);

        return card;
    }

    _syncDesktopLyricsVisibility() {
        if (!this._mediaLyricsWrap)
            return;
        const enabled = this._settings?.get_boolean('media-enable-lyrics') ?? true;
        const show = enabled && this._mediaLyricsOpen && Boolean(this._mediaState?.active);
        this._mediaLyricsWrap.visible = show;
        if (this._mediaLyricsBtn) {
            this._mediaLyricsBtn.style_class = show
                ? 'nothing-topbar-accent-btn'
                : 'nothing-topbar-mini-btn';
        }
        if (show)
            this._loadDesktopLyrics();
    }

    _loadDesktopLyrics() {
        if (!this._mediaManager || !this._mediaLyricsBox || !this._mediaState)
            return;
        const key = this._mediaManager.getTrackKey(this._mediaState);
        if (!key)
            return;
        if (this._mediaLyricsTrackKey === key && this._mediaLyricsData?.status === 'ok') {
            this._highlightDesktopLyrics(this._mediaState.positionMs || 0);
            return;
        }
        this._mediaLyricsTrackKey = key;
        this._mediaManager.fetchLyrics(this._mediaState, res => {
            if (!this._mediaLyricsBox || this._mediaLyricsTrackKey !== key)
                return;
            this._mediaLyricsData = res;
            this._renderDesktopLyrics(res);
        });
    }

    _renderDesktopLyrics(res) {
        if (!this._mediaLyricsBox)
            return;
        this._mediaLyricsBox.destroy_all_children();
        this._mediaLyricRows = [];

        if (!res || res.status === 'loading') {
            this._mediaLyricsBox.add_child(new St.Label({
                text: 'Fetching lyrics...',
                style_class: 'nothing-topbar-muted',
            }));
            return;
        }
        if (res.status !== 'ok' || !res.lines?.length) {
            this._mediaLyricsBox.add_child(new St.Label({
                text: 'No lyrics found for this track',
                style_class: 'nothing-topbar-muted',
            }));
            return;
        }

        for (const line of res.lines) {
            const lineBtn = new St.Button({
                style_class: 'nothing-lyric-line-btn',
                x_expand: true,
                x_align: Clutter.ActorAlign.START,
            });
            const lbl = new St.Label({
                text: line.text,
                style_class: 'nothing-lyric-line',
            });
            lbl.clutter_text.set_line_wrap(true);
            lineBtn.set_child(lbl);
            if (line.timeMs !== null) {
                lineBtn.connect('clicked', () => {
                    this._mediaManager?.seekToMs(line.timeMs);
                });
            }
            this._mediaLyricsBox.add_child(lineBtn);
            this._mediaLyricRows.push({btn: lineBtn, lbl, timeMs: line.timeMs});
        }
        this._highlightDesktopLyrics(this._mediaState?.positionMs || 0);
    }

    _highlightDesktopLyrics(positionMs) {
        if (!this._mediaLyricsData?.synced || this._mediaLyricRows.length === 0)
            return;
        const activeIdx = findActiveLyricIndex(this._mediaLyricsData.lines, positionMs);
        this._mediaLyricRows.forEach((row, idx) => {
            row.lbl.style_class = idx === activeIdx
                ? 'nothing-lyric-line-active'
                : idx < activeIdx
                    ? 'nothing-lyric-line-past'
                    : 'nothing-lyric-line';
        });
        if (activeIdx >= 0 && this._mediaLyricsScroll) {
            try {
                const adj = this._mediaLyricsScroll.get_vadjustment?.()
                    ?? this._mediaLyricsScroll.vadjustment;
                if (adj) {
                    const row = this._mediaLyricRows[activeIdx].btn;
                    const target = Math.max(0, row.y - adj.page_size * 0.35);
                    adj.set_value(Math.min(adj.upper - adj.page_size, target));
                }
            } catch (_e) {
                // Ignore scroll adjustment errors
            }
        }
    }

    _startTimers() {
        this._updateClockAndDate();
        this._updateSystem();
        // Quick second sample 250ms after startup so CPU% populates immediately instead of waiting 3s
        this._timers.push(GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
            if (!this._container)
                return GLib.SOURCE_REMOVE;
            this._updateSystem();
            return GLib.SOURCE_REMOVE;
        }));
        this._updateWeather();
        this._mediaManager?.poll();

        this._timers.push(GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
            if (!this._container)
                return GLib.SOURCE_REMOVE;
            this._updateClockAndDate();
            if (this._mediaState?.status === 'Playing' && this._mediaManager) {
                const live = this._mediaManager.getState();
                this._updateLiveMediaProgress(live);
                this._topBar?.updateMedia(live);
            }
            return GLib.SOURCE_CONTINUE;
        }));

        this._restartSystemTimer();
        this._restartWeatherTimer();
    }

    _restartSystemTimer() {
        if (this._sysTimerId) {
            GLib.source_remove(this._sysTimerId);
            this._sysTimerId = 0;
        }
        if (!this._settings)
            return;
        const interval = Math.max(1, Math.min(10, this._settings.get_int('system-interval') || 3));
        this._sysTimerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, interval, () => {
            if (!this._container) {
                this._sysTimerId = 0;
                return GLib.SOURCE_REMOVE;
            }
            this._updateSystem();
            this._mediaManager?.poll();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _restartWeatherTimer() {
        if (this._weatherTimerId) {
            GLib.source_remove(this._weatherTimerId);
            this._weatherTimerId = 0;
        }
        if (!this._settings)
            return;
        const mins = Math.max(10, Math.min(180, this._settings.get_int('weather-interval') || 30));
        this._weatherTimerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, mins * 60, () => {
            if (!this._container) {
                this._weatherTimerId = 0;
                return GLib.SOURCE_REMOVE;
            }
            this._updateWeather();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _updateClockAndDate() {
        if (!this._container || !this._settings)
            return;
        if (this._analogArea && this._widgets.analog.visible)
            this._analogArea.queue_repaint();

        const now = GLib.DateTime.new_now_local();
        const use24 = this._settings.get_boolean('digital-24h');
        const showSec = this._settings.get_boolean('digital-show-seconds');
        const showSubDate = this._settings.get_boolean('digital-show-date');
        const hr24 = now.get_hour();
        const min = String(now.get_minute()).padStart(2, '0');
        const sec = String(now.get_seconds()).padStart(2, '0');

        if (use24) {
            const hrStr = String(hr24).padStart(2, '0');
            this._digitalTimeLabel.set_text(showSec ? `${hrStr}:${min}:${sec}` : `${hrStr}:${min}`);
            this._digitalAmPmLabel.visible = false;
        } else {
            const ampm = hr24 >= 12 ? 'PM' : 'AM';
            const hrStr = String(hr24 % 12 || 12).padStart(2, '0');
            this._digitalTimeLabel.set_text(showSec ? `${hrStr}:${min}:${sec}` : `${hrStr}:${min}`);
            this._digitalAmPmLabel.set_text(ampm);
            this._digitalAmPmLabel.visible = true;
        }

        if (this._digitalDateLabel) {
            this._digitalDateLabel.visible = showSubDate;
            if (showSubDate)
                this._digitalDateLabel.set_text(now.format('%a, %b %e').trim());
        }

        this._digitalBox?.queue_relayout();

        this._dateDayLabel.set_text(now.format('%a'));
        this._dateNumLabel.set_text(String(now.get_day_of_month()));
        this._dateMonthLabel.set_text(now.format('%b').toUpperCase());
    }

    _setBarPct(bg, fill, pct) {
        if (!bg || !fill)
            return;
        const w = bg.width || 132;
        const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
        fill.width = Math.round((w * clamped) / 100);
    }

    _updateSystem() {
        if (!this._container)
            return;

        let bat = 'AC';
        let batPct = 100;
        for (const name of ['BAT0', 'BAT1', 'BATT']) {
            const cap = readTextFile(`/sys/class/power_supply/${name}/capacity`);
            if (cap !== null) {
                batPct = Number(cap) || 0;
                bat = `${cap}%`;
                break;
            }
        }
        this._batVal.set_text(bat);
        this._setBarPct(this._batBarBg, this._batBarFill, batPct);

        const stat = readTextFile('/proc/stat');
        if (stat) {
            const parts = stat.split('\n')[0].trim().split(/\s+/).slice(1).map(Number);
            const idle = (parts[3] || 0) + (parts[4] || 0);
            const total = parts.reduce((a, b) => a + b, 0);
            if (this._prevCpu) {
                const dTotal = total - this._prevCpu.total;
                const dIdle = idle - this._prevCpu.idle;
                const pct = dTotal > 0 ? Math.round(((dTotal - dIdle) / dTotal) * 100) : 0;
                this._cpuVal.set_text(`${pct}%`);
                this._setBarPct(this._cpuBarBg, this._cpuBarFill, pct);
            }
            this._prevCpu = {total, idle};
        }

        const mem = readTextFile('/proc/meminfo');
        if (mem) {
            const totalM = mem.match(/MemTotal:\s+(\d+)/);
            const availM = mem.match(/MemAvailable:\s+(\d+)/);
            if (totalM && availM) {
                const t = Number(totalM[1]);
                const a = Number(availM[1]);
                const pct = Math.round(((t - a) / t) * 100);
                this._ramVal.set_text(`${pct}%`);
                this._setBarPct(this._ramBarBg, this._ramBarFill, pct);
            }
        }

        let diskStr = '--%';
        try {
            const rootFile = Gio.File.new_for_path('/');
            const info = rootFile.query_filesystem_info('filesystem::size,filesystem::free', null);
            const totalBytes = info.get_attribute_uint64('filesystem::size');
            const freeBytes = info.get_attribute_uint64('filesystem::free');
            if (totalBytes > 0) {
                const usedPct = Math.round(((totalBytes - freeBytes) / totalBytes) * 100);
                diskStr = `${usedPct}%`;
                if (this._diskVal)
                    this._diskVal.set_text(diskStr);
                this._setBarPct(this._diskBarBg, this._diskBarFill, usedPct);
            }
        } catch (_e) {
            // Ignore filesystem query error
        }

        this._topBar?.updateStats({
            cpu: this._cpuVal.get_text(),
            ram: this._ramVal.get_text(),
            bat,
            disk: diskStr,
        });
    }

    _weatherIconForText(descRaw) {
        const desc = String(descRaw || '').toLowerCase();
        if (desc.includes('thunder') || desc.includes('storm'))
            return 'weather-storm-symbolic';
        if (desc.includes('snow') || desc.includes('sleet') || desc.includes('blizzard'))
            return 'weather-snow-symbolic';
        if (desc.includes('rain') || desc.includes('shower') || desc.includes('drizzle'))
            return 'weather-showers-symbolic';
        if (desc.includes('fog') || desc.includes('mist') || desc.includes('haze'))
            return 'weather-fog-symbolic';
        if (desc.includes('sun') || desc.includes('clear'))
            return 'weather-clear-symbolic';
        if (desc.includes('cloud') || desc.includes('overcast'))
            return 'weather-overcast-symbolic';
        return 'weather-few-clouds-symbolic';
    }

    _weatherDescForWmo(code) {
        if (code === 0)
            return ['Clear Sky', 'weather-clear-symbolic'];
        if ([1, 2].includes(code))
            return ['Partly Cloudy', 'weather-few-clouds-symbolic'];
        if (code === 3)
            return ['Overcast', 'weather-overcast-symbolic'];
        if ([45, 48].includes(code))
            return ['Foggy', 'weather-fog-symbolic'];
        if ([51, 53, 55, 61, 63, 65, 80, 81, 82].includes(code))
            return ['Rain', 'weather-showers-symbolic'];
        if ([71, 73, 75, 85, 86].includes(code))
            return ['Snow', 'weather-snow-symbolic'];
        if ([95, 96, 99].includes(code))
            return ['Thunderstorm', 'weather-storm-symbolic'];
        return ['Cloudy', 'weather-few-clouds-symbolic'];
    }

    _renderForecastDays(days) {
        if (!this._forecastRow)
            return;
        this._forecastRow.destroy_all_children();
        const dayNames = ['TODAY', 'TMR', 'DAY 3'];
        for (let i = 0; i < Math.min(3, days.length); i++) {
            const col = new St.BoxLayout({
                vertical: true,
                x_expand: true,
                x_align: Clutter.ActorAlign.CENTER,
            });
            col.add_child(new St.Label({
                style_class: 'nothing-forecast-day',
                text: dayNames[i],
                x_align: Clutter.ActorAlign.CENTER,
            }));
            col.add_child(new St.Label({
                style_class: 'nothing-forecast-temp',
                text: `${days[i].max}° / ${days[i].min}°`,
                x_align: Clutter.ActorAlign.CENTER,
            }));
            this._forecastRow.add_child(col);
        }
    }

    _updateWeather() {
        if (!this._soupSession || !this._cancellable || this._cancellable.is_cancelled() || !this._settings)
            return;

        const loc = this._settings.get_string('weather-location').trim();
        const unit = this._settings.get_string('weather-unit') || 'C';
        const isF = unit === 'F';
        const url = loc
            ? `https://wttr.in/${encodeURIComponent(loc)}?format=j1`
            : 'https://wttr.in/?format=j1';

        const msg = Soup.Message.new('GET', url);
        msg.request_headers.append('User-Agent', 'GNOME-Widgets/3.0');
        this._soupSession.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, this._cancellable, (session, res) => {
            if (!this._container || !this._cancellable || this._cancellable.is_cancelled())
                return;
            try {
                if (msg.status_code !== 200)
                    throw new Error(`HTTP ${msg.status_code}`);
                const bytes = session.send_and_read_finish(res);
                const rawBytes = bytes ? bytes.get_data() : null;
                if (!rawBytes)
                    throw new Error('Empty weather response');
                const data = JSON.parse(new TextDecoder().decode(rawBytes));
                const cur = data.current_condition[0];
                const area = data.nearest_area[0];
                const today = data.weather[0];

                const temp = isF ? cur.temp_F : cur.temp_C;
                const feels = isF ? cur.FeelsLikeF : cur.FeelsLikeC;
                const maxT = isF ? today.maxtempF : today.maxtempC;
                const minT = isF ? today.mintempF : today.mintempC;

                this._weatherTemp.set_text(`${temp}°`);
                this._weatherCond.set_text(cur.weatherDesc[0].value);
                this._weatherCity.set_text(loc || area.areaName[0].value);
                this._weatherHL.set_text(`↑ ${maxT}°\n↓ ${minT}°`);
                this._weatherIcon.set_icon_name(this._weatherIconForText(cur.weatherDesc[0].value));

                if (this._weatherDetailsLabel) {
                    const wind = isF ? `${cur.windspeedMiles} mph` : `${cur.windspeedKmph} km/h`;
                    this._weatherDetailsLabel.set_text(`Feels ${feels}° · Humidity ${cur.humidity}% · Wind ${wind}`);
                }

                this._renderForecastDays(
                    data.weather.slice(0, 3).map(w => ({
                        max: isF ? w.maxtempF : w.maxtempC,
                        min: isF ? w.mintempF : w.mintempC,
                    }))
                );
            } catch (_e) {
                this._fetchWeatherFallback(loc, isF);
            }
        });
    }

    _fetchWeatherFallback(loc, isF) {
        if (!this._soupSession || !this._cancellable || this._cancellable.is_cancelled())
            return;

        const fetchMeteo = (lat, lon, cityLabel) => {
            const tUnit = isF ? 'fahrenheit' : 'celsius';
            const wUnit = isF ? 'mph' : 'kmh';
            const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min&temperature_unit=${tUnit}&wind_speed_unit=${wUnit}&forecast_days=3&timezone=auto`;
            const m = Soup.Message.new('GET', url);
            this._soupSession.send_and_read_async(m, GLib.PRIORITY_DEFAULT, this._cancellable, (s, r) => {
                if (!this._container || !this._cancellable || this._cancellable.is_cancelled())
                    return;
                try {
                    const b = s.send_and_read_finish(r)?.get_data();
                    if (!b)
                        throw new Error('Empty Open-Meteo');
                    const d = JSON.parse(new TextDecoder().decode(b));
                    const cur = d.current;
                    const daily = d.daily;
                    const [desc, icon] = this._weatherDescForWmo(cur.weather_code);
                    this._weatherTemp.set_text(`${Math.round(cur.temperature_2m)}°`);
                    this._weatherCond.set_text(desc);
                    this._weatherCity.set_text(cityLabel || 'Local');
                    this._weatherHL.set_text(`↑ ${Math.round(daily.temperature_2m_max[0])}°\n↓ ${Math.round(daily.temperature_2m_min[0])}°`);
                    this._weatherIcon.set_icon_name(icon);
                    if (this._weatherDetailsLabel) {
                        const unitLbl = isF ? 'mph' : 'km/h';
                        this._weatherDetailsLabel.set_text(
                            `Feels ${Math.round(cur.apparent_temperature)}° · Humidity ${cur.relative_humidity_2m}% · Wind ${Math.round(cur.wind_speed_10m)} ${unitLbl}`
                        );
                    }
                    const days = [];
                    for (let i = 0; i < Math.min(3, daily.temperature_2m_max.length); i++) {
                        days.push({
                            max: Math.round(daily.temperature_2m_max[i]),
                            min: Math.round(daily.temperature_2m_min[i]),
                        });
                    }
                    this._renderForecastDays(days);
                } catch (_err) {
                    if (this._container) {
                        this._weatherCity.set_text(loc || 'Offline');
                        this._weatherCond.set_text('Weather unavailable');
                    }
                }
            });
        };

        if (loc) {
            const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(loc)}&count=1`;
            const gm = Soup.Message.new('GET', geoUrl);
            this._soupSession.send_and_read_async(gm, GLib.PRIORITY_DEFAULT, this._cancellable, (s, r) => {
                if (!this._container || !this._cancellable || this._cancellable.is_cancelled())
                    return;
                try {
                    const b = s.send_and_read_finish(r)?.get_data();
                    const g = b ? JSON.parse(new TextDecoder().decode(b)) : null;
                    const hit = g?.results?.[0];
                    if (hit)
                        fetchMeteo(hit.latitude, hit.longitude, hit.name || loc);
                    else
                        throw new Error('Location not found');
                } catch (_err) {
                    if (this._container) {
                        this._weatherCity.set_text(loc);
                        this._weatherCond.set_text('Weather unavailable');
                    }
                }
            });
        } else {
            const ipm = Soup.Message.new('GET', 'https://ipwho.is/');
            this._soupSession.send_and_read_async(ipm, GLib.PRIORITY_DEFAULT, this._cancellable, (s, r) => {
                if (!this._container || !this._cancellable || this._cancellable.is_cancelled())
                    return;
                try {
                    const b = s.send_and_read_finish(r)?.get_data();
                    const ip = b ? JSON.parse(new TextDecoder().decode(b)) : null;
                    if (ip && ip.latitude && ip.longitude)
                        fetchMeteo(ip.latitude, ip.longitude, ip.city || 'Local');
                    else
                        throw new Error('IP lookup failed');
                } catch (_err) {
                    if (this._container) {
                        this._weatherCity.set_text('Offline');
                        this._weatherCond.set_text('Weather unavailable');
                    }
                }
            });
        }
    }

    _updateLiveMediaProgress(state) {
        if (!state)
            return;
        const showProg = this._settings?.get_boolean('media-show-progress') ?? true;
        if (this._mediaProgressWrap)
            this._mediaProgressWrap.visible = showProg && state.active;

        if (this._mediaProgressFill && this._mediaProgressBg) {
            const w = this._mediaProgressBg.width || 336;
            const frac = state.lengthMs > 0 ? Math.max(0, Math.min(1, state.positionMs / state.lengthMs)) : 0;
            this._mediaProgressFill.width = Math.round(w * frac);
        }
        if (this._mediaTimeLabel) {
            this._mediaTimeLabel.set_text(
                state.lengthMs > 0
                    ? `${formatDuration(state.positionMs)} / ${formatDuration(state.lengthMs)}`
                    : formatDuration(state.positionMs)
            );
        }
        if (this._mediaLyricsOpen)
            this._highlightDesktopLyrics(state.positionMs || 0);
    }

    _onMediaStateChanged(state) {
        if (!this._container || !state)
            return;
        this._mediaState = state;
        this._applyWidgetVisibility();
        this._topBar?.updateMedia(state);

        const showArt = this._settings?.get_boolean('media-show-art') ?? true;
        const showPlat = this._settings?.get_boolean('media-show-platform') ?? true;
        const usePlatAccent = this._settings?.get_boolean('media-platform-accent') ?? true;
        const accentColor = usePlatAccent && state.platform?.color ? state.platform.color : null;

        this._mediaTitle.set_text(state.title || 'Nothing Playing');
        const subtitle = state.album ? `${state.artist} · ${state.album}` : (state.artist || 'No active media player');
        this._mediaArtist.set_text(subtitle);

        this._playIcon.set_icon_name(
            state.status === 'Playing'
                ? 'media-playback-pause-symbolic'
                : 'media-playback-start-symbolic'
        );

        if (this._mediaPlatformRow)
            this._mediaPlatformRow.visible = showPlat;
        if (this._mediaPlatformIcon && state.platform?.gicon)
            this._mediaPlatformIcon.gicon = state.platform.gicon;
        if (this._mediaPlatformLabel && state.platform) {
            const hint = this._settings?.get_boolean('media-enable-lyrics') ? ' · TAP FOR LYRICS' : '';
            this._mediaPlatformLabel.set_text(`${state.platform.label.toUpperCase()}${hint}`);
            this._mediaPlatformLabel.style = accentColor ? `color: ${accentColor};` : '';
        }

        if (this._mediaArtBin) {
            this._mediaArtBin.visible = showArt;
            if (showArt && state.artFileUrl) {
                this._mediaArtBin.set_child(null);
                this._mediaArtBin.style = `background-image: url("${state.artFileUrl}"); background-size: cover; background-position: center;`;
            } else {
                this._mediaArtBin.style = '';
                this._mediaArtBin.set_child(new St.Icon({
                    gicon: state.platform?.gicon || Gio.ThemedIcon.new('audio-x-generic-symbolic'),
                    icon_size: 24,
                }));
            }
        }

        if (this._mediaPlayBtn)
            this._mediaPlayBtn.style = accentColor ? `background-color: ${accentColor};` : '';
        if (this._mediaProgressFill)
            this._mediaProgressFill.style = accentColor ? `background-color: ${accentColor};` : '';

        if (this._mediaShuffleBtn) {
            this._mediaShuffleBtn.visible = state.shuffle !== null;
            this._mediaShuffleBtn.style_class = state.shuffle ? 'nothing-topbar-accent-btn' : 'nothing-topbar-mini-btn';
        }
        if (this._mediaLoopBtn) {
            this._mediaLoopBtn.visible = state.loopStatus !== null;
            this._mediaLoopBtn.style_class = state.loopStatus && state.loopStatus !== 'None'
                ? 'nothing-topbar-accent-btn'
                : 'nothing-topbar-mini-btn';
        }
        if (this._mediaRaiseBtn)
            this._mediaRaiseBtn.visible = Boolean(state.active);

        this._updateLiveMediaProgress(state);

        if (this._mediaLyricsOpen) {
            if (!state.active) {
                this._mediaLyricsOpen = false;
                this._syncDesktopLyricsVisibility();
            } else {
                const key = this._mediaManager?.getTrackKey(state) || '';
                if (key !== this._mediaLyricsTrackKey)
                    this._loadDesktopLyrics();
            }
        }
    }

    _updateMedia() {
        this._mediaManager?.poll();
    }

    _mprisCall(method) {
        this._mediaManager?.callMethod(method);
    }
}
