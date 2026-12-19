import io
import re
import subprocess
from datetime import datetime, timezone
from PIL import Image, ImageOps
from fastapi import HTTPException

try:
    import pillow_heif
    pillow_heif.register_heif_opener()
except ImportError:
    pass

photos = dict(jpg="JPEG", jpeg="JPEG", png="PNG", webp="WEBP",
              heic="HEIF", heif="HEIF", gif="GIF", avif="AVIF", tif="TIFF", tiff="TIFF")
videos = dict(mov="quicktime", mp4="mp4", m4v="mp4", webm="webm", mkv="x-matroska")
types = {ext: "image/" + fmt.lower() for ext, fmt in photos.items()}
types.update({ext: "video/" + fmt for ext, fmt in videos.items()})
types["heic"] = "image/heic"


def inspect_media(path, ext, modified):
    try:
        date = datetime.fromtimestamp(modified / 1000, timezone.utc) if modified else datetime.now(timezone.utc)
        if ext in videos:
            return video(path, date)
        with Image.open(path, formats=[photos[ext]]) as im:
            width, height = im.size
            if width * height > 52_000_000:
                raise ValueError()
            exif = im.getexif()
            if exif.get(274, 1) in (5, 6, 7, 8):
                width, height = height, width
            taken = exif.get_ifd(34665).get(36867) or exif.get(36867) or exif.get(306)
            if taken:
                try:
                    date = datetime.strptime(taken[:19], "%Y:%m:%d %H:%M:%S")
                except (ValueError, TypeError):
                    pass
            im.thumbnail((640, 640))
            thumb = io.BytesIO()
            ImageOps.exif_transpose(im).convert("RGB").save(thumb, "JPEG", quality=81)
            return width, height, date, thumb.getvalue()
    except Exception as exc:
        raise HTTPException(422, "Media rusak, terlalu besar, atau format tidak didukung.") from exc


def video(path, date):
    from imageio_ffmpeg import get_ffmpeg_exe
    with open(path, "rb") as f:
        header = f.read(12)
    if header[4:8] not in (b"ftyp", b"moov", b"mdat", b"wide", b"free") and not header.startswith(b"\x1aE\xdf\xa3"):
        raise ValueError()
    process = subprocess.run([
        get_ffmpeg_exe(), "-nostdin", "-hide_banner", "-protocol_whitelist", "file",
        "-f", "matroska" if header.startswith(b"\x1aE") else "mov",
        "-threads", "1", "-max_pixels", "36000000", "-i", str(path),
        "-map", "0:V:0", "-frames:v", "1", "-filter_threads", "1",
        "-vf", "scale=640:640:force_original_aspect_ratio=decrease",
        "-threads", "1", "-f", "image2pipe", "-c:v", "mjpeg", "-"
    ], capture_output=True, timeout=90, check=True)
    info = process.stderr.decode(errors="replace")
    width, height = map(int, re.search(r"Video:.*?\b(\d{2,5})x(\d{2,5})\b", info).groups())
    taken = re.search(r"(?:creation_time|com.apple.quicktime.creationdate)\s*:\s*(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)", info)
    if taken:
        date = datetime.fromisoformat(taken[1])
    if not process.stdout.startswith(b"\xff\xd8"):
        raise ValueError()
    return width, height, date, process.stdout
