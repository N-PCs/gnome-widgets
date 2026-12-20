#!/usr/bin/env python3
"""Minimal real-PTY bridge for GNOME Widgets Java Drop-Down Terminal.

Stdin framing protocol (from Java -> bridge):
  b'D' + uint32_be(len) + raw_bytes   -> write bytes to PTY master
  b'R' + uint16_be(rows) + uint16_be(cols) -> ioctl TIOCSWINSZ
  b'Q'                                -> terminate shell & exit

Stdout: raw UTF-8/ANSI bytes directly from PTY master.
"""
import errno
import fcntl
import os
import pty
import select
import signal
import struct
import sys
import termios


def read_exact(fd: int, n: int) -> bytes:
    buf = bytearray()
    while len(buf) < n:
        chunk = os.read(fd, n - len(buf))
        if not chunk:
            return b""
        buf.extend(chunk)
    return bytes(buf)


def set_winsize(fd: int, rows: int, cols: int) -> None:
    rows = max(2, min(500, rows))
    cols = max(10, min(500, cols))
    winsize = struct.pack("HHHH", rows, cols, 0, 0)
    fcntl.ioctl(fd, termios.TIOCSWINSZ, winsize)


def main() -> int:
    rows = int(sys.argv[1]) if len(sys.argv) > 1 else 28
    cols = int(sys.argv[2]) if len(sys.argv) > 2 else 120
    cwd = sys.argv[3] if len(sys.argv) > 3 and os.path.isdir(sys.argv[3]) else os.path.expanduser("~")
    shell = os.environ.get("SHELL") or "/bin/bash"
    if not os.path.isfile(shell):
        shell = "/bin/sh"

    pid, master_fd = pty.fork()
    if pid == 0:
        try:
            os.chdir(cwd)
        except OSError:
            pass
        os.environ["TERM"] = "xterm-256color"
        os.environ["COLORTERM"] = "truecolor"
        os.environ.setdefault("LANG", "C.UTF-8")
        os.execv(shell, [shell, "-i"])
        os._exit(127)

    set_winsize(master_fd, rows, cols)
    stdin_fd = sys.stdin.fileno()
    stdout_fd = sys.stdout.fileno()

    def cleanup(_sig=None, _frame=None):
        try:
            os.kill(pid, signal.SIGHUP)
        except OSError:
            pass
        try:
            os.close(master_fd)
        except OSError:
            pass
        sys.exit(0)

    signal.signal(signal.SIGTERM, cleanup)
    signal.signal(signal.SIGINT, cleanup)

    try:
        while True:
            try:
                rlist, _, _ = select.select([master_fd, stdin_fd], [], [], 0.25)
            except InterruptedError:
                continue

            # Check child status
            wpid, _status = os.waitpid(pid, os.WNOHANG)
            if wpid == pid:
                # Drain remaining output
                try:
                    while True:
                        out = os.read(master_fd, 65536)
                        if not out:
                            break
                        os.write(stdout_fd, out)
                except OSError:
                    pass
                break

            if master_fd in rlist:
                try:
                    data = os.read(master_fd, 65536)
                    if not data:
                        break
                    mv = memoryview(data)
                    written = 0
                    while written < len(data):
                        w = os.write(stdout_fd, mv[written:])
                        written += w
                except OSError as e:
                    if e.errno in (errno.EIO, errno.EBADF):
                        break
                    raise

            if stdin_fd in rlist:
                cmd = read_exact(stdin_fd, 1)
                if not cmd:
                    break
                if cmd == b"D":
                    hdr = read_exact(stdin_fd, 4)
                    if len(hdr) < 4:
                        break
                    (length,) = struct.unpack(">I", hdr)
                    if length > 0:
                        payload = read_exact(stdin_fd, length)
                        if not payload:
                            break
                        mv = memoryview(payload)
                        sent = 0
                        while sent < len(payload):
                            try:
                                w = os.write(master_fd, mv[sent:])
                                sent += w
                            except OSError as e:
                                if e.errno == errno.EIO:
                                    return 0
                                raise
                elif cmd == b"R":
                    hdr = read_exact(stdin_fd, 4)
                    if len(hdr) < 4:
                        break
                    r, c = struct.unpack(">HH", hdr)
                    set_winsize(master_fd, r, c)
                    try:
                        os.kill(pid, signal.SIGWINCH)
                    except OSError:
                        pass
                elif cmd == b"Q":
                    break
    finally:
        try:
            os.kill(pid, signal.SIGHUP)
        except OSError:
            pass
        try:
            os.close(master_fd)
        except OSError:
            pass
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
