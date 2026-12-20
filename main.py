import asyncio
import hmac
import math
import re
import secrets
import tempfile
import threading
import time
from collections import deque
from contextlib import asynccontextmanager, suppress
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Literal
from urllib.parse import quote

from fastapi import FastAPI, HTTPException, Query, Request, Response
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

import config as c
import storage
from media import types

async def purge():
    while True:
        await asyncio.sleep(300)
        cleanup()


@asynccontextmanager
async def lifespan(app):
    task = asyncio.create_task(purge())
    try:
        yield
    finally:
        task.cancel()
        with suppress(asyncio.CancelledError):
            await task


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
static = c.ROOT / "static"
app.mount("/static", StaticFiles(directory=static))
sessions = {}
attempts = {}
login_events = deque(maxlen=100)
delays = (60, 1200, 3600, 21600, 86400)
guard = threading.Lock()
jobs = {}
worker = ThreadPoolExecutor(max_workers=1)
temp = tempfile.TemporaryDirectory(prefix="mycloud-")
CHUNK = 4 << 20


@app.middleware("http")
async def protect(request: Request, call_next):
    token = request.cookies.get("cloud", "")
    with guard:
        signed_in = sessions.get(token, 0) > time.time()
    request.state.signed_in = signed_in
    path = request.scope["path"]
    if request.method not in ("GET", "HEAD") and request.headers.get("X-MyCloud") != "1":
        response = JSONResponse({"detail": "Permintaan ditolak."}, 403)
    elif path not in ("/", "/sw.js", "/api/login") and not path.startswith("/static/") and not signed_in:
        response = JSONResponse({"detail": "Silakan masuk kembali."}, 401)
    else:
        try:
            response = await call_next(request)
        except Exception:
            response = JSONResponse({"detail": "Operasi gagal. Periksa koneksi dan konfigurasi S3."}, 502)
    response.headers.update({
        "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy": "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
    })
    return response


@app.get("/")
def home(request: Request):
    return FileResponse(static / ("index.html" if request.state.signed_in else "login.html"))


@app.get("/sw.js")
def sw():
    return FileResponse(static / "sw.js", media_type="text/javascript")


class Credentials(BaseModel):
    username: str
    password: str


