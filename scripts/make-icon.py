"""Renders build/icon.png (1024x1024): an ultramarine rounded square with a white arrow.
Pure standard library so it can run anywhere; electron-builder derives .icns/.ico from it."""
import math, struct, zlib

N, M, R = 1024, 72, 210          # canvas, margin, corner radius
BG = (58, 53, 214)
FG = (255, 255, 255)
STROKE = 38                       # capsule radius
SEGS = [((318, 512), (662, 512)), ((560, 380), (700, 512)), ((700, 512), (560, 644))]

def seg_dist(px, py, a, b):
    ax, ay = a; bx, by = b
    dx, dy = bx - ax, by - ay
    t = max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))

def in_square(px, py):
    cx = min(max(px, M + R), N - M - R); cy = min(max(py, M + R), N - M - R)
    return M <= px <= N - M and M <= py <= N - M and math.hypot(px - cx, py - cy) <= R

def in_arrow(px, py):
    return any(seg_dist(px, py, a, b) <= STROKE for a, b in SEGS)

SS = ((0.25, 0.25), (0.75, 0.25), (0.25, 0.75), (0.75, 0.75))
rows = []
for y in range(N):
    row = bytearray([0])
    for x in range(N):
        sq = ar = 0
        for ox, oy in SS:
            px, py = x + ox, y + oy
            if in_square(px, py):
                sq += 1
                if in_arrow(px, py): ar += 1
        if sq == 0:
            row += b"\x00\x00\x00\x00"
        else:
            k = ar / sq
            c = tuple(round(BG[i] * (1 - k) + FG[i] * k) for i in range(3))
            row += bytes(c) + bytes([round(255 * sq / 4)])
    rows.append(bytes(row))

def chunk(tag, data):
    c = struct.pack(">I", len(data)) + tag + data
    return c + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", N, N, 8, 6, 0, 0, 0)) \
    + chunk(b"IDAT", zlib.compress(b"".join(rows), 9)) + chunk(b"IEND", b"")
open("build/icon.png", "wb").write(png)
print("wrote build/icon.png", len(png), "bytes")
