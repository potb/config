import json
import logging
import socket
import threading
from pathlib import Path

LOG = logging.getLogger(__name__)
READ_TIMEOUT = 120
WARMING = "warming"


class GpuOcr:
    def __init__(self, cfg, connect=None, timeout=READ_TIMEOUT):
        self.cfg = cfg
        self.connect = connect or self._connect
        self.timeout = timeout
        self.state = "up"
        self.lock = threading.Lock()

    def _connect(self):
        client = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        client.settimeout(self.timeout)
        try:
            client.connect(str(self.cfg.ocr_socket))
        except OSError:
            client.close()
            raise
        return client

    def _ask(self, path):
        with self.connect() as client, client.makefile("rwb") as stream:
            stream.write((json.dumps({"path": str(path)}) + "\n").encode())
            stream.flush()
            line = stream.readline()
        if not line:
            raise EOFError("the GPU OCR server closed the connection")
        return json.loads(line)

    def _note(self, state, message, *args):
        if state != self.state:
            LOG.warning(message, *args)
        self.state = state

    def read(self, path):
        with self.lock:
            try:
                answer = self._ask(path)
            except (OSError, EOFError, ValueError) as error:
                self._note("down", "GPU OCR server unreachable at %s: %s", self.cfg.ocr_socket, error)
                return None
            if answer.get("error") == WARMING:
                self._note("warming", "GPU OCR server still compiling its shapes, captures wait for the fetch")
                return None
            if "text" not in answer:
                LOG.warning("GPU OCR of %s failed: %s", Path(path).name, answer.get("error"))
                return None
            if self.state != "up":
                LOG.info("GPU OCR server answering again")
                self.state = "up"
            return answer["text"]


_clients = {}


def client(cfg):
    key = str(cfg.ocr_socket)
    found = _clients.get(key)
    if found is None:
        found = _clients[key] = GpuOcr(cfg)
    return found
