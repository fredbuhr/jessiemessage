// Offline recovery for repeated remounts on release 1.16.1 only.
// --ensure is an explicit startup opt-in. It never rotates without a full
// authenticated inventory; mixed or ambiguous states require manual recovery.
// Run as an ES module on stdin from the pinned checkout. No network downloads,
// no SQL/media changes and no service start. --apply and --ensure may write
// only the two signed bindings and their preserved originals.
// Inventory checks are inherited from the guarded offline recovery operator.
import { createHash, createHmac, timingSafeEqual, randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { access, open, opendir, lstat, realpath, link, unlink, rename, readdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createConnection } from "node:net";

const privatePath = "/srv/customer/jessiemessage-private";
const activeCheckout = "/srv/customer/jessiemessage-operator/production-1161-d8ae2142";
const activeSource = "d8ae2142ac750f9bf830e23f409587140fce1614";
const activeTree = "61486a65712ce84248a86837c54602d1bc03d8d5";
// Apply requires the two original hashes returned by a successful read-only inspection.
const pins = { media: process.argv[3], video: process.argv[4] };
const fixed = [
  ["start-primary-release1161-d8ae2142.sh", "81ddf849c154009f7a6fb4b2b9670a801c8c19cb02117d40efb9a316b1052863", 0o700n],
  ["check-primary-release1161-d8ae2142.sh", "10d459dedbfad07263a8a83e6290a03c1de0e5575a0e59d5c40570819d9c6606", 0o700n],
  ["jm1161-staging.json", "15485417b3da54ea9640af0151db82d4a78c601fd135645c373a4f588cfe4e87", 0o600n],
  ["jm0702-existing-pc-update.json", "4b2251f023d80e1626f1f6a0f16400d8d13e8cbecfe8f30777ea313591b9bc95", 0o600n],
];
const bundle = join(privatePath, "runtime-video-180");
const operations = join(privatePath, "recurring-backup-052");
const report = { status: "STOP_1161", inventoryVerified: false, writes: 0, originalsSaved: 0,
  verified: 0, localCheck: false, sqlMutated: false, mediaMutated: false, started: false };
let phase = "arguments";
const automatic = process.argv[2] === "--ensure";
const apply = process.argv[2] === "--apply" || automatic;
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const sameStats = (a,b) => ["dev","ino","size","mode","uid","nlink","mtimeNs","ctimeNs"].every(k => a[k] === b[k]);
const maxRows = 5000;
const maxFiles = maxRows * 2 + 1;
const maxBytes = 4 * 1024 ** 3;
const deadline = AbortSignal.timeout(175000);
const fail = () => { throw new Error(); };
const assert = condition => { if (!condition) fail(); };
const digest = value => createHash("sha256").update(JSON.stringify(value, (_key, entry) =>
  typeof entry === "bigint" ? String(entry) : entry)).digest("hex");
const hex = (value, length) => {
  assert(Buffer.isBuffer(value) && value.length === length);
  return value.toString("hex");
};
function integer(value, min = 0, max = Number.MAX_SAFE_INTEGER) {
  assert(typeof value === "number" || typeof value === "bigint" || typeof value === "string" && /^(?:0|[1-9][0-9]*)$/.test(value));
  const number = Number(value);
  assert(Number.isSafeInteger(number) && number >= min && number <= max);
  return number;
}
const same = (left, right, length) => hex(left, length) === hex(right, length);

const gitFiles = ["package.json", "package-lock.json", "scripts/start-recurring-private-messaging.mjs", "server/files/storage-root-binding.mjs", "server/files/private-directory.mjs",
  "server/files/private-json.mjs", "server/media/storage.mjs", "server/video/storage.mjs"];
const execute = promisify(execFile);

async function gitRead(checkout, ...args) {
  deadline.throwIfAborted();
  const result = await execute("/usr/bin/git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "-C", checkout, ...args], {
    env: { PATH: "/usr/bin:/bin", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_NO_REPLACE_OBJECTS: "1" },
    encoding: "buffer", maxBuffer: 2 * 1024 ** 2, timeout: 12000,
  });
  return result.stdout;
}

