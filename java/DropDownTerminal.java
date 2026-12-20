import javax.swing.*;
import javax.swing.border.EmptyBorder;
import javax.swing.border.MatteBorder;
import java.awt.*;
import java.awt.datatransfer.DataFlavor;
import java.awt.datatransfer.StringSelection;
import java.awt.event.*;
import java.io.*;
import java.net.StandardProtocolFamily;
import java.net.UnixDomainSocketAddress;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.channels.ServerSocketChannel;
import java.nio.channels.SocketChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Deque;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;

/**
 * Custom local Java drop-down terminal (ddterm alternative) for GNOME Widgets.
 * Features:
 *  - Real kernel PTY via pty_bridge.py (runs bash/zsh, sudo, ssh, vim, nano, htop, git, etc.)
 *  - Full ANSI VT100 / xterm-256color / 24-bit TrueColor rendering & alternate screen buffer
 *  - Multi-tab sessions, 5000-line scrollback, mouse selection, copy/paste (Ctrl+Shift+C/V)
 *  - Single-instance Unix domain socket IPC for instant show/hide toggle from the GNOME top bar
 */
public class DropDownTerminal {

    private static final Color BG_CANVAS = new Color(0x0D, 0x0F, 0x14);
    private static final Color BG_HEADER = new Color(0x14, 0x17, 0x1F);
    private static final Color BG_TAB_IDLE = new Color(0x1B, 0x1F, 0x2A);
    private static final Color BG_TAB_ACTIVE = new Color(0x25, 0x2B, 0x3A);
    private static final Color BG_STATUS = new Color(0x11, 0x14, 0x1B);
    private static final Color BORDER_COLOR = new Color(0x2B, 0x31, 0x42);
    private static final Color ACCENT_RED = new Color(0xD7, 0x19, 0x21);
    private static final Color FG_DEFAULT = new Color(0xE6, 0xEA, 0xF2);
    private static final Color FG_MUTED = new Color(0x8E, 0x97, 0xAA);
    private static final Color SEL_BG = new Color(0x36, 0x52, 0x82, 180);

    private static final double[] HEIGHT_PRESETS = {0.36, 0.48, 0.68, 0.90};

    private static Path resolveSocketPath() {
        String rt = System.getenv("XDG_RUNTIME_DIR");
        if (rt != null && !rt.isEmpty() && Files.isDirectory(Path.of(rt))) {
            return Path.of(rt, "gnome-widgets-java-term.sock");
        }
        String user = System.getProperty("user.name", "user");
        return Path.of("/tmp", "gnome-widgets-java-term-" + user + ".sock");
    }

    private static boolean sendIpcCommand(Path sockPath, String command) {
        if (!Files.exists(sockPath)) return false;
        try (SocketChannel ch = SocketChannel.open(StandardProtocolFamily.UNIX)) {
            ch.connect(UnixDomainSocketAddress.of(sockPath));
            ByteBuffer buf = ByteBuffer.wrap((command + "\n").getBytes(StandardCharsets.UTF_8));
            while (buf.hasRemaining()) ch.write(buf);
            return true;
        } catch (IOException e) {
            return false;
        }
    }

    private static File resolveBridgeScript() {
        try {
            Path jarPath = Path.of(DropDownTerminal.class.getProtectionDomain().getCodeSource().getLocation().toURI());
            Path dir = Files.isDirectory(jarPath) ? jarPath : jarPath.getParent();
            File candidate = dir.resolve("pty_bridge.py").toFile();
            if (candidate.isFile()) return candidate;
        } catch (Exception ignored) {
        }
        File fallback = new File(System.getProperty("user.home"),
                ".local/share/gnome-shell/extensions/gnome-widgets@local/java/pty_bridge.py");
        return fallback;
    }

    public static void main(String[] args) {
        boolean startHidden = false;
        String ipcCmd = null;
        for (String a : args) {
            if ("--toggle".equals(a)) ipcCmd = "TOGGLE";
            else if ("--hide".equals(a)) ipcCmd = "HIDE";
            else if ("--quit".equals(a)) ipcCmd = "QUIT";
            else if ("--show".equals(a)) ipcCmd = "SHOW";
            else if ("--daemon".equals(a)) startHidden = true;
        }

        Path sockPath = resolveSocketPath();
        if (ipcCmd != null && sendIpcCommand(sockPath, ipcCmd)) {
            return;
        }
        if ("HIDE".equals(ipcCmd) || "QUIT".equals(ipcCmd)) {
            return;
        }

        final boolean hiddenInit = startHidden;
        SwingUtilities.invokeLater(() -> {
            try {
                UIManager.setLookAndFeel(UIManager.getCrossPlatformLookAndFeelClassName());
            } catch (Exception ignored) {
            }
            new TerminalApp(sockPath, resolveBridgeScript(), hiddenInit);
        });
    }

    // =========================================================================
    // Main drop-down window & IPC server
    // =========================================================================
    static class TerminalApp {
        private final Path sockPath;
        private final File bridgeScript;
        private final JFrame frame;
        private final JPanel tabStrip;
        private final JPanel contentHolder;
        private final JLabel titleLabel;
        private final JLabel dimLabel;
        private final JLabel fontLabel;
        private final JButton heightBtn;
        private final JButton pinBtn;
        private final List<TabEntry> tabs = new CopyOnWriteArrayList<>();

        private TabEntry activeTab;
        private int heightIdx = 1; // 48% default
        private int fontSize = 13;
        private boolean pinnedOnTop = true;
        private int tabCounter = 0;
        private ServerSocketChannel ipcServer;
        private volatile boolean shuttingDown = false;

