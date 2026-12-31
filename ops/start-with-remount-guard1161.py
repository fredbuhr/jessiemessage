#!/usr/bin/env python3
"""Opt-in Infomaniak startup guard for the pinned JessieMessage 1.16.1 release.

Install privately. Never infer configuration or trust a downloaded script at boot.
"""
import fcntl
import hashlib
import hmac
import json
import os
import signal
import stat
import subprocess
import sys

PRIVATE = "/srv/customer/jessiemessage-private"
CHECKOUT = "/srv/customer/jessiemessage-operator/production-1161-d8ae2142"
NODE = PRIVATE + "/runtime-node-v24.22.1/bin/node"
START = PRIVATE + "/start-primary-release1161-d8ae2142.sh"
GUARD_NAME = "jm-remount-guard1161.mjs"
GUARD_SHA256 = "9e17a913cc8364286fb05d8c2c59244f2d756ecb13a4de3a654234a1cb876668"
LOCK_NAME = "jm-remount-guard1161.lock"


class Blocked(Exception):
    pass


def private_dir(path):
    if os.path.realpath(path) != path:
        raise Blocked()
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    s = os.fstat(fd)
    if not stat.S_ISDIR(s.st_mode) or s.st_uid != os.getuid() or stat.S_IMODE(s.st_mode) != 0o700:
        os.close(fd)
        raise Blocked()
    return fd


def private_file(dirfd, name, flags=os.O_RDONLY):
    fd = os.open(name, flags | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600, dir_fd=dirfd)
    s = os.fstat(fd)
    if (not stat.S_ISREG(s.st_mode) or s.st_uid != os.getuid() or s.st_nlink != 1
            or stat.S_IMODE(s.st_mode) != 0o600):
        os.close(fd)
        raise Blocked()
    return fd


def read_guard(dirfd, expected):
    fd = private_file(dirfd, GUARD_NAME)
    try:
        before = os.fstat(fd)
        if not 0 < before.st_size <= 65536:
            raise Blocked()
        data = bytearray()
        while len(data) <= before.st_size:
            chunk = os.read(fd, min(65536, before.st_size + 1 - len(data)))
            if not chunk:
                break
            data.extend(chunk)
        after = os.fstat(fd)
        named = os.stat(GUARD_NAME, dir_fd=dirfd, follow_symlinks=False)
        identity = lambda s: (s.st_dev, s.st_ino, s.st_size, s.st_mode, s.st_uid,
                              s.st_nlink, s.st_mtime_ns, s.st_ctime_ns)
        if (len(data) != before.st_size or identity(before) != identity(after)
                or identity(after) != identity(named)
                or not hmac.compare_digest(hashlib.sha256(data).hexdigest(), expected)):
            raise Blocked()
        return bytes(data)
    finally:
        os.close(fd)


def run_guard(node, checkout, data):
    environment = {"PATH": "/usr/bin:/bin", "JESSIEMESSAGE_PRIVATE_PATH_MODE": "linux-dirfd", "PORT": "3000"}
    child = None
    handlers = {}

    def interrupted(signum, _frame):
        raise Blocked()

    try:
        for sig in (signal.SIGTERM, signal.SIGINT):
            handlers[sig] = signal.signal(sig, interrupted)
        child = subprocess.Popen([node, "--input-type=module", "-", "--ensure"], cwd=checkout,
                                 env=environment, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                 stderr=subprocess.PIPE, start_new_session=True)
        output, error = child.communicate(input=data, timeout=215)
        if child.returncode != 0 or error or len(output) > 16384:
            raise Blocked()
        report = json.loads(output)
        if not isinstance(report, dict):
            raise Blocked()
        if report.get("started") is not False or report.get("sqlMutated") is not False or report.get("mediaMutated") is not False:
            raise Blocked()
        if report.get("status") == "CURRENT_1161_OK":
            if report.get("writes") != 0:
                raise Blocked()
        elif report.get("status") == "REPRISE_1161_OK":
            if (report.get("inventoryVerified") is not True or report.get("localCheck") is not True
                    or report.get("writes") != 2 or report.get("verified") != 2 or report.get("originalsSaved") != 2):
                raise Blocked()
        else:
            raise Blocked()
        return report["status"]
    except (ValueError, KeyError, OSError, subprocess.SubprocessError) as exc:
        raise Blocked() from exc
    finally:
        if child is not None and child.poll() is None:
            try:
                os.killpg(child.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            child.wait()
        for sig, old in handlers.items():
            signal.signal(sig, old)


def main(private=PRIVATE, checkout=CHECKOUT, node=NODE, start=START,
         expected=GUARD_SHA256, execute=os.execv):
    dirfd = lockfd = None
    try:
        dirfd = private_dir(private)
        lockfd = private_file(dirfd, LOCK_NAME, os.O_RDWR | os.O_CREAT)
        fcntl.flock(lockfd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        data = read_guard(dirfd, expected)
        status = run_guard(node, checkout, data)
        print(json.dumps({"type": "storage_startup_guard", "status": status}), flush=True)
        # Keep the lease through exec where supported. The original launcher
        # and supervisor remain responsible for their normal startup checks.
        os.set_inheritable(lockfd, True)
        execute(start, [start])
    except (Blocked, OSError, ValueError):
        print('{"type":"storage_startup_guard","status":"blocked","started":false}', file=sys.stderr, flush=True)
        return 1
    finally:
        if lockfd is not None:
            os.close(lockfd)
        if dirfd is not None:
            os.close(dirfd)
    return 0


if __name__ == "__main__":
    sys.exit(main())