async function pinnedCheckout(checkout, source, tree, version, files) {
  assert(/^[0-9a-f]{40}$/.test(source) && /^[0-9a-f]{40}$/.test(tree) && await realpath(checkout) === checkout);
  const root = await lstat(checkout, { bigint: true });
  assert(root.isDirectory() && root.uid === BigInt(process.getuid()) && (root.mode & 0o7777n) === 0o700n);
  const identity = (await gitRead(checkout, "rev-parse", "--verify", "HEAD^{commit}")).toString().trim();
  const observedTree = (await gitRead(checkout, "rev-parse", "--verify", "HEAD^{tree}")).toString().trim();
  assert(identity === source && observedTree === tree
    && (await gitRead(checkout, "rev-parse", "--show-toplevel")).toString().trim() === checkout);
  assert((await gitRead(checkout, "status", "--porcelain=v1", "--untracked-files=normal", "--ignore-submodules=none")).length === 0);
  for (const file of files) {
    const name = join(checkout, file);
    assert(await realpath(name) === name);
    const expected = await gitRead(checkout, "show", source + ":" + file);
    const stats = await lstat(name, { bigint: true });
    assert(stats.isFile() && stats.uid === BigInt(process.getuid()) && stats.nlink === 1n
      && stats.size === BigInt(expected.length) && (stats.mode & 0o022n) === 0n);
    const handle = await open(name, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const observed = await handle.readFile();
      const after = await handle.stat({ bigint: true });
      const named = await lstat(name, { bigint: true });
      assert(observed.equals(expected) && [after, named].every(value => ["dev","ino","size","mode","uid","nlink","mtimeNs","ctimeNs"]
        .every(field => value[field] === stats[field])));
      if (file === "package.json") assert(JSON.parse(observed).version === version);
    } finally { await handle.close(); }
  }
}


async function stopped() {
  deadline.throwIfAborted();
  const refused = await new Promise(resolve => {
    const s = createConnection({ port: 3000, host: "127.0.0.1" });
    const done = result => { s.destroy(); resolve(result); };
    s.once("error", err => done(err.code === "ECONNREFUSED"));
    s.once("connect", () => done(false));
    s.setTimeout(1800, () => done(false));
  });
  assert(refused);
}

async function regular(filename, { mode = 0o600n, max = 512, optional = false } = {}) {
  let f;
  try {
    try { f = await open(filename, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); }
    catch (e) { if (optional && e.code === "ENOENT") return null; throw e; }
    const a = await f.stat({ bigint: true });
    assert(a.isFile() && a.nlink === 1n && a.uid === BigInt(process.getuid()) && (a.mode & 0o7777n) === mode
      && a.size > 0n && a.size <= BigInt(max));
    const data = await f.readFile();
    assert(BigInt(data.length) === a.size && sameStats(a, await f.stat({ bigint: true }))
      && sameStats(a, await lstat(filename, { bigint: true })));
    return data;
  } finally { await f?.close(); }
}

async function installed() {
  phase = "offline";
  await stopped();
  phase = "release";
  assert(process.cwd() === activeCheckout && process.version === "v24.22.1" && process.execPath === privatePath + "/runtime-node-v24.22.1/bin/node");
  await pinnedCheckout(activeCheckout, activeSource, activeTree, "1.16.1", gitFiles);
  for (const dir of [privatePath, bundle, operations]) {
    const st = await lstat(dir, { bigint: true });
    assert(st.isDirectory() && st.uid === BigInt(process.getuid()) && (st.mode & 0o7777n) === 0o700n && await realpath(dir) === dir);
  }
  for (const [file, pin, mode] of fixed) {
    phase = "pin_" + file.split("-")[0].split(".")[0];
    assert(sha(await regular(join(privatePath, file), { mode, max: 8388608 })) === pin);
  }
  phase = "bundle";
  const names = ["auth","crm","database","media","messaging","notifications","video"].map(n => "runtime-" + n + ".json");
  assert(JSON.stringify((await readdir(bundle)).sort()) === JSON.stringify(names));
  const hash = createHash("sha256");
  for (const name of names) {
    const b = await regular(join(bundle, name), { max: 16384 });
    hash.update(name + "\0" + b.length + "\0").update(b);
    b.fill(0);
  }
  assert(hash.digest("hex") === "bcca2f3fd91ffc0dec51a7077eb9e192a53b6e653b60c7db7159e473b83aac85");
}