        TerminalApp(Path sockPath, File bridgeScript, boolean startHidden) {
            this.sockPath = sockPath;
            this.bridgeScript = bridgeScript;

            frame = new JFrame("GNOME Widgets Shell");
            frame.setUndecorated(true);
            frame.setAlwaysOnTop(pinnedOnTop);
            frame.setDefaultCloseOperation(WindowConstants.HIDE_ON_CLOSE);
            frame.getContentPane().setBackground(BG_CANVAS);

            JPanel root = new JPanel(new BorderLayout());
            root.setBackground(BG_CANVAS);
            root.setBorder(BorderFactory.createCompoundBorder(
                    new MatteBorder(0, 1, 2, 1, BORDER_COLOR),
                    new EmptyBorder(0, 0, 0, 0)
            ));

            // Top sleek header bar
            JPanel header = new JPanel(new BorderLayout(8, 0));
            header.setBackground(BG_HEADER);
            header.setBorder(BorderFactory.createCompoundBorder(
                    new MatteBorder(0, 0, 1, 0, BORDER_COLOR),
                    new EmptyBorder(6, 10, 6, 10)
            ));

            JPanel leftGroup = new JPanel(new FlowLayout(FlowLayout.LEFT, 6, 0));
            leftGroup.setOpaque(false);

            JPanel dot = new JPanel() {
                @Override
                protected void paintComponent(Graphics g) {
                    Graphics2D g2 = (Graphics2D) g.create();
                    g2.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
                    g2.setColor(ACCENT_RED);
                    g2.fillOval(0, 2, 8, 8);
                    g2.dispose();
                }
            };
            dot.setOpaque(false);
            dot.setPreferredSize(new Dimension(10, 12));
            leftGroup.add(dot);

            JLabel brand = new JLabel("SHELL");
            brand.setForeground(FG_DEFAULT);
            brand.setFont(new Font(Font.MONOSPACED, Font.BOLD, 11));
            leftGroup.add(brand);

            tabStrip = new JPanel(new FlowLayout(FlowLayout.LEFT, 4, 0));
            tabStrip.setOpaque(false);
            leftGroup.add(tabStrip);

            JButton addTabBtn = makeToolbarBtn("+", "New Tab (Ctrl+Shift+T)");
            addTabBtn.addActionListener(e -> createTab(null));
            leftGroup.add(addTabBtn);

            header.add(leftGroup, BorderLayout.CENTER);

            JPanel rightGroup = new JPanel(new FlowLayout(FlowLayout.RIGHT, 4, 0));
            rightGroup.setOpaque(false);

            JButton copyBtn = makeToolbarBtn("Copy", "Copy selection (Ctrl+Shift+C)");
            copyBtn.addActionListener(e -> {
                if (activeTab != null) activeTab.pane.copySelection();
            });
            JButton pasteBtn = makeToolbarBtn("Paste", "Paste clipboard (Ctrl+Shift+V)");
            pasteBtn.addActionListener(e -> {
                if (activeTab != null) activeTab.pane.pasteClipboard();
            });
            JButton clearBtn = makeToolbarBtn("Clear", "Clear screen (Ctrl+L)");
            clearBtn.addActionListener(e -> {
                if (activeTab != null) activeTab.pane.sendInput("\u000c");
            });

            JButton fontDecBtn = makeToolbarBtn("−", "Decrease font");
            fontDecBtn.addActionListener(e -> adjustFont(-1));
            fontLabel = new JLabel(fontSize + "pt");
            fontLabel.setForeground(FG_MUTED);
            fontLabel.setFont(new Font(Font.SANS_SERIF, Font.PLAIN, 11));
            JButton fontIncBtn = makeToolbarBtn("+", "Increase font");
            fontIncBtn.addActionListener(e -> adjustFont(1));

            heightBtn = makeToolbarBtn("48%", "Cycle drop-down height");
            heightBtn.addActionListener(e -> {
                heightIdx = (heightIdx + 1) % HEIGHT_PRESETS.length;
                applyDropDownBounds();
                heightBtn.setText(Math.round(HEIGHT_PRESETS[heightIdx] * 100) + "%");
            });

            pinBtn = makeToolbarBtn("Pin", "Toggle always on top");
            pinBtn.setForeground(ACCENT_RED);
            pinBtn.addActionListener(e -> {
                pinnedOnTop = !pinnedOnTop;
                frame.setAlwaysOnTop(pinnedOnTop);
                pinBtn.setForeground(pinnedOnTop ? ACCENT_RED : FG_MUTED);
            });

            JButton hideBtn = makeToolbarBtn("Hide", "Hide drop-down (keep shell running)");
            hideBtn.addActionListener(e -> hideWindow());

            rightGroup.add(copyBtn);
            rightGroup.add(pasteBtn);
            rightGroup.add(clearBtn);
            rightGroup.add(Box.createHorizontalStrut(4));
            rightGroup.add(fontDecBtn);
            rightGroup.add(fontLabel);
            rightGroup.add(fontIncBtn);
            rightGroup.add(Box.createHorizontalStrut(4));
            rightGroup.add(heightBtn);
            rightGroup.add(pinBtn);
            rightGroup.add(hideBtn);

            header.add(rightGroup, BorderLayout.EAST);
            root.add(header, BorderLayout.NORTH);

            contentHolder = new JPanel(new BorderLayout());
            contentHolder.setBackground(BG_CANVAS);
            root.add(contentHolder, BorderLayout.CENTER);

            // Bottom status bar
            JPanel statusBar = new JPanel(new BorderLayout(8, 0));
            statusBar.setBackground(BG_STATUS);
            statusBar.setBorder(BorderFactory.createCompoundBorder(
                    new MatteBorder(1, 0, 0, 0, BORDER_COLOR),
                    new EmptyBorder(3, 10, 3, 10)
            ));
            titleLabel = new JLabel("bash — ready");
            titleLabel.setForeground(FG_MUTED);
            titleLabel.setFont(new Font(Font.SANS_SERIF, Font.PLAIN, 11));
            dimLabel = new JLabel("Ctrl+Shift+T tab · Ctrl+Shift+C/V copy/paste · Ctrl+Shift+± zoom · F12 hide");
            dimLabel.setForeground(new Color(0x66, 0x70, 0x85));
            dimLabel.setFont(new Font(Font.SANS_SERIF, Font.PLAIN, 11));
            statusBar.add(titleLabel, BorderLayout.WEST);
            statusBar.add(dimLabel, BorderLayout.EAST);
            root.add(statusBar, BorderLayout.SOUTH);

            frame.setContentPane(root);
            applyDropDownBounds();

            // Clean up on exit
            Runtime.getRuntime().addShutdownHook(new Thread(this::shutdown));

            // Create initial shell tab
            createTab(System.getProperty("user.home"));

            // Start single-instance Unix socket server
            startIpcServer();

            if (!startHidden) {
                showWindow();
            }
        }

        private JButton makeToolbarBtn(String text, String tooltip) {
            JButton b = new JButton(text);
            b.setToolTipText(tooltip);
            b.setForeground(FG_DEFAULT);
            b.setBackground(BG_TAB_IDLE);
            b.setFont(new Font(Font.SANS_SERIF, Font.BOLD, 11));
            b.setFocusPainted(false);
            b.setBorderPainted(true);
            b.setBorder(BorderFactory.createCompoundBorder(
                    BorderFactory.createLineBorder(BORDER_COLOR, 1, true),
                    new EmptyBorder(3, 8, 3, 8)
            ));
            b.setCursor(Cursor.getPredefinedCursor(Cursor.HAND_CURSOR));
            b.addMouseListener(new MouseAdapter() {
                @Override
                public void mouseEntered(MouseEvent e) {
                    b.setBackground(BG_TAB_ACTIVE);
                }

                @Override
                public void mouseExited(MouseEvent e) {
                    b.setBackground(BG_TAB_IDLE);
                }
            });
            return b;
        }

        private void applyDropDownBounds() {
            Rectangle bounds = GraphicsEnvironment.getLocalGraphicsEnvironment()
                    .getDefaultScreenDevice().getDefaultConfiguration().getBounds();
            Insets insets = Toolkit.getDefaultToolkit().getScreenInsets(
                    GraphicsEnvironment.getLocalGraphicsEnvironment().getDefaultScreenDevice().getDefaultConfiguration()
            );
            int topOffset = Math.max(28, insets.top);
            int usableW = Math.max(640, bounds.width - insets.left - insets.right);
            int usableH = Math.max(400, bounds.height - topOffset - insets.bottom);
            int winW = Math.max(720, (int) Math.round(usableW * 0.98));
            int winH = Math.max(260, (int) Math.round(usableH * HEIGHT_PRESETS[heightIdx]));
            int x = bounds.x + insets.left + (usableW - winW) / 2;
            int y = bounds.y + topOffset;
            frame.setBounds(x, y, winW, winH);
            frame.revalidate();
            if (activeTab != null) activeTab.pane.syncGridSize();
        }

        private void adjustFont(int delta) {
            fontSize = Math.max(9, Math.min(26, fontSize + delta));
            fontLabel.setText(fontSize + "pt");
            for (TabEntry t : tabs) t.pane.setFontSize(fontSize);
            if (activeTab != null) activeTab.pane.requestFocusInWindow();
        }

