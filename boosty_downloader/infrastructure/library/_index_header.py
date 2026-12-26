"""Read the SQLite application ID without disturbing open database handles."""

from __future__ import annotations

import atexit
import json
import os
import socket
import subprocess
import sys
from pathlib import Path
from threading import Lock
from typing import Final

# The application ID occupies bytes 68 through 71 in a SQLite main file.
_HEADER_SIZE: Final = 72
_TIMEOUT_SECONDS: Final = 5.0


def _read(path: Path) -> bytes:
    with path.open('rb', buffering=0) as stream:
        identity = os.fstat(stream.fileno())
        if identity.st_nlink != 1 or not os.path.samestat(identity, path.lstat()):
            message = 'Index replaced during header check'
            raise OSError(message)
        return stream.read(_HEADER_SIZE)


def _serve() -> None:
    for line in sys.stdin.buffer:
        try:
            response = _read(Path(json.loads(line))).hex()
        except OSError:
            response = 'error'
        sys.stdout.write(response + '\n')
        sys.stdout.flush()


class _HeaderReader:
    """Share one isolated file reader across this process's SQLite connections."""

    def __init__(self) -> None:
        self._lock = Lock()
        self._process: subprocess.Popen[bytes] | None = None
        self._channel: socket.socket | None = None

    def close(self) -> None:
        if self._process is not None:
            with self._process:
                self._process.kill()
            self._process = None
        if self._channel is not None:
            self._channel.close()
            self._channel = None

    def after_fork(self) -> None:
        # A child must neither use the parent's channel nor reap its process.
        if self._process is not None:
            self._process.poll()
            self._process = None
        self.close()
        self._lock = Lock()

    def _start(self) -> socket.socket:
        client, child = socket.socketpair()
        self._channel = client
        with child:
            client.settimeout(_TIMEOUT_SECONDS)
            self._process = subprocess.Popen(  # noqa: S603 - isolated interpreter, fixed module
                [sys.executable, '-I', '-S', __file__],
                stdin=child.fileno(),
                stdout=child.fileno(),
                start_new_session=True,
            )
        return client

    def _request(self, path: Path) -> bytes:
        channel = self._channel or self._start()
        channel.sendall(json.dumps(str(path)).encode('ascii') + b'\n')
        with channel.makefile('rb') as reply:
            line = reply.readline(_HEADER_SIZE * 2 + 1)
        if not line.endswith(b'\n'):
            message = 'Index header reader unavailable'
            raise OSError(message)
        return line

    def read(self, path: Path) -> bytes:
        with self._lock:
            try:
                line = self._request(path)
            except BaseException:
                # Even a keyboard interrupt can leave a reply for the wrong file.
                self.close()
                raise
        if line == b'error\n':
            message = 'Cannot read index header'
            raise OSError(message)
        return bytes.fromhex(line.decode('ascii'))


# POSIX close() cancels all record locks on the inode held by this process.
# Windows releases only locks attached to the handle being closed.
if __name__ == '__main__':
    _serve()
elif sys.platform == 'win32':
    read_header = _read
else:
    _reader = _HeaderReader()
    os.register_at_fork(after_in_child=_reader.after_fork)
    atexit.register(_reader.close)
    read_header = _reader.read