async function loadApplication() {
  const sources = await Promise.all([
    import("./server/config/runtime-video.mjs"), import("./server/config/runtime-messaging.mjs"),
    import("./server/config/runtime-video-storage.mjs"), import("./server/db/runtime.mjs"),
    import("./server/media/config.mjs"), import("./server/media/storage.mjs"),
    import("./server/video/storage.mjs"), import("./server/backup/video-inventory.mjs"),
    import("./server/files/private-directory.mjs"), import("./server/data/erasure-journal.mjs"),
  ]);
  return Object.assign({}, ...sources);
}
let withPrivateDirectory, readErasureJournalBatch, erasureJournalBindings;
async function catalogue(pool, database) {
  let connection;
  try {
    deadline.throwIfAborted();
    connection = await pool.getConnection();
    await connection.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
    await connection.query("START TRANSACTION READ ONLY, WITH CONSISTENT SNAPSHOT");
    assert((await connection.query("SELECT DATABASE() AS name"))[0]?.name === database);
    const limit = maxRows + 1;
    const stateColumns = "id,owner_bytes,total_bytes,held_bytes,root_fingerprint,DATE_FORMAT(initialized_at,'%Y-%m-%d %H:%i:%s.%f') AS initialized_at";
    const dates = "DATE_FORMAT(created_at,'%Y-%m-%d %H:%i:%s.%f') AS created_at,DATE_FORMAT(updated_at,'%Y-%m-%d %H:%i:%s.%f') AS updated_at,DATE_FORMAT(released_at,'%Y-%m-%d %H:%i:%s.%f') AS released_at";
    const mediaState = await connection.query("SELECT " + stateColumns + " FROM media_storage_state ORDER BY id LIMIT 2");
    const videoState = await connection.query("SELECT " + stateColumns + " FROM video_storage_state ORDER BY id LIMIT 2");
    const photos = await connection.query("SELECT id,owner_id,owner_role,storage_key,content_digest,full_bytes,thumbnail_bytes,deleted_at FROM media_assets ORDER BY id LIMIT " + limit);
    const objects = await connection.query("SELECT id,owner_id,owner_role,storage_key,content_digest,full_bytes,thumbnail_bytes,stored_bytes,state,asset_id FROM media_storage_objects ORDER BY id LIMIT " + limit);
    const videos = await connection.query("SELECT id,owner_id,owner_role,storage_key,reserve_token_hash,content_digest,bytes,stored_bytes,mime,state," + dates + " FROM video_assets ORDER BY id LIMIT " + limit);
    assert(mediaState.length === 1 && integer(mediaState[0].id) === 1 && videoState.length === 1 && integer(videoState[0].id) === 1
      && photos.length + objects.length + videos.length <= maxRows);
    return { media: mediaState[0], video: videoState[0], photos, objects, videos };
  } finally {
    if (connection) {
      try { await connection.rollback(); } finally { await connection.release(); }
    }
  }
}

async function fileSignature(root, journalOnly = false) {
  return withPrivateDirectory(root, async scope => {
    const rootStats = await scope.assertReady();
    const entries = [];
    for await (const entry of await opendir(scope.path)) {
      deadline.throwIfAborted();
      if (journalOnly && !/^\.?erasure-/.test(entry.name)) continue;
      assert(entries.length < maxFiles);
      const stats = await lstat(scope.file(entry.name), { bigint: true });
      assert(stats.isFile());
      entries.push([entry.name, stats.dev, stats.ino, stats.size, stats.mode, stats.uid, stats.gid, stats.nlink, stats.mtimeNs, stats.ctimeNs]);
    }
    entries.sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
    return digest([rootStats.dev, rootStats.ino, rootStats.mtimeNs, rootStats.ctimeNs, entries]);
  });
}