@app.post("/api/login")
def login(data: Credentials, request: Request, response: Response):
    if not c.username or not c.password or len(c.session) < 32:
        raise HTTPException(503, "Isi APP_USERNAME, APP_PASSWORD dan SESSION_SECRET (minimal 32 karakter).")
    local = request.url.hostname in ("localhost", "127.0.0.1", "::1")
    now = time.time()
    with guard:
        ip = request.client.host if request.client else "unknown"
        agent = request.headers.get("user-agent", "")[:512]
        platform = re.search(r"iPhone|iPad|Android|Windows|Macintosh|Linux", agent)
        device = platform[0] if platform else "Perangkat tidak dikenal"
        for pattern, name in [("Edg", "Edge"), ("Firefox|FxiOS", "Firefox"), ("Chrome|CriOS", "Chrome"), ("Safari", "Safari")]:
            if re.search(pattern, agent):
                device += " · " + name
                break
        for address in list(attempts):
            if now - attempts[address]["last"] >= 86400:
                del attempts[address]
        row = attempts.get(ip, {"failed": 0, "until": 0})
        blocked = row["until"] > now
        valid = not blocked and (secrets.compare_digest(data.username.encode(), c.username.encode()) &
                                 secrets.compare_digest(data.password.encode(), c.password.encode()))
        if valid:
            attempts.pop(ip, None)
        elif not blocked:
            row["failed"] += 1
            row.update(last=now, logged=False)
            if row["failed"] % 3 == 0:
                row["until"] = now + delays[min(row["failed"] // 3 - 1, len(delays) - 1)]
            if ip not in attempts and len(attempts) >= 2048:
                oldest = next((key for key, val in attempts.items() if val["until"] <= now), None)
                if oldest is None:
                    raise HTTPException(503, "Terlalu banyak percobaan masuk. Coba lagi nanti.")
                del attempts[oldest]
            attempts[ip] = row
        wait = max(0, math.ceil(row["until"] - now))
        result = "success" if valid else "blocked" if blocked else "locked" if wait else "failed"
        if not blocked or not row.get("logged"):
            row["logged"] = blocked
            login_events.appendleft(dict(at=int(now*1000), ip=ip, device=device, result=result, wait=wait))
        if wait:
            raise HTTPException(429, "Terlalu banyak percobaan masuk.", headers={"Retry-After": str(wait)})
        if not valid:
            raise HTTPException(401, "Nama pengguna atau kata sandi salah.")
        token = hmac.digest(c.session.encode(), secrets.token_bytes(32), "sha256").hex()
        for old in list(sessions):
            if sessions[old] <= now:
                del sessions[old]
        sessions[token] = now + 86400
    response.set_cookie("cloud", token, httponly=True, secure=not local or request.url.scheme == "https",
                        samesite="strict", max_age=86400)
    return {"ok": True}


@app.get("/api/login-history")
def login_history():
    with guard:
        return {"events": list(login_events)}


@app.post("/api/logout")
def logout(request: Request, response: Response):
    with guard:
        sessions.pop(request.cookies["cloud"], None)
    response.delete_cookie("cloud")
    return {"ok": True}


@app.get("/api/gallery")
def gallery(kind: Literal["all", "photo", "video"] = "all", q: str = "",
            oldest: bool = False, offset: int = Query(0, ge=0)):
    rows, used = storage.catalog()
    stats = {}
    for category in ("photo", "video"):
        sizes = [r["size"] for r in rows if r["kind"] == category]
        stats[category] = {"count": len(sizes), "size": sum(sizes)}
    matches = [r for r in rows if kind in ("all", r["kind"]) and q.casefold() in r["name"].casefold()]
    matches.sort(key=lambda r: (r["date"], r["id"]), reverse=not oldest)
    return dict(items=matches[offset:offset+48], total=len(matches), used=used, limit=c.limit, **stats)


@app.get("/api/status")
def status():
    storage.client().list_objects_v2(Bucket=c.bucket, Prefix=c.prefix, MaxKeys=1)
    return {"connected": True}


@app.delete("/api/media/{uid}")
def delete(uid: str):
    storage.remove(uid)
    return {"ok": True}


@app.get("/api/media/{uid}/{mode}")
def media(uid: str, mode: Literal["thumb", "view", "download"], request: Request):
    row = storage.lookup(uid)
    small = mode == "thumb"
    name = storage.thumb(uid) if small else storage.key(row)
    headers = {"Accept-Ranges": "bytes"}
    if mode == "download":
        headers["Content-Disposition"] = "attachment; filename*=UTF-8''" + quote(row["name"], safe="")
    size = row["size"]
    options = {}
    if not small and "range" in request.headers:
        m = re.fullmatch(r"bytes=(\d{0,18})-(\d{0,18})", request.headers["range"])
        error = HTTPException(416, headers={"Content-Range": f"bytes */{size}"})
        if not m or not any(m.groups()):
            raise error
        start = int(m[1]) if m[1] else max(0, size - int(m[2]))
        end = min(size - 1, int(m[2])) if m[1] and m[2] else size - 1
        if start > end:
            raise error
        options["Range"] = f"bytes={start}-{end}"
        headers["Content-Range"] = f"bytes {start}-{end}/{size}"
    obj = storage.get(name, **options)
    body = obj["Body"]
    if options and obj["ContentLength"] != end - start + 1:
        body.close()
        raise HTTPException(502, "Rentang tidak tersedia.")
    headers["Content-Length"] = str(obj["ContentLength"])

    def chunks():
        try:
            while block := body.read(256 << 10):
                yield block
        finally:
            body.close()

    return StreamingResponse(chunks(), status_code=206 if options else 200, headers=headers,
                             media_type="image/jpeg" if small else types[row["ext"]])


class Upload(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    size: int = Field(gt=0, le=c.limit)
    modified: int = Field(default=0, ge=0)


def job_for(uid):
    job = jobs.get(uid)
    if not job:
        raise HTTPException(404, "Unggahan kedaluwarsa.")
    job["updated"] = time.time()
    return job


def progress(job):
    return {k: job[k] for k in ("offset", "state", "message")}


def cleanup():
    for uid, job in list(jobs.items()):
        if job["state"] != "processing" and not job["busy"] and time.time() - job["updated"] > 3600:
            jobs.pop(uid)["path"].unlink(missing_ok=True)


@app.post("/api/uploads")
async def begin(data: Upload):
    if re.search(r"[/\\\x00-\x1f]", data.name) or "." not in data.name or data.name.rsplit(".", 1)[1].lower() not in types:
        raise HTTPException(422, "Nama atau format file tidak didukung.")
    cleanup()
    if sum(j["state"] in ("uploading", "processing") for j in jobs.values()) >= 12:
        raise HTTPException(429, "Terlalu banyak unggahan aktif.")
    uid = secrets.token_hex(16)
    jobs[uid] = dict(path=Path(temp.name) / uid, data=data, updated=time.time(),
                     offset=0, busy=False, state="uploading", message="")
    return {"id": uid}


@app.get("/api/uploads/{uid}")
async def check(uid: str):
    return progress(job_for(uid))


@app.put("/api/uploads/{uid}")
async def append(uid: str, offset: int, request: Request):
    job = job_for(uid)
    if job["busy"] or offset != job["offset"] or job["state"] != "uploading":
        raise HTTPException(409, "Posisi unggah berubah.")
    job["busy"] = True
    try:
        block = bytearray()
        async for part in request.stream():
            if len(block) + len(part) > min(CHUNK, job["data"].size - offset):
                raise HTTPException(413, "Bagian terlalu besar.")
            block.extend(part)
        if not block:
            raise HTTPException(400, "Bagian kosong.")

        def write():
            with job["path"].open("r+b" if offset else "wb") as out:
                out.seek(offset)
                out.write(block)
                out.truncate()
        await asyncio.to_thread(write)
        job["offset"] += len(block)
        return progress(job)
    finally:
        job["busy"] = False


def finish(job):
    try:
        state = storage.save(job["path"], job["data"].name, job["data"].modified)
    except HTTPException as error:
        state, job["message"] = "failed", error.detail
    except Exception:
        state, job["message"] = "failed", "Gagal menyimpan atau memverifikasi di S3."
    if state != "failed":
        with suppress(OSError):
            job["path"].unlink(missing_ok=True)
    job.update(state=state, updated=time.time())


@app.post("/api/uploads/{uid}/finish")
async def commit(uid: str):
    job = job_for(uid)
    if job["busy"] or job["offset"] != job["data"].size:
        raise HTTPException(409, "File belum lengkap.")
    if job["state"] in ("uploading", "failed"):
        job.update(state="processing", message="")
        worker.submit(finish, job)
    return progress(job)


if __name__ == "__main__":
    import os
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=int(os.getenv("PORT", "7860")), access_log=False)