        private void createTab(String cwd) {
            tabCounter++;
            String label = "Shell " + tabCounter;
            TabEntry entry = new TabEntry(label);
            TerminalPane pane = new TerminalPane(bridgeScript, fontSize, cwd, this, entry);
            entry.pane = pane;
            tabs.add(entry);
            selectTab(entry);
            rebuildTabStrip();
        }

        private void closeTab(TabEntry entry) {
            if (entry == null) return;
            entry.pane.terminate();
            tabs.remove(entry);
            if (tabs.isEmpty()) {
                hideWindow();
                createTab(System.getProperty("user.home"));
                return;
            }
            if (activeTab == entry) {
                selectTab(tabs.get(tabs.size() - 1));
            }
            rebuildTabStrip();
        }

        private void selectTab(TabEntry entry) {
            activeTab = entry;
            contentHolder.removeAll();
            contentHolder.add(entry.pane, BorderLayout.CENTER);
            contentHolder.revalidate();
            contentHolder.repaint();
            titleLabel.setText(entry.title);
            entry.pane.syncGridSize();
            SwingUtilities.invokeLater(() -> entry.pane.requestFocusInWindow());
            rebuildTabStrip();
        }

        private void updateTabTitle(TabEntry entry, String title) {
            if (title == null || title.isEmpty()) return;
            String shortTitle = title.length() > 26 ? title.substring(title.length() - 26) : title;
            entry.title = title;
            entry.label = shortTitle;
            if (entry == activeTab) titleLabel.setText(title);
            rebuildTabStrip();
        }

        private void rebuildTabStrip() {
            tabStrip.removeAll();
            for (TabEntry t : tabs) {
                boolean isSel = t == activeTab;
                JPanel pill = new JPanel(new FlowLayout(FlowLayout.LEFT, 4, 0));
                pill.setBackground(isSel ? BG_TAB_ACTIVE : BG_TAB_IDLE);
                pill.setBorder(BorderFactory.createCompoundBorder(
                        BorderFactory.createLineBorder(isSel ? ACCENT_RED : BORDER_COLOR, 1, true),
                        new EmptyBorder(2, 6, 2, 4)
                ));

                JLabel lbl = new JLabel(t.label);
                lbl.setForeground(isSel ? FG_DEFAULT : FG_MUTED);
                lbl.setFont(new Font(Font.SANS_SERIF, isSel ? Font.BOLD : Font.PLAIN, 11));
                lbl.setCursor(Cursor.getPredefinedCursor(Cursor.HAND_CURSOR));
                lbl.addMouseListener(new MouseAdapter() {
                    @Override
                    public void mousePressed(MouseEvent e) {
                        selectTab(t);
                    }
                });

                JLabel close = new JLabel("×");
                close.setForeground(FG_MUTED);
                close.setFont(new Font(Font.SANS_SERIF, Font.BOLD, 12));
                close.setCursor(Cursor.getPredefinedCursor(Cursor.HAND_CURSOR));
                close.addMouseListener(new MouseAdapter() {
                    @Override
                    public void mousePressed(MouseEvent e) {
                        closeTab(t);
                    }
                });

                pill.add(lbl);
                pill.add(close);
                tabStrip.add(pill);
            }
            tabStrip.revalidate();
            tabStrip.repaint();
        }

        private void showWindow() {
            applyDropDownBounds();
            frame.setVisible(true);
            frame.setExtendedState(Frame.NORMAL);
            frame.toFront();
            frame.requestFocus();
            if (activeTab != null) {
                SwingUtilities.invokeLater(() -> {
                    activeTab.pane.syncGridSize();
                    activeTab.pane.requestFocusInWindow();
                });
            }
        }

        private void hideWindow() {
            frame.setVisible(false);
        }

        private void toggleWindow() {
            if (frame.isVisible()) hideWindow();
            else showWindow();
        }

        private void startIpcServer() {
            Thread t = new Thread(() -> {
                try {
                    Files.deleteIfExists(sockPath);
                    ipcServer = ServerSocketChannel.open(StandardProtocolFamily.UNIX);
                    ipcServer.bind(UnixDomainSocketAddress.of(sockPath));
                    while (!shuttingDown) {
                        try (SocketChannel client = ipcServer.accept()) {
                            ByteBuffer buf = ByteBuffer.allocate(128);
                            int n = client.read(buf);
                            if (n > 0) {
                                String cmd = new String(buf.array(), 0, n, StandardCharsets.UTF_8).trim().toUpperCase();
                                if ("TOGGLE".equals(cmd)) SwingUtilities.invokeLater(this::toggleWindow);
                                else if ("SHOW".equals(cmd)) SwingUtilities.invokeLater(this::showWindow);
                                else if ("HIDE".equals(cmd)) SwingUtilities.invokeLater(this::hideWindow);
                                else if ("QUIT".equals(cmd)) {
                                    SwingUtilities.invokeLater(() -> {
                                        shutdown();
                                        System.exit(0);
                                    });
                                    break;
                                }
                            }
                        } catch (IOException e) {
                            if (shuttingDown) break;
                        }
                    }
                } catch (IOException e) {
                    System.err.println("[gnome-widgets-java-term] IPC error: " + e.getMessage());
                }
            }, "ipc-server");
            t.setDaemon(true);
            t.start();
        }

        private void shutdown() {
            shuttingDown = true;
            for (TabEntry t : tabs) {
                try {
                    t.pane.terminate();
                } catch (Exception ignored) {
                }
            }
            try {
                if (ipcServer != null) ipcServer.close();
            } catch (IOException ignored) {
            }
            try {
                Files.deleteIfExists(sockPath);
            } catch (IOException ignored) {
            }
        }
    }

    static class TabEntry {
        String label;
        String title;
        TerminalPane pane;

        TabEntry(String label) {
            this.label = label;
            this.title = label;
        }
    }

    // =========================================================================
    // VT100 / xterm-256color / TrueColor Terminal Grid & Emulator
    // =========================================================================
    static class Cell {
        char ch = ' ';
        Color fg = FG_DEFAULT;
        Color bg = null;
        boolean bold = false;
        boolean dim = false;
        boolean italic = false;
        boolean underline = false;
        boolean inverse = false;

        Cell copy() {
            Cell c = new Cell();
            c.ch = this.ch;
            c.fg = this.fg;
            c.bg = this.bg;
            c.bold = this.bold;
            c.dim = this.dim;
            c.italic = this.italic;
            c.underline = this.underline;
            c.inverse = this.inverse;
            return c;
        }

        void reset() {
            ch = ' ';
            fg = FG_DEFAULT;
            bg = null;
            bold = dim = italic = underline = inverse = false;
        }
    }

    static class TerminalPane extends JComponent {
        private static final Color[] ANSI_16 = {
                new Color(0x1E, 0x22, 0x2D), // 0 black
                new Color(0xF7, 0x76, 0x8E), // 1 red
                new Color(0x9E, 0xCE, 0x6A), // 2 green
                new Color(0xE0, 0xAF, 0x68), // 3 yellow
                new Color(0x7A, 0xA2, 0xF7), // 4 blue
                new Color(0xBB, 0x9A, 0xF7), // 5 magenta
                new Color(0x7D, 0xCF, 0xFF), // 6 cyan
                new Color(0xC0, 0xCA, 0xF5), // 7 white
                new Color(0x56, 0x5F, 0x89), // 8 bright black
                new Color(0xFF, 0x89, 0x9D), // 9 bright red
                new Color(0xB9, 0xF2, 0x7C), // 10 bright green
                new Color(0xFF, 0xC7, 0x77), // 11 bright yellow
                new Color(0x8D, 0xB0, 0xFF), // 12 bright blue
                new Color(0xD2, 0xB8, 0xFF), // 13 bright magenta
                new Color(0xA4, 0xE4, 0xFF), // 14 bright cyan
                new Color(0xFF, 0xFF, 0xFF), // 15 bright white
        };

