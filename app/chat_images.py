"""Images a user attached to a message, read from the provider's own transcript.

The index keeps only a reference per image: the record's id and the image's place in it.
"""
import base64
import binascii
import json
import mmap
import re

TYPES = ('image/png', 'image/jpeg', 'image/gif', 'image/webp')
MAX_BYTES = 32 * 1024 * 1024
_ID = re.compile(r'[A-Za-z0-9_.:-]{8,120}')
_DATA_URL = re.compile(r'data:(image/[a-z+]+);base64,', re.I)
# Codex wraps each image of a message in these text blocks.
CODEX_IMAGE_TAG = re.compile(r'\s*(?:<image(?:\s[^>]*)?>|</image>)\s*')


def _claude(content):
    for block in content if isinstance(content, list) else []:
        source = block.get('source') if isinstance(block, dict) and block.get('type') == 'image' else None
        if isinstance(source, dict) and source.get('type') == 'base64' and source.get('media_type') in TYPES:
            yield source['media_type'], source.get('data') or ''


def _codex(content):
    for block in content if isinstance(content, list) else []:
        url = block.get('image_url') if isinstance(block, dict) and block.get('type') == 'input_image' else None
        match = _DATA_URL.match(url) if isinstance(url, str) else None
        if match and match[1].lower() in TYPES:
            yield match[1].lower(), url[match.end():]


def of_record(record):
    """(record id, [(mime, base64)]) for the images of one user message; ('', []) for any other record."""
    kind, images = record.get('type'), []
    payload = record.get('payload') if isinstance(record.get('payload'), dict) else {}
    if kind == 'user':
        ref, images = record.get('uuid'), list(_claude((record.get('message') or {}).get('content')))
    elif kind == 'attachment':  # sent while a turn ran
        ref, images = record.get('uuid'), list(_claude((record.get('attachment') or {}).get('prompt')))
    elif kind == 'response_item' and payload.get('type') == 'message' and payload.get('role') == 'user':
        ref, images = payload.get('id') or record.get('timestamp'), list(_codex(payload.get('content')))
    return (str(ref), images) if images and ref else ('', [])


def references(record, seen):
    """What the index keeps, in the shape of an attachment. `seen` counts the images per id in one file:
    older Codex records have only a timestamp, which several can share."""
    ref, images = of_record(record)
    first = seen.get(ref, 0)
    seen[ref] = first + len(images)
    return [{'name': 'Image', 'mime': mime, 'image': ref, 'n': first + n} for n, (mime, _) in enumerate(images)]


def read(paths, ref, n):
    """(mime, bytes) of one referenced image, or None. Only the given transcripts are searched."""
    if not _ID.fullmatch(ref or '') or n < 0:
        return None
    needle = json.dumps(ref).encode()
    for path in paths:
        try:
            with open(path, 'rb') as handle, mmap.mmap(handle.fileno(), 0, access=mmap.ACCESS_READ) as data:
                at, left = data.find(needle), n
                while at >= 0:
                    end = data.find(b'\n', at)
                    end = len(data) if end < 0 else end
                    try:
                        found, images = of_record(json.loads(data[data.rfind(b'\n', 0, at) + 1:end]))
                    except (ValueError, AttributeError):
                        found, images = '', []
                    if found == ref and left < len(images):
                        mime, encoded = images[left]
                        if len(encoded) <= MAX_BYTES * 4 // 3 + 4:
                            return mime, base64.b64decode(encoded, validate=True)
                        return None
                    left -= len(images) if found == ref else 0
                    at = data.find(needle, end)
        except (OSError, ValueError, binascii.Error):
            continue  # missing, empty or damaged: another copy may have it
    return None
