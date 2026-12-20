import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Slider from 'resource:///org/gnome/shell/ui/slider.js';

import {findActiveLyricIndex, formatDuration} from './media.js';

export class MediaPlayerCard {
    constructor(options) {
        this._settings = options.settings;
        this._media = options.mediaManager;
        this._onRaise = options.onRaise || (() => {});
        this._embeddedInDesktop = Boolean(options.embeddedInDesktop);

        this._state = null;
        this._lyricsOpen = false;
        this._lyricsTrackKey = '';
        this._lyricsData = null;
        this._lyricRows = [];
        this._isScrubbing = false;
        this._updatingSlider = false;
        this._destroyed = false;
        this._sliderSignals = [];
        this._pendingSeekFrac = null;
        this._lastArtKey = '';
        this._lastPlayersKey = '';
        this._lastActiveLyricIdx = -2;
        this._lastSeekAccent = '';

        this.actor = new St.BoxLayout({
            vertical: true,
            style_class: this._embeddedInDesktop
                ? 'nothing-widget-card nothing-media-card-shell'
                : 'nothing-media-popup-shell',
            width: this._embeddedInDesktop ? 324 : 332,
            style: 'spacing: 10px;',
        });

        this.actor.connect('destroy', () => this.destroy());
        this._buildCard();
    }

