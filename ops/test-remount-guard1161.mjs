// Run from a clean private checkout of the application in TEST_RUNTIME.
// Only runtime configuration, database replies, fixed production hashes and
// the local preflight's database owner are synthetic. Media encryption, journal
// authentication, real directory checks and marker verification use 1.16.1.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const runtime = realpathSync(process.argv[2]);
const git = target => execFileSync("git", ["-C", runtime, "rev-parse", target], { encoding: "utf8" }).trim();
const head = git("HEAD"), tree = git("HEAD^{tree}");
const workspace = mkdtempSync(join(realpathSync(tmpdir()), "jm-rotation-"));
after(() => rmSync(workspace, { recursive: true, force: true }));
let source = readFileSync(new URL("./remount-guard1161.mjs", import.meta.url), "utf8");
const once = (from, to) => {
  assert.equal(source.split(from).length, 2, from);
  source = source.replace(from, () => to);
};
if (process.env.GITHUB_ACTIONS) {
  assert.equal(process.version, "v24.22.1");
  assert.ok(source.includes('const activeSource = "' + head + '";'));
  assert.ok(source.includes('const activeTree = "' + tree + '";'));
} else {
  once('"v24.22.1"', JSON.stringify(process.version));
  once('const activeSource = "d8ae2142ac750f9bf830e23f409587140fce1614";', 'const activeSource = "' + head + '";');
  once('const activeTree = "61486a65712ce84248a86837c54602d1bc03d8d5";', 'const activeTree = "' + tree + '";');
}
once('"/srv/customer/jessiemessage-private"', 'process.env.JM_TEST');
once('"/srv/customer/jessiemessage-operator/production-1161-d8ae2142"', 'process.cwd()');
once('process.execPath === privatePath + "/runtime-node-v24.22.1/bin/node"', 'process.execPath === ' + JSON.stringify(process.execPath));
once('return Object.assign({}, ...sources);', 'return Object.assign({}, ...sources, { loadRuntimeVideoEnvironment: async () => ({ ...fixtureConfig }), createRuntimePool: async () => fakePool, mediaConfiguration: () => fixtureMedia });');
once('const result = await execute(process.execPath,', 'const result = await testLocalCheck(process.execPath,');
once('assert(refused);', 'assert(refused && mode !== "running");');
once('hash.digest("hex") === "bcca2f3fd91ffc0dec51a7077eb9e192a53b6e653b60c7db7159e473b83aac85"', 'hash.digest("hex") === bundlePin');
once('phase = "renew_" + p.root.kind;', 'phase = "renew_" + p.root.kind; if (mode === "interrupt" && report.writes === 1) fail();');
const fixture = String.raw`

const mode = process.env.JM_CASE;
const { createMediaStorage } = await import("./server/media/storage.mjs");
const { createVideoStorage } = await import("./server/video/storage.mjs");
const { mkdir, appendFile, chmod, writeFile, readFile, symlink } = await import("node:fs/promises");
const { createErasureJournal } = await import("./server/data/erasure-journal.mjs");
const { videoStoredBytes } = await import("./server/video/storage.mjs");
const ops = privatePath + "/recurring-backup-052";
const photoRoot = privatePath + "/photos";
const videoRoot = privatePath + "/videos";
await mkdir(privatePath, { mode: 0o700, recursive: true });
for (const path of [ops, photoRoot, videoRoot]) await mkdir(path, { mode: 0o700 });
const photoKey = Buffer.alloc(32, 1), vidKey = Buffer.alloc(32, 2), closureKey = Buffer.alloc(32, 3);
const owner = Buffer.alloc(16, 4), photoId = Buffer.alloc(16, 5), videoId = Buffer.alloc(16, 6);
const photoName = Buffer.alloc(32, 7), videoName = Buffer.alloc(32, 8);
const full = Buffer.from("photo"), thumb = Buffer.from("thumb"), videoData = Buffer.from("video");
const readStorage = await createMediaStorage({ root: photoRoot, key: photoKey, pathMode: "linux-dirfd" });
await readStorage.put({ assetId: photoId, storageKey: photoName, full, thumbnail: thumb });
const writeVideo = await createVideoStorage({ root: videoRoot, key: vidKey, pathMode: "linux-dirfd" });
const videoResult = mode === "auto_empty" ? { digest: createHash("sha256").update(videoData).digest() }
  : await writeVideo.put({ assetId: videoId, storageKey: videoName, bytes: videoData.length,
    source: (async function* () { yield videoData; })() });
if (["tamper","auto_tamper"].includes(mode)) await appendFile(photoRoot + "/" + photoName.toString("hex") + ".full.enc", Buffer.from("X"));
const fixtureConfig = {
  JESSIEMESSAGE_VIDEO_ROOT: videoRoot, JESSIEMESSAGE_VIDEO_KEY: vidKey.toString("base64url"),
  JESSIEMESSAGE_CRM_KEY: closureKey.toString("base64url"), JESSIEMESSAGE_DB_NAME: "fixture",
  JESSIEMESSAGE_VIDEO_OWNER_BYTES: "2048", JESSIEMESSAGE_VIDEO_TOTAL_BYTES: "4096",
};
const fixtureMedia = { enabled: true, root: photoRoot, key: photoKey, capacity: { ownerBytes: 2048, totalBytes: 4096 } };
const old = async (kind, path, key) => createHmac("sha256", key).update("jessiemessage:" + kind + "-root:v1:\0")
  .update(path).update("\0").update("1").update("\0").update(String((await lstat(path, { bigint: true })).ino)).digest();
const photoOld = await old("media", photoRoot, photoKey), videoOld = await old("video", videoRoot, vidKey);
const binding1 = { database: "fixture", rootFingerprint: photoOld.toString("hex") };
const binding2 = { ...binding1, videoRootFingerprint: videoOld.toString("hex") };
for (const version of [1, 2]) {
  const binding = version === 1 ? binding1 : binding2;
  const clientId = Buffer.alloc(16, 8 + version).toString("hex");
  const journal = createErasureJournal({ directory: ops, key: closureKey, binding, clientId });
  const steps = mode === "pending" && version === 2 ? ["requested"] : ["requested","prepared","files_erased","completed"];
  for (const [revision, phase] of steps.entries()) await journal.save({ version, binding, clientId, phase, cursor: null,
    startedAt: 100, updatedAt: 100 + revision }, revision, async () => {});
  journal.close();
}
const date = "2026-11-09 11:50:01.000000";
const state = { id: 1, owner_bytes: 2048, total_bytes: 4096, initialized_at: date };
const photo = { id: photoId, owner_id: owner, owner_role: "admin", storage_key: photoName,
  content_digest: createHash("sha256").update(full).digest(), full_bytes: full.length, thumbnail_bytes: thumb.length, deleted_at: null };
const object = { ...photo, stored_bytes: full.length + thumb.length + 80, state: "registered", asset_id: photoId };
const vrow = { id: videoId, owner_id: owner, owner_role: "admin", storage_key: videoName, reserve_token_hash: Buffer.alloc(32, 10),
  content_digest: videoResult.digest, bytes: videoData.length, stored_bytes: videoStoredBytes(videoData.length), mime: "video/mp4",
  state: "committed", created_at: date, updated_at: date, released_at: null };
let transactions = 0;
const fakePool = { end: async () => {}, getConnection: async () => ({
  async query(sql) {
    if (sql === "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ" || sql === "START TRANSACTION READ ONLY, WITH CONSISTENT SNAPSHOT") return [];
    if (!sql.startsWith("SELECT ")) throw Error("not read-only");
    if (sql.startsWith("SELECT DATABASE")) { transactions++; return [{ name: mode === "sql_drift" && transactions === 3 ? "other" : "fixture" }]; }
    if (sql.includes("FROM media_storage_state")) return [{ ...state, root_fingerprint: photoOld, held_bytes: object.stored_bytes }];
    if (sql.includes("FROM video_storage_state")) return [{ ...state, root_fingerprint: videoOld, held_bytes: mode === "auto_empty" ? 0 : vrow.stored_bytes }];
    if (sql.includes("FROM media_assets")) return [photo];
    if (sql.includes("FROM media_storage_objects")) return [object];
    if (sql.includes("FROM video_assets")) return mode === "auto_empty" ? [] : [vrow];
    throw Error("unexpected query");
  },
  rollback: async () => {}, release: async () => {},
}) };

const markerPath = (kind, root) => join(dirname(root), "binding-" + createHash("sha256").update(JSON.stringify([kind, root])).digest("hex") + ".json");
const checkPhotoMarker = markerPath("media", photoRoot);
const checkVideoMarker = markerPath("video", videoRoot);

await mkdir(bundle, { mode: 0o700 });
const bundleHash = createHash("sha256");
for (const n of ["auth","crm","database","media","messaging","notifications","video"]) {
  const name = "runtime-" + n + ".json", b = Buffer.from("synthetic_" + n);
  bundleHash.update(name + "\0" + b.length + "\0").update(b);
  await writeFile(join(bundle, name), b, { mode: 0o600 });
}
const bundlePin = bundleHash.digest("hex");
for (const item of fixed) {
  item[1] = sha(item[0]);
  await writeFile(join(privatePath, item[0]), item[0], { mode: Number(item[2]) });
}
await writeFile(join(privatePath,"jm1161-node24221.log"), "private_example", { mode: 0o600 });
const oldMarkers = [], earlierArchives = [];
for (const [kind, path, key, file] of [["media",photoRoot,photoKey,checkPhotoMarker],["video",videoRoot,vidKey,checkVideoMarker]]) {
  const stats = await lstat(path, { bigint: true });
  const inode = String(stats.ino);
  const former = String(stats.dev + 37n);
  const sig = createHmac("sha256", key).update("jessiemessage:storage-root-binding:v1:\0", "ascii")
    .update(JSON.stringify([kind, path, inode, "1", former])).digest("hex");
  const original = Buffer.from(JSON.stringify({ revision: 1, inode, previousDevice: "1", currentDevice: former, signature: sig }) + "\n");
  oldMarkers.push(original);
  if (mode === "auto_second") {
    const earlier = signedRecord({kind,path,key,stats}, "1", "2");
    const file = join(privatePath, "jm-remount-" + kind + "-" + sha(earlier) + ".original");
    await writeFile(file, earlier, { mode: 0o600 });
    earlierArchives.push([file, earlier]);
  }
  const prior = join(privatePath, "jm-remount-" + kind + "-" + sha(original) + ".original");
  if (!automatic) pins[kind] = sha(original);
  const updated = ["existing","auto_current"].includes(mode) || (["partial","auto_mixed"].includes(mode) && kind === "media");
  const newValue = signedRecord({kind,path,key,stats}, "1", String(stats.dev));
  await writeFile(file, updated ? newValue : original, { mode: 0o600 });
  if (mode === "existing" || mode === "partial") await writeFile(prior,original, { mode: 0o600 });
  if (mode === "bad_archive" && kind === "video") await writeFile(prior, "wrong", { mode: 0o600 });
}
if (mode === "wrong_pin") fixed[0][1] = "0".repeat(64);
if (mode === "wrong_original_pin") pins.media = "0".repeat(64);
if (mode === "bad_key") fixtureMedia.key = Buffer.alloc(32, 99);
if (mode === "bad_marker") await appendFile(checkVideoMarker, "X");
if (mode === "bad_mode") await chmod(checkPhotoMarker, 0o644);
if (mode === "bad_link") {
  await rename(checkPhotoMarker,checkPhotoMarker + ".elsewhere");
  await symlink(checkPhotoMarker + ".elsewhere",checkPhotoMarker);
}
if (mode === "wrong_root") videoOld.fill(13);
if (mode === "video_tamper") await appendFile(join(videoRoot, (await readdir(videoRoot))[0]), "x");
if (mode === "orphan") await writeFile(join(photoRoot, "extra"), "x", { mode: 0o600 });
if (mode === "reserve") object.state = "reserved";
const beforeMedia = async () => Promise.all([photoRoot,videoRoot,ops].map(async path =>
  Promise.all((await readdir(path)).sort().map(async name => [name,sha(await readFile(join(path, name)))]))));
const before = JSON.stringify(await beforeMedia());
const markerValues = async () => Promise.all([checkPhotoMarker,checkVideoMarker].map(async file => sha(await readFile(file))));
const initial = await markerValues();
if (mode === "healthy") {
  for (const storage of [readStorage,writeVideo]) {
    const code = await storage.fingerprint().then(() => null, e => e.code);
    assert(["MEDIA_UNAVAILABLE","VIDEO_UNAVAILABLE"].includes(code));
  }
}
async function testLocalCheck(node, argv, opts) {
  assert(node === process.execPath && argv[0] === "scripts/start-recurring-private-messaging.mjs" && argv[1] === "check-local-closures");
  const { main } = await import("./scripts/start-recurring-private-messaging.mjs");
  const { parseRecurringArguments } = await import("./server/backup/recurring-supervisor.mjs");
  const options = parseRecurringArguments(argv.slice(1));
  assert(options.video && options.experience && options.privateDirectory === bundle && options.operationsDirectory === operations);
  let stdout = "";
  await main(argv.slice(1), { execArgv: [], environment: opts.env,
    outputStream: { write: v => { stdout += v; } },
    makeLocalClosures: async () => ({
      check: async () => ({ type:"local_closure_precheck",version:2,status:"passed",scope:"local_application",
        pendingClosures: mode === "final_failure",started:false,erased:false }),
      close: async () => {}
    })
  });
  return { stdout };
}
`;
once("let app, config, media, videoKey, crmKey, pool;", fixture + "\nlet app, config, media, videoKey, crmKey, pool;");
source += String.raw`

assert(before === JSON.stringify(await beforeMedia()));
const finalHashes = await markerValues();
if (!report.writes) assert(initial.every((v,i) => v === finalHashes[i]));
if (report.writes || report.status === "REPRISE_1161_OK") {
  for (const [i, kind] of ["media","video"].entries()) {
    assert(oldMarkers[i].equals(await readFile(join(privatePath,"jm-remount-" + kind + "-" + sha(oldMarkers[i]) + ".original"))));
  }
}
if (report.status === "REPRISE_1161_OK") {
  assert(photoOld.equals(await readStorage.fingerprint()) && videoOld.equals(await writeVideo.fingerprint()));
  assert(report.markerSha256.media === finalHashes[0] && report.markerSha256.video === finalHashes[1]);
}
for (const [file, bytes] of earlierArchives) assert(bytes.equals(await readFile(file)));
assert(!(await readdir(privatePath)).some(name => name.startsWith(".jm-remount-")));
`;

