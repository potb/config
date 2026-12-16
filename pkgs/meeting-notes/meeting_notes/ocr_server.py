import ctypes
import gc
import json
import os
import socket
import sys
import threading
import time
from collections import OrderedDict

PROVIDERS = ["MIGraphXExecutionProvider", "CPUExecutionProvider"]
REC_WIDTHS = (320, 480, 640, 960, 1280, 1600, 2000, 2560, 3200, 6400)
BATCH = 6
MAX_SIDE = 4000
DET_LANDSCAPE = (2176, 3840)
DET_PORTRAIT = (3840, 2176)
CLS_WIDTH = 192
TEXT_HEIGHT = 48
WARMING = "warming"
MEMORY_BUDGET_MB = 6144
IDLE_SECONDS = 600


def rec_width(width):
    for bucket in REC_WIDTHS:
        if bucket >= width:
            return bucket
    return REC_WIDTHS[-1]


def det_canvas(height, width):
    return DET_LANDSCAPE if height <= width else DET_PORTRAIT


def fit(height, width, canvas):
    scale = min(1.0, canvas[0] / height, canvas[1] / width)
    if scale == 1.0:
        return height, width
    return max(1, int(height * scale)), max(1, int(width * scale))


def warm_shapes():
    shapes = [("det", (1, 3, *DET_LANDSCAPE)), ("det", (1, 3, *DET_PORTRAIT))]
    shapes.append(("cls", (BATCH, 3, TEXT_HEIGHT, CLS_WIDTH)))
    shapes.extend(("rec", (BATCH, 3, TEXT_HEIGHT, width)) for width in REC_WIDTHS)
    return shapes


def resident_mb():
    with open("/proc/self/statm") as f:
        return int(f.read().split()[1]) * os.sysconf("SC_PAGE_SIZE") / 1048576


def release_memory():
    gc.collect()
    try:
        ctypes.CDLL("libc.so.6").malloc_trim(0)
    except (OSError, AttributeError):
        pass


class SessionCache:
    def __init__(self, open_session, budget_mb=MEMORY_BUDGET_MB, measure=resident_mb, release=release_memory):
        self.open_session = open_session
        self.budget_mb = budget_mb
        self.measure = measure
        self.release = release
        self.entries = OrderedDict()

    def total_mb(self):
        return sum(cost for _, cost in self.entries.values())

    def run(self, key, x):
        entry = self.entries.get(key)
        if entry is not None:
            self.entries.move_to_end(key)
            return entry[0].run(None, {entry[0].get_inputs()[0].name: x})[0]
        before = self.measure()
        session = self.open_session(key)
        out = session.run(None, {session.get_inputs()[0].name: x})[0]
        self.entries[key] = (session, max(0.0, self.measure() - before))
        self.shrink(keep=key)
        return out

    def shrink(self, keep=None):
        dropped = False
        while self.total_mb() > self.budget_mb and len(self.entries) > 1:
            oldest = next(iter(self.entries))
            if oldest == keep:
                self.entries.move_to_end(oldest)
                oldest = next(iter(self.entries))
            del self.entries[oldest]
            dropped = True
        if dropped:
            self.release()

    def clear(self):
        if self.entries:
            self.entries.clear()
            self.release()