        private final TerminalApp app;
        private final TabEntry tabEntry;
        private final File bridgeScript;
        private Font baseFont;
        private Font boldFont;
        private int charW = 8;
        private int charH = 17;
        private int baseline = 13;
        private final int padX = 10;
        private final int padY = 8;

        private int cols = 120;
        private int rows = 24;
        private Cell[][] grid;
        private Cell[][] savedGrid;
        private final Deque<Cell[]> scrollback = new ArrayDeque<>();
        private static final int MAX_SCROLLBACK = 5000;
        private int viewOffset = 0;

        private int curRow = 0;
        private int curCol = 0;
        private int savedRow = 0;
        private int savedCol = 0;
        private int scrollTop = 0;
        private int scrollBottom = 23;
        private boolean cursorVisible = true;
        private boolean appCursorKeys = false;
        private boolean bracketedPaste = false;
        private boolean inAltScreen = false;
        private boolean cursorBlinkOn = true;

        // Current SGR attributes
        private Color curFg = FG_DEFAULT;
        private Color curBg = null;
        private boolean curBold, curDim, curItalic, curUnderline, curInverse;

        // Selection state (screen coordinates relative to displayed lines)
        private Point selStart = null;
        private Point selEnd = null;

        // ANSI parser state
        private int parseState = 0; // 0=normal, 1=ESC, 2=CSI, 3=OSC, 4=charset
        private final StringBuilder escBuf = new StringBuilder();
        private boolean oscSawEsc = false;

        // PTY process
        private Process process;
        private OutputStream ptyIn;
        private final Object writeLock = new Object();
        private volatile boolean alive = false;
        private final Timer blinkTimer;
        private final Timer repaintTimer;
        private volatile boolean dirty = true;

        TerminalPane(File bridgeScript, int fontSize, String cwd, TerminalApp app, TabEntry tabEntry) {
            this.bridgeScript = bridgeScript;
            this.app = app;
            this.tabEntry = tabEntry;
            setOpaque(true);
            setBackground(BG_CANVAS);
            setFocusable(true);
            setFocusTraversalKeysEnabled(false); // allow Tab key to reach shell!

            updateFont(fontSize);
            grid = makeGrid(rows, cols);

            blinkTimer = new Timer(530, e -> {
                cursorBlinkOn = !cursorBlinkOn;
                if (viewOffset == 0 && cursorVisible) repaint();
            });
            blinkTimer.start();

            repaintTimer = new Timer(16, e -> {
                if (dirty) {
                    dirty = false;
                    repaint();
                }
            });
            repaintTimer.start();

            bindInput();
            startPty(cwd);
        }

        private static Font pickMonoFont(int size) {
            String[] prefs = {"JetBrains Mono", "Adwaita Mono", "Cascadia Mono", "Fira Code", "Source Code Pro", "DejaVu Sans Mono", "Liberation Mono"};
            var available = Arrays.asList(GraphicsEnvironment.getLocalGraphicsEnvironment().getAvailableFontFamilyNames());
            for (String name : prefs) {
                if (available.contains(name)) return new Font(name, Font.PLAIN, size);
            }
            return new Font(Font.MONOSPACED, Font.PLAIN, size);
        }

        private void updateFont(int size) {
            baseFont = pickMonoFont(size);
            boldFont = baseFont.deriveFont(Font.BOLD);
            FontMetrics fm = getFontMetrics(baseFont);
            charW = Math.max(5, fm.charWidth('M'));
            charH = Math.max(10, fm.getHeight() + 2);
            baseline = fm.getAscent() + 1;
        }

        void setFontSize(int size) {
            updateFont(size);
            syncGridSize();
            dirty = true;
        }

        private static Cell[][] makeGrid(int r, int c) {
            Cell[][] g = new Cell[r][c];
            for (int i = 0; i < r; i++) {
                for (int j = 0; j < c; j++) g[i][j] = new Cell();
            }
            return g;
        }

        void syncGridSize() {
            int w = getWidth();
            int h = getHeight();
            if (w <= 0 || h <= 0) return;
            int newCols = Math.max(20, (w - padX * 2) / charW);
            int newRows = Math.max(5, (h - padY * 2) / charH);
            if (newCols == cols && newRows == rows) return;

            synchronized (this) {
                Cell[][] ng = makeGrid(newRows, newCols);
                int copyR = Math.min(rows, newRows);
                int copyC = Math.min(cols, newCols);
                for (int r = 0; r < copyR; r++) {
                    for (int c = 0; c < copyC; c++) {
                        ng[r][c] = grid[r][c];
                    }
                }
                grid = ng;
                rows = newRows;
                cols = newCols;
                curRow = Math.max(0, Math.min(rows - 1, curRow));
                curCol = Math.max(0, Math.min(cols - 1, curCol));
                scrollTop = 0;
                scrollBottom = rows - 1;
                dirty = true;
            }
            sendResize(newRows, newCols);
        }

        private void startPty(String cwd) {
            try {
                List<String> cmd = List.of(
                        "python3",
                        bridgeScript.getAbsolutePath(),
                        String.valueOf(rows),
                        String.valueOf(cols),
                        cwd != null ? cwd : System.getProperty("user.home")
                );
                ProcessBuilder pb = new ProcessBuilder(cmd);
                pb.redirectErrorStream(true);
                process = pb.start();
                ptyIn = process.getOutputStream();
                alive = true;

                Thread reader = new Thread(() -> {
                    try (InputStream in = process.getInputStream()) {
                        byte[] buf = new byte[16384];
                        ByteArrayOutputStream carry = new ByteArrayOutputStream();
                        int n;
                        while ((n = in.read(buf)) != -1) {
                            carry.write(buf, 0, n);
                            byte[] all = carry.toByteArray();
                            int validLen = utf8SafePrefixLength(all);
                            if (validLen > 0) {
                                String text = new String(all, 0, validLen, StandardCharsets.UTF_8);
                                carry.reset();
                                if (validLen < all.length) {
                                    carry.write(all, validLen, all.length - validLen);
                                }
                                feed(text);
                            }
                        }
                    } catch (IOException ignored) {
                    } finally {
                        alive = false;
                        feed("\r\n\u001b[38;5;203m[Shell exited — press Ctrl+Shift+T for a new tab]\u001b[0m\r\n");
                    }
                }, "pty-reader");
                reader.setDaemon(true);
                reader.start();
            } catch (IOException e) {
                feed("\r\n\u001b[31mFailed to launch shell: " + e.getMessage() + "\u001b[0m\r\n");
            }
        }

        private static int utf8SafePrefixLength(byte[] bytes) {
            int len = bytes.length;
            if (len == 0) return 0;
            int back = 0;
            while (back < 3 && back < len && (bytes[len - 1 - back] & 0xC0) == 0x80) {
                back++;
            }
            int idx = len - 1 - back;
            if (idx < 0) return len;
            int lead = bytes[idx] & 0xFF;
            int need = 1;
            if ((lead & 0xE0) == 0xC0) need = 2;
            else if ((lead & 0xF0) == 0xE0) need = 3;
            else if ((lead & 0xF8) == 0xF0) need = 4;
            int have = len - idx;
            return have < need ? idx : len;
        }