    _buildCard() {
        const heroWidth = this._embeddedInDesktop ? 292 : 308;
        const heroHeight = this._embeddedInDesktop ? 286 : 300;

        this._heroFrame = new St.Widget({
            style_class: 'nothing-media-hero-frame',
            layout_manager: new Clutter.BinLayout(),
            width: heroWidth,
            height: heroHeight,
            clip_to_allocation: true,
            x_expand: true,
        });

        // Layer 0: Full-bleed square album art
        this._artBg = new St.Bin({
            style_class: 'nothing-media-hero-art',
            x_expand: true,
            y_expand: true,
        });
        this._heroFrame.add_child(this._artBg);

        // Layer 1: Dark top & bottom scrim overlays + interactive controls
        const overlay = new St.BoxLayout({
            vertical: true,
            x_expand: true,
            y_expand: true,
        });

        // Top overlay row: frosted song pill + Open App + Lyrics circular buttons
        const topScrim = new St.BoxLayout({
            style_class: 'nothing-media-hero-top',
            vertical: false,
            style: 'spacing: 6px;',
            x_expand: true,
        });

        const infoPill = new St.BoxLayout({
            style_class: 'nothing-media-hero-pill',
            vertical: false,
            x_expand: true,
            style: 'spacing: 8px;',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._platformIcon = new St.Icon({
            icon_name: 'audio-x-generic-symbolic',
            icon_size: 22,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const titleCol = new St.BoxLayout({
            vertical: true,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._titleLabel = new St.Label({
            style_class: 'nothing-media-hero-title',
            text: 'Nothing Playing',
        });
        this._titleLabel.clutter_text.set_ellipsize(Pango.EllipsizeMode.END);
        this._artistLabel = new St.Label({
            style_class: 'nothing-media-hero-artist',
            text: 'No active player',
        });
        this._artistLabel.clutter_text.set_ellipsize(Pango.EllipsizeMode.END);
        titleCol.add_child(this._titleLabel);
        titleCol.add_child(this._artistLabel);
        infoPill.add_child(this._platformIcon);
        infoPill.add_child(titleCol);

        this._raiseBtn = new St.Button({
            style_class: 'nothing-media-hero-circle-btn',
            y_align: Clutter.ActorAlign.CENTER,
            child: new St.Icon({icon_name: 'send-to-symbolic', icon_size: 14}),
        });
        this._raiseBtn.connect('clicked', () => {
            this._media?.raisePlayer();
            this._onRaise();
        });

        this._lyricsBtn = new St.Button({
            style_class: 'nothing-media-hero-circle-btn',
            y_align: Clutter.ActorAlign.CENTER,
            child: new St.Icon({icon_name: 'format-justify-left-symbolic', icon_size: 14}),
        });
        this._lyricsBtn.connect('clicked', () => {
            if (!this._settings?.get_boolean('media-enable-lyrics'))
                return;
            this._lyricsOpen = !this._lyricsOpen;
            this._syncLyricsVisibility();
        });

        topScrim.add_child(infoPill);
        topScrim.add_child(this._raiseBtn);
        topScrim.add_child(this._lyricsBtn);
        overlay.add_child(topScrim);

        // Middle transparent spacer so album art shines through
        overlay.add_child(new St.Widget({y_expand: true}));

        // Bottom scrim: timestamps + scrubbable seek bar + full transport + volume
        const bottomScrim = new St.BoxLayout({
            style_class: 'nothing-media-hero-bottom',
            vertical: true,
            style: 'spacing: 6px;',
            x_expand: true,
        });

        // Timestamps row
        const timeRow = new St.BoxLayout({vertical: false, x_expand: true});
        this._elapsedLabel = new St.Label({
            style_class: 'nothing-media-hero-time',
            text: '0:00',
            x_expand: true,
            x_align: Clutter.ActorAlign.START,
        });
        this._remainLabel = new St.Label({
            style_class: 'nothing-media-hero-time',
            text: '-0:00',
            x_align: Clutter.ActorAlign.END,
        });
        timeRow.add_child(this._elapsedLabel);
        timeRow.add_child(this._remainLabel);
        bottomScrim.add_child(timeRow);

        // Native GNOME Shell seek slider (safe click, drag, touch, scroll — no global captured-event)
        this._seekSlider = new Slider.Slider(0);
        this._seekSlider.style_class = 'slider nothing-media-seek-slider';
        this._seekSlider.x_expand = true;
        this._seekSlider.reactive = true;
        this._seekSlider.can_focus = true;
        this._bindSeekScrubber();
        bottomScrim.add_child(this._seekSlider);

        // Primary transport controls (Shuffle, -10s, Prev, Play/Pause, Next, +10s, Repeat)
        const transportRow = new St.BoxLayout({
            vertical: false,
            x_align: Clutter.ActorAlign.CENTER,
            style: 'spacing: 6px; margin-top: 2px;',
        });

        this._shuffleBtn = new St.Button({
            style_class: 'nothing-media-hero-mini-btn',
            child: new St.Icon({icon_name: 'media-playlist-shuffle-symbolic', icon_size: 14}),
        });
        this._shuffleBtn.connect('clicked', () => this._media?.toggleShuffle());

        this._seekBackBtn = new St.Button({
            style_class: 'nothing-media-hero-mini-btn',
            child: new St.Icon({icon_name: 'media-seek-backward-symbolic', icon_size: 15}),
        });
        this._seekBackBtn.connect('clicked', () => this._media?.seekByMs(-10000));

        const prevBtn = new St.Button({
            style_class: 'nothing-media-hero-transport-btn',
            child: new St.Icon({icon_name: 'media-skip-backward-symbolic', icon_size: 17}),
        });
        prevBtn.connect('clicked', () => this._media?.callMethod('Previous'));

        this._playIcon = new St.Icon({icon_name: 'media-playback-start-symbolic', icon_size: 20});
        this._playBtn = new St.Button({
            style_class: 'nothing-media-hero-play-btn',
            child: this._playIcon,
        });
        this._playBtn.connect('clicked', () => this._media?.callMethod('PlayPause'));

        const nextBtn = new St.Button({
            style_class: 'nothing-media-hero-transport-btn',
            child: new St.Icon({icon_name: 'media-skip-forward-symbolic', icon_size: 17}),
        });
        nextBtn.connect('clicked', () => this._media?.callMethod('Next'));

        this._seekFwdBtn = new St.Button({
            style_class: 'nothing-media-hero-mini-btn',
            child: new St.Icon({icon_name: 'media-seek-forward-symbolic', icon_size: 15}),
        });
        this._seekFwdBtn.connect('clicked', () => this._media?.seekByMs(10000));

        this._loopBtn = new St.Button({
            style_class: 'nothing-media-hero-mini-btn',
            child: new St.Icon({icon_name: 'media-playlist-repeat-symbolic', icon_size: 14}),
        });
        this._loopBtn.connect('clicked', () => this._media?.cycleLoopStatus());

        transportRow.add_child(this._shuffleBtn);
        transportRow.add_child(this._seekBackBtn);
        transportRow.add_child(prevBtn);
        transportRow.add_child(this._playBtn);
        transportRow.add_child(nextBtn);
        transportRow.add_child(this._seekFwdBtn);
        transportRow.add_child(this._loopBtn);
        bottomScrim.add_child(transportRow);

        // Secondary strip: Volume controls (symbolic icons) + Player Switcher
        const extraRow = new St.BoxLayout({
            vertical: false,
            style: 'spacing: 6px; margin-top: 2px;',
            x_expand: true,
        });
        const volDownBtn = new St.Button({
            style_class: 'nothing-media-hero-mini-btn',
            child: new St.Icon({icon_name: 'audio-volume-low-symbolic', icon_size: 14}),
        });
        volDownBtn.connect('clicked', () => this._media?.adjustVolume(-0.1));

        this._volLabel = new St.Label({
            style_class: 'nothing-media-hero-time',
            text: '--%',
            y_align: Clutter.ActorAlign.CENTER,
        });

        const volUpBtn = new St.Button({
            style_class: 'nothing-media-hero-mini-btn',
            child: new St.Icon({icon_name: 'audio-volume-high-symbolic', icon_size: 14}),
        });
        volUpBtn.connect('clicked', () => this._media?.adjustVolume(0.1));

        this._playersRow = new St.BoxLayout({
            vertical: false,
            style: 'spacing: 4px;',
            x_expand: true,
            x_align: Clutter.ActorAlign.END,
        });

        extraRow.add_child(volDownBtn);
        extraRow.add_child(this._volLabel);
        extraRow.add_child(volUpBtn);
        extraRow.add_child(this._playersRow);
        bottomScrim.add_child(extraRow);

        overlay.add_child(bottomScrim);
        this._heroFrame.add_child(overlay);
        this.actor.add_child(this._heroFrame);

        // Expandable Live Synced Lyrics Drawer (collapsed by default)
        this._lyricsWrap = new St.BoxLayout({
            vertical: true,
            style_class: 'nothing-lyrics-panel',
            visible: false,
            style: 'spacing: 6px;',
        });

        const lyricsHeader = new St.BoxLayout({vertical: false, style: 'spacing: 6px;'});
        this._lyricsHeaderLabel = new St.Label({
            style_class: 'nothing-media-platform-lbl',
            text: 'LIVE LYRICS',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const closeLyricsBtn = new St.Button({
            style_class: 'nothing-topbar-icon-btn',
            child: new St.Icon({icon_name: 'window-close-symbolic', icon_size: 13}),
        });
        closeLyricsBtn.connect('clicked', () => {
            this._lyricsOpen = false;
            this._syncLyricsVisibility();
        });
        lyricsHeader.add_child(this._lyricsHeaderLabel);
        lyricsHeader.add_child(closeLyricsBtn);
        this._lyricsWrap.add_child(lyricsHeader);

        this._lyricsScroll = new St.ScrollView({
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            style: 'max-height: 205px;',
        });
        this._lyricsBox = new St.BoxLayout({
            vertical: true,
            style: 'spacing: 4px;',
            x_expand: true,
        });
        this._lyricsScroll.set_child(this._lyricsBox);
        this._lyricsWrap.add_child(this._lyricsScroll);
        this.actor.add_child(this._lyricsWrap);
    }

    _applyScrubPreview(frac) {
        if (this._destroyed)
            return;
        const clamped = Math.max(0, Math.min(1, Number.isFinite(frac) ? frac : 0));
        const len = this._state?.lengthMs || 0;
        if (len > 0) {
            const previewMs = Math.round(clamped * len);
            this._elapsedLabel.set_text(formatDuration(previewMs));
            this._remainLabel.set_text(`-${formatDuration(Math.max(0, len - previewMs))}`);
        }
    }

    _commitSeek(frac) {
        if (this._destroyed)
            return;
        const len = this._state?.lengthMs || 0;
        if (!this._state?.active || !this._state?.canSeek || !(len > 0))
            return;
        const clamped = Math.max(0, Math.min(1, Number.isFinite(frac) ? frac : 0));
        this._media?.seekToMs(clamped * len);
    }

    _bindSeekScrubber() {
        const s = this._seekSlider;
        if (!s)
            return;
        const dragBeginId = s.connect('drag-begin', () => {
            this._isScrubbing = true;
            this._pendingSeekFrac = s.value;
            this._applyScrubPreview(s.value);
        });
        const notifyId = s.connect('notify::value', () => {
            if (this._updatingSlider || this._destroyed)
                return;
            if (!this._state?.active || !this._state?.canSeek || !(this._state?.lengthMs > 0))
                return;
            this._pendingSeekFrac = s.value;
            this._applyScrubPreview(s.value);
            // Click-to-seek / scroll wheel fires notify::value while not dragging
            if (!this._isScrubbing)
                this._commitSeek(s.value);
        });
        const dragEndId = s.connect('drag-end', () => {
            const target = this._pendingSeekFrac ?? s.value;
            this._pendingSeekFrac = null;
            this._isScrubbing = false;
            this._commitSeek(target);
        });
        this._sliderSignals.push(dragBeginId, notifyId, dragEndId);
    }

    _syncLyricsVisibility() {
        if (this._destroyed)
            return;
        const enabled = this._settings?.get_boolean('media-enable-lyrics') ?? true;
        const show = enabled && this._lyricsOpen && Boolean(this._state?.active);
        this._lyricsWrap.visible = show;
        this._lyricsBtn.style_class = show
            ? 'nothing-media-hero-circle-btn-active'
            : 'nothing-media-hero-circle-btn';
        if (show)
            this._loadLyrics();
    }

    _loadLyrics() {
        if (!this._media || !this._state)
            return;
        const key = this._media.getTrackKey(this._state);
        if (!key)
            return;
        if (this._lyricsTrackKey === key && this._lyricsData?.status === 'ok') {
            this._highlightLyrics(this._state.positionMs || 0);
            return;
        }
        this._lyricsTrackKey = key;
        this._media.fetchLyrics(this._state, res => {
            if (this._destroyed || !this._lyricsBox || this._lyricsTrackKey !== key)
                return;
            this._lyricsData = res;
            this._renderLyrics(res);
        });
    }

    _renderLyrics(res) {
        if (this._destroyed || !this._lyricsBox)
            return;
        this._lyricsBox.destroy_all_children();
        this._lyricRows = [];
        this._lastActiveLyricIdx = -2;

        if (!res || res.status === 'loading') {
            this._lyricsHeaderLabel.set_text('LIVE LYRICS · LOADING...');
            this._lyricsBox.add_child(new St.Label({
                text: 'Fetching synced lyrics...',
                style_class: 'nothing-topbar-muted',
            }));
            return;
        }
        if (res.status !== 'ok' || !res.lines?.length) {
            this._lyricsHeaderLabel.set_text('LIVE LYRICS');
            this._lyricsBox.add_child(new St.Label({
                text: 'Lyrics not available for this track',
                style_class: 'nothing-topbar-muted',
            }));
            return;
        }

        this._lyricsHeaderLabel.set_text(`LIVE LYRICS · ${(res.source || 'SYNCED').toUpperCase()}`);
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
                    this._media?.seekToMs(line.timeMs);
                });
            }
            this._lyricsBox.add_child(lineBtn);
            this._lyricRows.push({btn: lineBtn, lbl, timeMs: line.timeMs});
        }
        this._highlightLyrics(this._state?.positionMs || 0);
    }

    _highlightLyrics(positionMs) {
        if (this._destroyed || !this._lyricsData?.synced || this._lyricRows.length === 0)
            return;
        const activeIdx = findActiveLyricIndex(this._lyricsData.lines, positionMs);
        if (activeIdx === this._lastActiveLyricIdx)
            return;
        this._lastActiveLyricIdx = activeIdx;
        this._lyricRows.forEach((row, idx) => {
            row.lbl.style_class = idx === activeIdx
                ? 'nothing-lyric-line-active'
                : idx < activeIdx
                    ? 'nothing-lyric-line-past'
                    : 'nothing-lyric-line';
        });
        if (activeIdx >= 0 && this._lyricsScroll) {
            try {
                const adj = this._lyricsScroll.get_vadjustment?.()
                    ?? this._lyricsScroll.vadjustment
                    ?? this._lyricsScroll.get_vscroll_bar?.()?.get_adjustment?.();
                if (adj) {
                    const row = this._lyricRows[activeIdx].btn;
                    const target = Math.max(0, row.y - adj.page_size * 0.35);
                    adj.set_value(Math.min(Math.max(0, adj.upper - adj.page_size), target));
                }
            } catch (_e) {
                // Ignore scroll adjustment errors
            }
        }
    }

    updateProgressOnly(state) {
        if (this._destroyed || !state || this._isScrubbing)
            return;
        this._state = state;

        const showProg = this._settings?.get_boolean('media-show-progress') ?? true;
        if (this._seekSlider) {
            this._seekSlider.visible = showProg;
            const canSeekNow = Boolean(state.active && state.canSeek && state.lengthMs > 0);
            this._seekSlider.reactive = canSeekNow;
            const frac = state.lengthMs > 0
                ? Math.max(0, Math.min(1, (state.positionMs || 0) / state.lengthMs))
                : 0;
            if (Math.abs(this._seekSlider.value - frac) > 0.002) {
                this._updatingSlider = true;
                try {
                    this._seekSlider.value = frac;
                } finally {
                    this._updatingSlider = false;
                }
            }
        }

        this._elapsedLabel.set_text(formatDuration(state.positionMs || 0));
        if (state.lengthMs > 0) {
            const rem = Math.max(0, state.lengthMs - (state.positionMs || 0));
            this._remainLabel.set_text(`-${formatDuration(rem)}`);
        } else {
            this._remainLabel.set_text('--:--');
        }

        if (this._lyricsOpen)
            this._highlightLyrics(state.positionMs || 0);
    }

    update(state) {
        if (this._destroyed || !state)
            return;
        this._state = state;

        const showArt = this._settings?.get_boolean('media-show-art') ?? true;
        const showPlat = this._settings?.get_boolean('media-show-platform') ?? true;
        const usePlatAccent = this._settings?.get_boolean('media-platform-accent') ?? true;
        const lyricsEnabled = this._settings?.get_boolean('media-enable-lyrics') ?? true;
        const accentColor = usePlatAccent && state.platform?.color ? state.platform.color : null;

        this._titleLabel.set_text(state.title || 'Nothing Playing');
        const sub = state.album
            ? `${state.artist} · ${state.album}`
            : (state.artist || 'No active media player');
        this._artistLabel.set_text(sub);

        this._platformIcon.visible = showPlat;
        if (state.platform?.gicon)
            this._platformIcon.gicon = state.platform.gicon;

        const artKey = showArt && state.artFileUrl
            ? `img:${state.artFileUrl}`
            : `icon:${state.platform?.id || 'generic'}`;
        if (artKey !== this._lastArtKey) {
            this._lastArtKey = artKey;
            if (showArt && state.artFileUrl) {
                this._artBg.set_child(null);
                this._artBg.style = `background-image: url("${state.artFileUrl}"); background-size: cover; background-position: center;`;
            } else {
                this._artBg.style = 'background-color: rgba(28, 28, 34, 0.96);';
                this._artBg.set_child(new St.Icon({
                    gicon: state.platform?.gicon || Gio.ThemedIcon.new('audio-x-generic-symbolic'),
                    icon_size: 64,
                }));
            }
        }

        this._playIcon.set_icon_name(
            state.status === 'Playing'
                ? 'media-playback-pause-symbolic'
                : 'media-playback-start-symbolic'
        );

        this._shuffleBtn.visible = state.shuffle !== null;
        this._shuffleBtn.style_class = state.shuffle
            ? 'nothing-media-hero-mini-btn-active'
            : 'nothing-media-hero-mini-btn';

        this._loopBtn.visible = state.loopStatus !== null;
        this._loopBtn.style_class = state.loopStatus && state.loopStatus !== 'None'
            ? 'nothing-media-hero-mini-btn-active'
            : 'nothing-media-hero-mini-btn';

        this._seekBackBtn.visible = Boolean(state.canSeek);
        this._seekFwdBtn.visible = Boolean(state.canSeek);
        this._raiseBtn.visible = Boolean(state.active);
        this._lyricsBtn.visible = lyricsEnabled;

        if (accentColor && this._lyricsOpen)
            this._lyricsBtn.style = `background-color: ${accentColor};`;
        else
            this._lyricsBtn.style = '';

        const nextSeekAccent = accentColor || '';
        if (this._seekSlider && nextSeekAccent !== this._lastSeekAccent) {
            this._lastSeekAccent = nextSeekAccent;
            this._seekSlider.style = nextSeekAccent
                ? `-barlevel-active-background-color: ${nextSeekAccent};`
                : '';
        }
        this._volLabel.set_text(state.volume !== null ? `${Math.round(state.volume * 100)}%` : '--%');

        const players = state.players || [];
        const playersKey = `${state.busName || ''}|${players.slice(0, 3).map(p => `${p.busName}:${p.label}`).join(',')}`;
        if (playersKey !== this._lastPlayersKey) {
            this._lastPlayersKey = playersKey;
            this._playersRow.destroy_all_children();
            if (players.length > 1) {
                for (const p of players.slice(0, 3)) {
                    const isCur = p.busName === state.busName;
                    const pBtn = new St.Button({
                        label: p.label,
                        style_class: isCur ? 'nothing-media-hero-mini-btn-active' : 'nothing-media-hero-mini-btn',
                    });
                    pBtn.connect('clicked', () => this._media?.selectPlayer(p.busName));
                    this._playersRow.add_child(pBtn);
                }
            }
        }

        this.updateProgressOnly(state);

        if (this._lyricsOpen) {
            if (!state.active || !lyricsEnabled) {
                this._lyricsOpen = false;
                this._syncLyricsVisibility();
            } else {
                const key = this._media?.getTrackKey(state) || '';
                if (key !== this._lyricsTrackKey)
                    this._loadLyrics();
            }
        }
    }

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;
        this._isScrubbing = false;
        this._pendingSeekFrac = null;
        if (this._seekSlider) {
            for (const id of this._sliderSignals) {
                try {
                    this._seekSlider.disconnect(id);
                } catch (_e) {
                    // Ignore
                }
            }
        }
        this._sliderSignals = [];
        this._lyricRows = [];
        this._lyricsBox = null;
        this._seekSlider = null;
        this._settings = null;
        this._media = null;
    }
}
