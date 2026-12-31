#!/usr/bin/env python3
"""Isolated tests for the opt-in startup wrapper. No network or hosted data."""
import contextlib
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("guard_start", Path(__file__).with_name("start-with-remount-guard1161.py"))
guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guard)


class BootstrapTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        os.chmod(self.root, 0o700)
        self.data = b"synthetic guard bytes"
        self.path = self.root / guard.GUARD_NAME
        self.path.write_bytes(self.data)
        self.path.chmod(0o600)
        self.expected = hashlib.sha256(self.data).hexdigest()
        self.node = self.root / "node"
        self.started = []
        self.output = io.StringIO()
        self.errors = io.StringIO()

    def fake_node(self, report, exit_code=0, stderr=""):
        self.node.write_text("#!/usr/bin/python3\nimport sys\n"
                             "assert sys.argv[1:] == ['--input-type=module','-','--ensure']\n"
                             "assert sys.stdin.buffer.read() == " + repr(self.data) + "\n"
                             "sys.stdout.write(" + repr(json.dumps(report)) + ")\n"
                             "sys.stderr.write(" + repr(stderr) + ")\n"
                             "sys.exit(" + str(exit_code) + ")\n")
        self.node.chmod(0o700)

    def invoke(self, expected=None):
        with contextlib.redirect_stdout(self.output), contextlib.redirect_stderr(self.errors):
            return guard.main(private=str(self.root), checkout=str(self.root), node=str(self.node),
                              start="/fake/start", expected=expected or self.expected,
                              execute=lambda name, argv: self.started.append((name, argv)))

    def current(self):
        return {"status": "CURRENT_1161_OK", "writes": 0, "started": False,
                "sqlMutated": False, "mediaMutated": False}

    def repaired(self):
        return {"status": "REPRISE_1161_OK", "writes": 2, "verified": 2, "originalsSaved": 2,
                "inventoryVerified": True, "localCheck": True, "started": False,
                "sqlMutated": False, "mediaMutated": False}

    def test_current_starts_without_writes(self):
        self.fake_node(self.current())
        self.assertEqual(self.invoke(), 0)
        self.assertEqual(self.started, [("/fake/start", ["/fake/start"])])
        self.assertNotIn(self.expected, self.output.getvalue())

    def test_verified_repair_starts(self):
        self.fake_node(self.repaired())
        self.assertEqual(self.invoke(), 0)
        self.assertEqual(len(self.started), 1)

    def test_incomplete_repair_never_starts(self):
        report = self.repaired()
        report["localCheck"] = False
        self.fake_node(report)
        self.assertEqual(self.invoke(), 1)
        self.assertFalse(self.started)

    def test_failed_or_noisy_guard_never_starts(self):
        self.fake_node(self.current(), exit_code=1)
        self.assertEqual(self.invoke(), 1)
        self.fake_node(self.current(), stderr="unexpected")
        self.assertEqual(self.invoke(), 1)
        self.assertFalse(self.started)

    def test_bad_hash_never_starts(self):
        self.fake_node(self.current())
        self.assertEqual(self.invoke("0" * 64), 1)
        self.assertFalse(self.started)

    def test_wrong_permissions_never_starts(self):
        self.fake_node(self.current())
        self.path.chmod(0o644)
        self.assertEqual(self.invoke(), 1)
        self.assertFalse(self.started)

    def test_symlink_and_hardlink_rejected(self):
        self.fake_node(self.current())
        other = self.root / "other"
        self.path.rename(other)
        self.path.symlink_to(other)
        self.assertEqual(self.invoke(), 1)
        self.path.unlink()
        os.link(other, self.path)
        self.assertEqual(self.invoke(), 1)
        self.assertFalse(self.started)

    def test_busy_lock_never_starts(self):
        self.fake_node(self.current())
        fd = os.open(self.root / guard.LOCK_NAME, os.O_CREAT | os.O_RDWR, 0o600)
        try:
            guard.fcntl.flock(fd, guard.fcntl.LOCK_EX | guard.fcntl.LOCK_NB)
            self.assertEqual(self.invoke(), 1)
            self.assertFalse(self.started)
        finally:
            os.close(fd)


if __name__ == "__main__":
    unittest.main()