        void sendInput(String s) {
            if (s == null || s.isEmpty()) return;
            sendBytes(s.getBytes(StandardCharsets.UTF_8));
        }

        void sendBytes(byte[] data) {
            if (!alive || ptyIn == null || data == null || data.length == 0) return;
            viewOffset = 0;
            cursorBlinkOn = true;
            synchronized (writeLock) {
                try {
                    ByteBuffer hdr = ByteBuffer.allocate(5).order(ByteOrder.BIG_ENDIAN);
                    hdr.put((byte) 'D');
                    hdr.putInt(data.length);
                    ptyIn.write(hdr.array());
                    ptyIn.write(data);
                    ptyIn.flush();
                } catch (IOException ignored) {
                    alive = false;
                }
            }
        }

        private void sendResize(int r, int c) {
            if (!alive || ptyIn == null) return;
            synchronized (writeLock) {
                try {
                    ByteBuffer hdr = ByteBuffer.allocate(5).order(ByteOrder.BIG_ENDIAN);
                    hdr.put((byte) 'R');
                    hdr.putShort((short) r);
                    hdr.putShort((short) c);
                    ptyIn.write(hdr.array());
                    ptyIn.flush();
                } catch (IOException ignored) {
                }
            }
        }

        void terminate() {
            alive = false;
            blinkTimer.stop();
            repaintTimer.stop();
            synchronized (writeLock) {
                if (ptyIn != null) {
                    try {
                        ptyIn.write('Q');
                        ptyIn.flush();
                    } catch (IOException ignored) {
                    }
                }
            }
            if (process != null) {
                process.destroy();
            }
        }

        void copySelection() {
            String sel = getSelectedText();
            if (sel == null || sel.isEmpty()) return;
            Toolkit.getDefaultToolkit().getSystemClipboard().setContents(new StringSelection(sel), null);
        }

        void pasteClipboard() {
            try {
                Object data = Toolkit.getDefaultToolkit().getSystemClipboard().getData(DataFlavor.stringFlavor);
                if (data instanceof String s && !s.isEmpty()) {
                    if (bracketedPaste) {
                        sendInput("\u001b[200~" + s + "\u001b[201~");
                    } else {
                        sendInput(s.replace("\r\n", "\r").replace("\n", "\r"));
                    }
                }
            } catch (Exception ignored) {
            }
        }

        private String getSelectedText() {
            if (selStart == null || selEnd == null) return "";
            Point a = selStart, b = selEnd;
            if (a.y > b.y || (a.y == b.y && a.x > b.x)) {
                Point tmp = a;
                a = b;
                b = tmp;
            }
            StringBuilder sb = new StringBuilder();
            synchronized (this) {
                for (int sy = a.y; sy <= b.y; sy++) {
                    Cell[] row = getDisplayRow(sy);
                    if (row == null) continue;
                    int x0 = (sy == a.y) ? Math.max(0, a.x) : 0;
                    int x1 = (sy == b.y) ? Math.min(row.length - 1, b.x) : row.length - 1;
                    StringBuilder line = new StringBuilder();
                    for (int x = x0; x <= x1; x++) line.append(row[x].ch);
                    int end = line.length();
                    while (end > 0 && line.charAt(end - 1) == ' ') end--;
                    sb.append(line, 0, end);
                    if (sy < b.y) sb.append('\n');
                }
            }
            return sb.toString();
        }

        private Cell[] getDisplayRow(int displayRow) {
            int sbSize = scrollback.size();
            int startIdx = sbSize - viewOffset;
            int absIdx = startIdx + displayRow;
            if (absIdx < 0) return null;
            if (absIdx < sbSize) {
                int i = 0;
                for (Cell[] r : scrollback) {
                    if (i++ == absIdx) return r;
                }
                return null;
            }
            int gr = absIdx - sbSize;
            return (gr >= 0 && gr < rows) ? grid[gr] : null;
        }