class Engine:
    def __init__(self, threads):
        import cv2
        import numpy as np
        import onnxruntime as ort
        from rapidocr import RapidOCR
        from rapidocr.inference_engine.onnxruntime import main as ort_main

        self.np = np
        self.cv2 = cv2
        sources = {}

        def create(path, sess_options, providers=None):
            session = ort.InferenceSession(path, sess_options=sess_options, providers=PROVIDERS)
            sources[id(session)] = (path, sess_options)
            return session

        ort_main.InferenceSession = create
        self.engine = RapidOCR(params={
            "Global.log_level": "error",
            "Global.max_side_len": MAX_SIDE,
            "EngineConfig.onnxruntime.intra_op_num_threads": threads,
            "EngineConfig.onnxruntime.inter_op_num_threads": 1,
        })
        self.wrappers = {
            "det": self.engine.text_det.session,
            "cls": self.engine.text_cls.session,
            "rec": self.engine.text_rec.session,
        }
        self.kinds = {id(wrapper): kind for kind, wrapper in self.wrappers.items()}

        def open_session(key):
            path, options = sources[id(self.wrappers[key[0]].session)]
            return ort.InferenceSession(path, sess_options=options, providers=PROVIDERS)

        self.cache = SessionCache(open_session)
        self.original = ort_main.OrtInferSession.__call__
        engine = self

        def call(wrapper, x):
            kind = engine.kinds.get(id(wrapper))
            if kind is None:
                return engine.original(wrapper, x)
            return engine.run(wrapper, kind, x)

        ort_main.OrtInferSession.__call__ = call
        providers = {kind: wrapper.session.get_providers() for kind, wrapper in self.wrappers.items()}
        if any(PROVIDERS[0] not in found for found in providers.values()):
            raise RuntimeError(f"MIGraphX is not active: {providers}")

    def resize(self, x, height, width):
        out = self.np.empty((x.shape[0], x.shape[1], height, width), dtype=x.dtype)
        for i, image in enumerate(x):
            planar = self.cv2.resize(image.transpose(1, 2, 0), (width, height), interpolation=self.cv2.INTER_AREA)
            out[i] = planar.reshape(height, width, -1).transpose(2, 0, 1)
        return out

    def infer(self, wrapper, kind, x):
        return self.cache.run((kind, tuple(x.shape)), x)

    def run(self, wrapper, kind, x):
        np = self.np
        if kind == "det":
            canvas = det_canvas(x.shape[2], x.shape[3])
            height, width = fit(x.shape[2], x.shape[3], canvas)
            if (height, width) != x.shape[2:]:
                x = self.resize(x, height, width)
            padded = np.zeros((x.shape[0], x.shape[1], *canvas), dtype=x.dtype)
            padded[:, :, :height, :width] = x
            return self.infer(wrapper, kind, padded)[:, :, :height, :width]
        count, width = x.shape[0], x.shape[3]
        target = rec_width(width) if kind == "rec" else width
        if width > target:
            x = self.resize(x, x.shape[2], target)
            width = target
        padded = np.zeros((BATCH, x.shape[1], x.shape[2], target), dtype=x.dtype)
        padded[:count, :, :, :width] = x
        return self.infer(wrapper, kind, padded)[:count]

    def warm(self, log):
        for kind, shape in warm_shapes():
            start = time.monotonic()
            self.infer(self.wrappers[kind], kind, self.np.zeros(shape, dtype=self.np.float32))
            log(f"warm {kind} {'x'.join(map(str, shape))} in {time.monotonic() - start:.1f}s")

    def read(self, path):
        image = self.engine.load_img(path)
        height, width = (int(v) for v in image.shape[:2])
        result = self.engine(image)
        lines = []
        boxes = getattr(result, "boxes", None)
        for box, text, score in zip(boxes if boxes is not None else (), getattr(result, "txts", None) or (), getattr(result, "scores", None) or ()):
            lines.append({"text": text, "score": round(float(score), 4), "box": [[round(float(x)), round(float(y))] for x, y in box]})
        return {"text": "\n".join(line["text"] for line in lines), "lines": lines, "width": width, "height": height}


def log(message):
    sys.stderr.write(message + "\n")
    sys.stderr.flush()


def prepare(cache_dir):
    os.makedirs(cache_dir, exist_ok=True)
    os.environ.setdefault("ORT_MIGRAPHX_MODEL_CACHE_PATH", cache_dir)
    os.environ.setdefault("MIGRAPHX_SKIP_BENCHMARKING", "1")
    os.environ.setdefault("MIGRAPHX_GPU_COMPILE_PARALLEL", "8")


class Server:
    def __init__(self, engine, clock=time.monotonic):
        self.engine = engine
        self.clock = clock
        self.lock = threading.Lock()
        self.ready = threading.Event()
        self.last_read = clock()

    def answer(self, request):
        if not self.ready.is_set():
            return {"error": WARMING}
        path = request.get("path", "")
        if not path:
            return {"error": "no path"}
        start = time.monotonic()
        with self.lock:
            self.last_read = self.clock()
            try:
                result = self.engine.read(path)
            except Exception as error:
                return {"error": f"{type(error).__name__}: {error}"}
        log(f"read {os.path.basename(path)} {result['width']}x{result['height']} "
            f"{len(result['lines'])} lines in {time.monotonic() - start:.2f}s, "
            f"{len(self.engine.cache.entries)} sessions {self.engine.cache.total_mb():.0f} MB")
        if not request.get("lines"):
            result.pop("lines")
        return result

    def handle(self, connection):
        with connection, connection.makefile("rwb") as stream:
            for raw in stream:
                try:
                    request = json.loads(raw)
                except ValueError:
                    request = {}
                stream.write((json.dumps(self.answer(request)) + "\n").encode())
                stream.flush()

    def serve(self, path):
        if os.path.exists(path):
            os.unlink(path)
        listener = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        listener.bind(path)
        os.chmod(path, 0o600)
        listener.listen(8)
        threading.Thread(target=self.accept, args=(listener,), daemon=True).start()
        log(f"listening on {path}")
        with self.lock:
            self.engine.warm(log)
            self.last_read = self.clock()
        self.ready.set()
        log("ready")
        while True:
            time.sleep(60)
            self.drop_when_idle()

    def drop_when_idle(self):
        with self.lock:
            if self.engine.cache.entries and self.clock() - self.last_read >= IDLE_SECONDS:
                self.engine.cache.clear()
                log(f"idle, sessions dropped, {resident_mb():.0f} MB resident")

    def accept(self, listener):
        while True:
            connection, _ = listener.accept()
            threading.Thread(target=self.handle, args=(connection,), daemon=True).start()


def main(argv):
    mode = argv[1] if len(argv) > 1 else ""
    if mode == "serve" and len(argv) == 5:
        socket_path, cache_dir, threads = argv[2], argv[3], int(argv[4])
        prepare(cache_dir)
        Server(Engine(threads)).serve(socket_path)
        return 0
    if mode == "warm" and len(argv) == 4:
        prepare(argv[2])
        Engine(int(argv[3])).warm(log)
        return 0
    log("usage: ocr_server.py serve <socket> <cache dir> <threads> | warm <cache dir> <threads>")
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
