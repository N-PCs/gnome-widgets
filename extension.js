import Cairo from 'gi://cairo';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import Soup from 'gi://Soup?version=3.0';
import St from 'gi://St';

import {Extension, InjectionManager} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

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
        this._prevCpu = null;
        this._mprisBusName = null;
        this._mediaActive = false;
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
        this._todoListBox = null;
        this._todoEntry = null;
        this._mprisBusName = null;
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

            this._bindSettings();
            this._applyAllSettings();
            this._updateContainerVisibility();
            this._topBar = new GnomeWidgetsTopBarManager(this, this._settings, {
                mprisCall: method => this._mprisCall(method),
            });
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

        watch('show-date', () => this._applyWidgetVisibility());
        watch('date-show-month', () => this._applyDateOptions());

        watch('show-weather', () => this._applyWidgetVisibility());
        watch('weather-location', () => this._updateWeather());
        watch('weather-unit', () => this._updateWeather());
        watch('weather-show-forecast', () => this._applyWeatherOptions());
        watch('weather-refresh-nonce', () => this._updateWeather());

        watch('show-system', () => this._applyWidgetVisibility());
        watch('system-show-bat', () => this._applySystemOptions());
        watch('system-show-cpu', () => this._applySystemOptions());
        watch('system-show-ram', () => this._applySystemOptions());
        watch('system-interval', () => this._restartSystemTimer());

        watch('show-media', () => {
            this._applyWidgetVisibility();
            if (this._settings?.get_boolean('show-media'))
                this._updateMedia();
        });
        watch('media-hide-idle', () => this._applyWidgetVisibility());

        watch('show-todo', () => this._applyWidgetVisibility());
        watch('todo-hide-completed', () => this._renderTodoList());
        watch('todo-items', () => this._renderTodoList());
    }

    _applyAllSettings() {
        this._applyThemeClasses();
        this._applyAnalogSize();
        this._applyDateOptions();
        this._applyWeatherOptions();
        this._applySystemOptions();
        this._renderTodoList();
        this._applyWidgetVisibility();
        this._applyAllWidgetScales();
    }

    _applyThemeClasses() {
        if (!this._container || !this._settings)
            return;
        const flavour = this._settings.get_string('flavour') || 'nothing-dark';
        const style = this._settings.get_string('widget-style') || 'rounded';
        this._container.set_style_class_name(`flavour-${flavour} style-${style}`);
        this._analogArea?.queue_repaint();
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
        const hideIdle = this._settings.get_boolean('media-hide-idle');
        this._widgets.media.visible = showMedia && (!hideIdle || this._mediaActive);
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
    }

    _applySystemOptions() {
        if (!this._settings)
            return;
        this._batRow.visible = this._settings.get_boolean('system-show-bat');
        this._cpuRow.visible = this._settings.get_boolean('system-show-cpu');
        this._ramRow.visible = this._settings.get_boolean('system-show-ram');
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
                let accent = [0.843, 0.098, 0.129];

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

                const now = GLib.DateTime.new_now_local();
                const sec = now.get_seconds();
                const min = now.get_minute() + sec / 60;
                const hr = (now.get_hour() % 12) + min / 60;

                if (isMaterial) {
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
        box.set_child(inner);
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
            width: 170,
            height: 170,
        });

        card.add_child(new St.Label({
            style_class: 'nothing-sys-title',
            text: 'SYSTEM',
            style: 'margin-bottom: 8px;',
        }));

        const makeRow = (name, isRed = false) => {
            const row = new St.BoxLayout({
                style_class: 'nothing-sys-row',
                vertical: false,
                style: 'margin-bottom: 6px;',
            });
            row.add_child(new St.Label({
                style_class: 'nothing-sys-label',
                text: name,
                x_expand: true,
                x_align: Clutter.ActorAlign.START,
            }));
            const val = new St.Label({
                style_class: isRed ? 'nothing-sys-value-red' : 'nothing-sys-value',
                text: '--%',
                x_align: Clutter.ActorAlign.END,
            });
            row.add_child(val);
            card.add_child(row);
            return {row, val};
        };

        const bat = makeRow('BAT', true);
        const cpu = makeRow('CPU');
        const ram = makeRow('RAM');
        this._batRow = bat.row;
        this._batVal = bat.val;
        this._cpuRow = cpu.row;
        this._cpuVal = cpu.val;
        this._ramRow = ram.row;
        this._ramVal = ram.val;
        return card;
    }

    _createWeatherCard() {
        const card = new St.BoxLayout({
            style_class: 'nothing-widget-card',
            vertical: true,
            width: 356,
            height: 170,
        });

        const top = new St.BoxLayout({vertical: false, style: 'margin-bottom: 12px;'});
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

        this._forecastRow = new St.BoxLayout({
            vertical: false,
            x_expand: true,
            y_expand: true,
        });
        card.add_child(this._forecastRow);
        return card;
    }

    _createMediaCard() {
        const card = new St.BoxLayout({
            style_class: 'nothing-widget-card',
            vertical: false,
            width: 356,
            height: 96,
        });

        const info = new St.BoxLayout({
            vertical: true,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._mediaTitle = new St.Label({
            style_class: 'nothing-media-title',
            text: 'Nothing Playing',
        });
        this._mediaArtist = new St.Label({
            style_class: 'nothing-media-artist',
            text: 'No active media player',
        });
        info.add_child(this._mediaTitle);
        info.add_child(this._mediaArtist);

        const controls = new St.BoxLayout({
            vertical: false,
            y_align: Clutter.ActorAlign.CENTER,
            style: 'spacing: 8px;',
        });

        const prevBtn = new St.Button({
            style_class: 'nothing-media-btn',
            child: new St.Icon({icon_name: 'media-skip-backward-symbolic', icon_size: 16}),
        });
        prevBtn.connect('clicked', () => this._mprisCall('Previous'));

        this._playIcon = new St.Icon({icon_name: 'media-playback-start-symbolic', icon_size: 18});
        const playBtn = new St.Button({
            style_class: 'nothing-media-btn-play',
            child: this._playIcon,
        });
        playBtn.connect('clicked', () => this._mprisCall('PlayPause'));

        const nextBtn = new St.Button({
            style_class: 'nothing-media-btn',
            child: new St.Icon({icon_name: 'media-skip-forward-symbolic', icon_size: 16}),
        });
        nextBtn.connect('clicked', () => this._mprisCall('Next'));

        controls.add_child(prevBtn);
        controls.add_child(playBtn);
        controls.add_child(nextBtn);

        card.add_child(info);
        card.add_child(controls);
        return card;
    }

    _startTimers() {
        this._updateClockAndDate();
        this._updateSystem();
        this._updateWeather();
        this._updateMedia();

        this._timers.push(GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
            if (!this._container)
                return GLib.SOURCE_REMOVE;
            this._updateClockAndDate();
            return GLib.SOURCE_CONTINUE;
        }));

        this._restartSystemTimer();

        this._timers.push(GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1800, () => {
            if (!this._container)
                return GLib.SOURCE_REMOVE;
            this._updateWeather();
            return GLib.SOURCE_CONTINUE;
        }));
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
            this._updateMedia();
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

        this._digitalBox?.queue_relayout();

        this._dateDayLabel.set_text(now.format('%a'));
        this._dateNumLabel.set_text(String(now.get_day_of_month()));
        this._dateMonthLabel.set_text(now.format('%b').toUpperCase());
    }

    _updateSystem() {
        if (!this._container)
            return;

        let bat = 'AC';
        for (const name of ['BAT0', 'BAT1', 'BATT']) {
            const cap = readTextFile(`/sys/class/power_supply/${name}/capacity`);
            if (cap !== null) {
                bat = `${cap}%`;
                break;
            }
        }
        this._batVal.set_text(bat);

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
            }
        }

        this._topBar?.updateStats({
            cpu: this._cpuVal.get_text(),
            ram: this._ramVal.get_text(),
            bat,
        });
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
        this._soupSession.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, this._cancellable, (session, res) => {
            if (!this._container || !this._cancellable || this._cancellable.is_cancelled())
                return;
            try {
                const bytes = session.send_and_read_finish(res);
                const rawBytes = bytes ? bytes.get_data() : null;
                if (!rawBytes)
                    throw new Error('Empty weather response');
                const data = JSON.parse(new TextDecoder().decode(rawBytes));
                const cur = data.current_condition[0];
                const area = data.nearest_area[0];
                const today = data.weather[0];

                const temp = isF ? cur.temp_F : cur.temp_C;
                const maxT = isF ? today.maxtempF : today.maxtempC;
                const minT = isF ? today.mintempF : today.mintempC;

                this._weatherTemp.set_text(`${temp}°`);
                this._weatherCond.set_text(cur.weatherDesc[0].value);
                this._weatherCity.set_text(loc || area.areaName[0].value);
                this._weatherHL.set_text(`↑ ${maxT}°\n↓ ${minT}°`);

                const desc = cur.weatherDesc[0].value.toLowerCase();
                let icon = 'weather-few-clouds-symbolic';
                if (desc.includes('rain') || desc.includes('shower'))
                    icon = 'weather-showers-symbolic';
                else if (desc.includes('sun') || desc.includes('clear'))
                    icon = 'weather-clear-symbolic';
                else if (desc.includes('cloud') || desc.includes('overcast'))
                    icon = 'weather-overcast-symbolic';
                else if (desc.includes('thunder'))
                    icon = 'weather-storm-symbolic';
                this._weatherIcon.set_icon_name(icon);

                this._forecastRow.destroy_all_children();
                const dayNames = ['TODAY', 'TMR', 'DAY 3'];
                for (let i = 0; i < Math.min(3, data.weather.length); i++) {
                    const w = data.weather[i];
                    const dMax = isF ? w.maxtempF : w.maxtempC;
                    const dMin = isF ? w.mintempF : w.mintempC;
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
                        text: `${dMax}° / ${dMin}°`,
                        x_align: Clutter.ActorAlign.CENTER,
                    }));
                    this._forecastRow.add_child(col);
                }
            } catch (_e) {
                if (this._container) {
                    this._weatherCity.set_text(loc || 'Offline');
                    this._weatherCond.set_text('Weather unavailable');
                }
            }
        });
    }

    _updateMedia() {
        if (!this._container || !this._cancellable || this._cancellable.is_cancelled())
            return;
        if (
            this._settings
            && !this._settings.get_boolean('show-media')
            && !this._settings.get_boolean('topbar-show-media')
        )
            return;

        Gio.DBus.session.call(
            'org.freedesktop.DBus',
            '/org/freedesktop/DBus',
            'org.freedesktop.DBus',
            'ListNames',
            null,
            new GLib.VariantType('(as)'),
            Gio.DBusCallFlags.NONE,
            -1,
            this._cancellable,
            (conn, res) => {
                if (!this._container || !this._cancellable || this._cancellable.is_cancelled())
                    return;
                try {
                    const [names] = conn.call_finish(res).deep_unpack();
                    const player = names.find(n => n.startsWith('org.mpris.MediaPlayer2.'));
                    if (!player) {
                        this._mprisBusName = null;
                        this._mediaActive = false;
                        this._mediaTitle.set_text('Nothing Playing');
                        this._mediaArtist.set_text('No active media player');
                        this._playIcon.set_icon_name('media-playback-start-symbolic');
                        this._applyWidgetVisibility();
                        this._topBar?.updateMedia({
                            active: false,
                            status: 'Stopped',
                            title: 'Nothing Playing',
                            artist: 'No active media player',
                        });
                        return;
                    }
                    this._mprisBusName = player;
                    this._mediaActive = true;
                    this._applyWidgetVisibility();
                    conn.call(
                        player,
                        '/org/mpris/MediaPlayer2',
                        'org.freedesktop.DBus.Properties',
                        'GetAll',
                        new GLib.Variant('(s)', ['org.mpris.MediaPlayer2.Player']),
                        new GLib.VariantType('(a{sv})'),
                        Gio.DBusCallFlags.NONE,
                        -1,
                        this._cancellable,
                        (c2, r2) => {
                            if (!this._container || !this._cancellable || this._cancellable.is_cancelled())
                                return;
                            try {
                                const [props] = c2.call_finish(r2).deep_unpack();
                                const status = props.PlaybackStatus ? props.PlaybackStatus.deep_unpack() : 'Stopped';
                                const meta = props.Metadata ? props.Metadata.deep_unpack() : {};
                                const title = meta['xesam:title'] ? meta['xesam:title'].deep_unpack() : 'Playing';
                                const artistArr = meta['xesam:artist'] ? meta['xesam:artist'].deep_unpack() : [];
                                const artist = Array.isArray(artistArr) && artistArr.length
                                    ? artistArr[0]
                                    : player.replace('org.mpris.MediaPlayer2.', '');
                                this._mediaTitle.set_text(String(title).slice(0, 26));
                                this._mediaArtist.set_text(String(artist).slice(0, 30));
                                this._playIcon.set_icon_name(
                                    status === 'Playing'
                                        ? 'media-playback-pause-symbolic'
                                        : 'media-playback-start-symbolic'
                                );
                                this._topBar?.updateMedia({
                                    active: true,
                                    status,
                                    title: String(title),
                                    artist: String(artist),
                                });
                            } catch (_e) {
                                // Ignore transient MPRIS errors
                            }
                        }
                    );
                } catch (_e) {
                    // Ignore
                }
            }
        );
    }

    _mprisCall(method) {
        if (!this._mprisBusName || !this._container)
            return;
        Gio.DBus.session.call(
            this._mprisBusName,
            '/org/mpris/MediaPlayer2',
            'org.mpris.MediaPlayer2.Player',
            method,
            null,
            null,
            Gio.DBusCallFlags.NONE,
            -1,
            this._cancellable,
            () => {
                if (this._container)
                    this._updateMedia();
            }
        );
    }
}