        private void bindInput() {
            addComponentListener(new ComponentAdapter() {
                @Override
                public void componentResized(ComponentEvent e) {
                    syncGridSize();
                }
            });

            addMouseWheelListener(e -> {
                int rot = e.getWheelRotation();
                if (inAltScreen) {
                    String seq = rot < 0 ? (appCursorKeys ? "\u001bOA" : "\u001b[A") : (appCursorKeys ? "\u001bOB" : "\u001b[B");
                    for (int i = 0; i < Math.abs(rot) * 2; i++) sendInput(seq);
                } else {
                    viewOffset = Math.max(0, Math.min(scrollback.size(), viewOffset - rot * 3));
                    dirty = true;
                }
            });

            MouseAdapter mouse = new MouseAdapter() {
                @Override
                public void mousePressed(MouseEvent e) {
                    requestFocusInWindow();
                    if (SwingUtilities.isMiddleMouseButton(e)) {
                        pasteClipboard();
                        return;
                    }
                    if (SwingUtilities.isRightMouseButton(e)) {
                        JPopupMenu menu = new JPopupMenu();
                        JMenuItem copy = new JMenuItem("Copy");
                        copy.addActionListener(ev -> copySelection());
                        JMenuItem paste = new JMenuItem("Paste");
                        paste.addActionListener(ev -> pasteClipboard());
                        JMenuItem clear = new JMenuItem("Clear Screen");
                        clear.addActionListener(ev -> sendInput("\u000c"));
                        JMenuItem newTab = new JMenuItem("New Tab");
                        newTab.addActionListener(ev -> app.createTab(null));
                        menu.add(copy);
                        menu.add(paste);
                        menu.addSeparator();
                        menu.add(clear);
                        menu.add(newTab);
                        menu.show(TerminalPane.this, e.getX(), e.getY());
                        return;
                    }
                    selStart = pixelToCell(e.getX(), e.getY());
                    selEnd = selStart;
                    dirty = true;
                }

                @Override
                public void mouseDragged(MouseEvent e) {
                    if (selStart != null) {
                        selEnd = pixelToCell(e.getX(), e.getY());
                        dirty = true;
                    }
                }
            };
            addMouseListener(mouse);
            addMouseMotionListener(mouse);

            addKeyListener(new KeyAdapter() {
                @Override
                public void keyPressed(KeyEvent e) {
                    int code = e.getKeyCode();
                    boolean ctrl = e.isControlDown();
                    boolean shift = e.isShiftDown();
                    boolean alt = e.isAltDown();

                    if (code == KeyEvent.VK_F12) {
                        app.hideWindow();
                        e.consume();
                        return;
                    }
                    if (ctrl && shift) {
                        if (code == KeyEvent.VK_C) {
                            copySelection();
                            e.consume();
                            return;
                        }
                        if (code == KeyEvent.VK_V) {
                            pasteClipboard();
                            e.consume();
                            return;
                        }
                        if (code == KeyEvent.VK_T) {
                            app.createTab(null);
                            e.consume();
                            return;
                        }
                        if (code == KeyEvent.VK_W) {
                            app.closeTab(tabEntry);
                            e.consume();
                            return;
                        }
                        if (code == KeyEvent.VK_EQUALS || code == KeyEvent.VK_PLUS || code == KeyEvent.VK_ADD) {
                            app.adjustFont(1);
                            e.consume();
                            return;
                        }
                        if (code == KeyEvent.VK_MINUS || code == KeyEvent.VK_SUBTRACT) {
                            app.adjustFont(-1);
                            e.consume();
                            return;
                        }
                    }

                    // Page scrollback with Shift+PageUp/Down
                    if (shift && !inAltScreen && code == KeyEvent.VK_PAGE_UP) {
                        viewOffset = Math.min(scrollback.size(), viewOffset + Math.max(1, rows - 2));
                        dirty = true;
                        e.consume();
                        return;
                    }
                    if (shift && !inAltScreen && code == KeyEvent.VK_PAGE_DOWN) {
                        viewOffset = Math.max(0, viewOffset - Math.max(1, rows - 2));
                        dirty = true;
                        e.consume();
                        return;
                    }

                    String seq = null;
                    switch (code) {
                        case KeyEvent.VK_ENTER -> seq = "\r";
                        case KeyEvent.VK_BACK_SPACE -> seq = alt ? "\u001b\u007f" : "\u007f";
                        case KeyEvent.VK_TAB -> seq = shift ? "\u001b[Z" : "\t";
                        case KeyEvent.VK_ESCAPE -> seq = "\u001b";
                        case KeyEvent.VK_UP -> seq = appCursorKeys ? "\u001bOA" : "\u001b[A";
                        case KeyEvent.VK_DOWN -> seq = appCursorKeys ? "\u001bOB" : "\u001b[B";
                        case KeyEvent.VK_RIGHT -> seq = ctrl ? "\u001b[1;5C" : (appCursorKeys ? "\u001bOC" : "\u001b[C");
                        case KeyEvent.VK_LEFT -> seq = ctrl ? "\u001b[1;5D" : (appCursorKeys ? "\u001bOD" : "\u001b[D");
                        case KeyEvent.VK_HOME -> seq = appCursorKeys ? "\u001bOH" : "\u001b[H";
                        case KeyEvent.VK_END -> seq = appCursorKeys ? "\u001bOF" : "\u001b[F";
                        case KeyEvent.VK_DELETE -> seq = "\u001b[3~";
                        case KeyEvent.VK_INSERT -> seq = "\u001b[2~";
                        case KeyEvent.VK_PAGE_UP -> seq = "\u001b[5~";
                        case KeyEvent.VK_PAGE_DOWN -> seq = "\u001b[6~";
                        case KeyEvent.VK_F1 -> seq = "\u001bOP";
                        case KeyEvent.VK_F2 -> seq = "\u001bOQ";
                        case KeyEvent.VK_F3 -> seq = "\u001bOR";
                        case KeyEvent.VK_F4 -> seq = "\u001bOS";
                        case KeyEvent.VK_F5 -> seq = "\u001b[15~";
                        case KeyEvent.VK_F6 -> seq = "\u001b[17~";
                        case KeyEvent.VK_F7 -> seq = "\u001b[18~";
                        case KeyEvent.VK_F8 -> seq = "\u001b[19~";
                        case KeyEvent.VK_F9 -> seq = "\u001b[20~";
                        case KeyEvent.VK_F10 -> seq = "\u001b[21~";
                        case KeyEvent.VK_F11 -> seq = "\u001b[23~";
                        default -> {
                            if (ctrl && !alt && code >= KeyEvent.VK_A && code <= KeyEvent.VK_Z) {
                                seq = String.valueOf((char) (code - KeyEvent.VK_A + 1));
                            } else if (ctrl && code == KeyEvent.VK_SPACE) {
                                seq = "\0";
                            }
                        }
                    }
                    if (seq != null) {
                        selStart = selEnd = null;
                        sendInput(seq);
                        e.consume();
                    }
                }

                @Override
                public void keyTyped(KeyEvent e) {
                    if (e.isControlDown()) return;
                    char ch = e.getKeyChar();
                    if (ch == KeyEvent.CHAR_UNDEFINED || ch == '\n' || ch == '\r' || ch == '\b' || ch == '\t' || ch == 27 || ch == 127) {
                        return;
                    }
                    selStart = selEnd = null;
                    if (e.isAltDown()) sendInput("\u001b" + ch);
                    else sendInput(String.valueOf(ch));
                    e.consume();
                }
            });
        }

        private Point pixelToCell(int px, int py) {
            int c = Math.max(0, Math.min(cols - 1, (px - padX) / charW));
            int r = Math.max(0, Math.min(rows - 1, (py - padY) / charH));
            return new Point(c, r);
        }

        // ------------------------- ANSI Parser -------------------------
        private void feed(String text) {
            synchronized (this) {
                for (int i = 0; i < text.length(); i++) {
                    char ch = text.charAt(i);
                    switch (parseState) {
                        case 0 -> {
                            if (ch == '\u001b') {
                                parseState = 1;
                                escBuf.setLength(0);
                            } else if (ch == '\r') {
                                curCol = 0;
                            } else if (ch == '\n' || ch == '\u000b' || ch == '\u000c') {
                                lineFeed();
                            } else if (ch == '\b') {
                                if (curCol > 0) curCol--;
                            } else if (ch == '\t') {
                                curCol = Math.min(cols - 1, ((curCol / 8) + 1) * 8);
                            } else if (ch == '\u0007') {
                                // ignore bell visually
                            } else if (ch >= 32) {
                                putChar(ch);
                            }
                        }
                        case 1 -> { // ESC
                            if (ch == '[') {
                                parseState = 2;
                                escBuf.setLength(0);
                            } else if (ch == ']') {
                                parseState = 3;
                                escBuf.setLength(0);
                                oscSawEsc = false;
                            } else if (ch == '(' || ch == ')' || ch == '*' || ch == '+') {
                                parseState = 4;
                            } else if (ch == '7') {
                                savedRow = curRow;
                                savedCol = curCol;
                                parseState = 0;
                            } else if (ch == '8') {
                                curRow = Math.max(0, Math.min(rows - 1, savedRow));
                                curCol = Math.max(0, Math.min(cols - 1, savedCol));
                                parseState = 0;
                            } else if (ch == 'M') {
                                reverseIndex();
                                parseState = 0;
                            } else if (ch == 'D') {
                                lineFeed();
                                parseState = 0;
                            } else if (ch == 'E') {
                                curCol = 0;
                                lineFeed();
                                parseState = 0;
                            } else if (ch == 'c') {
                                resetTerminal();
                                parseState = 0;
                            } else {
                                parseState = 0;
                            }
                        }
                        case 2 -> { // CSI
                            if (ch >= 0x40 && ch <= 0x7E) {
                                handleCsi(escBuf.toString(), ch);
                                parseState = 0;
                            } else {
                                escBuf.append(ch);
                            }
                        }
                        case 3 -> { // OSC
                            if (ch == '\u0007' || (oscSawEsc && ch == '\\')) {
                                if (oscSawEsc && escBuf.length() > 0) escBuf.setLength(escBuf.length() - 1);
                                handleOsc(escBuf.toString());
                                parseState = 0;
                            } else {
                                oscSawEsc = (ch == '\u001b');
                                escBuf.append(ch);
                            }
                        }
                        case 4 -> parseState = 0; // charset designator
                    }
                }
            }
            dirty = true;
        }

        private void putChar(char ch) {
            if (curCol >= cols) {
                curCol = 0;
                lineFeed();
            }
            Cell cell = grid[curRow][curCol];
            cell.ch = ch;
            cell.fg = curFg;
            cell.bg = curBg;
            cell.bold = curBold;
            cell.dim = curDim;
            cell.italic = curItalic;
            cell.underline = curUnderline;
            cell.inverse = curInverse;
            curCol++;
        }

        private void lineFeed() {
            if (curRow == scrollBottom) {
                scrollUp(scrollTop, scrollBottom, 1);
            } else if (curRow < rows - 1) {
                curRow++;
            }
        }

