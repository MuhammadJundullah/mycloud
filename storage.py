import hashlib
import json
import re
import threading
import time
from contextlib import closing
from functools import lru_cache

import boto3
from boto3.s3.transfer import TransferConfig
from botocore.config import Config
from fastapi import HTTPException

import config as c
from media import inspect_media, types, videos

lock = threading.RLock()
items = {}
sizes = {}
expires = 0
transfer = TransferConfig(multipart_threshold=32 << 20, multipart_chunksize=16 << 20,
                          use_threads=False, preferred_transfer_client="classic")


@lru_cache
def client():
    if not c.configured():
        raise HTTPException(503, "Lengkapi konfigurasi S3 di .env.")
    return boto3.client(
        "s3", endpoint_url=c.endpoint, region_name=c.region,
        aws_access_key_id=c.access, aws_secret_access_key=c.secret,
        config=Config(signature_version="s3v4", s3={"addressing_style": "path"},
                      request_checksum_calculation="when_required",
                      response_checksum_validation="when_required",
                      connect_timeout=8, read_timeout=90, retries={"max_attempts": 3}))


def meta(uid):
    return c.prefix + "metadata/" + uid + ".json"


def thumb(uid):
    return c.prefix + "thumbnails/" + uid + ".jpg"


def key(row):
    return f"{c.prefix}{row['kind']}s/{row['date'][:7].replace('-', '/')}/{row['id']}.{row['ext']}"


def get(name, **kwargs):
    return client().get_object(Bucket=c.bucket, Key=name, **kwargs)


def refresh():
    global items, sizes, expires
    if time.monotonic() < expires:
        return
    pages = client().get_paginator("list_objects_v2").paginate(Bucket=c.bucket, Prefix=c.prefix)
    found = {o["Key"]: o["Size"] for page in pages for o in page.get("Contents", [])}
    rows = {}
    for name, size in found.items():
        match = re.fullmatch(re.escape(c.prefix) + r"metadata/([a-f0-9]{64})\.json", name)
        if not match or size > 8192:
            continue
        uid = match[1]
        row = items.get(uid)
        if not row:
            with closing(get(name)["Body"]) as body:
                row = json.loads(body.read(8193))
        if (row["id"] == uid and row["ext"] in types and row["kind"] in ("photo", "video")
                and re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d", row["date"])
                and found.get(key(row)) == row["size"]):
            rows[uid] = row
    items, sizes, expires = rows, found, time.monotonic() + 300


def catalog():
    with lock:
        refresh()
        return list(items.values()), sum(sizes.values())


def lookup(uid):
    with lock:
        if uid not in items:
            refresh()
        if uid not in items:
            raise HTTPException(404, "Media tidak ditemukan.")
        return items[uid]


def remove(uid):
    with lock:
        row = lookup(uid)
        for name in (key(row), thumb(uid), meta(uid)):
            client().delete_object(Bucket=c.bucket, Key=name)
            sizes.pop(name, None)
            items.pop(uid, None)


def digest(stream):
    h = hashlib.sha256()
    while block := stream.read(512 * 1024):
        h.update(block)
    return h.hexdigest()


def save(path, name, modified):
    with open(path, "rb") as f:
        uid = digest(f)
    with lock:
        refresh()
        if uid in items:
            return "duplicate"
    ext = name.rsplit(".", 1)[1].lower()
    w, h, date, jpeg = inspect_media(path, ext, modified)
    row = dict(id=uid, name=name, ext=ext, size=path.stat().st_size, width=w, height=h,
               kind="video" if ext in videos else "photo", date=date.strftime("%Y-%m-%dT%H:%M:%S"))
    raw = json.dumps(row).encode()
    original = key(row)
    additions = {original: row["size"], thumb(uid): len(jpeg), meta(uid): len(raw)}
    with lock:
        if sum(sizes.values()) + sum(v - sizes.get(k, 0) for k, v in additions.items()) > c.limit:
            raise HTTPException(413, "Kapasitas penyimpanan tidak cukup.")
        exists = original in sizes
    if not exists:
        client().upload_file(str(path), c.bucket, original, ExtraArgs={"ContentType": types[ext]}, Config=transfer)
    result = get(original)
    with closing(result["Body"]) as stream:
        if result["ContentLength"] != row["size"] or digest(stream) != uid:
            raise HTTPException(502, "Verifikasi SHA-256 gagal.")
    for k, data, mime in [(thumb(uid), jpeg, "image/jpeg"), (meta(uid), raw, "application/json")]:
        client().put_object(Bucket=c.bucket, Key=k, Body=data, ContentType=mime)
        if client().head_object(Bucket=c.bucket, Key=k)["ContentLength"] != len(data):
            raise HTTPException(502, "Verifikasi metadata gagal.")
    with lock:
        items[uid] = row
        sizes.update(additions)
    return "done"
