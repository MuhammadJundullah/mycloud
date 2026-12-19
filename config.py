import os
import re
from pathlib import Path
from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent
load_dotenv(ROOT / ".env", interpolate=False)
endpoint = os.getenv("S3_ENDPOINT", "")
region = os.getenv("S3_REGION", "us-east-1")
access = os.getenv("S3_ACCESS_KEY", "")
secret = os.getenv("S3_SECRET_KEY", "")
bucket = os.getenv("S3_BUCKET", "")
prefix = os.getenv("S3_PREFIX", "media/").strip("/") + "/"
limit = int(float(os.getenv("STORAGE_LIMIT_GB", "100")) * 10**9)
username = os.getenv("APP_USERNAME", "")
password = os.getenv("APP_PASSWORD", "")
session = os.getenv("SESSION_SECRET", "")


def configured():
    return (access and secret and re.fullmatch(r"[A-Za-z0-9_.-]+", bucket)
            and re.fullmatch(r"https://[\w-]+\.s3\.hf\.co/?", endpoint)
            and "USERNAME" not in endpoint
            and re.fullmatch(r"(?:[\w-]+/)+", prefix))