        private void reverseIndex() {
            if (curRow == scrollTop) {
                scrollDown(scrollTop, scrollBottom, 1);
            } else if (curRow > 0) {
                curRow--;
            }
        }

        private void scrollUp(int top, int bottom, int count) {
            count = Math.max(1, Math.min(bottom - top + 1, count));
            for (int n = 0; n < count; n++) {
                if (!inAltScreen && top == 0) {
                    Cell[] copy = new Cell[cols];
                    for (int c = 0; c < cols; c++) copy[c] = grid[0][c].copy();
                    scrollback.addLast(copy);
                    while (scrollback.size() > MAX_SCROLLBACK) scrollback.removeFirst();
                }
                for (int r = top; r < bottom; r++) grid[r] = grid[r + 1];
                grid[bottom] = new Cell[cols];
                for (int c = 0; c < cols; c++) grid[bottom][c] = new Cell();
            }
        }

        private void scrollDown(int top, int bottom, int count) {
            count = Math.max(1, Math.min(bottom - top + 1, count));
            for (int n = 0; n < count; n++) {
                for (int r = bottom; r > top; r--) grid[r] = grid[r - 1];
                grid[top] = new Cell[cols];
                for (int c = 0; c < cols; c++) grid[top][c] = new Cell();
            }
        }

        private void resetTerminal() {
            grid = makeGrid(rows, cols);
            curRow = curCol = 0;
            scrollTop = 0;
            scrollBottom = rows - 1;
            resetSgr();
        }

        private void resetSgr() {
            curFg = FG_DEFAULT;
            curBg = null;
            curBold = curDim = curItalic = curUnderline = curInverse = false;
        }

        private void handleOsc(String payload) {
            int semi = payload.indexOf(';');
            if (semi <= 0) return;
            String code = payload.substring(0, semi);
            if ("0".equals(code) || "2".equals(code)) {
                String title = payload.substring(semi + 1).trim();
                SwingUtilities.invokeLater(() -> app.updateTabTitle(tabEntry, title));
            }
        }

        private void handleCsi(String paramStr, char cmd) {
            boolean isPrivate = paramStr.startsWith("?");
            String clean = isPrivate ? paramStr.substring(1) : paramStr;
            String[] parts = clean.isEmpty() ? new String[0] : clean.split(";");
            int p0 = getParam(parts, 0, -1);
            int p1 = getParam(parts, 1, -1);

            if (isPrivate) {
                if (cmd == 'h' || cmd == 'l') {
                    boolean set = (cmd == 'h');
                    for (String p : parts) {
                        int m = parseIntSafe(p, -1);
                        if (m == 1) appCursorKeys = set;
                        else if (m == 25) cursorVisible = set;
                        else if (m == 2004) bracketedPaste = set;
                        else if (m == 1049 || m == 47 || m == 1047) {
                            if (set && !inAltScreen) {
                                savedGrid = grid;
                                savedRow = curRow;
                                savedCol = curCol;
                                grid = makeGrid(rows, cols);
                                curRow = curCol = 0;
                                scrollTop = 0;
                                scrollBottom = rows - 1;
                                inAltScreen = true;
                                viewOffset = 0;
                            } else if (!set && inAltScreen) {
                                if (savedGrid != null) {
                                    Cell[][] restored = makeGrid(rows, cols);
                                    for (int r = 0; r < Math.min(rows, savedGrid.length); r++) {
                                        for (int c = 0; c < Math.min(cols, savedGrid[r].length); c++) {
                                            restored[r][c] = savedGrid[r][c];
                                        }
                                    }
                                    grid = restored;
                                    savedGrid = null;
                                }
                                curRow = Math.max(0, Math.min(rows - 1, savedRow));
                                curCol = Math.max(0, Math.min(cols - 1, savedCol));
                                inAltScreen = false;
                            }
                        }
                    }
                }
                return;
            }

            switch (cmd) {
                case 'A' -> curRow = Math.max(0, curRow - (p0 > 0 ? p0 : 1));
                case 'B', 'e' -> curRow = Math.min(rows - 1, curRow + (p0 > 0 ? p0 : 1));
                case 'C', 'a' -> curCol = Math.min(cols - 1, curCol + (p0 > 0 ? p0 : 1));
                case 'D' -> curCol = Math.max(0, curCol - (p0 > 0 ? p0 : 1));
                case 'E' -> {
                    curCol = 0;
                    curRow = Math.min(rows - 1, curRow + (p0 > 0 ? p0 : 1));
                }
                case 'F' -> {
                    curCol = 0;
                    curRow = Math.max(0, curRow - (p0 > 0 ? p0 : 1));
                }
                case 'G', '`' -> curCol = Math.max(0, Math.min(cols - 1, (p0 > 0 ? p0 : 1) - 1));
                case 'd' -> curRow = Math.max(0, Math.min(rows - 1, (p0 > 0 ? p0 : 1) - 1));
                case 'H', 'f' -> {
                    curRow = Math.max(0, Math.min(rows - 1, (p0 > 0 ? p0 : 1) - 1));
                    curCol = Math.max(0, Math.min(cols - 1, (p1 > 0 ? p1 : 1) - 1));
                }
                case 'J' -> eraseDisplay(p0 < 0 ? 0 : p0);
                case 'K' -> eraseLine(p0 < 0 ? 0 : p0);
                case 'L' -> scrollDown(curRow, scrollBottom, p0 > 0 ? p0 : 1);
                case 'M' -> scrollUp(curRow, scrollBottom, p0 > 0 ? p0 : 1);
                case 'S' -> scrollUp(scrollTop, scrollBottom, p0 > 0 ? p0 : 1);
                case 'T' -> scrollDown(scrollTop, scrollBottom, p0 > 0 ? p0 : 1);
                case 'P' -> deleteChars(p0 > 0 ? p0 : 1);
                case '@' -> insertChars(p0 > 0 ? p0 : 1);
                case 'X' -> eraseChars(p0 > 0 ? p0 : 1);
                case 'r' -> {
                    int t = (p0 > 0 ? p0 : 1) - 1;
                    int b = (p1 > 0 ? p1 : rows) - 1;
                    if (t >= 0 && b < rows && t < b) {
                        scrollTop = t;
                        scrollBottom = b;
                        curRow = 0;
                        curCol = 0;
                    }
                }
                case 's' -> {
                    savedRow = curRow;
                    savedCol = curCol;
                }
                case 'u' -> {
                    curRow = Math.max(0, Math.min(rows - 1, savedRow));
                    curCol = Math.max(0, Math.min(cols - 1, savedCol));
                }
                case 'm' -> handleSgr(parts);
                case 'n' -> {
                    if (p0 == 6) sendInput("\u001b[" + (curRow + 1) + ";" + (curCol + 1) + "R");
                }
                default -> {
                }
            }
        }

        private void eraseDisplay(int mode) {
            if (mode == 2 || mode == 3) {
                for (int r = 0; r < rows; r++) for (int c = 0; c < cols; c++) grid[r][c].reset();
                if (mode == 3) scrollback.clear();
            } else if (mode == 0) {
                eraseLine(0);
                for (int r = curRow + 1; r < rows; r++) for (int c = 0; c < cols; c++) grid[r][c].reset();
            } else if (mode == 1) {
                eraseLine(1);
                for (int r = 0; r < curRow; r++) for (int c = 0; c < cols; c++) grid[r][c].reset();
            }
        }

