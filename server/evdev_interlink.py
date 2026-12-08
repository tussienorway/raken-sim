#!/usr/bin/env python3
"""Raw Linux evdev reader for Great Planes RealFlight InterLink Plus (061c:0010).

Reads raw EV_ABS and EV_KEY events directly from /dev/input/event* without
joydev center deadzones (flat=15) and streams JSON-line frames to stdout.
"""

from __future__ import annotations

import fcntl
import glob
import json
import os
import select
import struct
import sys
import time

EVENT_STRUCT = struct.Struct("<qqHHi")  # timeval(sec, usec), type, code, value (24 bytes)
ABS_INFO_STRUCT = struct.Struct("<iiiiii")  # value, min, max, fuzz, flat, res

EV_SYN = 0x00
EV_KEY = 0x01
EV_ABS = 0x03

KNOWN_AXES = (0, 1, 2, 3, 4, 40)
KNOWN_BUTTONS = (288, 289, 290, 291, 292)

EVIOCGABS_BASE = 0x80184540
EVIOCGKEY_96 = (2 << 30) | (96 << 16) | (ord("E") << 8) | 0x18


def read_sysfs_text(path: str) -> str:
    try:
        with open(path, "r", encoding="utf-8", errors="ignore") as f:
            return f.read().strip()
    except OSError:
        return ""


def find_interlink_device() -> tuple[str, str, str]:
    """Return (device_path, device_name, vid_pid) or ('', '', '')."""
    by_id = "/dev/input/by-id/usb-GREAT_PLANES_InterLink-event-joystick"
    if os.path.exists(by_id):
        real = os.path.realpath(by_id)
        ev_name = os.path.basename(real)
        sys_dir = f"/sys/class/input/{ev_name}/device"
        name = read_sysfs_text(f"{sys_dir}/name") or "GREAT PLANES InterLink"
        vid = read_sysfs_text(f"{sys_dir}/id/vendor") or "061c"
        pid = read_sysfs_text(f"{sys_dir}/id/product") or "0010"
        return real, name, f"{vid}:{pid}"

    for sys_path in sorted(glob.glob("/sys/class/input/event*")):
        ev_name = os.path.basename(sys_path)
        name = read_sysfs_text(f"{sys_path}/device/name")
        vid = read_sysfs_text(f"{sys_path}/device/id/vendor")
        pid = read_sysfs_text(f"{sys_path}/device/id/product")
        dev_path = f"/dev/input/{ev_name}"
        if "interlink" in name.lower() or (vid.lower() == "061c" and pid.lower() == "0010"):
            if os.path.exists(dev_path):
                return dev_path, name or "GREAT PLANES InterLink", f"{vid}:{pid}"

    # Fallback: any event-joystick symlink
    for link in sorted(glob.glob("/dev/input/by-id/*event-joystick")):
        real = os.path.realpath(link)
        ev_name = os.path.basename(real)
        sys_dir = f"/sys/class/input/{ev_name}/device"
        name = read_sysfs_text(f"{sys_dir}/name") or os.path.basename(link)
        vid = read_sysfs_text(f"{sys_dir}/id/vendor") or "unknown"
        pid = read_sysfs_text(f"{sys_dir}/id/product") or "unknown"
        return real, name, f"{vid}:{pid}"

    return "", "", ""


def read_initial_state(fd: int) -> tuple[dict[str, int], dict[str, dict[str, int]], dict[str, bool]]:
    axes: dict[str, int] = {}
    axis_meta: dict[str, dict[str, int]] = {}
    for axis in KNOWN_AXES:
        buf = bytearray(24)
        try:
            fcntl.ioctl(fd, EVIOCGABS_BASE + axis, buf)
            val, mn, mx, fuzz, flat, res = ABS_INFO_STRUCT.unpack(buf)
            if mn != 0 or mx != 0 or val != 0:
                axes[str(axis)] = val
                axis_meta[str(axis)] = {
                    "min": mn,
                    "max": mx,
                    "fuzz": fuzz,
                    "flat": flat,
                    "res": res,
                }
        except OSError:
            pass

    key_bits = bytearray(96)
    buttons: dict[str, bool] = {}
    try:
        fcntl.ioctl(fd, EVIOCGKEY_96, key_bits)
        for code in KNOWN_BUTTONS:
            buttons[str(code)] = bool(key_bits[code // 8] & (1 << (code % 8)))
    except OSError:
        for code in KNOWN_BUTTONS:
            buttons[str(code)] = False

    return axes, axis_meta, buttons


def emit(payload: dict) -> None:
    sys.stdout.write(json.dumps(payload, separators=(",", ":")) + "\n")
    sys.stdout.flush()


def main() -> None:
    last_status = None
    while True:
        dev_path, name, vid_pid = find_interlink_device()
        if not dev_path:
            if last_status != "disconnected":
                emit({"type": "status", "connected": False, "reason": "no_device", "ts": time.time()})
                last_status = "disconnected"
            time.sleep(1.0)
            continue

        try:
            fd = os.open(dev_path, os.O_RDONLY | os.O_NONBLOCK)
        except OSError as exc:
            if last_status != f"error:{exc.errno}":
                emit({
                    "type": "status",
                    "connected": False,
                    "device": dev_path,
                    "name": name,
                    "vidPid": vid_pid,
                    "reason": str(exc),
                    "ts": time.time(),
                })
                last_status = f"error:{exc.errno}"
            time.sleep(1.0)
            continue

        axes, axis_meta, buttons = read_initial_state(fd)
        last_status = "connected"
        emit({
            "type": "snapshot",
            "connected": True,
            "device": dev_path,
            "name": name,
            "vidPid": vid_pid,
            "axes": axes,
            "axisMeta": axis_meta,
            "buttons": buttons,
            "ts": time.time(),
        })

        dirty = False
        try:
            while True:
                ready, _, _ = select.select([fd], [], [], 0.25)
                if not ready:
                    continue
                while True:
                    try:
                        chunk = os.read(fd, EVENT_STRUCT.size * 64)
                    except BlockingIOError:
                        break
                    if not chunk:
                        raise OSError("EOF from evdev device")
                    offset = 0
                    limit = len(chunk) - (len(chunk) % EVENT_STRUCT.size)
                    while offset < limit:
                        _sec, _usec, etype, code, value = EVENT_STRUCT.unpack_from(chunk, offset)
                        offset += EVENT_STRUCT.size
                        if etype == EV_ABS:
                            axes[str(code)] = value
                            dirty = True
                        elif etype == EV_KEY:
                            buttons[str(code)] = bool(value)
                            dirty = True
                        elif etype == EV_SYN and dirty:
                            emit({
                                "type": "frame",
                                "axes": axes,
                                "buttons": buttons,
                                "ts": time.time(),
                            })
                            dirty = False
        except OSError as exc:
            emit({
                "type": "status",
                "connected": False,
                "device": dev_path,
                "name": name,
                "vidPid": vid_pid,
                "reason": f"disconnected: {exc}",
                "ts": time.time(),
            })
            last_status = "disconnected"
        finally:
            try:
                os.close(fd)
            except OSError:
                pass
        time.sleep(0.5)


if __name__ == "__main__":
    main()
