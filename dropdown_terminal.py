#!/usr/bin/env python3
import os
import signal
import sys
import gi

gi.require_version('Gtk', '4.0')
gi.require_version('Gdk', '4.0')
gi.require_version('Vte', '3.91')

from gi.repository import Gdk, Gio, GLib, Gtk, Vte  # noqa: E402


CSS = b"""
window.gw-dropdown-win {
    background-color: rgba(18, 20, 24, 0.90);
    color: #f0f0f4;
}
.gw-tab-bar {
    background-color: rgba(14, 15, 18, 0.94);
    border-top: 1px solid rgba(255, 255, 255, 0.10);
    padding: 3px 6px;
}
.gw-tab-btn {
    background-color: rgba(255, 255, 255, 0.05);
    border-radius: 4px;
    padding: 4px 10px;
    color: #b8bcc8;
}
.gw-tab-btn-active {
    background-color: rgba(255, 255, 255, 0.14);
    border-bottom: 2px solid #d71921;
    border-radius: 4px;
    padding: 4px 10px;
    color: #ffffff;
    font-weight: 700;
}
"""


class DropDownTerminalApp(Gtk.Application):
    def __init__(self):
        super().__init__(
            application_id='org.gnome.WidgetsTerminal',
            flags=Gio.ApplicationFlags.HANDLES_COMMAND_LINE,
        )
        self.window = None
        self.notebook = None
        self.tabs_box = None
        self.tab_buttons = []

    def do_startup(self):
        Gtk.Application.do_startup(self)
        provider = Gtk.CssProvider()
        provider.load_from_data(CSS)
        Gtk.StyleContext.add_provider_for_display(
            Gdk.Display.get_default(),
            provider,
            Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION,
        )

    def do_command_line(self, command_line):
        args = command_line.get_arguments()
        self._ensure_window()
        if '--toggle' in args and self.window.get_visible():
            self.window.set_visible(False)
        else:
            self.window.present()
        return 0

    def do_activate(self):
        self._ensure_window()
        self.window.present()

    def _ensure_window(self):
        if self.window is not None:
            return
        win = Gtk.ApplicationWindow(
            application=self,
            title='GNOME Widgets Drop-Down Terminal',
            decorated=False,
        )
        win.add_css_class('gw-dropdown-win')
        win.set_default_size(1440, 460)
        win.connect('close-request', lambda w: (w.set_visible(False), True)[1])

        root = Gtk.Box(orientation=Gtk.Orientation.VERTICAL)
        self.notebook = Gtk.Notebook(show_tabs=False, show_border=False, vexpand=True, hexpand=True)
        root.append(self.notebook)

        bar = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6)
        bar.add_css_class('gw-tab-bar')

        self.tabs_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, hexpand=True, homogeneous=True)
        bar.append(self.tabs_box)

        add_btn = Gtk.Button(icon_name='list-add-symbolic', has_frame=False)
        add_btn.connect('clicked', lambda _b: self._add_tab())
        bar.append(add_btn)

        hide_btn = Gtk.Button(icon_name='pan-up-symbolic', has_frame=False)
        hide_btn.connect('clicked', lambda _b: win.set_visible(False))
        bar.append(hide_btn)

        root.append(bar)
        win.set_child(root)

        key_ctrl = Gtk.EventControllerKey()
        key_ctrl.connect('key-pressed', self._on_key_pressed)
        win.add_controller(key_ctrl)

        self.window = win
        self._add_tab()

    def _on_key_pressed(self, _ctrl, keyval, _keycode, state):
        ctrl_shift = (state & (Gdk.ModifierType.CONTROL_MASK | Gdk.ModifierType.SHIFT_MASK)) == (
            Gdk.ModifierType.CONTROL_MASK | Gdk.ModifierType.SHIFT_MASK
        )
        if ctrl_shift and keyval in (Gdk.KEY_C, Gdk.KEY_c):
            term = self._current_term()
            if term:
                term.copy_clipboard_format(Vte.Format.TEXT)
            return True
        if ctrl_shift and keyval in (Gdk.KEY_V, Gdk.KEY_v):
            term = self._current_term()
            if term:
                term.paste_clipboard()
            return True
        if ctrl_shift and keyval in (Gdk.KEY_T, Gdk.KEY_t):
            self._add_tab()
            return True
        if keyval == Gdk.KEY_F12:
            self.window.set_visible(False)
            return True
        return False

    def _current_term(self):
        idx = self.notebook.get_current_page()
        return self.notebook.get_nth_page(idx) if idx >= 0 else None

    def _add_tab(self):
        term = Vte.Terminal()
        term.set_scrollback_lines(10000)
        bg = Gdk.RGBA()
        bg.parse('rgba(18, 20, 24, 0.90)')
        fg = Gdk.RGBA()
        fg.parse('#f0f0f4')
        term.set_colors(fg, bg, None)

        shell = os.environ.get('SHELL', '/bin/bash')
        home = os.path.expanduser('~')
        term.spawn_async(
            Vte.PtyFlags.DEFAULT,
            home,
            [shell],
            None,
            GLib.SpawnFlags.DEFAULT,
            None,
            None,
            -1,
            None,
            None,
        )

        page_idx = self.notebook.append_page(term, None)
        self.notebook.set_current_page(page_idx)
        term.connect('child-exited', lambda _t, _st: self._close_tab(term))
        self._rebuild_tabs()
        term.grab_focus()

    def _close_tab(self, term):
        idx = self.notebook.page_num(term)
        if idx >= 0:
            self.notebook.remove_page(idx)
        if self.notebook.get_n_pages() == 0:
            self.window.set_visible(False)
            self._add_tab()
        else:
            self._rebuild_tabs()

    def _rebuild_tabs(self):
        child = self.tabs_box.get_first_child()
        while child:
            nxt = child.get_next_sibling()
            self.tabs_box.remove(child)
            child = nxt

        n = self.notebook.get_n_pages()
        cur = self.notebook.get_current_page()
        user = os.path.basename(os.path.expanduser('~'))
        for i in range(n):
            page = self.notebook.get_nth_page(i)
            row = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6)
            prefix = '' if i == 0 else f'Alt+{i + 1} '
            lbl = Gtk.Label(label=f'{prefix}bash in {user}', hexpand=True)
            close_b = Gtk.Button(icon_name='window-close-symbolic', has_frame=False)
            close_b.connect('clicked', lambda _b, p=page: self._close_tab(p))
            row.append(lbl)
            row.append(close_b)

            tab_btn = Gtk.Button(child=row, hexpand=True)
            tab_btn.add_css_class('gw-tab-btn-active' if i == cur else 'gw-tab-btn')
            tab_btn.connect('clicked', lambda _b, idx=i: (self.notebook.set_current_page(idx), self._rebuild_tabs()))
            self.tabs_box.append(tab_btn)


if __name__ == '__main__':
    signal.signal(signal.SIGINT, signal.SIG_DFL)
    app = DropDownTerminalApp()
    sys.exit(app.run(sys.argv))
