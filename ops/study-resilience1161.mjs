// Release 1.16.1 characterization only. No live accounts, network, SQL or production writes.
// The fake device values are passed to the existing resolver; no actual mount is made.
import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { chmod, lstat, mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { provisionStorageRootBinding, storageRootFingerprint } from "../server/files/storage-root-binding.mjs";
import { createMediaStorage } from "../server/media/storage.mjs";
import { createVideoStorage } from "../server/video/storage.mjs";
import { createOperationsMonitor } from "../server/operations/monitor.mjs";
import { probePrivateService } from "../server/operations/external-probe.mjs";
import { resumeManagedLocalClosureRuntime } from "../server/backup/managed-closures.mjs";

async function setup(t, kind) {
  const parent = await mkdtemp(fileURLToPath(new URL("../../jm1161-study-", import.meta.url)));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const root = join(parent, kind);
  await mkdir(root, { mode: 0o700 });
  const key = randomBytes(32);
  const { dev, ino } = await lstat(root, { bigint: true });
  const original = dev + 101n, next = dev + 102n;
  const resolve = (device, inode = ino) => storageRootFingerprint({ kind, root, key, identity: { dev: device, ino: inode } });
  // An empty fixture models the first attested transition from original to dev.
  const expectedFingerprint = await resolve(original);
  await provisionStorageRootBinding({ kind, root, key, previousDevice: String(original),
    currentDevice: String(dev), inode: String(ino), expectedFingerprint });
  const name = (await readdir(parent)).find(x => /^binding-[a-f0-9]{64}\.json$/.test(x));
  const readMarker = () => readFile(join(parent, name));
  const marker = await readMarker();
  const storage = await (kind === "media" ? createMediaStorage : createVideoStorage)({ root, key, pathMode: "linux-dirfd" });
  return { kind, root, storage, original, dev, next, ino, expectedFingerprint, marker, readMarker, resolve };
}

async function startOnlyWithBoth(a, b, da, db) {
  const starts = [];
  const runtime = {
    state: () => ({ status: starts.length ? "running" : "stopped" }),
    start: async () => { starts.push(1); },
    stop: async () => { starts.length = 0; }
  };
  // Deliberately minimal test double for the closure owner. No database or process.
  const operations = { async verifyStartup() {
    assert.deepEqual(await a.resolve(da), a.expectedFingerprint);
    assert.deepEqual(await b.resolve(db), b.expectedFingerprint);
    return { verified: true, scope: "local_application", completedReceipts: 0 };
  }};
  let code = null;
  try { await resumeManagedLocalClosureRuntime({ runtime, operations, assertReady: async () => {} }); }
  catch (error) { if (error.code !== "STORAGE_ROOT_BINDING") throw error; code = error.code; }
  return { starts: starts.length, code };
}

test("1.16.1: original/current pair opens, one or two new device numbers prevent startup without any rewrite", async t => {
  const a = await setup(t, "media"), b = await setup(t, "video");
  for (const [da, db] of [[a.original, b.original], [a.dev, b.dev]]) {
    assert.deepEqual(await startOnlyWithBoth(a, b, da, db), { starts: 1, code: null });
  }
  for (const [da, db] of [[a.dev, b.next], [a.next, b.dev], [a.next, b.next]]) {
    assert.deepEqual(await startOnlyWithBoth(a, b, da, db), { starts: 0, code: "STORAGE_ROOT_BINDING" });
  }
  for (const f of [a, b]) {
    await assert.rejects(f.resolve(f.dev, f.ino + 1n), { code: "STORAGE_ROOT_BINDING" });
    assert.deepEqual(await f.readMarker(), f.marker);
    assert.deepEqual(await readdir(f.root), []);
  }
});

const zero = () => ({ count: 0, truncated: false });
async function healthyWorkers(t) {
  const names = ["verification", "recovery", "broadcasts", "notifications"];
  const monitor = createOperationsMonitor({ messagingConfigured: true, workerNames: names,
    store: { async sample() { return { database: true, queues: names.map(name => ({
      name, pending: zero(), sending: zero(), failed: zero(), oldestDueAt: null
    })) }; } } });
  t.after(() => monitor.close());
  await monitor.sampleNow();
  for (const name of names) {
    monitor.observe(name, { state: "idle", counts: name === "broadcasts"
      ? { delivered: 0, deferred: 0, failed: 0, errors: 0 } : { sent: 0, failed: 0 } });
  }
  assert.deepEqual(monitor.publicStatus(), { status: "ready" });
  return monitor;
}

for (const kind of ["media", "video"]) {
  test("1.16.1: " + kind + " guard fails while a healthy SQL/workers sample stays green", async t => {
    const f = await setup(t, kind);
    const monitor = await healthyWorkers(t);
    assert.deepEqual(await f.storage.fingerprint(), f.expectedFingerprint);
    await chmod(f.root, 0o500);
    try {
      await assert.rejects(f.storage.fingerprint(), { code: kind === "media" ? "MEDIA_UNAVAILABLE" : "VIDEO_UNAVAILABLE" });
      await monitor.sampleNow();
      assert.deepEqual(monitor.publicStatus(), { status: "ready" });
    } finally { await chmod(f.root, 0o700); }
    assert.deepEqual(await f.readMarker(), f.marker);
    assert.deepEqual(await f.storage.fingerprint(), f.expectedFingerprint);
  });
}

test("1.16.1: the primary probe rejects maintenance disguised as HTTP 200 but does not check the legacy site or either landing page", async () => {
  const visited = new Set();
  const probe = (ready, home) => probePrivateService({ fetch: async url => {
    assert.equal(new URL(url).hostname, "jessiemessage.com");
    visited.add(new URL(url).pathname);
    const body = url.endsWith("/api/ready") ? ready : url.endsWith("/api/health") ? '{"status":"ok"}' : home;
    return new Response(body, { status: 200, headers: { "cache-control": "no-store" } });
  }});
  const html = "<!doctype html><title>Maintenance</title>";
  assert.equal((await probe(html, html)).status, "unavailable");
  assert.equal((await probe('{"status":"not_ready"}', html)).status, "unavailable");
  assert.equal((await probe('{"status":"ready"}', html)).status, "healthy");
  assert.deepEqual([...visited].sort(), ["/api/health", "/api/ready"]);
});