        private void eraseLine(int mode) {
            if (mode == 2) {
                for (int c = 0; c < cols; c++) grid[curRow][c].reset();
            } else if (mode == 0) {
                for (int c = curCol; c < cols; c++) grid[curRow][c].reset();
            } else if (mode == 1) {
                for (int c = 0; c <= curCol && c < cols; c++) grid[curRow][c].reset();
            }
        }

        private void eraseChars(int n) {
            for (int c = curCol; c < Math.min(cols, curCol + n); c++) grid[curRow][c].reset();
        }

        private void deleteChars(int n) {
            int count = Math.min(cols - curCol, n);
            for (int c = curCol; c < cols - count; c++) grid[curRow][c] = grid[curRow][c + count];
            for (int c = cols - count; c < cols; c++) grid[curRow][c] = new Cell();
        }

        private void insertChars(int n) {
            int count = Math.min(cols - curCol, n);
            for (int c = cols - 1; c >= curCol + count; c--) grid[curRow][c] = grid[curRow][c - count];
            for (int c = curCol; c < curCol + count; c++) grid[curRow][c] = new Cell();
        }

        private void handleSgr(String[] parts) {
            if (parts.length == 0) {
                resetSgr();
                return;
            }
            for (int i = 0; i < parts.length; i++) {
                int code = parseIntSafe(parts[i], 0);
                if (code == 0) resetSgr();
                else if (code == 1) curBold = true;
                else if (code == 2) curDim = true;
                else if (code == 3) curItalic = true;
                else if (code == 4) curUnderline = true;
                else if (code == 7) curInverse = true;
                else if (code == 22) {
                    curBold = false;
                    curDim = false;
                } else if (code == 23) curItalic = false;
                else if (code == 24) curUnderline = false;
                else if (code == 27) curInverse = false;
                else if (code >= 30 && code <= 37) curFg = ANSI_16[code - 30];
                else if (code == 39) curFg = FG_DEFAULT;
                else if (code >= 40 && code <= 47) curBg = ANSI_16[code - 40];
                else if (code == 49) curBg = null;
                else if (code >= 90 && code <= 97) curFg = ANSI_16[code - 90 + 8];
                else if (code >= 100 && code <= 107) curBg = ANSI_16[code - 100 + 8];
                else if ((code == 38 || code == 48) && i + 1 < parts.length) {
                    int mode = parseIntSafe(parts[i + 1], -1);
                    Color col = null;
                    if (mode == 5 && i + 2 < parts.length) {
                        col = xterm256(parseIntSafe(parts[i + 2], 0));
                        i += 2;
                    } else if (mode == 2 && i + 4 < parts.length) {
                        int r = clampByte(parseIntSafe(parts[i + 2], 0));
                        int g = clampByte(parseIntSafe(parts[i + 3], 0));
                        int b = clampByte(parseIntSafe(parts[i + 4], 0));
                        col = new Color(r, g, b);
                        i += 4;
                    }
                    if (col != null) {
                        if (code == 38) curFg = col;
                        else curBg = col;
                    }
                }
            }
        }

        private static Color xterm256(int n) {
            if (n < 0) n = 0;
            if (n < 16) return ANSI_16[n];
            if (n < 232) {
                int idx = n - 16;
                int[] levels = {0, 95, 135, 175, 215, 255};
                return new Color(levels[idx / 36], levels[(idx / 6) % 6], levels[idx % 6]);
            }
            int v = Math.min(255, 8 + (n - 232) * 10);
            return new Color(v, v, v);
        }

        private static int clampByte(int v) {
            return Math.max(0, Math.min(255, v));
        }

        private static int getParam(String[] parts, int idx, int def) {
            if (idx >= parts.length || parts[idx].isEmpty()) return def;
            return parseIntSafe(parts[idx], def);
        }

        private static int parseIntSafe(String s, int def) {
            try {
                return Integer.parseInt(s.trim());
            } catch (Exception e) {
                return def;
            }
        }

        // ------------------------- Rendering -------------------------
        @Override
        protected void paintComponent(Graphics g) {
            Graphics2D g2 = (Graphics2D) g.create();
            g2.setRenderingHint(RenderingHints.KEY_TEXT_ANTIALIASING, RenderingHints.VALUE_TEXT_ANTIALIAS_ON);
            g2.setColor(BG_CANVAS);
            g2.fillRect(0, 0, getWidth(), getHeight());

            Point a = null, b = null;
            if (selStart != null && selEnd != null && !selStart.equals(selEnd)) {
                a = selStart;
                b = selEnd;
                if (a.y > b.y || (a.y == b.y && a.x > b.x)) {
                    Point tmp = a;
                    a = b;
                    b = tmp;
                }
            }

            synchronized (this) {
                for (int r = 0; r < rows; r++) {
                    Cell[] row = getDisplayRow(r);
                    if (row == null) continue;
                    int y = padY + r * charH;

                    for (int c = 0; c < Math.min(cols, row.length); c++) {
                        Cell cell = row[c];
                        int x = padX + c * charW;

                        Color fg = cell.fg != null ? cell.fg : FG_DEFAULT;
                        Color bg = cell.bg;
                        if (cell.inverse) {
                            Color tmp = fg;
                            fg = (bg != null ? bg : BG_CANVAS);
                            bg = tmp;
                        }
                        if (cell.dim) {
                            fg = new Color(fg.getRed(), fg.getGreen(), fg.getBlue(), 160);
                        }

                        boolean selected = false;
                        if (a != null && b != null) {
                            if (r > a.y && r < b.y) selected = true;
                            else if (r == a.y && r == b.y) selected = (c >= a.x && c <= b.x);
                            else if (r == a.y) selected = (c >= a.x);
                            else if (r == b.y) selected = (c <= b.x);
                        }

                        if (bg != null) {
                            g2.setColor(bg);
                            g2.fillRect(x, y, charW, charH);
                        }
                        if (selected) {
                            g2.setColor(SEL_BG);
                            g2.fillRect(x, y, charW, charH);
                        }

                        if (cell.ch != ' ') {
                            g2.setFont(cell.bold ? boldFont : baseFont);
                            g2.setColor(fg);
                            g2.drawString(String.valueOf(cell.ch), x, y + baseline);
                        }
                        if (cell.underline) {
                            g2.setColor(fg);
                            g2.drawLine(x, y + baseline + 2, x + charW - 1, y + baseline + 2);
                        }
                    }
                }

                // Draw crisp cursor
                if (viewOffset == 0 && cursorVisible && cursorBlinkOn) {
                    int cx = padX + curCol * charW;
                    int cy = padY + curRow * charH;
                    g2.setColor(new Color(0xD7, 0x19, 0x21, 210));
                    g2.fillRect(cx, cy + 1, 2, charH - 2);
                    g2.setColor(new Color(0xE6, 0xEA, 0xF2, 55));
                    g2.fillRect(cx, cy + 1, charW, charH - 2);
                }

                // Subtle scrollback indicator
                if (viewOffset > 0) {
                    String badge = "Scrolled ↑ " + viewOffset + " lines";
                    g2.setFont(new Font(Font.SANS_SERIF, Font.BOLD, 10));
                    int bw = g2.getFontMetrics().stringWidth(badge) + 14;
                    g2.setColor(new Color(0xD7, 0x19, 0x21, 210));
                    g2.fillRoundRect(getWidth() - bw - 12, 8, bw, 20, 10, 10);
                    g2.setColor(Color.WHITE);
                    g2.drawString(badge, getWidth() - bw - 5, 22);
                }
            }

            g2.dispose();
        }
    }
}
