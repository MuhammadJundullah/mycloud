import io
import time
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
from PIL import Image

import config
import main
import storage


class FakeS3:
    def __init__(self):
        self.data = {}
        self.corrupt = False
        self.scans = 0

    def get_paginator(self, name):
        assert name == "list_objects_v2"
        return self

    def paginate(self, **kw):
        self.scans += 1
        for k, v in self.data.items():
            yield {"Contents": [{"Key": k, "Size": len(v)}]}

    def list_objects_v2(self, **kw):
        return {}

    def upload_file(self, path, bucket, key, **kw):
        with open(path, "rb") as f:
            self.data[key] = f.read()

    def put_object(self, Key, Body, **kw):
        self.data[Key] = Body

    def head_object(self, Key, **kw):
        return {"ContentLength": len(self.data[Key])}

    def get_object(self, Key, Range=None, **kw):
        data = self.data[Key]
        if self.corrupt:
            data = b"x" * len(data)
        if Range:
            a, b = map(int, Range[6:].split("-"))
            data = data[a:b+1]
        return {"Body": io.BytesIO(data), "ContentLength": len(data)}

    def delete_object(self, Key, **kw):
        del self.data[Key]


class Tests(unittest.TestCase):
    def setUp(self):
        self.fake = FakeS3()
        for mock in (patch.object(storage, "client", return_value=self.fake),
                     patch.multiple(config, username="saya", password="test", session="a"*32, limit=10**9)):
            mock.start()
            self.addCleanup(mock.stop)
        storage.items, storage.sizes, storage.expires = {}, {}, 0
        main.attempts.clear()
        main.login_events.clear()
        self.api = TestClient(main.app, base_url="https://localhost", headers={"X-MyCloud": "1"})
        self.addCleanup(self.api.close)
        self.creds = {"username": "saya", "password": "test"}
        out = io.BytesIO()
        exif = Image.Exif()
        exif[306] = "2024:11:02 10:20:30"
        Image.new("RGB", (900, 300), "blue").save(out, "JPEG", exif=exif)
        self.data = out.getvalue()

    def login(self):
        r = self.api.post("/api/login", json=self.creds)
        self.assertEqual(r.status_code, 200)
        self.assertIn("HttpOnly", r.headers["set-cookie"])
        self.assertIn("Secure", r.headers["set-cookie"])

    def upload(self, name="a.jpg"):
        api = self.api
        r = api.post("/api/uploads", json=dict(name=name, size=len(self.data)))
        path = "/api/uploads/" + r.json()["id"]
        self.assertEqual(api.put(path+"?offset=0", content=self.data[:20]).json()["offset"], 20)
        self.assertEqual(api.put(path+"?offset=0", content=b"x").status_code, 409)
        self.assertEqual(api.get(path).json()["offset"], 20)
        api.put(path+"?offset=20", content=self.data[20:])
        r = api.post(path+"/finish")
        for _ in range(200):
            if r.json()["state"] != "processing":
                return r.json()["state"]
            time.sleep(.01)
            r = api.get(path)
        self.fail("timeout")

    def test_auth(self):
        for path in ["gallery", "status", "media/foo/thumb", "uploads/foo"]:
            self.assertEqual(self.api.get("/api/"+path).status_code, 401)
        self.assertEqual(self.api.post("/api/login", headers={"X-MyCloud":""}, json=self.creds).status_code, 403)
        self.login()
        old = self.api.cookies["cloud"]
        self.api.post("/api/logout")
        self.assertEqual(self.api.get("/api/gallery", headers={"Cookie":"cloud="+old}).status_code, 401)
        for _ in range(6):
            self.api.post("/api/login", json=dict(self.creds, password="no"))
        self.assertEqual(self.api.post("/api/login", json=self.creds).status_code, 429)

    def test_login_history(self):
        self.assertEqual(self.api.get("/api/login-history").status_code, 401)
        self.login()
        now = time.time()
        for seconds in (60, 1200, 3600):
            with patch.object(main.time, "time", return_value=now):
                for expected in (401, 401, 429):
                    r = self.api.post("/api/login", json=dict(self.creds, password="secret-bad"))
                    self.assertEqual(r.status_code, expected)
                self.assertEqual(r.headers["retry-after"], str(seconds))
                self.assertEqual(self.api.post("/api/login", json=self.creds).status_code, 429)
            now += seconds
        log = self.api.get("/api/login-history")
        self.assertNotIn("secret-bad", log.text)
        self.assertEqual([e["result"] for e in log.json()["events"][:3]], ["blocked", "locked", "failed"])

    def test_media(self):
        self.login()
        self.assertEqual(self.upload(), "done")
        self.assertEqual(self.upload("b.jpeg"), "duplicate")
        self.assertEqual(len(self.fake.data), 3)
        self.assertEqual(self.api.get("/api/gallery?kind=video").json()["total"], 0)
        r = self.api.get("/api/gallery?q=A.J").json()
        self.assertEqual(r["total"], 1)
        self.assertEqual(r["used"], sum(map(len, self.fake.data.values())))
        row = r["items"][0]
        self.assertTrue(row["date"].startswith("2024-11"))
        self.assertEqual(self.fake.scans, 1)
        storage.items, storage.expires = {}, 0
        self.assertEqual(self.api.get("/api/gallery").json()["items"], [row])
        path = "/api/media/"+row["id"]
        self.assertEqual(self.api.get(path+"/download").content, self.data)
        self.assertLess(len(self.api.get(path+"/thumb").content), len(self.data))
        for value, expected in [("0-9",self.data[:10]),("-5",self.data[-5:]),("4-",self.data[4:])]:
            part = self.api.get(path+"/view", headers={"Range":"bytes="+value})
            self.assertEqual(part.status_code, 206)
            self.assertEqual(part.content, expected)
        self.assertEqual(self.api.get(path+"/view", headers={"Range":"bytes=9-2"}).status_code, 416)
        self.api.delete(path)
        self.assertFalse(self.fake.data)

    def test_invalid(self):
        self.login()
        for name in ("../a.jpg","b.svg","bad.exe"):
            self.assertEqual(self.api.post("/api/uploads", json=dict(name=name,size=1)).status_code,422)
        self.assertEqual(self.upload("a.png"), "failed")
        self.fake.corrupt = True
        self.assertEqual(self.upload(), "failed")
        self.assertEqual(self.api.get("/api/gallery").json()["total"], 0)

    def test_limit_and_pagination(self):
        self.login()
        with patch.object(config, "limit", 100):
            self.assertEqual(self.upload(), "failed")
            self.assertFalse(self.fake.data)
        self.assertEqual(self.upload(), "done")
        original = next(iter(storage.items.values()))
        for i in range(49):
            uid = f"{i:064x}"
            storage.items[uid] = dict(original, id=uid, date=f"2025-01-01T12:00:{i:02d}")
        first = self.api.get("/api/gallery").json()
        self.assertEqual(len(first["items"]), 48)
        self.assertEqual(first["items"][0]["id"], f"{48:064x}")
        last = self.api.get("/api/gallery?offset=48").json()
        self.assertEqual(len(last["items"]), 2)
        self.assertEqual(last["items"][-1], original)
        self.assertEqual(self.api.get("/api/gallery?oldest=true").json()["items"][0], original)

    def test_login_page_and_assets(self):
        self.assertIn('id="login"', self.api.get("/").text)
        for path in ("/static/icons/icon.png", "/static/manifest.json", "/sw.js", "/static/app.js"):
            self.assertEqual(self.api.get(path).status_code, 200)
        self.assertEqual(self.api.get("/.env").status_code, 401)
        self.login()
        self.assertIn('id="gallery"', self.api.get("/").text)
        self.assertTrue(self.api.get("/api/status").json()["connected"])

    def test_heic(self):
        try:
            import pillow_heif
        except ImportError:
            self.skipTest("pillow-heif belum terpasang")
        self.login()
        buf = io.BytesIO()
        Image.new("RGB", (128, 128), "blue").save(buf, "HEIF")
        self.data = buf.getvalue()
        self.assertEqual(self.upload("kamera.heic"), "done")
        uid = next(iter(storage.items))
        self.assertTrue(self.fake.data[storage.thumb(uid)].startswith(b"\xff\xd8"))
        self.assertEqual(self.api.get(f"/api/media/{uid}/download").content, self.data)

    def test_video(self):
        try:
            import imageio_ffmpeg
        except ImportError:
            self.skipTest("imageio-ffmpeg belum terpasang")
        import subprocess
        import tempfile
        from pathlib import Path
        self.login()
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "clip.mp4"
            subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-loglevel", "error",
                            "-f", "lavfi", "-i", "color=blue:s=320x240:d=1",
                            "-c:v", "mpeg4", str(path)], check=True)
            self.data = path.read_bytes()
        self.assertEqual(self.upload("clip.mp4"), "done")
        row = self.api.get("/api/gallery?kind=video").json()["items"][0]
        self.assertEqual((row["width"], row["height"]), (320, 240))
        result = self.api.get(f"/api/media/{row['id']}/view", headers={"Range": "bytes=4-12"})
        self.assertEqual(result.status_code, 206)
        self.assertEqual(result.content, self.data[4:13])
