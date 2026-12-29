"""Images a user attached to a message, read from the provider's own transcript.

The index keeps only a reference per image: the record's id and the image's place in it.
"""
import base64
import binascii
import json
import mmap
import re
import struct

TYPES = ('image/png', 'image/jpeg', 'image/gif', 'image/webp')
MAX_BYTES = 32 * 1024 * 1024
_ID = re.compile(r'[A-Za-z0-9_.:-]{8,120}')
_DATA_URL = re.compile(r'data:(image/[a-z+]+);base64,', re.I)
# Codex wraps each image of a message in these text blocks.
CODEX_IMAGE_TAG = re.compile(r'\s*(?:<image(?:\s[^>]*)?>|</image>)\s*')


def _claude(content):
    for block in content if isinstance(content, list) else []:
        source = block.get('source') if isinstance(block, dict) and block.get('type') == 'image' else None
        if isinstance(source, dict) and source.get('type') == 'base64' and source.get('media_type') in TYPES \
                and isinstance(source.get('data'), str):
            yield source['media_type'], source['data']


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


def size(raw):
    """{'width', 'height'} as a browser shows the image, from its first bytes; {} when they do not tell."""
    try:
        width = height = 0
        if raw[:8] == b'\x89PNG\r\n\x1a\n':
            width, height = struct.unpack('>II', raw[16:24])
            at = raw.find(b'eXIf', 0, raw.find(b'IDAT'))
            if at > 0 and _exif_turned(raw[at + 4:]):
                width, height = height, width
        elif raw[:4] == b'GIF8':
            width, height = struct.unpack('<HH', raw[6:10])
        elif raw[:4] == b'RIFF' and raw[8:15] == b'WEBPVP8':
            kind = raw[15:16]
            if kind == b'X':
                width, height = (1 + int.from_bytes(raw[at:at + 3], 'little') for at in (24, 27))
            elif kind == b'L':
                bits = int.from_bytes(raw[21:25], 'little')
                width, height = 1 + (bits & 0x3fff), 1 + (bits >> 14 & 0x3fff)
            else:
                width, height = (value & 0x3fff for value in struct.unpack('<HH', raw[26:30]))
        elif raw[:2] == b'\xff\xd8':
            at, turned = 2, False
            while raw[at] == 0xff:
                marker, length = raw[at + 1], struct.unpack('>H', raw[at + 2:at + 4])[0]
                if marker == 0xe1 and raw[at + 4:at + 10] == b'Exif\0\0':
                    turned = _exif_turned(raw[at + 10:at + 2 + length])
                if 0xc0 <= marker <= 0xcf and marker not in (0xc4, 0xc8, 0xcc):
                    height, width = struct.unpack('>HH', raw[at + 5:at + 9])
                    break
                at += 2 + length
            if turned:
                width, height = height, width
        return {'width': width, 'height': height} if width and height else {}
    except (struct.error, IndexError):
        return {}


def _exif_turned(tiff):
    """Whether the orientation tag turns the picture on its side, as phone photos often are."""
    order = '<' if tiff[:2] == b'II' else '>'
    at = struct.unpack(order + 'I', tiff[4:8])[0]
    for entry in range(struct.unpack(order + 'H', tiff[at:at + 2])[0]):
        tag, _, _, value = struct.unpack(order + 'HHIH', tiff[at + 2 + entry * 12:at + 12 + entry * 12])
        if tag == 0x112:
            return value >= 5
    return False


def _size(encoded):
    try:
        return size(base64.b64decode(encoded[:400_000], validate=True))  # a multiple of 4; JPEG headers can be long
    except (TypeError, ValueError):  # not base64 at all
        return {}


def references(record, seen):
    """What the index keeps, in the shape of an attachment. `seen` counts the images per id in one file:
    older Codex records have only a timestamp, which several can share."""
    ref, images = of_record(record)
    first = seen.get(ref, 0)
    seen[ref] = first + len(images)
    return [{'name': 'Image', 'mime': mime, 'image': ref, 'n': first + n, **_size(encoded)}
            for n, (mime, encoded) in enumerate(images)]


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