async function journals(binding, key) {
  const directory = privatePath + "/recurring-backup-052";
  const files = await fileSignature(directory, true);
  const records = [], clients = new Set(), counts = { version1: 0, version2: 0, pending: 0, completed: 0 };
  let afterName = null;
  do {
    deadline.throwIfAborted();
    const page = await readErasureJournalBatch({ directory,
      key, ...erasureJournalBindings(binding), afterName, limit: 100 });
    for (const job of page.jobs) {
      assert(records.length < 1000 && !clients.has(job.clientId) && [1, 2].includes(job.version));
      clients.add(job.clientId);
      records.push(job);
      counts["version" + job.version]++;
      counts[job.phase === "completed" ? "completed" : "pending"]++;
    }
    assert(page.nextCursor === null || (afterName === null || page.nextCursor > afterName));
    afterName = page.nextCursor;
  } while (afterName !== null);
  assert(files === await fileSignature(directory, true));
  return { counts, signature: digest([files, records]) };
}

function validateCapacity(row, owner, total) {
  assert(integer(row.owner_bytes, 1) === integer(owner, 1) && integer(row.total_bytes, 1) === integer(total, 1)
    && integer(row.held_bytes) <= integer(row.total_bytes, 1));
  return { ownerBytes: integer(row.owner_bytes), totalBytes: integer(row.total_bytes), heldBytes: integer(row.held_bytes),
    rootFingerprint: hex(row.root_fingerprint, 32), initializedAt: row.initialized_at };
}

async function verifyPhotos(data, storage, capacity) {
  const expected = new Map(), objects = new Map(), ownerCharges = new Map();
  let charged = 0;
  for (const object of data.objects) {
    deadline.throwIfAborted();
    const storageKey = hex(object.storage_key, 32);
    assert(!objects.has(storageKey) && ["registered", "released"].includes(object.state)
      && ["admin", "client"].includes(object.owner_role));
    objects.set(storageKey, object);
    const stored = integer(object.stored_bytes, 82, 11010128);
    assert(stored === integer(object.full_bytes, 1, 10485760) + integer(object.thumbnail_bytes, 1, 524288) + 80);
    if (object.state === "registered") {
      assert(same(object.id, object.asset_id, 16));
      const owner = object.owner_role + ":" + hex(object.owner_id, 16);
      const ownerCharge = (ownerCharges.get(owner) ?? 0) + stored;
      assert(ownerCharge <= capacity.ownerBytes);
      ownerCharges.set(owner, ownerCharge);
      charged += stored;
    }
  }
  assert(charged === capacity.heldBytes);
  let authenticated = 0;
  for (const asset of data.photos) {
    deadline.throwIfAborted();
    const storageKey = hex(asset.storage_key, 32), object = objects.get(storageKey);
    assert(object && same(object.id, asset.id, 16) && same(object.owner_id, asset.owner_id, 16)
      && object.owner_role === asset.owner_role && same(object.content_digest, asset.content_digest, 32)
      && integer(object.full_bytes) === integer(asset.full_bytes) && integer(object.thumbnail_bytes) === integer(asset.thumbnail_bytes));
    if (asset.deleted_at !== null) { assert(object.state === "released"); continue; }
    assert(object.state === "registered");
    for (const [variant, bytes] of [["full", integer(asset.full_bytes)], ["thumb", integer(asset.thumbnail_bytes)]]) {
      let plain;
      try {
        plain = await storage.get({ assetId: asset.id, storageKey: asset.storage_key, variant });
        assert(Buffer.isBuffer(plain) && plain.length === bytes
          && (variant === "thumb" || createHash("sha256").update(plain).digest().equals(asset.content_digest)));
        const name = storageKey + ":" + variant;
        assert(!expected.has(name));
        expected.set(name, BigInt(bytes + 40));
      } finally { plain?.fill(0); }
    }
    authenticated++;
  }
  assert(authenticated === data.objects.filter(object => object.state === "registered").length);
  for await (const entry of storage.scanEntries({ maxEntries: maxFiles, signal: deadline })) {
    const key = entry.storageKey?.toString("hex") + ":" + entry.variant;
    assert(entry.kind === "published" && entry.status === "structural_ok" && expected.get(key) === entry.encryptedBytes);
    expected.delete(key);
  }
  assert(expected.size === 0);
  return authenticated;
}


