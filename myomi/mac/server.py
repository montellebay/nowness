#!/usr/bin/env python3
"""Whisper large-v3 on the owner's Mac, for MyOmi (../mac.js).

Listens on this Mac only (127.0.0.1). `tailscale serve` gives it a private https address that only the owner's own
Tailscale devices can reach. Audio and words stay in memory; nothing is written to disk or logged.

  GET    /status        { app, version, model }
  PUT    /jobs/<id>?language=zh    body: 16 kHz mono 16-bit little-endian samples. Sending the same id again changes nothing.
  GET    /jobs/<id>     { state: waiting | running | done | failed, segments: [[start, end, text]], seconds, error }
  DELETE /jobs/<id>     stops it, or forgets the result

It uses faster-whisper on the processor, not mlx-whisper on the graphics chip: mlx-whisper has no beam search, and without it
large-v3 heard the owner's "desktop" as "Digstops" (tested 2026-12-21; right with a beam of 5).

The model runs in a process of its own, one job at a time, which ends after IDLE seconds without work: that gives its
memory back for certain, and makes stopping a job real.
"""
import json
import multiprocessing as mp
import re
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

PORT = 8766
ORIGIN = 'https://nowness.montellebay.com'
MODEL = 'large-v3'
LANGUAGES = ('en', 'zh')
MAX_BYTES = 3 * 3600 * 16000 * 2  # 3 hours
IDLE = 120
KEEP = 3600  # a finished job is forgotten after this many seconds
ID = re.compile(r'^/jobs/([0-9a-f-]{36})$')


def work(pipe, model):
    """The model's own process: takes (samples, language), gives back (segments, seconds) or an error text."""
    import numpy as np
    from faster_whisper import WhisperModel
    whisper = None
    while True:
        try:
            data, language = pipe.recv()
        except EOFError:  # the server ended
            return
        try:
            whisper = whisper or WhisperModel(model, device='cpu', compute_type='int8')
            start = time.time()
            audio = np.frombuffer(data, dtype='<i2').astype(np.float32) / 32768
            found, _ = whisper.transcribe(audio, language=language, beam_size=5, condition_on_previous_text=False)
            segments = [[float(s.start), float(s.end), s.text] for s in found]  # the work happens as this is read
            pipe.send((segments, time.time() - start))
        except Exception as e:  # reported to the page; the process stays usable
            pipe.send(f'{type(e).__name__}: {e}')


class Jobs:
    def __init__(self, model):
        self.model = model
        self.lock = threading.Condition()
        self.jobs = {}  # id -> { state, data, language, segments, seconds, error, at }
        self.process = self.pipe = None
        threading.Thread(target=self.run, daemon=True).start()

    def add(self, id, data, language):
        with self.lock:
            for k in [k for k, j in self.jobs.items() if j['state'] in ('done', 'failed') and time.time() - j['at'] > KEEP]:
                del self.jobs[k]
            if id not in self.jobs:
                self.jobs[id] = {'state': 'waiting', 'data': data, 'language': language, 'at': time.time()}
                self.lock.notify()

    def get(self, id):
        with self.lock:
            j = self.jobs.get(id)
            return j and {k: j[k] for k in ('state', 'segments', 'seconds', 'error') if k in j}

    def drop(self, id):
        with self.lock:
            j = self.jobs.pop(id, None)
            if j and j['state'] == 'running':
                self.end_process()

    def end_process(self):
        if self.process:
            self.process.kill()
            self.process = self.pipe = None

    def run(self):
        while True:
            with self.lock:
                while True:
                    id, job = next(((k, j) for k, j in self.jobs.items() if j['state'] == 'waiting'), (None, None))
                    if job:
                        break
                    if not self.lock.wait(IDLE if self.process else None):
                        self.end_process()
                job['state'] = 'running'
                if not self.process:
                    ctx = mp.get_context('spawn')
                    self.pipe, theirs = ctx.Pipe()
                    self.process = ctx.Process(target=work, args=(theirs, self.model), daemon=True)
                    self.process.start()
                    theirs.close()
                pipe = self.pipe
            try:
                pipe.send((job.pop('data'), job['language']))
                out = pipe.recv()
            except (EOFError, OSError):  # stopped by drop(), or the process died
                out = 'the transcription process ended early'
            with self.lock:
                if self.jobs.get(id) is not job:
                    continue  # stopped
                if isinstance(out, str):
                    job.update(state='failed', error=out, at=time.time())
                    self.end_process()
                else:
                    job.update(state='done', segments=out[0], seconds=out[1], at=time.time())


class Handler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    jobs = None

    def log_message(self, *args):
        pass

    def reply(self, code, body=None):
        data = b'' if body is None else json.dumps(body).encode()
        self.send_response(code)
        if self.headers.get('Origin') == ORIGIN:
            self.send_header('Access-Control-Allow-Origin', ORIGIN)
            self.send_header('Access-Control-Allow-Methods', 'GET, PUT, DELETE')
            self.send_header('Access-Control-Allow-Headers', 'X-MyOmi, Content-Type')
            self.send_header('Access-Control-Allow-Private-Network', 'true')
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(data)))
        if code >= 400:
            self.close_connection = True  # the body may not have been read
            self.send_header('Connection', 'close')
        self.end_headers()
        self.wfile.write(data)

    def allowed(self):
        """Only MyOmi's page: other sites are refused here, and their browsers would not get past the preflight."""
        if self.headers.get('Origin') == ORIGIN and self.headers.get('X-MyOmi') == '1':
            return True
        self.reply(403, {'error': 'only MyOmi may use this'})
        return False

    def job_id(self):
        m = ID.match(urlparse(self.path).path)
        if not m:
            self.reply(404, {'error': 'no such address'})
        return m and m.group(1)

    def do_OPTIONS(self):
        self.reply(204 if self.headers.get('Origin') == ORIGIN else 403)

    def do_GET(self):
        if not self.allowed():
            return
        if urlparse(self.path).path == '/status':
            self.reply(200, {'app': 'myomi-mac', 'version': 1, 'model': self.jobs.model})
            return
        id = self.job_id()
        if id:
            job = self.jobs.get(id)
            self.reply(200, job) if job else self.reply(404, {'error': 'the Mac does not know this job; it may have restarted'})

    def do_PUT(self):
        if not self.allowed():
            return
        id = self.job_id()
        if not id:
            return
        language = parse_qs(urlparse(self.path).query).get('language', [''])[0]
        size = int(self.headers.get('Content-Length') or 0)
        if language not in LANGUAGES or not 0 < size <= MAX_BYTES or size % 2:
            self.reply(400, {'error': 'the audio or language is not one this Mac takes'})
            return
        data = self.rfile.read(size)
        if len(data) != size:
            self.close_connection = True
            return
        self.jobs.add(id, data, language)
        self.reply(202, self.jobs.get(id))

    def do_DELETE(self):
        if not self.allowed():
            return
        id = self.job_id()
        if id:
            self.jobs.drop(id)
            self.reply(200, {})


if __name__ == '__main__':
    port = int(sys.argv[1]) if len(sys.argv) > 1 else PORT
    if len(sys.argv) > 2:
        ORIGIN = sys.argv[2]
    Handler.jobs = Jobs(MODEL)
    print(f'MyOmi on http://127.0.0.1:{port} for {ORIGIN}', flush=True)
    ThreadingHTTPServer(('127.0.0.1', port), Handler).serve_forever()
