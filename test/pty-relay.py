"""A pseudo-terminal for Terminal's tests, standing in for Matter's quark.pty
until the kit has it: runs argv[3:] on a new PTY of argv[1] columns by
argv[2] rows, copies stdin to it and its output to stdout, takes
"<cols> <rows>" lines on fd 3 to resize it, and writes the program's end to
stderr as JSON ({"code": n} or {"signal": "SIGINT"}). macOS and Linux only."""

import fcntl
import json
import os
import pty
import select
import signal
import struct
import sys
import termios


def size(fd, cols, rows):
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))


def main():
    cols, rows, argv = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3:]
    pid, master = pty.fork()
    if pid == 0:
        os.execvp(argv[0], argv)
    size(master, cols, rows)
    os.kill(pid, signal.SIGWINCH)
    inputs = [0, 3, master]
    pending = b""
    while True:
        ready, _, _ = select.select(inputs, [], [])
        if master in ready:
            try:
                data = os.read(master, 65536)
            except OSError:
                data = b""
            if not data:
                break
            os.write(1, data)
        if 0 in ready:
            data = os.read(0, 65536)
            if data:
                os.write(master, data)
            else:
                inputs.remove(0)
        if 3 in ready:
            data = os.read(3, 4096)
            if not data:
                inputs.remove(3)
            pending += data
            while b"\n" in pending:
                line, pending = pending.split(b"\n", 1)
                c, r = line.split()
                size(master, int(c), int(r))
                os.kill(pid, signal.SIGWINCH)
    _, status = os.waitpid(pid, 0)
    if os.WIFSIGNALED(status):
        end = {"signal": signal.Signals(os.WTERMSIG(status)).name}
    else:
        end = {"code": os.WEXITSTATUS(status)}
    sys.stderr.write(json.dumps(end))


main()
