"""Runs the real server with a stand-in for faster_whisper. python3 -m unittest discover myomi/mac"""
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request
import uuid

HERE = os.path.dirname(os.path.abspath(__file__))
PORT = 8799
OK = {'Origin': 'https://nowness.montellebay.com', 'X-MyOmi': '1'}
STAND_IN = '''
import time
from types import SimpleNamespace as N
class WhisperModel:
    def __init__(self, model, device, compute_type): pass
    def transcribe(self, audio, language, beam_size, condition_on_previous_text):
        if len(audio) == 1: raise ValueError('broken')
        if len(audio) == 2: time.sleep(60)
        return iter([N(start=0, end=len(audio) / 16000, text=f'{language} {audio[0]:.2f}')]), None
'''


def ask(method, path, body=None, headers=OK):
    r = urllib.request.Request(f'http://127.0.0.1:{PORT}{path}', data=body, method=method, headers=headers)
    try:
        with urllib.request.urlopen(r, timeout=5) as a:
            return a.status, json.loads(a.read() or b'null')
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b'null')


def finished(id):
    for _ in range(100):
        s = ask('GET', f'/jobs/{id}')[1]
        if s['state'] in ('done', 'failed'):
            return s
        time.sleep(0.1)
    raise AssertionError('not finished')


class Server(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.dir = tempfile.TemporaryDirectory()
        with open(os.path.join(cls.dir.name, 'faster_whisper.py'), 'w') as f:
            f.write(STAND_IN)
        cls.p = subprocess.Popen([sys.executable, os.path.join(HERE, 'server.py'), str(PORT)], stdout=subprocess.PIPE,
                                 env={**os.environ, 'PYTHONPATH': cls.dir.name})
        cls.p.stdout.readline()

    @classmethod
    def tearDownClass(cls):
        cls.p.kill(); cls.p.wait(); cls.p.stdout.close(); cls.dir.cleanup()

    def test_only_myomi(self):
        self.assertEqual(ask('GET', '/status')[0], 200)
        for h in ({}, {'X-MyOmi': '1'}, {**OK, 'Origin': 'https://example.com'}, {'Origin': OK['Origin']}):
            self.assertEqual(ask('GET', '/status', headers=h)[0], 403)

    def test_job_and_same_id_twice(self):
        id = str(uuid.uuid4())
        audio = b'\x00\x40' * 16000
        for _ in range(2):
            self.assertEqual(ask('PUT', f'/jobs/{id}?language=zh', audio)[0], 202)
        self.assertEqual(finished(id)['segments'], [[0.0, 1.0, 'zh 0.50']])
        self.assertEqual(ask('DELETE', f'/jobs/{id}')[0], 200)
        self.assertEqual(ask('GET', f'/jobs/{id}')[0], 404)

    def test_failure_then_the_next_works(self):
        a, b = str(uuid.uuid4()), str(uuid.uuid4())
        ask('PUT', f'/jobs/{a}?language=en', b'\0\0')
        ask('PUT', f'/jobs/{b}?language=en', b'\0\0' * 8000)
        self.assertEqual(finished(a)['error'], 'ValueError: broken')
        self.assertEqual(finished(b)['state'], 'done')

    def test_stop_ends_a_running_job_at_once(self):
        a, b = str(uuid.uuid4()), str(uuid.uuid4())
        ask('PUT', f'/jobs/{a}?language=en', b'\0\0' * 2)
        while ask('GET', f'/jobs/{a}')[1]['state'] != 'running':
            time.sleep(0.05)
        ask('PUT', f'/jobs/{b}?language=en', b'\0\0' * 8000)
        ask('DELETE', f'/jobs/{a}')
        self.assertEqual(finished(b)['state'], 'done')

    def test_refuses_what_it_does_not_know(self):
        id = uuid.uuid4()
        self.assertEqual(ask('PUT', f'/jobs/{id}?language=fr', b'\0\0')[0], 400)
        self.assertEqual(ask('PUT', f'/jobs/{id}?language=en', b'\0\0\0')[0], 400)
        self.assertEqual(ask('PUT', '/jobs/../x?language=en', b'\0\0')[0], 404)


if __name__ == '__main__':
    unittest.main()