// The historical SQL identity remains bound to the initial device and inode.
// Authenticate the pinned record before trusting any of its fields.
function signedRecord(root, previousDevice, currentDevice) {
  const inode = String(root.stats.ino);
  const signature = createHmac("sha256", root.key)
    .update("jessiemessage:storage-root-binding:v1:\0", "ascii")
    .update(JSON.stringify([root.kind, root.path, inode, previousDevice, currentDevice])).digest("hex");
  return Buffer.from(JSON.stringify({ revision: 1, inode, previousDevice, currentDevice, signature }) + "\n");
}
function fingerprint(root, device) {
  return createHmac("sha256", root.key).update("jessiemessage:" + root.kind + "-root:v1:\0", "ascii")
    .update(root.path, "utf8").update("\0").update(device).update("\0").update(String(root.stats.ino)).digest();
}

async function confirmRoot(root) {
  await withPrivateDirectory(root.path, async scope => {
    const held = await scope.assertReady(), named = await lstat(root.path, { bigint: true });
    assert(sameStats(held, root.stats) && sameStats(named, root.stats));
  });
}

async function plan(root, expected) {
  await confirmRoot(root);
  const name = "binding-" + digest([root.kind, root.path]) + ".json";
  const existing = await withPrivateDirectory(dirname(root.path), scope => regular(scope.file(name)));
  const archivePin = apply && !automatic ? pins[root.kind] : sha(existing);
  assert(typeof archivePin === "string" && /^[0-9a-f]{64}$/.test(archivePin));
  const archive = "jm-remount-" + root.kind + "-" + archivePin + ".original";
  const saved = await withPrivateDirectory(privatePath, scope => regular(scope.file(archive), { optional: true }));
  const original = saved ?? existing;
  if (apply && !automatic) assert(sha(original) === pins[root.kind]);
  const { previousDevice, currentDevice, inode, revision } = JSON.parse(original);
  const device = root.stats.dev.toString();
  assert(revision === 1 && inode === String(root.stats.ino)
    && [previousDevice,currentDevice].every(x => typeof x === "string" && /^(?:0|[1-9][0-9]{0,19})$/.test(x))
    && new Set([previousDevice,currentDevice,device]).size === 3);
  assert(timingSafeEqual(original, signedRecord(root, previousDevice, currentDevice)));
  assert(timingSafeEqual(fingerprint(root, previousDevice), expected));
  if (automatic) pins[root.kind] = sha(original);
  const target = signedRecord(root, previousDevice, device);
  const current = existing.equals(target);
  assert(current ? saved !== null : original.equals(existing));
  return { root, name, archive, original, target, saved: !!saved, current, expected, previousDevice, currentDevice };
}

async function checkPair(pair) {
  for (const p of pair) {
    await confirmRoot(p.root);
    const value = await withPrivateDirectory(dirname(p.root.path), scope => regular(scope.file(p.name)));
    assert(value.equals(p.current ? p.target : p.original));
    const saved = await withPrivateDirectory(privatePath, scope => regular(scope.file(p.archive), { optional: true }));
    assert(p.saved ? saved?.equals(p.original) : saved === null);
    if (p.current) assert(timingSafeEqual(await p.root.storage.fingerprint(), p.expected));
  }
}