const cases = {
  inspect: [0,0,null], healthy: [0,2,null], existing: [0,0,null], partial: [0,1,null],
  auto_recover: [0,2,null], auto_current: [0,0,null], auto_mixed: [1,0,"storage_state"],
  auto_empty: [1,0,"inventory_evidence"], auto_second: [0,2,null], auto_tamper: [1,0,"photo_inventory"],
  bad_key: [1,0,"original_photo"], bad_marker: [1,0,"original_video"], wrong_root: [1,0,"original_video"],
  bad_archive: [1,0,"original_video"], bad_mode: [1,0,"original_photo"], bad_link: [1,0,"original_photo"],
  wrong_original_pin: [1,0,"original_photo"], wrong_pin: [1,0,"pin_start"], running: [1,0,"offline"], pending: [1,0,"pending_operations"],
  reserve: [1,0,"pending_operations"], tamper: [1,0,"photo_inventory"], orphan: [1,0,"photo_inventory"],
  video_tamper: [1,0,"video_inventory"], sql_drift: [1,0,"renew_media"],
  interrupt: [1,1,"renew_video"], final_failure: [1,2,"local_check"],
};
for (const [mode, [exit,writes,phase]] of Object.entries(cases)) test(mode, () => {
  const result = spawnSync(process.execPath, ["--input-type=module","-", ...(mode.startsWith("auto_") ? ["--ensure"] : mode === "inspect" ? ["--inspect"] : ["--apply", "0".repeat(64), "0".repeat(64)])], {
    cwd: runtime, input: source, encoding:"utf8", timeout: 30000,
    env:{ PATH:"/usr/bin:/bin", JM_TEST: join(workspace,mode), JM_CASE: mode, JESSIEMESSAGE_PRIVATE_PATH_MODE: "linux-dirfd" },
  });
  assert.equal(result.error, undefined);
  assert.equal(result.stderr, "");
  const r = JSON.parse(result.stdout);
  assert.equal(result.status, exit, result.stdout);
  assert.deepEqual([r.phase ?? null, r.writes, r.sqlMutated, r.mediaMutated, r.started], [phase,writes,false,false,false]);
  assert.equal(r.status, exit ? "STOP_1161" : mode === "auto_current" ? "CURRENT_1161_OK" : mode === "inspect" ? "INSPECT_1161_OK" : "REPRISE_1161_OK");
  if (r.status === "REPRISE_1161_OK") {
    assert.deepEqual([r.inventoryVerified,r.verified,r.localCheck,r.originalsSaved,r.photo.authenticated,r.video.authenticated], [true,2,true,2,1,1]);
  }
  assert.doesNotMatch(result.stdout, /private_example|synthetic_|storage_key|signature|secret|\/srv\/|\/tmp\//);
});
