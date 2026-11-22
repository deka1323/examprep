"""Where fetched documents are kept: a local folder in development, S3-compatible object
storage (Cloudflare R2) in production. Keys are content-addressed, so the same file is stored
once however many times it is fetched."""

import hashlib
from pathlib import Path
from typing import Any, Protocol

EXTENSIONS = {"PDF": "pdf", "HTML": "html", "IMAGE": "img"}


def document_key(data: bytes, kind: str) -> str:
    digest = hashlib.sha256(data).hexdigest()
    return f"sources/{digest[:2]}/{digest}.{EXTENSIONS.get(kind, 'bin')}"


class Storage(Protocol):
    def put(self, key: str, data: bytes, content_type: str) -> None: ...
    def get(self, key: str) -> bytes: ...


class LocalStorage:
    def __init__(self, root: Path):
        self.root = root

    def _path(self, key: str) -> Path:
        path = (self.root / key).resolve()
        if not path.is_relative_to(self.root.resolve()):
            raise ValueError(f"key escapes the storage root: {key}")
        return path

    def put(self, key: str, data: bytes, content_type: str) -> None:
        path = self._path(key)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)

    def get(self, key: str) -> bytes:
        return self._path(key).read_bytes()


class S3Storage:
    def __init__(self, client: Any, bucket: str):
        self._client = client
        self._bucket = bucket

    def put(self, key: str, data: bytes, content_type: str) -> None:
        self._client.put_object(Bucket=self._bucket, Key=key, Body=data, ContentType=content_type)

    def get(self, key: str) -> bytes:
        body: bytes = self._client.get_object(Bucket=self._bucket, Key=key)["Body"].read()
        return body