// Never rename a live marker away. Both originals are durably published
// without replacement before changing either marker. On interruption the
// next inspection accepts only the precise old and new states for this mount.
async function publish(directory, name, bytes, previous, guard) {
  assert(apply && report.inventoryVerified);
  await withPrivateDirectory(directory, async scope => {
    const temp = scope.file(".jm-remount-" + randomBytes(16).toString("hex") + ".tmp");
    const file = scope.file(name);
    let handle, made, moved = false;
    try {
      handle = await open(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
      made = await handle.stat({ bigint: true });
      await handle.writeFile(bytes);
      await handle.sync();
      await handle.close(); handle = undefined;
      const verified = await regular(temp);
      assert(verified.equals(bytes));
      await guard();
      deadline.throwIfAborted();
      const here = await scope.assertReady();
      const named = await lstat(directory, { bigint: true });
      assert(here.dev === named.dev && here.ino === named.ino);
      const staged = await lstat(temp, { bigint: true });
      assert(staged.dev === made.dev && staged.ino === made.ino && (await regular(temp)).equals(bytes));
      if (previous === null) {
        await link(temp, file);
        await unlink(temp); moved = true;
      } else {
        assert((await regular(file)).equals(previous));
        await rename(temp, file); moved = true;
        report.writes++;
      }
      await scope.sync();
      assert((await regular(file)).equals(bytes));
    } finally {
      await handle?.close();
      if (made && !moved) {
        const s = await lstat(temp, { bigint: true });
        if (s.ino === made.ino && s.dev === made.dev) await unlink(temp);
      }
    }
  });
}

async function localCheck() {
  const result = await execute(process.execPath, ["scripts/start-recurring-private-messaging.mjs", "check-local-closures",
    "--runtime-directory", activeCheckout, "--runtime-head", activeSource, "--runtime-tree", activeTree,
    "--private-directory", bundle, "--operations-directory", operations, "--private-path-mode", "linux-dirfd",
    "--experience", "1", "--profile", "photos-notify-recovery-crm-broadcast-video"], {
    cwd: activeCheckout, timeout: 52000, maxBuffer: 8192,
    env: { PATH: "/usr/bin:/bin", JESSIEMESSAGE_PRIVATE_PATH_MODE: "linux-dirfd", PORT: "3000" },
  });
  const chk = JSON.parse(result.stdout);
  assert(chk.type === "local_closure_precheck" && chk.version === 2 && chk.status === "passed"
    && chk.scope === "local_application" && chk.pendingClosures === false && chk.started === false && chk.erased === false);
}


let app, config, media, videoKey, crmKey, pool;
async function recover() {
  assert(automatic ? process.argv.length === 3 : apply
    ? process.argv.length === 5 && [pins.media, pins.video].every(p => typeof p === "string" && /^[0-9a-f]{64}$/.test(p))
    : process.argv.length === 3 && process.argv[2] === "--inspect");
  await installed();
  phase = "modules";
  app = await loadApplication();
  // Load the same dependencies as the last preflight before writing anything.
  assert(typeof (await import("./scripts/start-recurring-private-messaging.mjs")).main === "function");
  ({ withPrivateDirectory, readErasureJournalBatch, erasureJournalBindings } = app);
  const { loadRuntimeVideoEnvironment, VIDEO_RUNTIME_OPTIONS, assertDistinctVideoRoots,
    mediaConfiguration, createRuntimePool, createMediaStorage, createVideoStorage, inspectVideoBackupInventory } = app;
  phase = "configuration";
  config = await loadRuntimeVideoEnvironment(bundle, { ...VIDEO_RUNTIME_OPTIONS, port: "3000" });
  media = mediaConfiguration(config);
  videoKey = Buffer.from(config.JESSIEMESSAGE_VIDEO_KEY, "base64url");
  crmKey = Buffer.from(config.JESSIEMESSAGE_CRM_KEY, "base64url");
  const videoRoot = config.JESSIEMESSAGE_VIDEO_ROOT;
  assert(media.enabled === true && videoKey.length === 32 && crmKey.length === 32);
  phase = "roots";
  await assertDistinctVideoRoots(media.root, videoRoot);
  const photoStorage = await createMediaStorage({ root: media.root, key: media.key, pathMode: "linux-dirfd" });
  const videoStorage = await createVideoStorage({ root: videoRoot, key: videoKey, pathMode: "linux-dirfd" });
  const roots = [
    { kind: "media", path: media.root, key: media.key, stats: await lstat(media.root, { bigint: true }), storage: photoStorage },
    { kind: "video", path: videoRoot, key: videoKey, stats: await lstat(videoRoot, { bigint: true }), storage: videoStorage },
  ];
  assert(roots[0].stats.dev === roots[1].stats.dev && roots[0].stats.ino !== roots[1].stats.ino);
  for (const root of roots) {
    await confirmRoot(root);
    assert(root.path !== privatePath && root.path !== operations && root.path !== bundle);
    await access(dirname(root.path), constants.W_OK);
  }
  const startupLog = join(privatePath, "jm1161-node24221.log");
  const idle = await lstat(startupLog, { bigint: true });
  assert(idle.isFile() && idle.nlink === 1n && (idle.mode & 0o7777n) === 0o600n && idle.uid === BigInt(process.getuid()));
  phase = "catalogue";
  pool = await createRuntimePool(config);
  const database = config.JESSIEMESSAGE_DB_NAME;
  const data = await catalogue(pool, database), sqlSignature = digest(data);
  const photoCapacity = validateCapacity(data.media, media.capacity.ownerBytes, media.capacity.totalBytes);
  const videoCapacity = validateCapacity(data.video, config.JESSIEMESSAGE_VIDEO_OWNER_BYTES, config.JESSIEMESSAGE_VIDEO_TOTAL_BYTES);
  report.photoHeldBytes = photoCapacity.heldBytes;
  report.videoHeldBytes = videoCapacity.heldBytes;
  phase = "inventory_budget";
  assert(photoCapacity.heldBytes + videoCapacity.heldBytes <= maxBytes);
  if (automatic) {
    phase = "storage_state";
    const current = await Promise.all(roots.map(async (root, index) => {
      try {
        const observed = await root.storage.fingerprint();
        return timingSafeEqual(observed, index === 0 ? data.media.root_fingerprint : data.video.root_fingerprint);
      } catch { return false; }
    }));
    if (current.every(Boolean)) {
      report.status = "CURRENT_1161_OK";
      return;
    }
    // A mixed state may be an interrupted rotation. Never guess which
    // original belongs to it; use the explicit pinned manual resume path.
    assert(current.every(value => !value));
  }
  phase = "original_photo";
  const photo = await plan(roots[0], data.media.root_fingerprint);
  phase = "original_video";
  const clip = await plan(roots[1], data.video.root_fingerprint);
  const pair = [photo, clip];
  assert(photo.previousDevice === clip.previousDevice && photo.currentDevice === clip.currentDevice);
  assert(!pair.some(p => p.current) || pair.every(p => p.saved));
  await checkPair(pair);
  report.alreadyCurrent = pair.filter(p => p.current).length;
  report.priorBindingVerified = true;
  report.photo = { catalogued: data.photos.length, objects: data.objects.length,
    reserved: data.objects.filter(row => row.state === "reserved").length,
    cleanupPending: data.objects.filter(row => row.state === "cleanup_pending").length };
  report.video = { catalogued: data.videos.length, reserved: data.videos.filter(row => row.state === "reserved").length,
    cleanupPending: data.videos.filter(row => row.state === "cleanup_pending").length };
  const binding = { database, rootFingerprint: photoCapacity.rootFingerprint, videoRootFingerprint: videoCapacity.rootFingerprint };
  phase = "closure_journals";
  const initialJournals = await journals(binding, crmKey);
  report.closures = initialJournals.counts;
  phase = "pending_operations";
  assert(report.photo.reserved === 0 && report.photo.cleanupPending === 0 && report.video.reserved === 0
    && report.video.cleanupPending === 0 && report.closures.pending === 0);
  phase = "filesystem_snapshot";
  const beforeFiles = await Promise.all(roots.map(root => fileSignature(root.path)));
  phase = "photo_inventory";
  report.photo.authenticated = await verifyPhotos(data, photoStorage, photoCapacity);
  phase = "video_inventory";
  const assets = data.videos.map(row => ({
    id: hex(row.id, 16), owner_id: hex(row.owner_id, 16), owner_role: row.owner_role, storage_key: hex(row.storage_key, 32),
    reserve_token_hash: hex(row.reserve_token_hash, 32), content_digest: row.content_digest === null ? null : hex(row.content_digest, 32),
    bytes: integer(row.bytes), stored_bytes: integer(row.stored_bytes), mime: row.mime, state: row.state,
    created_at: row.created_at, updated_at: row.updated_at, released_at: row.released_at,
  }));
  // Bind the offline inventory to the actual physical device. A live 1.16.1
  // reader must still reject it until the verified rotation is complete.
  const actualVideoDevice = async () => {
    await confirmRoot(clip.root);
    return fingerprint(clip.root, String(clip.root.stats.dev));
  };
  const expectedPhysical = fingerprint(clip.root, String(clip.root.stats.dev));
  const video = await inspectVideoBackupInventory({ video: { capacity: videoCapacity, assets },
    storage: { ...videoStorage, fingerprint: actualVideoDevice },
    expectedRootFingerprint: hex(expectedPhysical, 32), signal: deadline,
    limits: { maxObjects: maxRows, maxEntries: maxFiles, maxIssues: 3 } });
  assert(video.complete && video.healthy && video.counts.authenticated === assets.filter(asset => asset.state === "committed").length);
  report.video.authenticated = video.counts.authenticated;
  // A new device with only a matching inode is not sufficient evidence.
  // Automatic rotation requires authenticated content in both roots.
  phase = "inventory_evidence";
  if (automatic) assert(report.photo.authenticated > 0 && report.video.authenticated > 0);

  async function guard() {
    deadline.throwIfAborted();
    const savedPhase = phase;
    report.guardCheck = "installed";
    await installed();
    phase = savedPhase;
    report.guardCheck = "startup_log";
    assert(sameStats(idle, await lstat(startupLog, { bigint: true })));
    report.guardCheck = "sql_snapshot";
    assert(digest(await catalogue(pool, database)) === sqlSignature);
    report.guardCheck = "closure_journals";
    assert((await journals(binding, crmKey)).signature === initialJournals.signature);
    for (const [i, root] of roots.entries()) {
      report.guardCheck = "files_" + root.kind;
      assert(await fileSignature(root.path) === beforeFiles[i]);
    }
    report.guardCheck = "bindings";
    await checkPair(pair);
    report.guardCheck = "offline";
    await stopped();
    delete report.guardCheck;
  }
  phase = "stability";
  await guard();
  report.inventoryVerified = true;
  report.originalSha256 = Object.fromEntries(pair.map(p => [p.root.kind, sha(p.original)]));
  if (!apply) { report.status = "INSPECT_1161_OK"; return; }
  phase = "preserve";
  for (const p of pair) {
    if (!p.saved) {
      await publish(privatePath, p.archive, p.original, null, async () => { await checkPair(pair); await stopped(); });
      p.saved = true;
    }
    report.originalsSaved++;
  }
  await checkPair(pair);
  for (const p of pair) {
    if (!p.current) {
      phase = "renew_" + p.root.kind;
      await publish(dirname(p.root.path), p.name, p.target, p.original, guard);
      p.current = true;
    }
    phase = "confirm_" + p.root.kind;
    await checkPair(pair);
    report.verified++;
  }
  phase = "consistency";
  await guard();
  await pool.end(); pool = undefined;
  phase = "local_check";
  await localCheck();
  report.localCheck = true;
  await installed();
  phase = "final";
  await checkPair(pair);
  assert(sameStats(idle, await lstat(startupLog, { bigint: true })));
  report.markerSha256 = Object.fromEntries(pair.map(p => [p.root.kind, sha(p.target)]));
  report.status = "REPRISE_1161_OK";
}

try {
  process.umask(0o077);
  await recover();
} catch {
  report.status = "STOP_1161";
  report.phase = phase;
  process.exitCode = 1;
} finally {
  try { await pool?.end(); } catch { report.status = "STOP_1161"; report.phase = "close"; process.exitCode = 1; }
  media?.key?.fill(0);
  videoKey?.fill(0);
  crmKey?.fill(0);
  app?.clearRuntimeMessagingSecrets(config);
  console.log(JSON.stringify(report));
}
