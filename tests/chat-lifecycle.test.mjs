import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { quickReplyOptions } from "../public/quick-replies.js";
import { emojiCategories, emojiOptions, emojiSkinTones, insertEmoji } from "../public/emoji-catalog.js";
import { webcrypto } from "node:crypto";
import { createChatDrafts } from "../public/chat-drafts.js";
import { createPhotoBatch, removePhoto, runPhotoBatch, MAX_PHOTO_BATCH } from "../public/photo-batch.js";
import { prepareImageUpload } from "../public/image-preparation.js";

const source = await readFile(new URL("../public/chat.js", import.meta.url), "utf8");
const photoUploadSource = await readFile(new URL("../public/photo-upload.js", import.meta.url), "utf8");
const sessionClockSource = await readFile(new URL("../public/session-clock.js", import.meta.url), "utf8");
const notificationLinkSource = await readFile(new URL("../public/notification-link.js", import.meta.url), "utf8");
const modelSource = await readFile(new URL("../public/chat-model.js", import.meta.url), "utf8");
const modelExports = [...modelSource.matchAll(/export function ([a-zA-Z0-9_]+)\(/g)].map((match) => match[1]);
const html = await readFile(new URL("../public/chat.html", import.meta.url), "utf8");
const now = 1750000000000;
const id = (value) => value.toString(16).padStart(32, "0");
const session = (value = 1, csrf = "A".repeat(43), role = "client") => ({ user: { id: id(value), role, pseudonym: `Synthetic ${value}` },
  csrf, expiresAt: now + 28800000, ...(role === "client" ? { access: { state: "active" } } : {}) });
const response = (status, data) => ({ status, ok: status >= 200 && status < 300, json: async () => data });
const pause = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const flush = async () => { for (let index = 0; index < 12; index++) await new Promise((resolve) => setImmediate(resolve)); };
async function revealMessageDetails(article) {
  if (!article.querySelector(".message-meta").hidden) return;
  const toggle = article.querySelector(".message-details-toggle");
  for (const handler of toggle.events.get("click")) handler({ currentTarget: toggle, target: toggle });
  await flush();
}

class Element {
  constructor(tag = "div", registry = null) {
    this.tagName = tag; this.registry = registry; this.children = []; this.parentElement = null; this._connected = false; this.events = new Map();
    this.attributes = new Map(); this.dataset = {}; this.style = {}; this.hidden = false; this.disabled = false; this.value = ""; this.files = [];
    this.open = false; this.scrollTop = 0; this.scrollHeight = 100; this.clientHeight = 100; this._text = "";
    this._classes = new Set(); const classes = this._classes;
    this.classList = { add: (...values) => values.forEach((value) => classes.add(value)), remove: (...values) => values.forEach((value) => classes.delete(value)),
      contains: (value) => classes.has(value), toggle: (value, include = !classes.has(value)) => { if (include) classes.add(value); else classes.delete(value); return include; } };
  }
  set id(value) { this._id = value; this.registry?.set(value, this); } get id() { return this._id; }
  set className(value) { this._classes.clear(); for (const item of value.split(/\s+/).filter(Boolean)) this._classes.add(item); } get className() { return [...this._classes].join(" "); }
  get isConnected() { return this.parentElement ? this.parentElement.isConnected : this._connected; }
  get parentNode() { return this.parentElement; }
  get childNodes() { return this.children; }
  get firstChild() { return this.children[0] ?? null; }
  get firstElementChild() { return this.firstChild; }
  get nextSibling() { if (!this.parentElement) return null; return this.parentElement.children[this.parentElement.children.indexOf(this) + 1] ?? null; }
  set textContent(value) { this.replaceChildren(); this._text = value; } get textContent() { return this._text; }
  addEventListener(name, handler) { if (!this.events.has(name)) this.events.set(name, []); this.events.get(name).push(handler); }
  setAttribute(name, value) { this.attributes.set(name, value); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  removeAttribute(name) { this.attributes.delete(name); }
  set src(value) { this.attributes.set("src", value); } get src() { return this.attributes.get("src") ?? ""; }
  contains(element) { return element === this || this.children.some((child) => child.contains(element)); }
  append(...children) { for (const child of children) this.insertBefore(child, null); }
  insertBefore(child, before) {
    if (child.tagName === "fragment") { for (const item of [...child.children]) this.insertBefore(item, before); return child; }
    if (child === before) return child;
    if (before !== null && !this.children.includes(before)) throw new Error("NotFoundError");
    child.remove(); const index = before === null ? this.children.length : this.children.indexOf(before);
    child.parentElement = this; this.children.splice(index, 0, child); return child;
  }
  after(...children) { const parent = this.parentElement, next = this.nextSibling; for (const child of children) parent?.insertBefore(child, next); }
  replaceChildren(...children) { for (const child of [...this.children]) child.remove(); this._text = ""; this.append(...children); }
  remove() {
    const document = this.registry?.document;
    if (this.isConnected && document && this.contains(document.activeElement)) document.activeElement = document.body;
    if (this.parentElement) this.parentElement.children = this.parentElement.children.filter((child) => child !== this);
    this.parentElement = null; this._connected = false;
  }
  querySelectorAll(selector) {
    const data = /^\[data-([a-z-]+)(?:="([^"]*)")?\]$/.exec(selector);
    const dataKey = data?.[1].replace(/-([a-z])/g, (_whole, letter) => letter.toUpperCase());
    const matches = (child) => data ? data[2] === undefined ? Object.hasOwn(child.dataset, dataKey) : child.dataset[dataKey] === data[2]
      : selector.startsWith(".") ? child.className?.split(" ").includes(selector.slice(1)) : child.tagName === selector;
    return this.children.flatMap((child) => [...(matches(child) ? [child] : []), ...child.querySelectorAll(selector)]);
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
  closest(selector) {
    for (let node = this; node; node = node.parentElement) {
      if (selector.split(",").some(part => part.trim().startsWith(".") ? node.classList.contains(part.trim().slice(1)) : node.tagName === part.trim())) return node;
    }
    return null;
  }
  getBoundingClientRect() { return this.syntheticRect ?? { top: 0, bottom: 100, height: 100 }; }
  focus() { if (this.isConnected && this.registry?.document) this.registry.document.activeElement = this; }
  blur() { if (this.registry?.document.activeElement === this) this.registry.document.activeElement = this.registry.document.body; }
  setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; }
  showModal() { this.open = true; }
  close() { this.open = false; for (const handler of this.events.get("close") ?? []) handler({}); }
}
function harness({ currentSession = session(), visible = true, intercept = null, quickReplies = null, prepare = async (file) => file, notification = null, profileFactory = null, profileLoader = null, draftStorage = undefined, serverState = null, coarse = false } = {}) {
  const nodes = new Map(), documentEvents = new Map(), windowEvents = new Map(), calls = [], timers = new Map(), redirects = [], revoked = [], createdUrls = [];
  let timerId = 0, time = now, blobId = 0;
  const body = new Element("body", nodes);
  body._connected = true;
  for (const match of html.matchAll(/\bid="([^"]+)"/g)) { const item = new Element("div", nodes); item.id = match[1]; body.append(item); }
  const element = (value) => nodes.get(value);
  element("workspace").hidden = true;
  const document = { visibilityState: visible ? "visible" : "hidden", body, head: new Element("head", nodes),
    getElementById: (value) => { const item = nodes.get(value); return item?.isConnected ? item : null; },
    createElement: (tag) => new Element(tag, nodes), createDocumentFragment: () => new Element("fragment", nodes),
    querySelector: (selector) => selector === "dialog[open]" ? [...nodes.values()].find(node => node.open) ?? null : new Element("div", nodes),
    addEventListener: (name, handler) => documentEvents.set(name, handler) };
  nodes.document = document; document.activeElement = body; document.head._connected = true;
  const state = serverState ?? { currentSession, conversations: new Map(), messages: new Map(), posts: 0, quickReplies: quickReplies ?? { version: "0", replies: [] }, quickReplyWrites: 0 };
  state.currentSession = currentSession;
  const conversation = (owner = state.currentSession?.user.id) => {
    if (!state.conversations.has(owner)) state.conversations.set(owner, { id: id(100 + Number.parseInt(owner, 16)), clientId: owner, clientPseudonym: `Synthetic ${owner}`,
      peerName: `Peer ${owner}`, createdAt: now, closedAt: null, lastActivityAt: now, latestSequence: "1", latestEventSequence: "1", lastReadSequence: "0", peerReadSequence: "0", unreadCount: 1, canSend: true });
    return state.conversations.get(owner);
  };
  const storedMessages = (conv) => { if (!state.messages.has(conv.id)) state.messages.set(conv.id, [{ id: id(500 + Number.parseInt(conv.clientId, 16)), sequence: "1", sender: "peer", body: `Private ${conv.clientId}`, createdAt: now, deletedAt: null, clientMessageId: null }]); return state.messages.get(conv.id); };
  const worker = {}, workerEvents = new Map(), acknowledgements = [];
  const location = { origin: "https://example.invalid", pathname: currentSession?.user.role === "admin" ? "/admin/messages" : "/messages", hash: notification ? `#notification=${notification}` : "", replace: (path) => redirects.push(path), reload() { redirects.push("reload"); } };
  const history = { replaceState(_state, _title, path) { const next = new URL(path, location.origin); location.pathname = next.pathname; location.hash = next.hash; } };
  const context = vm.createContext({ __photoBatch: { createPhotoBatch, removePhoto, runPhotoBatch, MAX_PHOTO_BATCH }, __chatDrafts: { createChatDrafts }, __loadProfile: async () => { if (profileLoader) return profileLoader(); if (!profileFactory) throw new Error("Optional profile disabled in fixture"); return { createProfileUI: profileFactory }; }, __emojis: { emojiCategories, emojiOptions, emojiSkinTones, insertEmoji }, __quickReplies: { quickReplyOptions }, __prepareImageUpload: prepare, document, window: { addEventListener: (name, handler) => windowEvents.set(name, handler) },
    matchMedia: () => ({ matches: coarse }), location, history, sessionStorage: draftStorage, navigator: { serviceWorker: { controller: worker, addEventListener: (name, handler) => workerEvents.set(name, handler) } },
    Date: class extends Date { static now() { return time; } }, AbortController, DOMException, TextEncoder, Uint8Array, Blob, crypto: webcrypto, queueMicrotask,
    URL: { createObjectURL: () => { const value = `blob:synthetic-${++blobId}`; createdUrls.push(value); return value; }, revokeObjectURL: (url) => revoked.push(url) },
    setTimeout: (handler, delay) => { const value = ++timerId; timers.set(value, { handler, at: time + delay }); return value; }, clearTimeout: (value) => timers.delete(value),
    fetch: async (path, options = {}) => {
      const call = { path, options, ownerAtDispatch: state.currentSession?.user.id, csrfAtDispatch: state.currentSession?.csrf }; calls.push(call);
      // Intercepts deliberately can complete after abort, exercising the real
      // controller's generation checks rather than relying on fetch alone.
      const value = intercept?.(path, options, state, calls); if (value !== undefined) return await value;
      if (path === "/api/admin/quick-replies") {
        if (options.method !== "POST") return response(200, structuredClone(state.quickReplies));
        state.quickReplyWrites += 1; const command = JSON.parse(options.body);
        if (command.expectedVersion !== state.quickReplies.version) return response(409, { error: "quick_replies_conflict" });
        state.quickReplies.version = String(BigInt(state.quickReplies.version) + 1n); state.quickReplies.replies = structuredClone(command.replies);
        return response(200, structuredClone(state.quickReplies));
      }
      if (/^\/api\/(?:auth|access)\/session$/.test(path)) return response(state.currentSession ? 200 : 401, state.currentSession ? structuredClone(state.currentSession) : { error: "authentication_required" });
      if (path.startsWith("/api/broadcast/") || path === "/api/admin/crm/capabilities" || /\/api\/media\/.*\/capabilities$/.test(path)) return response(404, { error: "not_found" });
      if (path.endsWith("/capabilities")) return response(200, { enabled: true });
      if (path.endsWith("/logout")) { state.currentSession = null; return response(200, { status: "signed_out" }); }
      const conv = state.currentSession ? conversation() : null;
      if (path.endsWith("/conversation")) return response(200, conv);
      if (/\/conversations\?/.test(path)) return response(200, { conversations: [conv], nextCursor: null, hasMore: false });
      const match = /\/conversations\/([a-f0-9]{32})\/(messages|events|read)/.exec(path);
      if (match) {
        if (!conv || match[1] !== conv.id) return response(404, { error: "not_found" });
        if (match[2] === "events") return response(200, { conversation: conv, events: [], nextCursor: "1", hasMore: false });
        if (match[2] === "read") return response(200, { lastReadSequence: "1" });
        if (options.method === "POST") {
          const command = JSON.parse(options.body); state.posts += 1;
          const item = { id: id(1000 + state.posts), sequence: String(storedMessages(conv).length + 1), sender: "me", body: command.body,
            createdAt: time, deletedAt: null, clientMessageId: command.clientMessageId };
          storedMessages(conv).push(item); return response(201, { message: item });
        }
        return response(200, { conversation: conv, messages: storedMessages(conv), eventCursor: "1", hasMoreBefore: false, nextBefore: null });
      }
      throw new Error(`Unexpected request ${path}`);
    } });
  vm.runInContext(sessionClockSource, context, { filename: "public/session-clock.js" });
  vm.runInContext(notificationLinkSource, context, { filename: "public/notification-link.js" });
  vm.runInContext(`globalThis.__model = (() => {${modelSource.replaceAll("export function ", "function ")}\nreturn {${modelExports.join(",")}};})();`, context, { filename: "public/chat-model.js" });
  vm.runInContext(photoUploadSource.replace("export async function ", "async function "), context);
  const executable = source.replace('import { uploadPhotoWithBackoff } from "/photo-upload.js";', "").replace('import { createPhotoBatch, removePhoto, runPhotoBatch, MAX_PHOTO_BATCH } from "/photo-batch.js";', 'const {createPhotoBatch,removePhoto,runPhotoBatch,MAX_PHOTO_BATCH} = __photoBatch;').replace('import { createChatDrafts } from "/chat-drafts.js";', 'const {createChatDrafts} = __chatDrafts;').replace('await import("/profile.js")', 'await __loadProfile()').replace('import { emojiCategories, emojiOptions, emojiSkinTones, insertEmoji } from "/emoji-catalog.js";', 'const {emojiCategories,emojiOptions,emojiSkinTones,insertEmoji} = __emojis;').replace('import { quickReplyOptions } from "/quick-replies.js";', 'const {quickReplyOptions} = __quickReplies;').replace('import { prepareImageUpload } from "/image-preparation.js";', 'const prepareImageUpload = __prepareImageUpload;').replace(/^import \{([^\n]+)\} from "\/chat-model\.js";/, "const {$1} = __model;") +
    "\nglobalThis.__inspect = () => ({ready, bootstrapTask, sessionOwner, selected, states, inbox, sendBusy, cycleRunning, generation, visibilityGeneration, pendingNotification, fetchProfileBinary, avatarImageUrl, avatarContainers});";
  vm.runInContext(executable, context, { filename: "public/chat.js", importModuleDynamically: async () => { throw new Error("Optional feature disabled in fixture"); } });
  return { element, document, state, calls, redirects, timers, revoked, createdUrls, context, conversation, inspect: () => context.__inspect(),
    async notification(reference, role = currentSession?.user.role ?? "client") { workerEvents.get("message")({ origin: location.origin, source: worker,
      data: { type: "jessie-open-notification", role, notification: reference }, ports: [{ postMessage(value) { acknowledgements.push(value); } }] }); await flush(); return acknowledgements.at(-1); },
    async event(name, data = {}) { const handler = documentEvents.get(name) ?? windowEvents.get(name); assert.equal(typeof handler, "function", name); handler(data); await flush(); },
    async hide() { document.visibilityState = "hidden"; await this.event("visibilitychange"); },
    async show() { document.visibilityState = "visible"; await this.event("visibilitychange"); },
    async click(name) { for (const handler of element(name).events.get("click") ?? []) handler({ currentTarget: element(name), preventDefault() {} }); await flush(); },
    async send(body) { element("message-body").value = body; for (const handler of element("message-body").events.get("input") ?? []) handler({});
      for (const handler of element("composer").events.get("submit") ?? []) handler({ preventDefault() {} }); await flush(); },
    async advance(milliseconds) { const target = time + milliseconds; let remaining = 100;
      while (remaining-- > 0) { const next = [...timers].filter(([, value]) => value.at <= target).sort((a, b) => a[1].at - b[1].at)[0]; if (!next) break;
        timers.delete(next[0]); time = next[1].at; next[1].handler(); await flush(); }
      assert.ok(remaining > 0, "bounded timer fixture"); time = target; await flush(); },
  };
}
const contents = (element) => [element.textContent, element.value, ...element.children.map(contents)].join(" ");
const posts = (f) => f.calls.filter((call) => call.options.method === "POST" && call.path.includes("/messages"));

// Controllable transport keeps progress, an uncertain response and a late abort
// independent of fetch; the UI must preserve the message identity in each case.
function videoTransport(f) {
  const uploads = [];
  f.context.XMLHttpRequest = class {
    constructor() { this.events = new Map(); this.headers = {}; this.upload = { addEventListener: (name, handler) => { this.progress = handler; } }; uploads.push(this); }
    open(method, path) { this.method = method; this.path = path; }
    setRequestHeader(name, value) { this.headers[name] = value; }
    addEventListener(name, handler) { this.events.set(name, handler); }
    send(file) { this.file = file; }
    abort() { this.aborted = true; this.events.get("abort")?.(); }
    complete(videoId = id(902)) { this.status = 201; this.responseText = JSON.stringify({ id: videoId, bytes: this.file.size, mime: "video/mp4" }); this.events.get("load")(); }
  };
  return uploads;
}
const videoCapability = path => /^\/api\/chat\/(?:client|admin)\/capabilities$/.test(path)
  ? response(200, { enabled: true, video: { enabled: true, maxBytes: 104857600, mime: "video/mp4" } }) : undefined;
async function selectVideo(f) {
  if (f.state.currentSession?.user.role === "admin" && !f.inspect().selected) {
    for (const handler of f.element("conversations").children[0].events.get("click")) handler({});
    await flush();
  }
  const file = new Blob(["synthetic video payload"], { type: "video/mp4" });
  f.element("video-file").files = [file];
  for (const handler of f.element("video-file").events.get("change")) handler({});
  const preview = f.element("video-preview").querySelector("video");
  for (const handler of preview.events.get("loadedmetadata")) handler({});
  await flush(); return { file, preview };
}

test("clients cannot create a video draft even through a direct file-change event", async () => {
  const f = harness({ intercept: videoCapability }); await flush();
  const uploads = videoTransport(f);
  assert.equal(f.element("pick-video").hidden, true);
  f.element("video-file").files = [new Blob(["synthetic forbidden video"], { type: "video/mp4" })];
  for (const handler of f.element("video-file").events.get("change")) handler({});
  await flush();
  assert.equal(f.inspect().states.get(f.inspect().selected).videoDraft, null);
  assert.equal(f.element("video-preview").children.length, 0);
  assert.match(f.element("chat-status").textContent, /réservé à Jessie/);
  assert.equal(uploads.length, 0); assert.equal(posts(f).length, 0);
});

test("video selection is a local draft and cancelling upload never submits a message", async () => {
  const f = harness({ currentSession: session(1, "A".repeat(43), "admin"), intercept: videoCapability }); await flush(); const uploads = videoTransport(f);
  const { file, preview } = await selectVideo(f);
  assert.equal(f.element("pick-video").hidden, false); assert.equal(f.element("send").disabled, false);
  assert.match(preview.src, /^blob:/); assert.equal(uploads.length, 0); assert.equal(posts(f).length, 0);
  await f.send("Keep this caption"); assert.equal(uploads.length, 1);
  assert.equal(uploads[0].file, file); assert.equal(uploads[0].headers["Content-Type"], "video/mp4");
  assert.equal(uploads[0].headers["Content-Length"], undefined, "the browser supplies native framing");
  uploads[0].progress({ loaded: file.size / 2 }); assert.equal(f.element("video-progress").value, 50);
  await f.click("cancel-video"); assert.equal(uploads[0].aborted, true); assert.equal(posts(f).length, 0);
  const state = f.inspect().states.get(f.inspect().selected);
  assert.equal(state.pending, null); assert.equal(state.videoDraft.file, file); assert.equal(state.draft, "Keep this caption");
  assert.equal(f.element("message-body").disabled, false); assert.equal(f.element("send").disabled, false);
});

test("an uncertain video message response retries the same asset and identity without uploading again", async () => {
  let f, attempts = 0; const commands = [];
  f = harness({ currentSession: session(1, "A".repeat(43), "admin"), intercept: (path, options) => {
    const capability = videoCapability(path); if (capability) return capability;
    if (path.startsWith("/api/video/admin/") && path.endsWith("/messages")) {
      const command = JSON.parse(options.body); commands.push(command); attempts++;
      if (attempts === 1) throw new Error("synthetic lost response");
      return response(200, { duplicate: true, message: { id: id(903), sequence: "2", sender: "me", body: command.caption,
        createdAt: now, deletedAt: null, clientMessageId: command.clientMessageId,
        video: { id: command.videoId, bytes: 23, mime: "video/mp4", contentUrl: "/api/video/admin/conversations/" + f.conversation().id + "/messages/" + id(903) + "/content" } } });
    }
    return undefined;
  } });
  await flush(); const uploads = videoTransport(f); await selectVideo(f); await f.send("Caption remains exact");
  uploads[0].complete(); await flush();
  const state = f.inspect().states.get(f.inspect().selected);
  assert.equal(state.pending.status, "retry"); assert.equal(state.pending.videoId, id(902)); assert.equal(state.pending.file, null);
  assert.equal(f.element("pending-controls").hidden, false);
  await f.click("retry-send"); assert.equal(uploads.length, 1); assert.deepEqual(commands[1], commands[0]);
  assert.equal(state.pending, null); assert.equal(state.videoDraft, null); assert.equal(f.element("message-body").value, "");
  assert.match(contents(f.element("messages")), /Caption remains exact/);
  const player = f.element("messages").querySelector("video");
  assert.equal(player.controls, true); assert.equal(player.preload, "none"); assert.equal(player.autoplay, undefined);
  assert.match(player.src, /^\/api\/video\/admin\/conversations\//);
  await f.hide(); assert.equal(player.src, "");
  await f.show(); assert.match(player.src, /^\/api\/video\/admin\/conversations\//);
});

test("video players never adopt foreign origin, role, conversation or message URLs", async () => {
  const f = harness({ intercept: videoCapability }); await flush(); const state = f.inspect().states.get(f.inspect().selected);
  const path = "/api/video/client/conversations/" + state.id + "/messages/" + id(903) + "/content";
  const urls = ["https://other.invalid" + path, "https://example.invalid" + path, "//other.invalid" + path,
    path.replace("/client/", "/admin/"), path.replace(state.id, id(999)), path.replace(id(903), id(998)), path + "?x=1"];
  for (const url of urls) {
    f.context.__candidate = url;
    assert.equal(vm.runInContext("validVideoUrl(__candidate,currentState(),'" + id(903) + "')", f.context), false);
  }
  f.context.__candidate = path;
  assert.equal(vm.runInContext("validVideoUrl(__candidate,currentState(),'" + id(903) + "')", f.context), true);
});

test("hidden video uploads abort and old acknowledgements cannot submit for another session", async () => {
  const f = harness({ currentSession: session(1, "A".repeat(43), "admin"), intercept: videoCapability }); await flush(); const uploads = videoTransport(f);
  const { preview } = await selectVideo(f); const oldUrl = preview.src; await f.send("Private pending caption");
  await f.hide(); assert.equal(uploads[0].aborted, true); assert.ok(f.revoked.includes(oldUrl));
  assert.equal(preview.src, ""); assert.equal(f.element("video-preview").children.length, 0);
  const pending = f.inspect().states.get(f.inspect().selected).pending; assert.equal(pending.status, "retry");
  f.state.currentSession = session(2, "B".repeat(43), "admin"); await f.show(); uploads[0].complete(); await flush();
  assert.equal(posts(f).length, 0); assert.equal(f.inspect().sessionOwner.id, id(2));
  assert.equal(f.element("video-draft").hidden, true); assert.equal(f.element("message-body").value, "");
});

test("late video gallery pages respect tombstones and queued close events cannot close a new gallery", async () => {
  let f; const delayed = pause();
  f = harness({ intercept: path => videoCapability(path) ?? (path.includes("/gallery?") ? delayed.promise : undefined) });
  await flush(); await f.click("open-video-gallery");
  const state = f.inspect().states.get(f.inspect().selected);
  vm.runInContext("mergeMessages(currentState(), [{id:'" + id(904) + "',sequence:'2',sender:'peer',body:null,deletedAt:123}])", f.context);
  delayed.resolve(response(200, { items: [{ messageId: id(904), sequence: "2", createdAt: now,
    video: { id: id(905), bytes: 20, mime: "video/mp4", contentUrl: "/api/video/client/conversations/" + state.id + "/messages/" + id(904) + "/content" } }], nextBefore: null, hasMore: false }));
  await flush(); assert.equal(f.element("video-grid").children.length, 0);
  const dialog = f.element("video-gallery"), queued = [];
  dialog.close = () => { dialog.open = false; queued.push(...dialog.events.get("close")); };
  await f.click("close-video-gallery"); await f.click("open-video-gallery");
  for (const handler of queued) handler({}); await flush(); assert.equal(dialog.open, true);
});

test("admin tools live at the single admin-home menu link rather than raw links or chat polling", async () => {
  const f = harness({ currentSession: session(1, "A".repeat(43), "admin"), intercept: path =>
    path === "/api/chat/admin/capabilities" ? response(200, { enabled: true, tasks: { enabled: true }, announcements: { enabled: true } }) : undefined });
  await flush(); await f.advance(31000);
  assert.equal(f.element("account-link").href, "/admin");
  assert.equal(f.element("account-link").textContent, "Accueil admin");
  for (const id of ["tasks-nav", "readiness-nav", "announcements-nav", "broadcast-nav"]) assert.equal(f.element(id), undefined);
  assert.equal(f.calls.some(call => /tasks\/summary|broadcast\/admin\/session/.test(call.path)), false);
  assert.equal(posts(f).length, 0);
});
function avatarResponse({ chunks = [new Uint8Array([255, 216, 255, 217])], declared = null, type = "image/jpeg", read = null } = {}) {
  let index = 0, cancelled = false;
  return { ok: true, status: 200, headers: { get: name => name === "Content-Type" ? type : name === "Content-Length" ? declared : null },
    body: { getReader: () => ({ read: async () => read ? read(index++) : index < chunks.length ? { value: chunks[index++], done: false } : { done: true }, cancel: async () => { cancelled = true; } }) },
    get cancelled() { return cancelled; } };
}

test("the optional profile adapter belongs to the account and survives same-owner visibility resume without changing chat drafts", async t => {
  for (const role of ["client", "admin"]) await t.test(role, async () => {
    const adapters = []; let suspended = 0, destroyed = 0;
    const f = harness({ currentSession: session(1, "A".repeat(43), role), profileFactory: adapter => { adapters.push(adapter); return { suspend() { suspended++; }, destroy() { destroyed++; } }; },
      intercept: path => path === `/api/chat/${role}/capabilities` ? response(200, { enabled: true, profile: { enabled: true, avatars: false } })
        : path === `/api/profile/${role}` ? response(200, { pseudonym: "Synthetic name", version: "1", avatarId: null, avatarUrl: null }) : undefined });
    await flush();
    assert.equal(adapters.length, 1); const adapter = adapters[0];
    assert.equal(f.element("open-profile").hidden, false); assert.equal(adapter.role, role); assert.equal(adapter.avatarsEnabled, false); assert.equal(adapter.isCurrent(), true);
    if (role === "admin") { for (const handler of f.element("conversations").children[0].events.get("click")) handler({}); await flush(); }
    f.element("message-body").value = "Keep this private draft"; for (const handler of f.element("message-body").events.get("input")) handler({});
    const first = f.calls.length; await adapter.request(`/api/profile/${role}`, { account: true });
    assert.ok(f.calls.slice(first).some(call => call.path === `${role === "admin" ? "/api/auth" : "/api/access"}/session`));
    await f.hide(); assert.equal(suspended, 1); assert.equal(adapter.isCurrent(), false);
    await f.show(); assert.equal(adapter.isCurrent(), true); assert.equal(adapters.length, 1); assert.equal(f.element("message-body").value, "Keep this private draft");
    await f.click("logout"); assert.equal(destroyed, 1); assert.equal(adapter.isCurrent(), false); assert.equal(f.element("open-profile").hidden, true); assert.equal(posts(f).length, 0);
  });
  let mounts = 0; const disabled = harness({ profileFactory: () => { mounts++; } }); await flush();
  assert.equal(mounts, 0); assert.equal(disabled.element("open-profile").hidden, true);
});

test("avatar bytes accept only canonical role-scoped JPEG URLs and enforce the thumbnail size while streaming", async () => {
  const results = []; const f = harness({ intercept: path => path.includes("/avatar?") ? results.shift() : undefined }); await flush();
  const load = f.inspect().fetchProfileBinary, path = "/api/profile/client/avatar?v=1", first = f.calls.length;
  for (const invalid of ["https://example.invalid" + path, path + "&extra=1", "/api/profile/admin/avatar?v=1", "/api/profile/client/avatar?v=01", "/api/profile/client/avatar?v=4294967296", "/api/profile/client/conversations/invalid/avatar?v=1"]) await assert.rejects(load(invalid), /invalid_avatar_request/);
  await assert.rejects(load(path, { maxBytes: 262145 }), /invalid_avatar_request/); assert.equal(f.calls.length, first);
  const valid = avatarResponse({ declared: "4" }); results.push(valid); const blob = await load(path);
  assert.equal(blob.type, "image/jpeg"); assert.equal(blob.size, 4); assert.equal(valid.cancelled, true);
  const oversized = avatarResponse({ chunks: [new Uint8Array(131072), new Uint8Array(1)] }); results.push(oversized);
  await assert.rejects(load(path, { maxBytes: 262144 }), /invalid_avatar_response/); assert.equal(oversized.cancelled, true);
  for (const result of [avatarResponse({ declared: "5" }), avatarResponse({ declared: "131073" }), avatarResponse({ type: "image/png" })]) {
    results.push(result); await assert.rejects(load(path), /invalid_avatar_response/);
  }
  assert.equal(f.createdUrls.length, 0); assert.equal(posts(f).length, 0);
});

test("a delayed profile module from a hidden page cannot block mounting after visibility resumes", async () => {
  const gate = pause(); let imports = 0, mounts = 0;
  const module = { createProfileUI() { mounts++; return { suspend() {}, destroy() {} }; } };
  const f = harness({ profileLoader: () => ++imports === 1 ? gate.promise : module,
    intercept: path => path === "/api/chat/client/capabilities" ? response(200, { enabled: true, profile: { enabled: true, avatars: true } }) : undefined });
  await flush(); assert.equal(imports, 1); assert.equal(mounts, 0); assert.equal(f.element("open-profile").hidden, true);
  await f.hide(); await f.show(); assert.equal(imports, 2); assert.equal(mounts, 1); assert.equal(f.element("open-profile").hidden, false);
  gate.resolve(module); await flush(); assert.equal(mounts, 1); assert.equal(f.element("open-profile").hidden, false);
});

test("an avatar cached hit proves the current owner and cannot reuse a blob after a cookie replacement", async () => {
  const f = harness({ intercept: path => path.includes("/avatar?") ? avatarResponse() : undefined }); await flush();
  const cid = f.conversation().id, path = `/api/profile/client/conversations/${cid}/avatar?v=1`, load = f.inspect().avatarImageUrl;
  const url = await load(path, cid); assert.match(url, /^blob:/); const before = f.calls.length;
  assert.equal(await load(path, cid), url);
  assert.ok(f.calls.slice(before).some(call => call.path === "/api/access/session")); assert.equal(f.calls.slice(before).filter(call => call.path === path).length, 0);
  f.state.currentSession = session(2, "B".repeat(43)); await assert.rejects(load(path, cid), error => error.stale === true); await flush();
  assert.ok(f.revoked.includes(url)); assert.equal(f.createdUrls.length, 1); assert.equal(f.inspect().sessionOwner.id, id(2)); assert.equal(f.redirects.length, 0);
});

test("late unauthorized avatar headers and late bytes cannot sign out a new owner or create private blob URLs", async t => {
  for (const phase of ["headers", "bytes", "hide"]) await t.test(phase, async () => {
    const gate = pause(); let reads = 0;
    const f = harness({ intercept: path => path.includes("/avatar?") ? phase === "headers" ? gate.promise : avatarResponse({ read: async () => ++reads === 1 ? gate.promise : { done: true } }) : undefined }); await flush();
    const path = `/api/profile/client/conversations/${f.conversation().id}/avatar?v=1`;
    const pending = f.inspect().avatarImageUrl(path, f.conversation().id); const rejected = assert.rejects(pending, error => error.stale === true); await flush();
    if (phase === "hide") await f.hide(); else f.state.currentSession = session(2, "B".repeat(43));
    gate.resolve(phase === "headers" ? response(401, { error: "authentication_required" }) : { value: new Uint8Array([255, 216, 255, 217]), done: false });
    await rejected; await flush(); assert.equal(f.createdUrls.length, 0); assert.equal(f.redirects.length, 0);
    if (phase !== "hide") assert.equal(f.inspect().sessionOwner.id, id(2));
  });
});

test("peer avatars use guarded blobs and keep initials when absent, removed, stale or replaced while loading", async () => {
  const gate = pause(); const f = harness({ intercept: path => path === "/api/chat/client/capabilities" ? response(200, { enabled: true, profile: { enabled: true, avatars: true } })
    : path.includes("/avatar?v=1") ? gate.promise : path.includes("/avatar?v=2") ? avatarResponse() : undefined }); await flush();
  const conv = f.conversation(), container = f.element("peer-avatar"), render = () => f.context.renderPeerAvatar(container, conv);
  conv.peerName = "Synthetic Peer"; render(); assert.equal(container.textContent, "SP");
  conv.peerAvatar = { version: "1", url: `/api/profile/client/conversations/${conv.id}/avatar?v=1` }; render(); await flush();
  assert.equal(container.children.length, 0);
  conv.peerAvatar = { version: "2", url: `/api/profile/client/conversations/${conv.id}/avatar?v=2` }; render(); await flush();
  const image = container.querySelector("img"); assert.match(image.src, /^blob:/); assert.equal(f.createdUrls.length, 1);
  gate.resolve(avatarResponse()); await flush(); assert.equal(container.querySelector("img"), image); assert.equal(f.createdUrls.length, 1);
  delete conv.peerAvatar; render(); assert.equal(container.textContent, "SP"); assert.equal(container.children.length, 0); assert.ok(f.revoked.includes(image.src));
  conv.peerAvatar = { version: "1", url: `/api/profile/client/conversations/${conv.id}/avatar?v=1` }; render(); await flush();
  assert.equal(container.textContent, "SP"); assert.equal(container.children.length, 0);
  await f.hide(); assert.equal(f.inspect().avatarContainers.size, 0); assert.equal(posts(f).length, 0);
});

async function uncertainSendFixture({ role = "client", persist = true } = {}) {
  let f, target;
  const rows = Array.from({ length: 100 }, (_, index) => ({ id: id(2000 + index), sequence: String(index + 1), sender: "peer",
    body: `Earlier message ${index + 1}`, createdAt: now, deletedAt: null, clientMessageId: null }));
  const assetId = id(2500), reference = id(2600);
  const media = (base) => ({ id: assetId, width: 1000, height: 800, thumbnailWidth: 400, thumbnailHeight: 320,
    fullUrl: `${base}/full`, thumbnailUrl: `${base}/thumb` });
  const append = (sender, body, clientMessageId = null, image = false) => {
    const row = { id: id(2000 + rows.length), sequence: String(rows.length + 1), sender, body, createdAt: now, deletedAt: null, clientMessageId };
    if (image) row.media = media(`/api/media/${role}/conversations/${f.conversation().id}/messages/${row.id}`);
    rows.push(row); return row;
  };
  f = harness({ currentSession: session(1, "A".repeat(43), role), intercept: (path, options) => {
    if (path === `/api/media/${role}/capabilities`) return response(200, { enabled: true });
    if (path === `/api/media/${role}/assets` && options.method === "POST") return response(201, { asset: { ...media(`/api/media/${role}/assets/${assetId}`), sharedHere: false } });
    if (path.endsWith("/thumb")) return photoResponse();
    if (path === `/api/notifications/${role}/open`) return response(200, { conversationId: f.conversation().id, messageId: target.id, sequence: target.sequence });
    const match = /\/conversations\/([a-f0-9]{32})\/(messages|events)/.exec(path);
    if (!match) return undefined;
    if (options.method === "POST") {
      const input = JSON.parse(options.body);
      if (persist) append("me", input.body ?? input.caption, input.clientMessageId, Boolean(input.mediaId));
      throw new Error("Synthetic response lost after the send request");
    }
    const conversation = { ...f.conversation(), latestSequence: String(rows.length), latestEventSequence: String(rows.length) };
    if (match[2] === "events") return response(200, { conversation, events: [], nextCursor: String(rows.length), hasMore: false });
    const after = new URL(path, "https://example.invalid").searchParams.get("after");
    const messages = after === null ? rows.slice(-50) : rows.filter(row => BigInt(row.sequence) > BigInt(after)).slice(0, 50);
    return response(200, { conversation, messages, eventCursor: String(rows.length), hasMoreBefore: messages[0]?.sequence !== "1", nextBefore: messages[0]?.sequence ?? null,
      hasMoreAfter: messages.at(-1)?.sequence !== String(rows.length), nextAfter: messages.at(-1)?.sequence ?? null });
  } });
  await flush();
  if (role === "admin") {
    const contact = f.element("conversations").children[0];
    for (const handler of contact.events.get("click")) handler({}); await flush();
  }
  return Object.assign(f, { rows, append,
    async openNotification(message) { target = message; await f.notification(reference, role); },
    async uncertainSend(kind, body) {
      if (kind === "photo") {
        f.element("image-file").files = [new Blob(["Synthetic image"], { type: "image/jpeg" })];
        for (const handler of f.element("image-file").events.get("change")) handler({});
      }
      await f.send(body);
      assert.equal(f.inspect().states.get(f.inspect().selected).pending?.status, "retry");
      assert.equal(posts(f).length, 1);
    },
  });
}

test("notification message-page acknowledgements clear an uncertain text or photo without repeating the send", async t => {
  for (const kind of ["text", "photo"]) await t.test(kind, async () => {
    const f = await uncertainSendFixture(), incoming = f.append("peer", "A newly notified reply");
    await f.uncertainSend(kind, "Already recorded content");
    const key = JSON.parse(posts(f)[0].options.body).clientMessageId;
    await f.openNotification(incoming);
    const state = f.inspect().states.get(f.inspect().selected);
    assert.equal(state.pending, null); assert.equal(state.imageDraft, null);
    assert.equal(state.draft, "", `${kind} was acknowledged by its exact message key`);
    assert.equal(f.element("message-body").value, ""); assert.equal(f.element("send").disabled, true);
    assert.equal(f.element("pending-controls").hidden, true);
    assert.equal(state.messages.get("102").clientMessageId, key);
    await f.click("retry-send"); await f.advance(3000);
    assert.equal(posts(f).length, 1); assert.equal(f.rows.filter(row => row.clientMessageId === key).length, 1);
    assert.doesNotMatch(f.element("chat-status").textContent, /4 096|1 000|Écris un message/);
  });
});

test("retry from an old notification accepts the latest message-page acknowledgement for text and photo", async t => {
  for (const kind of ["text", "photo"]) await t.test(kind, async () => {
    const f = await uncertainSendFixture({ role: "admin" });
    await f.uncertainSend(kind, "Already recorded administrator content");
    const key = JSON.parse(posts(f)[0].options.body).clientMessageId;
    await f.openNotification(f.rows[0]);
    assert.equal(f.inspect().states.get(f.inspect().selected).hasMoreAfter, true);
    assert.equal(f.inspect().states.get(f.inspect().selected).pending.clientMessageId, key);
    await f.click("retry-send");
    const state = f.inspect().states.get(f.inspect().selected);
    assert.ok(f.calls.some(call => call.path.endsWith("/messages?limit=50") && state.messages.has("101")), "retry first loaded the current history");
    assert.equal(state.pending, null); assert.equal(state.imageDraft, null); assert.equal(state.draft, "");
    assert.equal(f.element("message-body").value, ""); assert.equal(f.element("send").disabled, true);
    assert.equal(f.element("pending-controls").hidden, true);
    assert.doesNotMatch(f.element("chat-status").textContent, /4 096|1 000|Écris un message/);
    await f.advance(3000); assert.equal(posts(f).length, 1);
    assert.equal(f.rows.filter(row => row.clientMessageId === key).length, 1);
  });
});

test("message-page reads preserve an ordinary draft and an uncertain send with a different key", async () => {
  for (const uncertain of [false, true]) {
    const f = await uncertainSendFixture({ persist: false }), incoming = f.append("peer", "A notification to open");
    if (uncertain) {
      await f.uncertainSend("text", "Keep this private text");
      f.append("me", "Keep this private text", "f".repeat(32));
    } else {
      f.element("message-body").value = "Keep this private text";
      for (const handler of f.element("message-body").events.get("input")) handler({});
    }
    const key = uncertain ? JSON.parse(posts(f)[0].options.body).clientMessageId : null;
    await f.openNotification(incoming);
    const state = f.inspect().states.get(f.inspect().selected);
    assert.equal(state.draft, "Keep this private text"); assert.equal(f.element("message-body").value, "Keep this private text");
    assert.equal(state.pending?.clientMessageId ?? null, key);
    assert.equal(f.element("message-body").disabled, uncertain); assert.equal(f.element("pending-controls").hidden, !uncertain);
    assert.equal(posts(f).length, uncertain ? 1 : 0);
  }
});

test("an authenticated notification opens its exact message and clears only its navigation reference", async () => {
  const reference = id(910), f = harness({ notification: reference, intercept: (path) => path === "/api/notifications/client/open"
    ? response(200, { conversationId: id(101), messageId: id(501), sequence: "1" }) : undefined });
  await flush(); assert.equal(f.inspect().selected, id(101));
  assert.equal(f.inspect().pendingNotification, null); assert.equal(f.context.location.hash, "");
  assert.equal(f.document.activeElement.classList.contains("notification-target"), true);
  assert.equal(f.redirects.length, 0);
  assert.equal(f.calls.find((call) => call.path.endsWith("/open")).options.headers["X-CSRF-Token"], "A".repeat(43));
});

test("notification opening preserves its destination through a genuinely missing session", async () => {
  const reference = id(911), f = harness({ currentSession: null, notification: reference }); await flush();
  assert.deepEqual(f.redirects, [`/access#notification=${reference}`]);
  assert.equal(f.element("workspace").hidden, true);
  assert.equal(f.calls.some((call) => call.path.endsWith("/open")), false);
});

test("an existing chat acknowledges a notification without reloading or losing its draft, including after backgrounding", async () => {
  const reference = id(912), f = harness({ intercept: (path) => path === "/api/notifications/client/open"
    ? response(200, { conversationId: id(101), messageId: id(501), sequence: "1" }) : undefined });
  await flush(); f.element("message-body").value = "Unsent private draft";
  await f.hide(); assert.equal((await f.notification(reference)).accepted, true);
  assert.equal(f.calls.some((call) => call.path.endsWith("/open")), false);
  await f.show();
  assert.equal(f.element("message-body").value, "Unsent private draft");
  assert.equal(f.inspect().pendingNotification, null); assert.equal(f.redirects.length, 0);
});

test("an administrator notification loads a conversation outside its first inbox page and anchors an old bigint message without a history gap", async () => {
  const reference = id(913), targetSequence = "9007199254740993", conversationId = id(777), messageId = id(778);
  const conversation = { id: conversationId, peerName: "Target peer", clientId: id(779), createdAt: now, closedAt: null, lastActivityAt: now,
    latestSequence: "9007199254741093", latestEventSequence: "1", lastReadSequence: "0", peerReadSequence: "0", unreadCount: 1, canSend: true };
  const item = { id: messageId, sequence: targetSequence, sender: "peer", body: "The precise notification message", createdAt: now, deletedAt: null };
  const f = harness({ currentSession: session(1, "A".repeat(43), "admin"), notification: reference, intercept: (path) => {
    if (path === "/api/notifications/admin/open") return response(200, { conversationId, messageId, sequence: targetSequence });
    if (path.includes(`/conversations/${conversationId}/messages?`)) return response(200, { conversation, messages: [item], eventCursor: "1", hasMoreBefore: true, nextBefore: targetSequence, hasMoreAfter: true, nextAfter: targetSequence });
    if (path.includes(`/conversations/${conversationId}/events?`)) return response(200, { conversation, events: [{ sequence: "2", kind: "message", message: { ...item, id: id(780), sequence: "9007199254741093", body: "Later message beyond a gap" } }], nextCursor: "2", hasMore: false });
    if (path.endsWith(`/conversations/${conversationId}/read`)) return response(200, { lastReadSequence: targetSequence });
  } });
  await flush();
  assert.equal(f.inspect().selected, conversationId);
  assert.equal(f.calls.some((call) => call.path.endsWith("&after=9007199254740992")), true, "no Number rounding and no scan through intervening pages");
  assert.equal(f.document.activeElement.dataset.sequence, targetSequence);
  assert.equal(f.element("newer-messages").hidden, false);
  assert.match(f.element("new-messages").textContent, /récents/);
  await f.advance(3000);
  assert.doesNotMatch(contents(f.element("messages")), /beyond a gap/);
  assert.equal(f.inspect().states.get(conversationId).messages.size, 1);
});

test("an unavailable notification leaves the signed-in client in their conversation", async () => {
  const f = harness({ notification: id(914), intercept: (path) => path.endsWith("/open") ? response(404, { error: "not_found" }) : undefined });
  await flush(); assert.equal(f.inspect().ready, true); assert.equal(f.inspect().pendingNotification, null);
  assert.match(f.element("chat-status").textContent, /notification n’est plus disponible/); assert.equal(f.redirects.length, 0);
});

test("a PWA that reuses the existing window can deliver the next notification through a fragment change", async () => {
  const reference = id(915), f = harness({ intercept: (path) => path.endsWith("/open")
    ? response(200, { conversationId: id(101), messageId: id(501), sequence: "1" }) : undefined });
  await flush(); f.context.location.hash = `#notification=${reference}`; await f.event("hashchange");
  assert.equal(f.inspect().pendingNotification, null); assert.equal(f.context.location.hash, "");
  assert.equal(f.document.activeElement.dataset.sequence, "1"); assert.equal(f.redirects.length, 0);
});
function assertOwner(f, value, csrf = "A".repeat(43)) {
  assert.equal(f.inspect().sessionOwner.id, id(value)); assert.equal(f.inspect().sessionOwner.csrf, csrf);
  assert.equal(f.inspect().ready, true); assert.equal(f.element("workspace").hidden, false);
}

test("initially hidden chat does not bootstrap; late hidden bootstrap cannot restore a private workspace", async () => {
  const first = harness({ visible: false }); await flush(); assert.equal(first.calls.length, 0); assert.equal(first.element("workspace").hidden, true);
  await first.show(); assertOwner(first, 1);
  const gate = pause(); let intercepted = false;
  const f = harness({ intercept: (path) => path.endsWith("/messages?limit=50") && !intercepted ? (intercepted = true, gate.promise) : undefined });
  await flush(); await f.hide(); gate.resolve(response(200, { conversation: f.conversation(), messages: [{ id: id(99), sequence: "1", sender: "peer", body: "Late private", createdAt: now, deletedAt: null }], eventCursor: "1", hasMoreBefore: false })); await flush();
  assert.equal(f.element("workspace").hidden, true); assert.doesNotMatch(contents(f.element("messages")), /Late private/);
  await f.show(); assertOwner(f, 1); assert.equal(f.calls.filter((call) => call.path.endsWith("/messages?limit=50")).length, 2);
});

test("returning as another client purges the old messages, draft, pending IDs and bootstraps the new conversation", async () => {
  const send = pause(), f = harness({ intercept: (path, options) => options.method === "POST" && path.endsWith("/messages") ? send.promise : undefined });
  await flush(); assertOwner(f, 1); await f.send("Uncertain private A"); const oldKey = JSON.parse(posts(f)[0].options.body).clientMessageId;
  assert.equal(f.inspect().states.get(f.inspect().selected).pending.clientMessageId, oldKey);
  await f.hide(); f.state.currentSession = session(2, "B".repeat(43)); await f.show(); assertOwner(f, 2, "B".repeat(43));
  assert.equal(f.inspect().states.size, 1); assert.equal(f.inspect().states.get(f.inspect().selected).pending, null);
  assert.equal(f.element("message-body").value, ""); assert.doesNotMatch(contents(f.element("messages")), /Uncertain private A|Private 00000000000000000000000000000001/);
  send.resolve(response(201, { message: { id: id(998), sequence: "2", sender: "me", body: "Late A", createdAt: now, deletedAt: null, clientMessageId: oldKey } })); await flush();
  assertOwner(f, 2, "B".repeat(43)); assert.doesNotMatch(contents(f.element("messages")), /Late A/); assert.equal(posts(f).length, 1);
});

test("a new login for the same account also abandons the old pending send, while the unchanged session preserves its exact retry key", async () => {
  for (const changed of [false, true]) {
    const send = pause(), f = harness({ intercept: (path, options) => options.method === "POST" && path.endsWith("/messages") ? send.promise : undefined });
    await flush(); await f.send("Same account draft"); const key = JSON.parse(posts(f)[0].options.body).clientMessageId;
    await f.hide(); if (changed) f.state.currentSession = session(1, "C".repeat(43)); await f.show();
    assertOwner(f, 1, changed ? "C".repeat(43) : "A".repeat(43));
    const pending = f.inspect().states.get(f.inspect().selected).pending;
    assert.equal(pending?.clientMessageId ?? null, changed ? null : key); assert.equal(f.element("message-body").value, changed ? "" : "Same account draft");
    assert.equal(posts(f).length, 1); send.reject(new Error("old request interrupted")); await flush();
    assert.equal(f.inspect().sendBusy, false);
  }
});

test("quick replies append to the administrator draft, remain editable, and require the ordinary send action", async () => {
  const f = harness({ currentSession: session(1, "A".repeat(43), "admin") }); await flush();
  for (const handler of f.element("conversations").children[0].events.get("click")) handler({}); await flush();
  f.element("message-body").value = "Private draft";
  await f.click("open-quick-replies"); assert.equal(f.element("quick-replies-dialog").open, true);
  const button = f.element("quick-replies-list").children.find(node => node.dataset.quickReply === "good-night");
  for (const handler of button.events.get("click")) handler({}); await flush();
  assert.equal(f.element("message-body").value, "Private draft\nBonne nuit, bisous 😘");
  assert.equal(f.element("quick-replies-dialog").open, false); assert.equal(f.state.posts, 0);
  assert.equal(f.inspect().states.get(f.inspect().selected).draft, f.element("message-body").value);
  await f.send(f.element("message-body").value + " Edited"); assert.equal(f.state.posts, 1);
  const sent = JSON.parse(f.calls.find(call => call.options.method === "POST" && /\/messages$/.test(call.path)).options.body);
  assert.equal(sent.body, "Private draft\nBonne nuit, bisous 😘 Edited");
});
test("quick replies reject clients, full drafts, suspended sending and stale choices after hiding or account replacement", async () => {
  const client = harness(); await flush(); await client.click("open-quick-replies");
  assert.equal(client.element("open-quick-replies").hidden, true); assert.equal(client.element("quick-replies-dialog").open, false);
  const f = harness({ currentSession: session(1, "A".repeat(43), "admin") }); await flush();
  for (const handler of f.element("conversations").children[0].events.get("click")) handler({}); await flush();
  f.element("message-body").value = "x".repeat(4096); await f.click("open-quick-replies");
  let button = f.element("quick-replies-list").children[0];
  for (const handler of button.events.get("click")) handler({}); await flush();
  assert.equal(f.element("message-body").value.length, 4096); assert.equal(f.element("quick-replies-dialog").open, true);
  assert.match(f.element("quick-replies-status").textContent, /ne peut pas être ajoutée/);
  await f.hide(); assert.equal(f.element("quick-replies-dialog").open, false);
  for (const handler of button.events.get("click")) handler({}); await flush(); assert.equal(f.state.posts, 0);
  await f.show(); await f.click("open-quick-replies"); button = f.element("quick-replies-list").children[0];
  f.inspect().states.get(f.inspect().selected).conversation.canSend = false;
  for (const handler of button.events.get("click")) handler({}); await flush(); assert.equal(f.element("quick-replies-dialog").open, false);
  f.conversation().canSend = true; await f.hide(); f.state.currentSession = session(2, "B".repeat(43), "admin"); await f.show();
  for (const handler of button.events.get("click")) handler({}); await flush();
  assertOwner(f, 2, "B".repeat(43)); assert.equal(f.element("message-body").value, ""); assert.equal(f.element("quick-replies-list").children.length, 0); assert.equal(f.state.posts, 0);
});
for (const role of ["client", "admin"]) test(`${role}: successive emojis replace the selection then advance the draft caret without sending`, async () => {
  const f = harness({ currentSession: session(1, "A".repeat(43), role) }); await flush();
  if (role === "admin") {
    for (const handler of f.element("conversations").children[0].events.get("click")) handler({}); await flush();
  }
  assert.equal(f.element("open-emojis").disabled, false);
  assert.equal(f.element("pick-image").hidden, true, "emoji availability is independent from photos");
  f.element("message-body").value = "Bonjour toi !"; f.element("message-body").setSelectionRange(8, 11);
  const before = f.calls.length; await f.click("open-emojis");
  assert.equal(f.element("emoji-dialog").open, true); assert.equal(f.document.activeElement, f.element("close-emojis"));
  assert.ok(f.element("emoji-list").children.length >= 150);
  const kiss = f.element("emoji-list").children.find(button => button.dataset.emojiId === "kiss-face");
  assert.ok(kiss.getAttribute("aria-label"));
  for (const handler of kiss.events.get("click")) handler({}); await flush();
  assert.equal(f.element("message-body").value, "Bonjour 😘 !");
  assert.equal(f.element("message-body").selectionStart, 10); assert.equal(f.element("message-body").selectionEnd, 10);
  assert.equal(f.document.activeElement, kiss); assert.equal(f.element("emoji-dialog").open, true);
  const heart = f.element("emoji-list").children.find(button => button.dataset.emojiId === "red-heart");
  for (const handler of heart.events.get("click")) handler({}); await flush();
  assert.equal(f.element("message-body").value, "Bonjour 😘❤️ !");
  assert.equal(f.element("message-body").selectionStart, 12); assert.equal(f.element("message-body").selectionEnd, 12);
  assert.equal(f.inspect().states.get(f.inspect().selected).draft, "Bonjour 😘❤️ !");
  assert.equal(f.document.activeElement, heart); assert.equal(f.element("emoji-dialog").open, true);
  await f.click("close-emojis");
  assert.equal(f.document.activeElement, f.element("open-emojis")); assert.equal(f.element("emoji-dialog").open, false);
  assert.equal(f.element("emoji-list").children.length, 0); assert.equal(f.element("send").disabled, false);
  assert.equal(f.calls.length, before); assert.equal(f.state.posts, 0);
});

for (const role of ["client", "admin"]) test(`${role}: secondary panels close on Escape, outside interaction, hiding and owner replacement without sending`, async () => {
  const f = harness({ currentSession: session(1, "A".repeat(43), role),
    intercept: path => path === `/api/media/${role}/capabilities` ? response(200, { enabled: true }) : undefined });
  await flush();
  if (role === "admin") { for (const handler of f.element("conversations").children[0].events.get("click")) handler({}); await flush(); }
  f.element("message-body").value = "A private draft stays unchanged";
  for (const handler of f.element("message-body").events.get("input")) handler({});
  await f.click("open-conversation-menu");
  assert.equal(f.element("chat-menu").hidden, false); assert.equal(f.element("open-conversation-menu").getAttribute("aria-expanded"), "true");
  assert.equal(f.document.activeElement.id, "close-chat-menu");
  let prevented = false; await f.event("keydown", { key: "Escape", preventDefault() { prevented = true; } });
  assert.equal(prevented, true); assert.equal(f.element("chat-menu").hidden, true);
  assert.equal(f.element("open-conversation-menu").getAttribute("aria-expanded"), "false");
  assert.equal(f.document.activeElement.id, "open-conversation-menu");

  await f.click("open-conversation-menu"); await f.click("open-composer-tools");
  assert.equal(f.element("chat-menu").hidden, true); assert.equal(f.element("composer-tools").hidden, false);
  assert.equal(f.element("open-composer-tools").getAttribute("aria-expanded"), "true");
  assert.equal(f.document.activeElement.id, "close-composer-tools");
  await f.event("pointerdown", { target: f.element("message-body") });
  assert.equal(f.element("composer-tools").hidden, true); assert.equal(f.element("open-composer-tools").getAttribute("aria-expanded"), "false");
  assert.equal(f.element("message-body").value, "A private draft stays unchanged");

  await f.click("open-composer-tools"); await f.hide();
  assert.equal(f.element("chat-menu").hidden, true); assert.equal(f.element("composer-tools").hidden, true);
  await f.show(); assert.equal(f.element("message-body").value, "A private draft stays unchanged");
  if (role === "admin") {
    await f.click("open-composer-tools"); await f.click("back-to-inbox");
    assert.equal(f.element("chat-menu").hidden, true); assert.equal(f.element("composer-tools").hidden, true);
    for (const handler of f.element("conversations").children[0].events.get("click")) handler({}); await flush();
    assert.equal(f.element("message-body").value, "A private draft stays unchanged");
  }
  await f.click("open-conversation-menu"); await f.hide(); f.state.currentSession = session(2, "B".repeat(43), role); await f.show();
  assert.equal(f.element("chat-menu").hidden, true); assert.equal(f.element("composer-tools").hidden, true);
  assert.equal(f.element("message-body").value, ""); assert.equal(f.state.posts, 0);
  assert.equal(f.calls.filter(call => call.options.method === "POST" && /\/export$/.test(call.path)).length, 0);
});

test("emoji selection preserves full drafts and photo captions without truncation or a request", async () => {
  for (const image of [false, true]) {
    const f = harness({ intercept: path => path === "/api/media/client/capabilities" ? response(200, { enabled: true }) : undefined }); await flush();
    if (image) {
      f.element("image-file").files = [new Blob(["Synthetic image"], { type: "image/jpeg" })];
      for (const handler of f.element("image-file").events.get("change")) handler({}); await flush();
      assert.ok(f.inspect().states.get(f.inspect().selected).imageDraft);
    }
    const draft = "x".repeat(image ? 999 : 4095); f.element("message-body").value = draft;
    f.element("message-body").setSelectionRange(draft.length, draft.length);
    const before = f.calls.length; await f.click("open-emojis");
    const kiss = f.element("emoji-list").children.find(button => button.dataset.emojiId === "kiss-face");
    for (const handler of kiss.events.get("click")) handler({}); await flush();
    assert.equal(f.element("message-body").value, draft); assert.equal(f.element("emoji-dialog").open, true);
    assert.match(f.element("emoji-status").textContent, /Raccourcis le brouillon/);
    assert.equal(f.calls.length, before); assert.equal(f.state.posts, 0);
  }
});

test("emoji panels close and clear choices on hide or account change, and old choices cannot alter a new dialog", async () => {
  const f = harness(); await flush(); await f.click("open-emojis");
  f.element("emoji-skin-tone").value = "dark";
  for (const handler of f.element("emoji-skin-tone").events.get("change")) handler({}); await flush();
  assert.equal(f.element("emoji-list").children.find(button => button.dataset.emojiId === "thumbs-up").textContent, "👍🏿");
  const old = f.element("emoji-list").children.find(button => button.dataset.emojiId === "kiss-face");
  await f.hide();
  assert.equal(f.element("emoji-dialog").open, false); assert.equal(f.element("emoji-list").children.length, 0);
  assert.equal(f.element("emoji-search"), undefined);
  for (const handler of old.events.get("click")) handler({}); await flush(); assert.equal(f.element("message-body").value, "");
  await f.show(); await f.click("open-emojis");
  assert.equal(f.element("emoji-skin-tone").value, "dark", "same-owner visibility resume retains the preference");
  assert.equal(f.element("emoji-list").children.find(button => button.dataset.emojiId === "thumbs-up").textContent, "👍🏿");
  await f.hide();
  f.state.currentSession = session(2, "B".repeat(43)); await f.show(); await f.click("open-emojis");
  assert.equal(f.element("emoji-dialog").open, true);
  assert.equal(f.element("emoji-skin-tone").value, "default", "a different account starts with the neutral preference");
  assert.equal(f.element("emoji-list").children.find(button => button.dataset.emojiId === "thumbs-up").textContent, "👍");
  for (const handler of old.events.get("click")) handler({}); await flush();
  assert.equal(f.element("emoji-dialog").open, true); assert.equal(f.element("message-body").value, "");
  await f.click("close-emojis"); assert.equal(f.document.activeElement, f.element("open-emojis"));
  assert.equal(f.element("emoji-categories").children.length, 0); assert.equal(f.state.posts, 0);
});

test("a new administrator session clears all loaded inbox and conversation caches before adopting the new owner", async () => {
  const f = harness({ currentSession: session(1, "A".repeat(43), "admin") }); await flush(); assertOwner(f, 1);
  const firstButton = f.element("conversations").children[0]; for (const handler of firstButton.events.get("click")) handler({}); await flush();
  assert.match(contents(f.element("messages")), /Private 00000000000000000000000000000001/);
  await f.hide(); f.state.currentSession = session(2, "B".repeat(43), "admin"); await f.show(); assertOwner(f, 2, "B".repeat(43));
  assert.equal(f.inspect().states.size, 0); assert.equal(f.inspect().inbox.size, 1); assert.equal(f.inspect().inbox.values().next().value.clientId, id(2));
  assert.doesNotMatch(contents(f.element("messages")), /Private 00000000000000000000000000000001/);
});

test("cookie replacement while visible is detected before a private GET can adopt another account's data", async () => {
  const gate = pause(); let interceptEvents = false;
  const f = harness({ intercept: (path) => interceptEvents && path.includes("/events?") ? gate.promise : undefined }); await flush();
  interceptEvents = true; await f.advance(3000); f.state.currentSession = session(2, "B".repeat(43));
  gate.resolve(response(200, { conversation: f.conversation(), events: [], nextCursor: "1", hasMore: false })); await flush();
  assertOwner(f, 2, "B".repeat(43)); assert.equal(f.inspect().states.size, 1); assert.equal(f.inspect().selected, f.conversation().id);
  assert.equal(posts(f).length, 0);
});

test("a private response arriving after a proof was dispatched requires a newer proof", async () => {
  const proof = pause(), events = pause(); let hold = false, proofHeld = false;
  const f = harness({ intercept: (path) => {
    if (path === "/api/media/client/capabilities") return response(200, { enabled: true });
    if (hold && path.includes("/gallery?")) return response(200, { items: [], hasMore: false, nextBefore: null });
    if (hold && path.includes("/events?")) return events.promise;
    if (hold && path.endsWith("/session") && !proofHeld) { proofHeld = true; return proof.promise; }
    return undefined;
  } }); await flush(); hold = true;
  // A gallery response starts its own proof before the event response exists.
  // This uses the real protected GET and the actual gallery button handler.
  await f.click("open-gallery");
  assert.equal(proofHeld, true); await f.advance(3000);
  f.state.currentSession = session(2, "B".repeat(43)); events.resolve(response(200, { conversation: f.conversation(), events: [], nextCursor: "1", hasMore: false })); await flush();
  assertOwner(f, 2, "B".repeat(43));
  proof.resolve(response(200, session())); await flush();
  assertOwner(f, 2, "B".repeat(43)); assert.equal(f.inspect().selected, f.conversation().id);
});

test("a failed session proof after a completed POST preserves the uncertain key even when the proof returns a rejection status", async () => {
  let failProof = false;
  const f = harness({ intercept: (path, options, state) => {
    if (path.endsWith("/messages") && options.method === "POST") { failProof = true; return response(201, { message: { id: id(900), sequence: "2", sender: "me", body: "Uncertain", createdAt: now, deletedAt: null, clientMessageId: JSON.parse(options.body).clientMessageId } }); }
    if (failProof && path.endsWith("/session")) return response(400, { error: "temporary_proof_error" });
    return undefined;
  } }); await flush(); await f.send("Uncertain");
  const pending = f.inspect().states.get(f.inspect().selected).pending; assert.ok(pending); assert.equal(pending.status, "retry");
  assert.equal(pending.clientMessageId, JSON.parse(posts(f)[0].options.body).clientMessageId); assert.equal(f.element("message-body").value, "Uncertain");
  assert.equal(posts(f).length, 1); assert.equal(f.inspect().sendBusy, false);
});

test("an old send finally cannot unlock a newer send belonging to the newly logged-in account", async () => {
  const first = pause(), second = pause(); let count = 0;
  const f = harness({ intercept: (path, options) => options.method === "POST" && path.endsWith("/messages") ? (++count === 1 ? first.promise : second.promise) : undefined });
  await flush(); await f.send("Old A"); const firstKey = JSON.parse(posts(f)[0].options.body).clientMessageId;
  await f.hide(); f.state.currentSession = session(2, "B".repeat(43)); await f.show(); await f.send("New B");
  assert.equal(f.inspect().sendBusy, true); first.resolve(response(201, { message: { id: id(999), sequence: "2", sender: "me", body: "Old A", createdAt: now, deletedAt: null, clientMessageId: firstKey } })); await flush();
  assert.equal(f.inspect().sendBusy, true); assert.equal(f.element("message-body").value, "New B"); assert.equal(f.element("send").disabled, true);
  second.reject(new Error("uncertain current send")); await flush(); assert.equal(f.inspect().sendBusy, false); assert.equal(posts(f).length, 2);
});

test("logout during an unfinished bootstrap permanently invalidates its late response without automatic re-entry", async () => {
  const gate = pause(); let held = false;
  const f = harness({ intercept: (path) => path.endsWith("/messages?limit=50") && !held ? (held = true, gate.promise) : undefined });
  await flush(); await f.click("logout"); assert.ok(f.redirects.includes("/access"));
  gate.resolve(response(200, { conversation: f.conversation(id(1)), messages: [{ id: id(987), sequence: "1", sender: "peer", body: "Late logout data", createdAt: now, deletedAt: null }], eventCursor: "1", hasMoreBefore: false })); await flush();
  assert.equal(f.element("workspace").hidden, true); assert.equal(f.inspect().ready, false); assert.equal(f.inspect().states.size, 0);
  assert.doesNotMatch(contents(f.element("messages")), /Late logout data/); assert.equal(f.calls.filter((call) => call.path.endsWith("/logout")).length, 1);
});


test("a visible cookie replacement is confirmed before any user POST, for a different account and a fresh login of the same account", async () => {
  for (const value of [1, 2]) {
    const f = harness(); await flush(); f.state.currentSession = session(value, "D".repeat(43));
    await f.send("Old session draft must not be submitted");
    assertOwner(f, value, "D".repeat(43)); assert.equal(posts(f).length, 0);
    assert.equal(f.element("message-body").value, ""); assert.equal(f.inspect().states.get(f.inspect().selected).pending, null);
  }
});

test("a blocked old poll cannot block polling after same-session visibility restore or disturb its current cycle", async () => {
  const old = pause(), current = pause(); let eventCalls = 0;
  const f = harness({ intercept: (path) => {
    if (!path.includes("/events?")) return undefined;
    eventCalls += 1; return eventCalls === 1 ? old.promise : eventCalls === 2 ? current.promise : undefined;
  } });
  await flush(); await f.advance(3000); assert.equal(eventCalls, 1); assert.equal(f.inspect().cycleRunning, true);
  await f.hide(); await f.show(); await f.advance(0); assert.equal(eventCalls, 2); assert.equal(f.inspect().cycleRunning, true);
  old.resolve(response(200, { conversation: f.conversation(), events: [], nextCursor: "1", hasMore: false })); await flush();
  assertOwner(f, 1); assert.equal(f.inspect().cycleRunning, true);
  current.resolve(response(200, { conversation: f.conversation(), events: [], nextCursor: "1", hasMore: false })); await flush();
  assert.equal(f.inspect().cycleRunning, false); assert.equal(eventCalls, 2);
});

test("late photo blobs cannot create an object URL after hide or a newly detected cookie owner", async () => {
  for (const mode of ["hidden", "owner"]) {
    const blob = pause(); let f;
    f = harness({ intercept: (path) => {
      if (path === "/api/media/client/capabilities") return response(200, { enabled: true });
      if (path.endsWith("/messages?limit=50") && f.state.currentSession.user.id === id(1)) {
        const conv = f.conversation(), mediaId = id(700), messageId = id(701);
        return response(200, { conversation: conv, messages: [{ id: messageId, sequence: "1", sender: "peer", body: "", createdAt: now, deletedAt: null,
          media: { id: mediaId, width: 1000, height: 800, thumbnailWidth: 400, thumbnailHeight: 320,
            fullUrl: `/api/media/client/conversations/${conv.id}/messages/${messageId}/full`, thumbnailUrl: `/api/media/client/conversations/${conv.id}/messages/${messageId}/thumb` } }], eventCursor: "1", hasMoreBefore: false });
      }
      if (path.endsWith("/thumb")) return { ok: true, status: 200, headers: { get: () => "image/jpeg" }, blob: () => blob.promise };
      return undefined;
    } });
    await flush(); assertOwner(f, 1); assert.equal(f.calls.filter((call) => call.path.endsWith("/thumb")).length, 1);
    if (mode === "hidden") await f.hide(); else f.state.currentSession = session(2, "B".repeat(43));
    blob.resolve(new Blob(["synthetic photo bytes"], { type: "image/jpeg" })); await flush();
    assert.equal(f.createdUrls.length, 0); assert.equal(f.element("messages").querySelectorAll("img").length, 0);
    if (mode === "hidden") assert.equal(f.element("workspace").hidden, true); else assertOwner(f, 2, "B".repeat(43));
  }
});

test("all previously authorized private photo URLs are revoked when the session owner is replaced", async () => {
  let f;
  f = harness({ intercept: (path) => {
    if (path === "/api/media/client/capabilities") return response(200, { enabled: true });
    if (path.endsWith("/messages?limit=50") && f.state.currentSession.user.id === id(1)) {
      const conv = f.conversation(), messageId = id(702);
      return response(200, { conversation: conv, messages: [{ id: messageId, sequence: "1", sender: "peer", body: "", createdAt: now, deletedAt: null,
        media: { id: id(703), width: 1000, height: 800, thumbnailWidth: 400, thumbnailHeight: 320,
          fullUrl: `/api/media/client/conversations/${conv.id}/messages/${messageId}/full`, thumbnailUrl: `/api/media/client/conversations/${conv.id}/messages/${messageId}/thumb` } }], eventCursor: "1", hasMoreBefore: false });
    }
    if (path.endsWith("/thumb")) return { ok: true, status: 200, headers: { get: () => "image/jpeg" }, blob: async () => new Blob(["synthetic photo"], { type: "image/jpeg" }) };
    return undefined;
  } }); await flush(); assert.equal(f.createdUrls.length, 1); assert.equal(f.revoked.length, 0);
  f.state.currentSession = session(2, "B".repeat(43)); await f.send("Do not send from the old owner");
  assertOwner(f, 2, "B".repeat(43)); assert.deepEqual(f.revoked, f.createdUrls); assert.equal(posts(f).length, 0);
});


test("a resumed workspace stays masked until the current session proof resolves, even for the unchanged owner", async () => {
  const proof = pause(); let hold = false;
  const f = harness({ intercept: (path) => hold && path.endsWith("/session") ? proof.promise : undefined });
  await flush(); assertOwner(f, 1); await f.hide(); assert.equal(f.element("workspace").hidden, true);
  hold = true; await f.show(); assert.equal(f.element("workspace").hidden, true); assert.equal(f.inspect().states.size, 1);
  assert.equal(f.element("connection-shell").classList.contains("is-loading"), true);
  assert.ok(f.element("session-status").textContent.includes("Retrouvons"), "a neutral connection state replaces the masked workspace");
  hold = false; proof.resolve(response(200, session())); await flush(); assertOwner(f, 1);
  assert.equal(f.element("connection-shell").classList.contains("is-loading"), false);
});

test("initial private bootstrap shows a neutral connection shell while its first session proof is pending", async () => {
  for (const role of ["admin", "client"]) {
    const proof = pause(); let hold = true;
    const actor = session(1, "A".repeat(43), role);
    const f = harness({ currentSession: actor, intercept: path => hold && path.endsWith("/session") ? proof.promise : undefined });
    await flush();
    assert.equal(f.element("workspace").hidden, true);
    assert.equal(f.element("messages").children.length, 0);
    assert.equal(f.element("connection-shell").classList.contains("is-loading"), true);
    assert.equal(f.element("connection-shell").getAttribute("aria-busy"), "true");
    assert.ok(f.element("session-status").textContent.includes("Vérification"), "clearPrivate never erases the initial loading state");
    hold = false; proof.resolve(response(200, actor)); await flush(); assertOwner(f, 1);
    assert.equal(f.element("session-status").textContent, "");
    assert.equal(f.element("connection-shell").getAttribute("aria-busy"), "false");
    await f.hide();
  }
});

test("late unauthorized photo headers cannot sign out the new owner or a hidden same-session page", async () => {
  for (const status of [401, 403]) for (const mode of ["owner", "hidden"]) {
    const headers = pause(); let f;
    f = harness({ intercept: (path) => {
      if (path === "/api/media/client/capabilities") return response(200, { enabled: true });
      if (path.endsWith("/messages?limit=50") && f.state.currentSession.user.id === id(1)) {
        const conv = f.conversation(), messageId = id(704);
        return response(200, { conversation: conv, messages: [{ id: messageId, sequence: "1", sender: "peer", body: "", createdAt: now, deletedAt: null,
          media: { id: id(705), width: 1000, height: 800, thumbnailWidth: 400, thumbnailHeight: 320,
            fullUrl: `/api/media/client/conversations/${conv.id}/messages/${messageId}/full`, thumbnailUrl: `/api/media/client/conversations/${conv.id}/messages/${messageId}/thumb` } }], eventCursor: "1", hasMoreBefore: false });
      }
      if (path.endsWith("/thumb")) return headers.promise;
      return undefined;
    } }); await flush(); assert.equal(f.calls.filter((call) => call.path.endsWith("/thumb")).length, 1);
    await f.hide();
    if (mode === "owner") { f.state.currentSession = session(2, "B".repeat(43)); await f.show(); assertOwner(f, 2, "B".repeat(43)); }
    headers.resolve({ ok: false, status }); await flush();
    assert.equal(f.redirects.length, 0); assert.equal(f.createdUrls.length, 0);
    if (mode === "owner") assertOwner(f, 2, "B".repeat(43)); else assert.equal(f.element("workspace").hidden, true);
  }
});

test("empty event polls preserve a message and its focused delete control", async () => {
  const f = harness({ currentSession: session(1, "A".repeat(43), "admin") }); await flush();
  for (const handler of f.element("conversations").children[0].events.get("click")) handler({}); await flush(); await f.send("Keep my keyboard position");
  const messages = f.element("messages"), article = messages.children.at(-1), remove = article.querySelector(".delete-message");
  await revealMessageDetails(article); remove.focus(); assert.equal(f.document.activeElement, remove);
  await f.advance(3000);
  assert.ok(f.calls.some((call) => call.path.includes("/events?")), "a real polling cycle completed");
  assert.equal(f.document.activeElement, remove);
  assert.equal(messages.children.at(-1), article);
  assert.equal(article.querySelector(".delete-message"), remove);
  assert.equal(remove.isConnected, true); assert.equal(f.document.activeElement, remove);
  assert.match(contents(article), /Keep my keyboard position/);
  assert.equal(article.classList.contains("is-selected"), true); assert.equal(article.querySelector(".message-meta").hidden, false);
});

for (const role of ["client", "admin"]) test(`${role}: one message at a time exposes details and selection is cleared across content, visibility and account changes`, async () => {
  const f = harness({ currentSession: session(1, "A".repeat(43), role) }); await flush();
  if (role === "admin") { for (const handler of f.element("conversations").children[0].events.get("click")) handler({}); await flush(); }
  await f.send("A synthetic own message");
  const rows = () => f.element("messages").children;
  const selected = () => rows().filter(row => row.classList.contains("is-selected"));
  const toggle = async row => { const button = row.querySelector(".message-details-toggle"); for (const handler of button.events.get("click")) handler({ target: button }); await flush(); };
  assert.ok(rows().every(row => row.querySelector(".message-meta").hidden));
  const peer = rows()[0], own = rows().at(-1), oldToggle = own.querySelector(".message-details-toggle");
  await toggle(peer); assert.equal(selected().length, 1); assert.equal(peer.querySelector(".message-meta").hidden, false);
  assert.equal(peer.querySelector(".delete-message"), null, "a peer message never gains an own-message delete action");
  await toggle(own); assert.equal(selected().length, 1); assert.equal(peer.querySelector(".message-meta").hidden, true);
  assert.equal(own.querySelector(".message-meta").hidden, false); assert.equal(Boolean(own.querySelector(".delete-message")), role === "admin");
  assert.equal(oldToggle.getAttribute("aria-expanded"), "true");
  assert.equal(oldToggle.getAttribute("aria-controls"), own.querySelector(".message-meta").id);
  await toggle(own); assert.equal(selected().length, 0); assert.equal(oldToggle.getAttribute("aria-expanded"), "false");
  await toggle(own); await f.event("keydown", { key: "Escape", preventDefault() {} });
  assert.equal(selected().length, 0); assert.equal(f.document.activeElement, oldToggle);
  await toggle(own); await f.event("click", { target: f.element("message-body") });
  assert.equal(selected().length, 0); assert.equal(own.querySelector(".message-meta").hidden, true);

  await toggle(own);
  const current = f.inspect().states.get(f.inspect().selected);
  current.messages.get(own.dataset.sequence).body = "Changed synthetic content";
  vm.runInContext("renderMessages(currentState())", f.context); await flush();
  assert.equal(selected().length, 0, "replaced content cannot retain an old selection");
  for (const handler of oldToggle.events.get("click")) handler({ target: oldToggle }); await flush();
  assert.equal(selected().length, 0, "an obsolete details control cannot select its replacement");

  if (role === "admin") {
    await toggle(rows().at(-1)); await f.click("back-to-inbox");
    assert.equal(selected().length, 0);
    for (const handler of f.element("conversations").children[0].events.get("click")) handler({}); await flush();
    assert.ok(rows().every(row => row.querySelector(".message-meta").hidden));
  }
  await toggle(rows().at(-1)); await f.hide(); assert.equal(selected().length, 0);
  await f.show(); assert.ok(rows().every(row => row.querySelector(".message-meta").hidden));
  await toggle(rows().at(-1)); await f.hide(); f.state.currentSession = session(2, "B".repeat(43), role); await f.show();
  assert.equal(selected().length, 0); assert.ok(rows().every(row => row.querySelector(".message-meta").hidden));
  assert.equal(posts(f).length, 1); assert.equal(f.calls.filter(call => call.path.endsWith("/delete")).length, 0);
});

function photoFixture(f, { sender = "me", messageId = id(800), sequence = "1" } = {}) {
  const conv = f.conversation(), role = f.state.currentSession.user.role;
  return { id: messageId, sequence, sender, body: "A private photo", createdAt: now, deletedAt: null, clientMessageId: null,
    media: { id: id(801), width: 1000, height: 800, thumbnailWidth: 400, thumbnailHeight: 320,
      fullUrl: `/api/media/${role}/conversations/${conv.id}/messages/${messageId}/full`, thumbnailUrl: `/api/media/${role}/conversations/${conv.id}/messages/${messageId}/thumb` } };
}
const photoResponse = () => ({ ok: true, status: 200, headers: { get: () => "image/jpeg" }, blob: async () => new Blob(["synthetic private photo"], { type: "image/jpeg" }) });

for (const role of ["client", "admin"]) test(`${role}: a receipt-only poll preserves the photo and focus while exposing reads only to Jessie`, async () => {
  let f;
  f = harness({ currentSession: session(1, "A".repeat(43), role), intercept: (path) => {
    if (path === `/api/media/${role}/capabilities`) return response(200, { enabled: true });
    if (path.endsWith("/messages?limit=50")) return response(200, { conversation: f.conversation(), messages: [photoFixture(f)], eventCursor: "1", hasMoreBefore: false });
    if (path.endsWith("/thumb")) return photoResponse();
    return undefined;
  } }); await flush();
  if (role === "admin") {
    for (const handler of f.element("conversations").children[0].events.get("click")) handler({});
    await flush();
  }
  const article = f.element("messages").children[0], photo = article.querySelector(".photo-open"), image = photo.querySelector("img"), remove = article.querySelector(".delete-message");
  assert.ok(image); await revealMessageDetails(article); assert.match(contents(article), /Envoyé/); photo.focus();
  f.conversation().peerReadSequence = "1";
  await f.advance(3000);
  assert.equal(f.element("messages").children[0], article);
  assert.equal(article.querySelector(".photo-open"), photo); assert.equal(photo.querySelector("img"), image);
  assert.equal(article.querySelector(".delete-message"), remove); assert.equal(f.document.activeElement, photo);
  const receipt = article.querySelector(".message-meta").children[1];
  assert.equal(receipt.textContent, role === "admin" ? "Lu" : "Envoyé");
  assert.equal(article.classList.contains("is-selected"), true); assert.equal(article.querySelector(".message-meta").hidden, false);
  assert.equal(f.calls.filter((call) => call.path.endsWith("/thumb")).length, 1);
  assert.equal(f.createdUrls.length, 1); assert.equal(f.revoked.length, 0);
});

test("new messages and photo deletion update the history without replacing unaffected messages", async () => {
  let f, events = [];
  f = harness({ intercept: (path) => {
    if (path === "/api/media/client/capabilities") return response(200, { enabled: true });
    if (path.endsWith("/messages?limit=50")) return response(200, { conversation: f.conversation(), messages: [photoFixture(f)], eventCursor: "1", hasMoreBefore: false });
    if (path.endsWith("/thumb")) return photoResponse();
    if (path.includes("/events?")) { const result = events; events = []; return response(200, { conversation: f.conversation(), events: result, nextCursor: f.conversation().latestEventSequence, hasMore: false }); }
    return undefined;
  } }); await flush();
  const messages = f.element("messages"), first = messages.children[0], originalPhoto = first.querySelector(".photo-open");
  const incoming = { id: id(802), sequence: "2", sender: "peer", body: "A genuinely new message", createdAt: now + 1000, deletedAt: null, clientMessageId: null };
  Object.assign(f.conversation(), { latestSequence: "2", latestEventSequence: "2" }); events = [{ kind: "message", sequence: "2", message: incoming }];
  await f.advance(3000);
  assert.deepEqual(messages.children.map((item) => item.dataset.sequence), ["1", "2"]);
  assert.equal(messages.children[0], first); assert.equal(first.querySelector(".photo-open"), originalPhoto);
  const second = messages.children[1]; assert.match(contents(second), /A genuinely new message/);
  f.conversation().latestEventSequence = "3";
  events = [{ kind: "delete", sequence: "3", message: { ...photoFixture(f), body: null, media: undefined, deletedAt: now + 2000 } }];
  await f.advance(3000);
  assert.equal(messages.children.length, 1); assert.equal(messages.children[0], second);
  assert.equal(first.isConnected, false); assert.equal(originalPhoto.isConnected, false);
  assert.equal(f.inspect().states.get(f.inspect().selected).messages.get("1").deletedAt, now + 2000);
  assert.deepEqual(f.revoked, f.createdUrls);
});

test("loading older messages prepends in sequence and preserves the existing focused control", async () => {
  let f;
  const newer = { id: id(804), sequence: "2", sender: "me", body: "Already on screen", createdAt: now + 1000, deletedAt: null, clientMessageId: null };
  const older = { id: id(803), sequence: "1", sender: "peer", body: "Older history", createdAt: now, deletedAt: null, clientMessageId: null };
  f = harness({ intercept: (path) => {
    if (path.endsWith("/messages?limit=50")) { Object.assign(f.conversation(), { latestSequence: "2", latestEventSequence: "2" }); return response(200, { conversation: f.conversation(), messages: [newer], eventCursor: "2", hasMoreBefore: true, nextBefore: "2" }); }
    if (path.includes("/messages?before=")) return response(200, { conversation: f.conversation(), messages: [older], hasMoreBefore: false, nextBefore: null });
    return undefined;
  } }); await flush();
  const messages = f.element("messages"), article = messages.children[0], remove = article.querySelector(".message-details-toggle"); await revealMessageDetails(article); remove.focus();
  await f.click("older-messages");
  assert.deepEqual(messages.children.map((item) => item.dataset.sequence), ["1", "2"]);
  assert.match(contents(messages.children[0]), /Older history/); assert.equal(messages.children[1], article);
  assert.equal(article.querySelector(".message-details-toggle"), remove); assert.equal(f.document.activeElement, remove);
});

test("same-session visibility return reloads revoked photos and waits for their new load before read eligibility", async () => {
  let f, hold = false; const replacement = pause();
  f = harness({ intercept: (path) => {
    if (path === "/api/media/client/capabilities") return response(200, { enabled: true });
    if (path.endsWith("/messages?limit=50")) return response(200, { conversation: f.conversation(), messages: [{ ...photoFixture(f, { sender: "peer" }), body: "" }], eventCursor: "1", hasMoreBefore: false });
    if (path.endsWith("/thumb")) return hold ? replacement.promise : photoResponse();
    return undefined;
  } }); await flush();
  const firstPhoto = f.element("messages").querySelector(".photo-open"), firstImage = firstPhoto.querySelector("img");
  for (const handler of firstImage.events.get("load") ?? []) handler({});
  assert.equal(firstPhoto.dataset.loaded, "true");
  await f.hide(); assert.deepEqual(f.revoked, f.createdUrls); assert.equal(firstImage.src, "");
  hold = true; await f.show();
  const photo = f.element("messages").querySelector(".photo-open");
  assert.notEqual(photo.dataset.loaded, "true");
  assert.equal(f.calls.filter((call) => call.path.endsWith("/thumb")).length, 2);
  for (const handler of firstImage.events.get("load") ?? []) handler({});
  await f.advance(150);
  assert.notEqual(photo.dataset.loaded, "true", "a late load from the revoked image cannot mark its replacement ready");
  assert.equal(f.calls.filter((call) => call.options.method === "POST" && call.path.endsWith("/read")).length, 0);
  replacement.resolve(photoResponse()); await flush();
  const image = photo.querySelector("img"); assert.ok(image); assert.notEqual(image, firstImage);
  assert.notEqual(photo.dataset.loaded, "true"); assert.equal(f.createdUrls.length, 2);
  for (const handler of image.events.get("load") ?? []) handler({});
  assert.equal(photo.dataset.loaded, "true");
  await f.advance(150);
  assert.equal(f.calls.filter((call) => call.options.method === "POST" && call.path.endsWith("/read")).length, 1);
});

test("failed photos retry on the next poll without replacing their message or photo control", async () => {
  for (const failure of ["network", "decoding"]) {
    let f, thumbnails = 0;
    f = harness({ intercept: (path) => {
      if (path === "/api/media/client/capabilities") return response(200, { enabled: true });
      if (path.endsWith("/messages?limit=50")) return response(200, { conversation: f.conversation(), messages: [photoFixture(f)], eventCursor: "1", hasMoreBefore: false });
      if (path.endsWith("/thumb")) { thumbnails += 1; return thumbnails === 1 && failure === "network" ? response(503, { error: "unavailable" }) : photoResponse(); }
      return undefined;
    } }); await flush();
    const article = f.element("messages").children[0], photo = article.querySelector(".photo-open"), failedImage = photo.querySelector("img");
    if (failure === "decoding") { assert.ok(failedImage); for (const handler of failedImage.events.get("error") ?? []) handler({}); }
    assert.match(contents(photo), /Photo indisponible/); assert.equal(thumbnails, 1); photo.focus();
    await f.advance(3000);
    assert.equal(f.element("messages").children[0], article); assert.equal(article.querySelector(".photo-open"), photo);
    assert.equal(f.document.activeElement, photo); assert.equal(thumbnails, 2); const replacement = photo.querySelector("img"); assert.ok(replacement);
    assert.doesNotMatch(contents(photo), /Photo indisponible/);
    if (failedImage) {
      for (const handler of failedImage.events.get("load") ?? []) handler({});
      for (const handler of failedImage.events.get("error") ?? []) handler({});
      assert.notEqual(photo.dataset.loaded, "true", "callbacks from the failed image cannot mark its replacement loaded");
      assert.equal(photo.querySelector("img"), replacement, "a late error cannot remove the replacement image");
      assert.deepEqual(f.revoked, [f.createdUrls[0]], "a late error cannot revoke the replacement URL");
      for (const handler of replacement.events.get("load") ?? []) handler({});
      assert.equal(photo.dataset.loaded, "true");
    }
  }
});

test("a photo response arriving after its message deletion cannot restore the private image", async () => {
  let f, events = []; const thumbnail = pause();
  f = harness({ intercept: (path) => {
    if (path === "/api/media/client/capabilities") return response(200, { enabled: true });
    if (path.endsWith("/messages?limit=50")) return response(200, { conversation: f.conversation(), messages: [photoFixture(f)], eventCursor: "1", hasMoreBefore: false });
    if (path.endsWith("/thumb")) return thumbnail.promise;
    if (path.includes("/events?")) { const current = events; events = []; return response(200, { conversation: f.conversation(), events: current, nextCursor: f.conversation().latestEventSequence, hasMore: false }); }
    return undefined;
  } }); await flush(); assert.equal(f.calls.filter((call) => call.path.endsWith("/thumb")).length, 1);
  f.conversation().latestEventSequence = "2";
  events = [{ kind: "delete", sequence: "2", message: { ...photoFixture(f), body: null, media: undefined, deletedAt: now + 2000 } }];
  await f.advance(3000); thumbnail.resolve(photoResponse()); await flush();
  assert.doesNotMatch(contents(f.element("messages")), /Message supprimé/);
  assert.equal(f.element("messages").children.length, 0);
  assert.equal(f.inspect().states.get(f.inspect().selected).messages.get("1").deletedAt, now + 2000);
  assert.equal(f.element("messages").querySelectorAll("img").length, 0); assert.equal(f.createdUrls.length, 0);
});

test("returning offline keeps private work masked, bounds retries, then resumes on online without replaying a send", async () => {
  let unavailable = false;
  const f = harness({ intercept: (path, options) => {
    if (unavailable && path.endsWith("/session")) return response(503, { error: "unavailable" });
    if (options.method === "POST" && path.endsWith("/messages")) throw new Error("synthetic interrupted response");
    return undefined;
  } }); await flush(); await f.send("Keep this uncertain draft");
  const pending = f.inspect().states.get(f.inspect().selected).pending, key = pending.clientMessageId;
  assert.equal(pending.status, "retry"); await f.hide(); unavailable = true; await f.show();
  assert.equal(f.element("workspace").hidden, true); assert.equal(f.redirects.length, 0);
  assert.equal(f.element("retry-connection").hidden, false);
  const beforeRetries = f.calls.filter((call) => call.path.endsWith("/session")).length;
  await f.advance(22000);
  const afterRetries = f.calls.filter((call) => call.path.endsWith("/session")).length;
  assert.equal(afterRetries - beforeRetries, 3);
  await f.advance(30000); assert.equal(f.calls.filter((call) => call.path.endsWith("/session")).length, afterRetries);
  assert.equal(posts(f).length, 1); assert.equal(f.inspect().states.get(f.inspect().selected).pending.clientMessageId, key);
  unavailable = false; await f.event("online"); assertOwner(f, 1);
  assert.equal(f.element("message-body").value, "Keep this uncertain draft");
  assert.equal(f.inspect().states.get(f.inspect().selected).pending.clientMessageId, key);
  assert.equal(posts(f).length, 1, "resuming never retries a mutation automatically");
  assert.equal(f.element("retry-connection").hidden, true);
});

test("a genuine unauthorized resume purges drafts while temporary proof failures do not redirect", async () => {
  for (const failure of ["network", 503, 403, 401]) {
    let fail = false;
    const f = harness({ intercept: (path) => {
      if (!fail || !path.endsWith("/session")) return undefined;
      if (failure === "network") throw new Error("synthetic offline");
      return response(failure, { error: failure === 401 ? "authentication_required" : "request_rejected" });
    } }); await flush();
    f.element("message-body").value = "Private draft"; for (const handler of f.element("message-body").events.get("input")) handler({});
    await f.hide(); fail = true; await f.show();
    if (failure === 401) { assert.equal(f.inspect().states.size, 0); assert.deepEqual(f.redirects, ["/access"]); }
    else { assert.equal(f.inspect().states.size, 1); assert.equal(f.redirects.length, 0); assert.equal(f.element("workspace").hidden, true); }
  }
});

test("initial temporary outage can recover from the visible retry button without reloading", async () => {
  let unavailable = true;
  const f = harness({ intercept: (path) => unavailable && path.endsWith("/session") ? response(503, {}) : undefined }); await flush();
  assert.equal(f.inspect().ready, false); assert.equal(f.element("retry-connection").hidden, false); assert.equal(f.redirects.length, 0);
  unavailable = false; await f.click("retry-connection"); assertOwner(f, 1);
  assert.equal(f.redirects.length, 0); assert.equal(f.element("retry-connection").hidden, true);
});

test("long administrator sessions use bounded server checks and survive a hidden timer wakeup", async () => {
  const persistent = { ...session(1, "A".repeat(43), "admin"), expiresAt: now + 180 * 86400000 };
  const f = harness({ currentSession: persistent }); await flush(); assertOwner(f, 1);
  assert.ok([...f.timers.values()].every((timer) => timer.at - now <= 300000), "no browser timeout receives the 180-day duration");
  const before = f.calls.length; await f.hide(); await f.advance(300000);
  assert.equal(f.redirects.length, 0); assert.equal(f.calls.length, before, "hidden session checks do not poll or renew");
  await f.show(); assertOwner(f, 1); assert.equal(f.redirects.length, 0);
});

test("drafts warn before leaving and remain per conversation without browser persistence", async () => {
  const f = harness(); await flush(); let prevented = false;
  const event = { preventDefault() { prevented = true; } };
  await f.event("beforeunload", event); assert.equal(prevented, false);
  f.element("message-body").value = "Do not lose this draft"; for (const handler of f.element("message-body").events.get("input")) handler({});
  await f.hide(); await f.event("beforeunload", event); assert.equal(prevented, true); assert.equal(event.returnValue, "");
  await f.show(); assert.equal(f.element("message-body").value, "Do not lose this draft");
  assert.equal(f.context.localStorage, undefined); assert.equal(f.context.sessionStorage, undefined);
  await f.click("logout"); prevented = false; await f.event("beforeunload", event); assert.equal(prevented, false);
});

test("message deletion requires explicit confirmation and cancellation returns focus without a request", async () => {
  let f;
  f = harness({ currentSession: session(1, "A".repeat(43), "admin"), intercept: (path) => path.endsWith("/messages?limit=50") ? response(200, {
    conversation: f.conversation(), messages: [{ id: id(880), sequence: "1", sender: "me", body: "Keep until confirmed", createdAt: now, deletedAt: null }], eventCursor: "1", hasMoreBefore: false,
  }) : path.endsWith("/delete") ? response(200, { message: { id: id(880), sequence: "1", sender: "me", body: null, createdAt: now, deletedAt: now } }) : undefined }); await flush();
  for (const handler of f.element("conversations").children[0].events.get("click")) handler({}); await flush();
  const button = f.element("messages").children[0].querySelector(".delete-message"); await revealMessageDetails(button.parentElement.parentElement); button.focus();
  for (const handler of button.events.get("click")) handler({}); await flush();
  assert.equal(f.element("confirm-delete").open, true); assert.equal(f.document.activeElement, f.element("cancel-delete"));
  assert.equal(f.calls.filter((call) => call.path.endsWith("/delete")).length, 0);
  await f.click("cancel-delete"); assert.equal(f.document.activeElement, button); assert.equal(f.element("confirm-delete").open, false);
  for (const handler of button.events.get("click")) handler({}); await flush(); await f.click("accept-delete");
  assert.equal(f.calls.filter((call) => call.path.endsWith("/delete")).length, 1); assert.match(contents(f.element("messages")), /Message supprimé/);
});


test("a local image preparation failure releases the untouched send for correction without a private POST", async () => {
  const f = harness({ prepare: async () => { throw Object.assign(new Error("synthetic oversized dimensions"), { code: "media_dimensions" }); },
    intercept: (path) => path === "/api/media/client/capabilities" ? response(200, { enabled: true }) : undefined }); await flush();
  const file = new Blob(["synthetic photo"], { type: "image/jpeg" });
  f.element("image-file").files = [file]; for (const handler of f.element("image-file").events.get("change")) handler({}); await flush();
  await f.send("Keep the caption");
  const state = f.inspect().states.get(f.inspect().selected);
  assert.equal(state.pending, null); assert.equal(state.imageDraft.file, file); assert.equal(state.draft, "Keep the caption");
  assert.equal(f.element("pick-image").disabled, false); assert.equal(f.element("message-body").disabled, false);
  assert.match(f.element("chat-status").textContent, /définition de cette photo dépasse/);
  assert.equal(f.calls.filter((call) => call.options.method === "POST" && /\/(messages|assets)$/.test(call.path)).length, 0);
});

test("administrator conversation changes preserve each memory-only draft", async () => {
  let f; const secondId = id(999);
  const secondConversation = () => ({ ...f.conversation(), id: secondId, peerName: "Other synthetic peer" });
  f = harness({ currentSession: session(1, "A".repeat(43), "admin"), intercept: (path) => {
    if (path.startsWith("/api/chat/admin/conversations?")) return response(200, { conversations: [f.conversation(), secondConversation()], nextCursor: null, hasMore: false });
    if (path.startsWith(`/api/chat/admin/conversations/${secondId}/messages?`)) return response(200, { conversation: secondConversation(), messages: [], eventCursor: "0", hasMoreBefore: false });
    if (path.startsWith(`/api/chat/admin/conversations/${secondId}/events?`)) return response(200, { conversation: secondConversation(), events: [], nextCursor: "0", hasMore: false });
    return undefined;
  } }); await flush();
  const choose = async (id) => { const button = f.element("conversations").children.find((item) => item.dataset.conversationId === id); for (const handler of button.events.get("click")) handler({}); await flush(); };
  const draft = (text) => { f.element("message-body").value = text; for (const handler of f.element("message-body").events.get("input")) handler({}); };
  const firstId = f.conversation().id; await choose(firstId); draft("First private draft");
  await choose(secondId); assert.equal(f.element("message-body").value, ""); draft("Second private draft");
  await choose(firstId); assert.equal(f.element("message-body").value, "First private draft");
  await choose(secondId); assert.equal(f.element("message-body").value, "Second private draft");
  assert.equal(posts(f).length, 0); assert.equal(f.context.localStorage, undefined);
});

test("a delayed close event from a cancelled dialog cannot cancel its next confirmation", async () => {
  let f;
  f = harness({ currentSession: session(1, "A".repeat(43), "admin"), intercept: (path) => path.endsWith("/messages?limit=50") ? response(200, {
    conversation: f.conversation(), messages: [{ id: id(881), sequence: "1", sender: "me", body: "Keep the current confirmation", createdAt: now, deletedAt: null }], eventCursor: "1", hasMoreBefore: false,
  }) : path.endsWith("/delete") ? response(200, { message: { id: id(881), sequence: "1", sender: "me", body: null, createdAt: now, deletedAt: now } }) : undefined });
  await flush();
  for (const handler of f.element("conversations").children[0].events.get("click")) handler({}); await flush();
  const dialog = f.element("confirm-delete"), queuedCloseEvents = [];
  // Native dialog.close() queues its close event; it need not be delivered
  // before the next keyboard activation reopens the same dialog.
  dialog.close = () => { dialog.open = false; queuedCloseEvents.push(...dialog.events.get("close")); };
  const opener = f.element("messages").children[0].querySelector(".delete-message"); await revealMessageDetails(opener.parentElement.parentElement); opener.focus();
  for (const handler of opener.events.get("click")) handler({}); await flush(); await f.click("cancel-delete");
  assert.equal(dialog.open, false); assert.equal(f.document.activeElement, opener);
  for (const handler of opener.events.get("click")) handler({}); await flush();
  assert.equal(dialog.open, true); assert.equal(f.document.activeElement, f.element("cancel-delete"));
  for (const handler of queuedCloseEvents.splice(0)) handler({}); await flush();
  assert.equal(dialog.open, true, "an old close event must not dismiss a currently open confirmation");
  assert.equal(f.calls.filter((call) => call.path.endsWith("/delete")).length, 0);
  await f.click("accept-delete");
  assert.equal(f.calls.filter((call) => call.path.endsWith("/delete")).length, 1);
  assert.match(contents(f.element("messages")), /Message supprimé/);
});

async function openPersonalReplies(f) {
  await flush();
  if (!f.inspect().selected) { for (const handler of f.element("conversations").children[0].events.get("click")) handler({}); await flush(); }
  await f.click("open-quick-replies");
}
async function submitPersonalReply(f, title, body, language = "fr") {
  f.element("personal-reply-title").value = title; f.element("personal-reply-body").value = body; f.element("personal-reply-language").value = language;
  for (const handler of f.element("personal-reply-editor").events.get("submit")) handler({ preventDefault() {} }); await flush();
}
async function clickPersonalNode(node) { for (const handler of node.events.get("click") ?? []) handler({}); await flush(); }
function personalRow(f, replyId) { return f.element("quick-replies-list").children.find(node => node.dataset.personalId === replyId); }
function personalAction(row, name) { return row.querySelectorAll("button").find(node => node.dataset.personalAction === name); }

test("personal quick replies join the preset list, edit, insert without sending and delete across independent administrator sessions", async () => {
  const catalogue = { version: "0", replies: [] }, first = harness({ currentSession: session(1, "A".repeat(43), "admin"), quickReplies: catalogue });
  await openPersonalReplies(first); await first.click("new-personal-reply");
  await submitPersonalReply(first, "Mon accueil 👩‍💻", "Texte personnel <b>brut</b> 😊");
  assert.equal(catalogue.version, "1"); assert.equal(catalogue.replies.length, 1); assert.equal(first.state.posts, 0);
  assert.equal(first.element("personal-reply-editor").hidden, true); assert.equal(first.element("personal-reply-body").value, "");
  const replyId = catalogue.replies[0].id; assert.match(replyId, /^[0-9a-f]{32}$/);
  const combined = first.element("quick-replies-list");
  assert.equal(combined.children.filter(node => node.dataset.quickReply).length, 6);
  assert.equal(combined.children.length, 7); assert.equal(personalRow(first, replyId).parentElement, combined);
  assert.equal(first.element("personal-replies-list"), undefined); assert.equal(first.element("personal-replies-title"), undefined);
  assert.ok(combined.children.filter(node => node.dataset.quickReply).every(node => node.querySelectorAll("button").length === 0));
  first.element("quick-reply-language").value = "en";
  for (const handler of first.element("quick-reply-language").events.get("change")) handler({}); await flush();
  assert.equal(combined.children.length, 6); assert.equal(personalRow(first, replyId), undefined);
  assert.equal(combined.children.find(node => node.dataset.quickReply === "good-night").textContent, "Good night, kisses 😘");
  first.element("quick-reply-language").value = "fr";
  for (const handler of first.element("quick-reply-language").events.get("change")) handler({}); await flush();
  assert.equal(combined.children.length, 7); assert.ok(personalRow(first, replyId)); assert.equal(first.state.quickReplyWrites, 1);
  const second = harness({ currentSession: session(1, "B".repeat(43), "admin"), quickReplies: catalogue }); await openPersonalReplies(second);
  const insert = personalRow(second, replyId).querySelector(".personal-reply-insert"); second.element("message-body").value = "Brouillon";
  await clickPersonalNode(insert); assert.equal(second.element("message-body").value, "Brouillon\nTexte personnel <b>brut</b> 😊"); assert.equal(second.state.posts, 0);
  await second.click("open-quick-replies"); await clickPersonalNode(personalAction(personalRow(second, replyId), "edit"));
  await submitPersonalReply(second, "Accueil modifié", "Texte modifié"); assert.equal(catalogue.version, "2");
  await first.click("close-quick-replies"); await first.click("open-quick-replies"); assert.equal(personalRow(first, replyId).getAttribute("aria-label"), "Accueil modifié");
  await clickPersonalNode(personalAction(personalRow(first, replyId), "delete")); assert.equal(catalogue.replies.length, 1);
  await clickPersonalNode(personalAction(personalRow(first, replyId), "confirm-delete")); assert.equal(catalogue.version, "3"); assert.equal(catalogue.replies.length, 0);
  assert.equal(first.state.posts + second.state.posts, 0); assert.equal(first.state.quickReplyWrites + second.state.quickReplyWrites, 3);
});

test("loading personal replies preserves the six preset nodes and keyboard focus in the common list", { timeout: 5000 }, async () => {
  const pending = pause(), catalogue = { version: "1", replies: [{ id: id(901), title: "Saved title", body: "Saved phrase", language: "fr" }] };
  const f = harness({ currentSession: session(1, "A".repeat(43), "admin"), intercept: path => path === "/api/admin/quick-replies" ? pending.promise : undefined });
  await openPersonalReplies(f);
  const list = f.element("quick-replies-list"), presets = list.children.filter(node => node.dataset.quickReply);
  assert.equal(presets.length, 6);
  const preset = presets.find(node => node.dataset.quickReply === "good-night");
  preset.focus(); assert.equal(f.document.activeElement === preset, true);
  pending.resolve(response(200, catalogue)); await flush();
  const loadedPresets = list.children.filter(node => node.dataset.quickReply);
  assert.equal(loadedPresets.length, 6); assert.equal(loadedPresets.every((node, index) => node === presets[index]), true);
  assert.equal(f.document.activeElement === preset, true);
  assert.equal(personalRow(f, id(901)).parentElement, list); assert.equal(f.state.posts, 0);
});

test("personal quick reply CAS conflicts preserve the editor and merge only after explicit reload and save", async () => {
  const catalogue = { version: "1", replies: [{ id: id(901), title: "Initial", body: "Texte initial", language: "fr" }] };
  const f = harness({ currentSession: session(1, "A".repeat(43), "admin"), quickReplies: catalogue }); await openPersonalReplies(f);
  await clickPersonalNode(personalAction(personalRow(f, id(901)), "edit"));
  catalogue.version = "2"; catalogue.replies.push({ id: id(902), title: "Autre session", body: "À conserver", language: "en" });
  await submitPersonalReply(f, "Mon titre", "Mon brouillon"); assert.equal(catalogue.version, "2"); assert.equal(f.element("personal-reply-body").value, "Mon brouillon");
  assert.match(f.element("personal-replies-status").textContent, /changé ailleurs/); assert.equal(f.element("personal-reply-save").disabled, true); assert.equal(f.state.quickReplyWrites, 1);
  await submitPersonalReply(f, "Mon titre", "Mon brouillon"); assert.equal(f.state.quickReplyWrites, 1, "conflict never retries a mutation");
  await f.click("reload-personal-replies"); assert.equal(f.element("personal-reply-body").value, "Mon brouillon"); assert.equal(f.element("personal-reply-save").disabled, false);
  await submitPersonalReply(f, "Mon titre", "Mon brouillon"); assert.equal(catalogue.version, "3"); assert.equal(catalogue.replies.length, 2);
  assert.equal(catalogue.replies.find(reply => reply.id === id(902)).body, "À conserver"); assert.equal(catalogue.replies.find(reply => reply.id === id(901)).body, "Mon brouillon");
});

test("an uncertain personal reply save requires explicit reload and never automatically repeats a POST", async () => {
  let lost = true;
  const f = harness({ currentSession: session(1, "A".repeat(43), "admin"), intercept: (path, options, state) => {
    if (path !== "/api/admin/quick-replies" || options.method !== "POST" || !lost) return;
    lost = false; const command = JSON.parse(options.body); state.quickReplies.version = "1"; state.quickReplies.replies = structuredClone(command.replies);
    return Promise.reject(new Error("synthetic_lost_ack"));
  } });
  await openPersonalReplies(f); await f.click("new-personal-reply"); await submitPersonalReply(f, "Titre", "Réponse incertaine");
  const mutations = () => f.calls.filter(call => call.path === "/api/admin/quick-replies" && call.options.method === "POST");
  assert.equal(mutations().length, 1); assert.equal(f.element("personal-reply-body").value, "Réponse incertaine"); assert.equal(f.element("personal-reply-save").disabled, true);
  await f.advance(60000); assert.equal(mutations().length, 1); await f.click("reload-personal-replies");
  assert.equal(f.element("personal-reply-body").value, "Réponse incertaine"); assert.equal(f.state.quickReplies.replies.length, 1); assert.equal(mutations().length, 1);
});

test("personal replies respect caption limits and are erased on hide, stale network completion and owner replacement", async () => {
  const catalogue = { version: "1", replies: [{ id: id(901), title: "Private title", body: "x".repeat(1001), language: "fr" }] };
  const f = harness({ currentSession: session(1, "A".repeat(43), "admin"), quickReplies: catalogue }); await openPersonalReplies(f);
  f.inspect().states.get(f.inspect().selected).videoDraft = { file: {} }; await clickPersonalNode(personalRow(f, id(901)).querySelector(".personal-reply-insert"));
  assert.equal(f.element("message-body").value, ""); assert.match(f.element("quick-replies-status").textContent, /ne peut pas être ajoutée/);
  await clickPersonalNode(personalAction(personalRow(f, id(901)), "edit")); assert.equal(f.element("personal-reply-body").value.length, 1001);
  await f.hide(); assert.equal(f.element("personal-reply-body").value, ""); assert.equal(f.element("quick-replies-list").children.length, 0);
  f.state.currentSession = session(2, "B".repeat(43), "admin"); await f.show(); assert.equal(f.element("personal-reply-title").value, ""); assert.equal(f.state.posts, 0);
  const pending = pause(); const delayed = harness({ currentSession: session(1, "C".repeat(43), "admin"), intercept: path => path === "/api/admin/quick-replies" ? pending.promise : undefined });
  await openPersonalReplies(delayed); await delayed.hide(); pending.resolve(response(200, catalogue)); await flush();
  assert.equal(delayed.element("quick-replies-list").children.length, 0); assert.equal(delayed.element("quick-replies-dialog").open, false);
  const client = harness(); await flush(); await client.click("open-quick-replies"); assert.equal(client.calls.some(call => call.path === "/api/admin/quick-replies"), false);
});

test("compatibility video capabilities preserve existing players and gallery while refusing every new draft/send", async () => {
  const f = harness({ intercept: path => path === "/api/chat/client/capabilities" ? response(200, { enabled: true, video: { enabled: true, creationEnabled: false, maxBytes: 104857600, mime: "video/mp4" } }) : undefined });
  await flush(); const state = f.inspect().states.get(f.inspect().selected), item = state.messages.get("1");
  item.video = { id: id(902), bytes: 23, mime: "video/mp4", contentUrl: "/api/video/client/conversations/" + state.id + "/messages/" + item.id + "/content" };
  await f.hide(); await f.show();
  assert.equal(f.element("pick-video").hidden, true); assert.equal(f.element("open-video-gallery").hidden, false);
  const player = f.element("messages").querySelector("video"); assert.ok(player); assert.equal(player.controls, true); assert.equal(player.src, item.video.contentUrl);
  const uploads = videoTransport(f); f.element("video-file").files = [new Blob(["synthetic"], { type: "video/mp4" })];
  for (const handler of f.element("video-file").events.get("change")) handler({}); await flush(); assert.equal(state.videoDraft, null);
  state.videoDraft = { file: new Blob(["synthetic"], { type: "video/mp4" }), ready: true, invalid: false };
  await f.send("No new video"); assert.equal(uploads.length, 0); assert.equal(state.pending, null); assert.equal(posts(f).length, 0); assert.equal(f.element("send").disabled, true);
});

test("read-only personal replies still insert saved text but expose no editing or mutation", async () => {
  const catalogue = { version: "1", replies: [{ id: id(901), title: "Saved title", body: "Saved private reply", language: "fr" }], writable: false };
  const f = harness({ currentSession: session(1, "A".repeat(43), "admin"), quickReplies: catalogue }); await openPersonalReplies(f);
  const row = personalRow(f, id(901)); assert.ok(row); assert.equal(row.querySelector(".personal-reply-actions").hidden, true);
  assert.equal(f.element("new-personal-reply").hidden, true); await f.click("new-personal-reply"); assert.equal(f.element("personal-reply-editor").hidden, true);
  await clickPersonalNode(personalAction(row, "edit")); assert.equal(f.element("personal-reply-editor").hidden, true); assert.equal(f.state.quickReplyWrites, 0);
  f.element("message-body").value = "Draft"; await clickPersonalNode(row.querySelector(".personal-reply-insert"));
  assert.equal(f.element("message-body").value, "Draft\nSaved private reply"); assert.equal(f.state.posts, 0); assert.equal(f.state.quickReplyWrites, 0);
});

test("a read-only capability change preserves an unsaved reply draft for copying or explicit cancellation", async () => {
  const catalogue = { version: "0", replies: [] }, f = harness({ currentSession: session(1, "A".repeat(43), "admin"), quickReplies: catalogue });
  await openPersonalReplies(f); await f.click("new-personal-reply"); f.element("personal-reply-title").value = "Unsent title"; f.element("personal-reply-body").value = "Unsent private draft";
  catalogue.writable = false; await f.click("reload-personal-replies");
  assert.equal(f.element("personal-reply-editor").hidden, false); assert.equal(f.element("personal-reply-body").value, "Unsent private draft");
  assert.equal(f.element("personal-reply-body").readOnly, true); assert.equal(f.element("personal-reply-body").disabled, false); assert.equal(f.element("personal-reply-save").hidden, true);
  assert.match(f.element("personal-replies-status").textContent, /lecture seule.*brouillon est conservé/); assert.equal(f.state.quickReplyWrites, 0);
  await submitPersonalReply(f, "Unsent title", "Unsent private draft"); assert.equal(f.state.quickReplyWrites, 0);
  await f.click("personal-reply-cancel"); assert.equal(f.element("personal-reply-body").value, ""); assert.equal(f.element("personal-reply-editor").hidden, true);
});

const ownedVideo = (value, cleanupPending = false) => ({ id: id(value), bytes: 100, mime: "video/mp4", createdAt: now,
  cleanupPending, contentUrl: cleanupPending ? null : `/api/video/client/assets/${id(value)}/content` });
async function videoLibraryFixture(intercept) {
  const f = harness({ intercept: (path, options, state, calls) => videoCapability(path)
    ?? (path.includes("/gallery?") ? response(200, { items: [], nextBefore: null, hasMore: false }) : intercept(path, options, state, calls)) });
  await flush(); await f.click("open-video-gallery"); await f.click("video-gallery-library"); return f;
}
async function confirmVideoRemoval(f, button) {
  for (const handler of button.events.get("click") ?? []) handler({}); await flush();
  assert.equal(f.element("confirm-title").textContent, "Supprimer cette vidéo ?"); await f.click("accept-delete");
}

test("owned videos use strict owner URLs, paginate and expose interrupted cleanup for retry", async () => {
  const f = await videoLibraryFixture(path => {
    if (path === "/api/video/client/assets?limit=20") return response(200, { assets: [ownedVideo(910)], nextCursor: id(910), hasMore: true });
    if (path === `/api/video/client/assets?limit=20&afterId=${id(910)}`) return response(200, { assets: [ownedVideo(911, true)], nextCursor: null, hasMore: false });
  });
  assert.equal(f.element("video-gallery-title").textContent, "Mes vidéos");
  assert.equal(f.element("video-grid").querySelector("video").src, ownedVideo(910).contentUrl);
  await f.click("more-videos"); assert.equal(f.element("video-grid").children.length, 2);
  assert.equal(f.element("video-grid").querySelectorAll("video").length, 1);
  assert.match(contents(f.element("video-grid")), /Terminer la suppression/);
  for (const path of ["https://other.invalid" + ownedVideo(910).contentUrl, ownedVideo(910).contentUrl.replace("client", "admin"), ownedVideo(910).contentUrl + "?x=1"]) {
    f.context.__candidate = path;
    assert.equal(vm.runInContext(`validVideoUrl(__candidate,currentState(),null,'${id(910)}')`, f.context), false);
  }
});

test("owned video deletion requires confirmation, preserves conflicts and retries the same uncertain asset", async () => {
  let outcome = 409; const calls = [];
  const f = await videoLibraryFixture((path, options) => {
    if (path === "/api/video/client/assets?limit=20") return response(200, { assets: [ownedVideo(912)], nextCursor: null, hasMore: false });
    if (path === `/api/video/client/assets/${id(912)}/delete`) { calls.push({ path, body: options.body }); return response(outcome,
      outcome === 200 ? { deleted: true } : { error: outcome === 409 ? "video_in_use" : "video_unavailable" }); }
  });
  let button = f.element("video-grid").querySelector("button");
  for (const handler of button.events.get("click")) handler({}); await flush(); await f.click("cancel-delete"); assert.equal(calls.length, 0);
  await confirmVideoRemoval(f, button); assert.equal(calls.length, 1); assert.equal(f.element("video-grid").children.length, 1);
  assert.match(f.element("video-gallery-status").textContent, /diffusion est en cours/);
  outcome = 503; await confirmVideoRemoval(f, button); assert.equal(f.element("video-grid").children.length, 1); assert.equal(button.disabled, false);
  outcome = 200; await confirmVideoRemoval(f, button); assert.equal(f.element("video-grid").children.length, 0);
  assert.equal(calls.length, 3); assert.ok(calls.every(call => call.path === calls[0].path && call.body === "{}"));
});

test("owned videos protect uncertain sends and discard late pages after an account change", async () => {
  const delayed = pause(); let reads = 0;
  const f = await videoLibraryFixture(path => {
    if (path === "/api/video/client/assets?limit=20") return ++reads === 1 ? response(200, { assets: [ownedVideo(913)], nextCursor: null, hasMore: false }) : delayed.promise;
  });
  const state = f.inspect().states.get(f.inspect().selected); state.pending = { kind: "video", videoId: id(913), status: "retry" };
  vm.runInContext("renderVideoGallery()", f.context);
  assert.equal(f.element("video-grid").querySelector("button").disabled, true);
  await f.click("video-gallery-library"); await f.hide(); f.state.currentSession = session(2, "B".repeat(43));
  delayed.resolve(response(200, { assets: [ownedVideo(913)], nextCursor: null, hasMore: false })); await f.show(); await flush();
  assert.equal(f.element("video-gallery").open, false); assert.equal(f.element("video-grid").children.length, 0);
});

test("owned video deletion rechecks uncertain sends after an asynchronous confirmation", async () => {
  let deletes = 0;
  const f = await videoLibraryFixture(path => {
    if (path === "/api/video/client/assets?limit=20") return response(200, { assets: [ownedVideo(914)], nextCursor: null, hasMore: false });
    if (path === `/api/video/client/assets/${id(914)}/delete`) { deletes++; return response(200, { deleted: true }); }
  });
  const button = f.element("video-grid").querySelector("button"); assert.equal(button.disabled, false);
  for (const handler of button.events.get("click")) handler({}); await flush();
  const state = f.inspect().states.get(f.inspect().selected); state.pending = { kind: "video", videoId: id(914), status: "retry" };
  await f.click("accept-delete");
  assert.equal(deletes, 0); assert.equal(f.element("video-grid").children.length, 1);
});

function persistentTabStore() {
  const values = new Map();
  return { values, getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
}
async function readyDraftFixture(f) {
  // Owner binding uses real WebCrypto work. Await the actual in-flight
  // bootstrap rather than guessing how many event-loop turns it needs.
  await f.inspect().bootstrapTask?.promise;
  assert.equal(f.inspect().ready, true);
}
async function enterPersistentDraft(f, text) {
  f.element("message-body").value = text;
  for (const handler of f.element("message-body").events.get("input")) handler({});
  await flush();
}

test("same-tab reload restores text for each role only after the conversation is authorized and never sends automatically", async () => {
  for (const role of ["admin", "client"]) {
    const store = persistentTabStore(), actor = session(1, "A".repeat(43), role);
    const first = harness({ currentSession: actor, draftStorage: store }); await readyDraftFixture(first);
    if (role === "admin") await first.context.selectConversation(first.conversation().id);
    const text = `Synthetic ${role} 😀\nUnsent draft`;
    await enterPersistentDraft(first, text); await first.event("pagehide");
    let reloaded, authorized = false;
    reloaded = harness({ currentSession: actor, draftStorage: store, serverState: first.state, intercept(path, options) {
      if (path.includes("/messages?") && options.method === "GET") { assert.equal(reloaded.element("message-body").value, ""); authorized = true; }
    } });
    await readyDraftFixture(reloaded);
    assert.equal(authorized, true); assert.equal(reloaded.element("message-body").value, text);
    assert.equal(posts(reloaded).length, 0); assert.equal(reloaded.inspect().selected, first.conversation().id);
  }
});

test("bfcache return revalidates without a document reload and restores only the current owner's unsent draft", async () => {
  for (const role of ["admin", "client"]) for (const changed of [false, true]) {
    const store = persistentTabStore(), actor = session(1, "A".repeat(43), role), proof = pause(); let hold = false;
    const f = harness({ currentSession: actor, draftStorage: store, intercept: path => hold && path.endsWith("/session") ? proof.promise : undefined });
    await readyDraftFixture(f);
    if (role === "admin") await f.context.selectConversation(f.conversation().id);
    const draft = `Unsent ${role} draft before browser Back`;
    await enterPersistentDraft(f, draft); await f.event("pagehide");
    assert.equal(f.inspect().states.size, 0); assert.equal(f.element("message-body").value, "");
    assert.equal(f.element("connection-shell").classList.contains("is-loading"), true);
    if (changed) f.state.currentSession = session(2, "B".repeat(43), role);
    hold = true; await f.event("pageshow", { persisted: true });
    assert.equal(f.element("workspace").hidden, true); assert.equal(f.element("messages").children.length, 0);
    assert.equal(f.element("message-body").value, ""); assert.deepEqual(f.redirects, [], "browser Back does not reload the document");
    hold = false; proof.resolve(response(200, f.state.currentSession)); await readyDraftFixture(f);
    assertOwner(f, changed ? 2 : 1, changed ? "B".repeat(43) : "A".repeat(43));
    assert.equal(f.element("message-body").value, changed ? "" : draft);
    assert.equal(posts(f).length, 0, "a restored draft is never sent automatically");
    await f.hide();
  }
});

test("a lost text response reloads as the same explicit retry, and only the retry click sends its exact key", async () => {
  const store = persistentTabStore(), first = harness({ draftStorage: store, intercept(path, options) {
    if (path.endsWith("/messages") && options.method === "POST") return response(503, { error: "synthetic_lost_response" });
  } });
  await readyDraftFixture(first); await first.send("Synthetic uncertain text");
  const exact = JSON.parse(posts(first)[0].options.body); await first.event("pagehide");
  const reloaded = harness({ draftStorage: store, serverState: first.state }); await readyDraftFixture(reloaded);
  const state = reloaded.inspect().states.get(reloaded.inspect().selected);
  assert.equal(state.pending.status, "retry"); assert.equal(state.pending.clientMessageId, exact.clientMessageId);
  assert.equal(reloaded.element("pending-controls").hidden, false); assert.equal(posts(reloaded).length, 0);
  await reloaded.click("retry-send"); assert.equal(posts(reloaded).length, 1);
  assert.deepEqual(JSON.parse(posts(reloaded)[0].options.body), exact);
  assert.equal(state.pending, null); assert.equal(reloaded.element("message-body").value, "");
  assert.equal(JSON.parse([...store.values.values()][0]).entries.length, 0);
});

test("the authorized history after reload acknowledges an already committed text without another POST", async () => {
  const store = persistentTabStore();
  const first = harness({ draftStorage: store, intercept(path, options, state) {
    if (!path.endsWith("/messages") || options.method !== "POST") return;
    const command = JSON.parse(options.body), conv = [...state.conversations.values()][0]; state.posts += 1;
    state.messages.get(conv.id).push({ id: id(980), sequence: "2", sender: "me", body: command.body, createdAt: now, deletedAt: null, clientMessageId: command.clientMessageId });
    throw new Error("Synthetic response lost after commit");
  } });
  await readyDraftFixture(first); await first.send("Synthetic committed text"); await first.event("pagehide");
  const next = harness({ draftStorage: store, serverState: first.state }); await readyDraftFixture(next);
  const state = next.inspect().states.get(next.inspect().selected);
  assert.equal(state.pending, null); assert.equal(state.draft, ""); assert.equal(next.element("message-body").value, "");
  assert.equal(posts(next).length, 0); assert.equal(first.state.posts, 1);
  assert.equal(JSON.parse([...store.values.values()][0]).entries.length, 0);
});

test("changed cookie ownership and a rejected conversation cannot expose the previous stored draft", async () => {
  for (const changed of ["owner", "session", "conversation"]) {
    const store = persistentTabStore(), first = harness({ draftStorage: store }); await readyDraftFixture(first);
    await enterPersistentDraft(first, "Synthetic private old draft"); await first.event("pagehide");
    let next;
    next = harness({ draftStorage: store, currentSession: changed === "owner" ? session(2) : changed === "session" ? session(1, "B".repeat(43)) : session(), intercept(path, options) {
      if (changed === "conversation" && path.includes("/messages?") && options.method === "GET") {
        assert.equal(next.element("message-body").value, ""); return response(403, { error: "request_rejected" });
      }
    } });
    // Session-bound storage uses WebCrypto outside the event loop. Wait for
    // the actual bootstrap, including the rejected conversation path.
    await next.inspect().bootstrapTask?.promise;
    assert.ok(next.inspect().ready || next.redirects.length);
    assert.equal(next.element("message-body").value, ""); assert.equal(posts(next).length, 0);
    assert.equal([...store.values.values()].join("").includes("Synthetic private old draft"), false);
  }
});

test("explicit logout purges restored text and an unavailable store leaves a visible memory-only fallback", async () => {
  const store = persistentTabStore(), first = harness({ draftStorage: store }); await readyDraftFixture(first);
  await enterPersistentDraft(first, "Synthetic sign-out draft"); await first.click("logout"); assert.equal(store.values.size, 0);
  const fallback = harness(); await readyDraftFixture(fallback); await enterPersistentDraft(fallback, "Synthetic memory draft");
  assert.equal(fallback.element("composer-help").textContent, "Ce navigateur ne peut pas garder ce brouillon après rechargement. Il reste dans cet onglet.");
  await fallback.send("Synthetic normal send"); assert.equal(posts(fallback).length, 1);
});

for (const currentRole of ["client", "admin"]) test(`${currentRole}: deleted messages stay in synchronization state while only admin sees tombstones and delete controls`, async () => {
  let f, events = [];
  const live = { id: id(1991), sequence: "1", sender: "peer", body: "Message supprimé", createdAt: now, deletedAt: null };
  const tombstone = { id: id(1992), sequence: "2", sender: "peer", body: null, createdAt: now, deletedAt: now + 1 };
  const own = { id: id(1993), sequence: "3", sender: "me", body: "Synthetic own message", createdAt: now, deletedAt: null };
  f = harness({ currentSession: session(1, "A".repeat(43), currentRole), intercept(path) {
    if (path.endsWith("/messages?limit=50")) { Object.assign(f.conversation(), { latestSequence: "3", latestEventSequence: "3" }); return response(200, { conversation: f.conversation(), messages: [live, tombstone, own], eventCursor: "3", hasMoreBefore: false }); }
    if (path.includes("/events?")) return response(200, { conversation: f.conversation(), events, nextCursor: f.conversation().latestEventSequence, hasMore: false });
  } }); await flush();
  if (currentRole === "admin") { for (const handler of f.element("conversations").children[0].events.get("click")) handler({}); await flush(); }
  const view = () => f.element("messages");
  assert.equal(view().children.length, currentRole === "admin" ? 3 : 2);
  assert.equal(view().children[0].querySelector(".bubble").textContent, "Message supprimé", "live user text matching a UI phrase remains untouched");
  assert.equal(view().querySelectorAll(".delete-message").length, currentRole === "admin" ? 1 : 0);
  f.conversation().latestEventSequence = "4";
  events = [{ kind: "delete", sequence: "4", message: { ...own, body: null, deletedAt: now + 2 } }];
  await f.advance(3000);
  const state = f.inspect().states.get(f.inspect().selected);
  assert.equal(state.messages.size, 3); assert.equal(state.eventCursor, "4"); assert.equal(state.messages.get("3").deletedAt, now + 2);
  assert.equal(view().children.length, currentRole === "admin" ? 3 : 1); assert.equal(view().querySelectorAll(".delete-message").length, 0);
  f.context.__lateHistory = own;
  vm.runInContext("mergeMessages(currentState(), [__lateHistory]); renderMessages(currentState());", f.context);
  assert.equal(state.messages.get("3").deletedAt, now + 2, "late history cannot resurrect the deletion");
  assert.equal(view().children.length, currentRole === "admin" ? 3 : 1); assert.equal(posts(f).length, 0);
});

test("touch sends and emoji insertion never automatically refocus the text field", async () => {
  const f = harness({ coarse: true }); await flush();
  f.element("message-body").focus(); await f.send("Synthetic touch send");
  assert.notEqual(f.document.activeElement.id, "message-body"); assert.equal(f.state.posts, 1);
  f.element("send").focus(); await f.send("Another synthetic touch send");
  assert.equal(f.document.activeElement.id, "send"); assert.equal(f.state.posts, 2);
  f.element("message-body").value = "Hello "; f.element("message-body").setSelectionRange(6, 6); f.element("message-body").focus();
  const before = f.calls.length; await f.click("open-emojis");
  assert.equal(f.element("emoji-search"), undefined); assert.equal(f.document.activeElement, f.element("close-emojis"));
  const choice = f.element("emoji-list").children.find(button => button.dataset.emojiId === "kiss-face");
  for (const handler of choice.events.get("click")) handler({}); await flush();
  assert.equal(f.element("message-body").value, "Hello 😘"); assert.equal(f.document.activeElement, choice);
  assert.equal(f.element("emoji-dialog").open, true);
  await f.click("close-emojis"); assert.equal(f.document.activeElement.id, "open-emojis");
  assert.equal(f.calls.length, before); assert.equal(f.state.posts, 2);
});

test("a client notification for a deleted message opens history without a deleted-message row or retry loop", async () => {
  let f;
  const reference = id(1998), deleted = { id: id(501), sequence: "1", sender: "peer", body: null, createdAt: now, deletedAt: now + 1 };
  f = harness({ notification: reference, intercept(path) {
    if (path === "/api/notifications/client/open") return response(200, { conversationId: id(101), messageId: deleted.id, sequence: "1" });
    if (path.includes("/messages?")) return response(200, { conversation: f.conversation(), messages: [deleted], eventCursor: "1", hasMoreBefore: false, hasMoreAfter: false });
  } }); await flush();
  assert.equal(f.inspect().pendingNotification, null); assert.equal(f.element("messages").children.length, 0);
  assert.equal(f.document.activeElement.id, "message-scroll"); assert.equal(f.element("empty-message").hidden, false);
  assert.equal(f.inspect().states.get(f.inspect().selected).messages.get("1").deletedAt, now + 1);
  assert.doesNotMatch(f.element("chat-status").textContent, /supprimé|indisponible/);
  assert.equal(f.calls.filter(call => call.path.endsWith("/open")).length, 1); assert.equal(posts(f).length, 0);
});

test("touch photo/video drafts and quick replies return to a composer control instead of reopening a text keyboard", async () => {
  const photo = harness({ coarse: true, intercept: path => path === "/api/media/client/capabilities" ? response(200, { enabled: true }) : undefined }); await flush();
  photo.element("image-file").files = [new Blob(["Synthetic touch photo"], { type: "image/jpeg" })];
  for (const handler of photo.element("image-file").events.get("change")) handler({}); await flush();
  assert.equal(photo.document.activeElement.id, "open-composer-tools");
  photo.element("cancel-image").focus(); await photo.click("cancel-image");
  assert.equal(photo.document.activeElement.id, "open-composer-tools"); assert.equal(posts(photo).length, 0);
  const video = harness({ coarse: true, currentSession: session(1, "A".repeat(43), "admin"), intercept: videoCapability }); await flush(); await selectVideo(video);
  assert.equal(video.document.activeElement.id, "open-composer-tools"); await video.click("cancel-video");
  assert.equal(video.document.activeElement.id, "open-composer-tools"); assert.equal(posts(video).length, 0);
  const admin = harness({ coarse: true, currentSession: session(1, "A".repeat(43), "admin") }); await flush();
  for (const handler of admin.element("conversations").children[0].events.get("click")) handler({}); await flush();
  await admin.click("open-quick-replies"); const reply = admin.element("quick-replies-list").children[0];
  for (const handler of reply.events.get("click")) handler({}); await flush();
  assert.equal(admin.document.activeElement.id, "open-composer-tools"); assert.ok(admin.element("message-body").value.length > 0); assert.equal(posts(admin).length, 0);
});

test("a photo selection sent from an old segment loads recent history before upload and preserves its observed reply boundary on retry", async () => {
  const recent = pause(); let f, loadingRecent = false, uploads = 0; const commands = [];
  const peer = value => ({ id: id(4000 + value), sequence: String(value), sender: "peer", body: `Peer ${value}`, createdAt: now, deletedAt: null, clientMessageId: null });
  f = harness({ currentSession: session(1, "A".repeat(43), "admin"), intercept(path, options) {
    if (path === "/api/media/admin/capabilities") return response(200, { enabled: true });
    if (loadingRecent && path.endsWith("/messages?limit=50")) return recent.promise;
    if (path === "/api/media/admin/assets" && options.method === "POST") return response(201, { asset: { id: id(5000 + ++uploads) } });
    if (path.endsWith("/messages/batch")) {
      const input = JSON.parse(options.body); commands.push(input.messages);
      if (commands.length === 1) throw new Error("Synthetic lost photo batch response");
      return response(200, { results: input.messages.map((item, index) => ({ clientMessageId: item.clientMessageId, duplicate: true,
        message: { id: id(6000 + index), sequence: String(101 + index), sender: "me", body: item.caption,
          createdAt: now, deletedAt: null, clientMessageId: item.clientMessageId } })) });
    }
    return undefined;
  } }); await flush();
  for (const handler of f.element("conversations").children[0].events.get("click")) handler({}); await flush();
  const state = f.inspect().states.get(f.inspect().selected);
  state.messages = new Map([["3", peer(3)]]); state.hasMoreAfter = true; state.nextAfter = "3";
  Object.assign(state.conversation, { latestSequence: "100", lastReadSequence: "100", reply: { through: "100", version: "7" } });
  f.element("image-file").files = [new Blob(["First photo"], { type: "image/jpeg" }), new Blob(["Second photo"], { type: "image/jpeg" })];
  for (const handler of f.element("image-file").events.get("change")) handler({}); await flush();
  const batch = state.photoBatch, keys = batch.items.map(item => item.clientMessageId); loadingRecent = true;
  await f.send("Caption on first only");
  assert.equal(f.inspect().sendBusy, true); assert.equal(uploads, 0); assert.equal(commands.length, 0);
  assert.equal(batch.replyThrough, "3"); assert.equal(batch.replyVersion, "7");
  await f.send("Caption on first only");
  assert.equal(f.calls.filter(call => call.path.endsWith("/messages?limit=50")).length, 2, "double click shares the one current-page load after the initial page");
  recent.resolve(response(200, { conversation: state.conversation, messages: [peer(99), peer(100)], eventCursor: "100",
    hasMoreBefore: true, nextBefore: "99", hasMoreAfter: false, nextAfter: null })); await flush();
  assert.equal(state.hasMoreAfter, false); assert.deepEqual([...state.messages.keys()], ["99", "100"]);
  assert.equal(uploads, 2); assert.equal(commands.length, 1); assert.equal(state.photoBatch, batch);
  assert.deepEqual(commands[0].map(item => item.clientMessageId), keys);
  assert.deepEqual(commands[0].map(item => item.replyThrough), ["3", "3"]);
  assert.deepEqual(commands[0].map(item => item.replyVersion), ["7", "7"]);
  assert.deepEqual(commands[0].map(item => item.caption), ["Caption on first only", ""]);
  await f.send("Caption on first only");
  assert.equal(uploads, 2); assert.equal(commands.length, 2); assert.deepEqual(commands[1], commands[0]);
  assert.deepEqual([...state.messages.keys()], ["99", "100", "101", "102"]); assert.equal(state.photoBatch, null);
});

test("a failed current-page load leaves a photo selection untouched and never uploads it", async () => {
  let failLatest = false, uploads = 0;
  const f = harness({ intercept(path, options) {
    if (path === "/api/media/client/capabilities") return response(200, { enabled: true });
    if (failLatest && path.endsWith("/messages?limit=50")) return response(503, { error: "temporarily_unavailable" });
    if (path === "/api/media/client/assets" && options.method === "POST") { uploads++; throw new Error("Upload must not run"); }
    return undefined;
  } }); await flush();
  const state = f.inspect().states.get(f.inspect().selected); state.hasMoreAfter = true; state.nextAfter = "1";
  f.element("image-file").files = [new Blob(["First photo"], { type: "image/jpeg" }), new Blob(["Second photo"], { type: "image/jpeg" })];
  for (const handler of f.element("image-file").events.get("change")) handler({}); await flush();
  const batch = state.photoBatch, keys = batch.items.map(item => item.clientMessageId); failLatest = true;
  await f.send("Keep the caption");
  assert.equal(uploads, 0); assert.equal(posts(f).length, 0); assert.equal(state.photoBatch, batch);
  assert.deepEqual(batch.items.map(item => item.clientMessageId), keys); assert.equal(batch.started, false); assert.equal(batch.busy, false);
  assert.equal(f.inspect().sendBusy, false); assert.equal(f.element("message-body").value, "Keep the caption");
});

test("viewer swipes keep pinch zoom and cancelled or multi-touch gestures from changing the photo", async () => {
  const f = harness({ intercept: path => path.includes('/gallery?') ? response(200, { items: [], hasMore: false, nextBefore: null }) : undefined }); await flush();
  f.context.__gesturePhoto = { messageId: id(7001), sequence: "3", createdAt: now };
  vm.runInContext("lightboxItem=__gesturePhoto",f.context);
  f.context.visualViewport = { scale: 1 };
  const surface=f.element('lightbox-image'), point=(x,y=50)=>({clientX:x,clientY:y});
  const fire=(type,event)=>{for(const handler of surface.events.get(type)??[])handler(event);};
  const start=()=>fire('touchstart',{touches:[point(100)]});
  const end=()=>fire('touchend',{touches:[],changedTouches:[point(220)]});
  const galleries=()=>f.calls.filter(call=>call.path.includes('/gallery?'));
  start();fire('touchcancel',{});end();await flush();assert.equal(galleries().length,0,'a cancelled native pan never changes the photo');
  fire('touchstart',{touches:[point(100),point(140)]});end();await flush();assert.equal(galleries().length,0,'pinch gestures are reserved for native zoom');
  f.context.visualViewport.scale=2;vm.runInContext('updatePhotoTouchPolicy()',f.context);
  assert.equal(surface.classList.contains('is-zoomed'),true,'zoom enables both native pan axes');
  start();end();await flush();assert.equal(galleries().length,0,'a zoomed image can be panned without navigating');
  f.context.visualViewport.scale=1;vm.runInContext('updatePhotoTouchPolicy()',f.context);
  assert.equal(surface.classList.contains('is-zoomed'),false,'normal scale restores horizontal photo gestures');
  start();end();await flush();
  assert.equal(galleries().length,1);assert.match(galleries()[0].path,/gallery\?limit=1&before=3$/,'one completed horizontal swipe uses the displayed message cursor');
});

function receivedFixture(intercept) {
  const conversation = { id: id(101), peerName: "Synthetic received client" };
  const items = [3, 2, 1].map((n, i) => ({ conversation: { ...conversation, id: id(104 - n), peerName: `Synthetic received client ${n}` }, unread: i < 2,
    message: { id: id(800 + n), sequence: String(n), sender: "peer", body: n === 3 ? "<script>private body</script>" : `Synthetic received ${n}`, createdAt: now - (3 - n) * 1000, deletedAt: null } }));
  const f = harness({ currentSession: session(1, "A".repeat(43), "admin"), intercept: (path, options, state) => {
    if (path === "/api/chat/admin/capabilities") return response(200, { enabled: true, inbox: { enabled: true } });
    const custom = intercept?.(path, options, state, items); if (custom !== undefined) return custom;
    if (path.startsWith("/api/chat/admin/inbox?")) return response(200, { items, hasMore: false, nextCursor: null });
  } });
  return { f, items };
}
test("admin overview displays one latest incoming message per client without a composer or automatic read, then opens its conversation", async () => {
  const { f, items } = receivedFixture();
  try {
    await flush(); assert.equal(f.inspect().selected, null); assert.equal(f.element("workspace").classList.contains("overview"), true);
    const rows = f.element("received-list").children;
    assert.deepEqual(rows.map(row => row.dataset.receivedId), items.map(item => item.message.id));
    assert.ok(contents(rows[0]).includes("<script>private body</script>"));
    assert.equal(rows[0].classList.contains("is-unread"), true); assert.equal(rows[2].classList.contains("is-unread"), false);
    assert.equal(f.calls.some(call => /\/read$/.test(call.path)), false);
    assert.equal(f.element("message-body").disabled, true);
    for (const handler of rows[0].events.get("click")) handler({}); await flush();
    assert.equal(f.inspect().selected, id(101)); assert.equal(f.element("received-overview").hidden, true);
  } finally { await f.hide(); }
});
test("received preview is removed on hide and a late response cannot restore it for a different owner", async () => {
  const pending = pause(); let hold = true;
  const { f, items } = receivedFixture((path, _options, state) => {
    if (!path.startsWith("/api/chat/admin/inbox?")) return;
    if (hold) return pending.promise;
    if (state.currentSession.user.id === id(2)) return response(200, { items: [], hasMore: false, nextCursor: null });
  });
  try {
    await flush(); await f.hide(); hold = false;
    pending.resolve(response(200, { items, hasMore: false, nextCursor: null })); await flush();
    assert.equal(f.element("received-list").children.length, 0);
    f.state.currentSession = session(2, "B".repeat(43), "admin"); await f.show();
    assert.equal(f.element("received-list").children.length, 0);
    assert.ok(!contents(f.element("workspace")).includes("<script>private body</script>"));
  } finally { await f.hide(); }
});
test("failed received refresh clears old previews and explicit retry reuses only GET", async () => {
  let fail = false;
  const { f } = receivedFixture(path => path.startsWith("/api/chat/admin/inbox?") && fail ? response(503, { error: "messaging_unavailable" }) : undefined);
  try {
    await flush(); fail = true; await f.click("refresh-received"); assert.equal(f.element("received-list").children.length, 0);
    assert.ok(contents(f.element("received-status")).includes("Actualiser"));
    fail = false; await f.click("refresh-received"); assert.equal(f.element("received-list").children.length, 3);
    assert.equal(f.calls.filter(call => call.path.startsWith("/api/chat/admin/inbox?")).some(call => call.options.method !== "GET"), false);
  } finally { await f.hide(); }
});

test("conversation overview replaces each bounded page and restores previous pages", async () => {
  const item = (n, message = n) => ({ conversation: { id: id(100 + n), peerName: `Synthetic client ${n}` }, unread: true,
    message: { id: id(800 + message), sequence: String(message), sender: "peer", body: `Latest ${message}`, createdAt: now - n * 1000, deletedAt: null } });
  const { f } = receivedFixture(path => {
    if (!path.startsWith("/api/chat/admin/inbox?")) return;
    return response(200, path.includes("cursor=") ? { items: [item(1, 100), item(51)], hasMore: false, nextCursor: null }
      : { items: Array.from({ length: 50 }, (_, i) => item(i + 1)), hasMore: true, nextCursor: "AQID" });
  });
  try {
    await flush(); assert.equal(f.element("received-list").children.length, 50);
    f.element("more-received").focus(); await f.click("more-received");
    const rows = f.element("received-list").children;
    assert.equal(rows.length, 2);
    assert.equal(new Set(rows.map(row => row.dataset.receivedConversationId)).size, 2);
    assert.equal(rows.find(row => row.dataset.receivedConversationId === id(101)).dataset.receivedId, id(900));
    assert.equal(f.document.activeElement.dataset.receivedConversationId, id(151), "focus advances to a new client rather than the replaced preview");
    assert.equal(f.calls.some(call => /\/read$/.test(call.path)), false);
    assert.equal(f.element("previous-received").hidden, false);
    await f.click("previous-received");
    assert.equal(f.element("received-list").children.length, 50);
    assert.equal(f.element("previous-received").hidden, true);
  } finally { await f.hide(); }
});

async function composerDraft(f, value, start = value.length, end = start) {
  await readyDraftFixture(f);
  if (!f.inspect().selected && f.state.currentSession?.user.role === "admin") await f.context.selectConversation(f.conversation().id);
  const input = f.element("message-body"); input.value = value; input.setSelectionRange(start, end);
  for (const handler of input.events.get("input") ?? []) handler({});
  await flush(); return input;
}
async function composerEvent(f, name, properties = {}) {
  let prevented = false;
  for (const handler of f.element("message-body").events.get(name) ?? []) handler({ ...properties, preventDefault() { prevented = true; } });
  await flush(); return prevented;
}

for (const role of ["client", "admin"]) {
  test(`${role} composer Enter sends once, never adds a newline, and ignores held keys`, async () => {
    const f = harness({ currentSession: session(1, "A".repeat(43), role) }); await flush();
    await composerDraft(f, "Ready to send");
    assert.equal(await composerEvent(f, "keydown", { key: "Enter", repeat: true }), true);
    assert.equal(posts(f).length, 0);
    assert.equal(await composerEvent(f, "keydown", { key: "Enter" }), true);
    assert.equal(posts(f).length, 1);
    assert.equal(JSON.parse(posts(f)[0].options.body).body, "Ready to send");
    assert.equal(f.element("message-body").value, "");
    assert.equal(await composerEvent(f, "beforeinput", { inputType: "insertLineBreak" }), true);
    assert.equal(posts(f).length, 1, "a follow-up mobile input event cannot duplicate an already sent draft");
  });

  test(`${role} explicit newline replaces the selected range and persists the draft without sending`, async () => {
    const store = persistentTabStore(), actor = session(1, "A".repeat(43), role);
    const f = harness({ currentSession: actor, draftStorage: store }); await flush();
    const input = await composerDraft(f, "Alpha selected Omega", 6, 15); input.focus();
    await f.click("insert-line-break");
    assert.equal(input.value, "Alpha \nOmega");
    assert.equal(input.selectionStart, 7); assert.equal(input.selectionEnd, 7);
    assert.equal(f.document.activeElement, input);
    assert.equal(f.inspect().states.get(f.inspect().selected).draft, input.value);
    assert.equal(posts(f).length, 0);
    const reloaded = harness({ currentSession: actor, draftStorage: store, serverState: f.state });
    await readyDraftFixture(reloaded);
    if (role === "admin") await reloaded.context.selectConversation(reloaded.conversation().id);
    assert.equal(reloaded.element("message-body").value, input.value, "newline insertion participates in same-tab draft restoration");
    assert.equal(posts(reloaded).length, 0);
    await composerEvent(f, "keydown", { key: "Enter" });
    assert.equal(JSON.parse(posts(f)[0].options.body).body, "Alpha \nOmega");
  });
}

test("phone beforeinput Enter sends text while composition confirmation does not", async () => {
  const f = harness(); await flush(); await composerDraft(f, "Composition draft");
  await composerEvent(f, "compositionstart");
  assert.equal(await composerEvent(f, "keydown", { key: "Enter", isComposing: true, keyCode: 229 }), false);
  assert.equal(await composerEvent(f, "beforeinput", { inputType: "insertLineBreak", isComposing: true }), false);
  await composerEvent(f, "compositionend");
  assert.equal(await composerEvent(f, "beforeinput", { inputType: "insertLineBreak" }), false, "IME completion is consumed without a send even after compositionend");
  assert.equal(posts(f).length, 0);
  assert.equal(await composerEvent(f, "beforeinput", { inputType: "insertLineBreak" }), true);
  assert.equal(posts(f).length, 1, "the next deliberate soft Enter works even without a keyup");
});

test("newline and Enter respect disabled/pending composers without creating another send", async () => {
  let release; const held = new Promise(resolve => { release = resolve; });
  const f = harness({ intercept(path, options) { if (path.endsWith("/messages") && options.method === "POST") return held; } }); await flush();
  await composerDraft(f, "One pending send"); await composerEvent(f, "keydown", { key: "Enter" });
  assert.equal(posts(f).length, 1); assert.equal(f.element("insert-line-break").disabled, true);
  await f.click("insert-line-break"); await composerEvent(f, "keydown", { key: "Enter" });
  assert.equal(posts(f).length, 1); assert.equal(f.element("message-body").value, "One pending send");
  const command = JSON.parse(posts(f)[0].options.body);
  release(response(201, { message: { id: id(999), sequence: "2", sender: "me", body: command.body, createdAt: now, deletedAt: null, clientMessageId: command.clientMessageId } })); await flush();
  assert.equal(f.element("message-body").value, "");
});

test("newline respects the message length cap and can replace selected text at the cap", async () => {
  const f = harness(); await flush(); const input = await composerDraft(f, "a".repeat(4096));
  await f.click("insert-line-break"); assert.equal(input.value.length, 4096);
  input.setSelectionRange(10, 12); await f.click("insert-line-break");
  assert.equal(input.value.length, 4095); assert.equal(input.value.slice(10, 11), "\n");
  assert.equal(posts(f).length, 0);
});


test("photo picker retains camera originals and generic MIME files with bounded local previews and no upload", async () => {
  let preparations = 0;
  const f = harness({ prepare: async file => { preparations++; return file; },
    intercept: path => path === "/api/media/client/capabilities" ? response(200, { enabled: true }) : undefined }); await flush();
  const original = new Blob([new Uint8Array(12 * 1024 * 1024)], { type: "image/jpeg" });
  f.element("message-body").value = "Keep my photo caption";
  f.element("image-file").files = [original];
  for (const handler of f.element("image-file").events.get("change")) handler({}); await flush();
  const state = f.inspect().states.get(f.inspect().selected);
  assert.equal(state.imageDraft.file, original);
  const generic = new Blob(["synthetic JPEG contents validated only on prepare"], { type: "application/octet-stream" });
  Object.defineProperty(generic, "name", { value: "image" });
  const unnamed = new Blob(["synthetic PNG contents validated only on prepare"]);
  f.element("image-file").files = [generic, unnamed];
  for (const handler of f.element("image-file").events.get("change")) handler({}); await flush();
  assert.equal(state.imageDraft, null);
  assert.deepEqual([...state.photoBatch.items].map(item => item.file), [original, generic, unnamed]);
  assert.equal(f.element("message-body").value, "Keep my photo caption");
  assert.equal(preparations, 3);
  assert.equal(f.calls.filter(call => call.options.method === "POST" && /\/(messages|assets)$/.test(call.path)).length, 0);
});

test("extensionless generic or empty MIME preparation errors preserve the original before any upload", async () => {
  for (const type of ["", "application/octet-stream"]) {
    let preparations = 0;
    const f = harness({ prepare: async file => { preparations++; return prepareImageUpload(file); },
      intercept: path => path === "/api/media/client/capabilities" ? response(200, { enabled: true }) : undefined }); await flush();
    const invalid = new Blob(["GIF89a this is not a supported photo"], { type });
    Object.defineProperty(invalid, "name", { value: "image" });
    f.element("image-file").files = [invalid];
    for (const handler of f.element("image-file").events.get("change")) handler({}); await flush();
    assert.equal(preparations, 1);
    await f.send("Keep my caption");
    const state = f.inspect().states.get(f.inspect().selected);
    assert.equal(preparations, 2);
    assert.equal(state.pending, null);
    assert.equal(state.imageDraft.file, invalid);
    assert.equal(state.imageDraft.previewError?.code, "media_unavailable");
    assert.equal(f.element("message-body").value, "Keep my caption");
    assert.match(f.element("chat-status").textContent, /photo n’a pas pu être préparée sur cet appareil/);
    assert.match(f.element("image-draft-status").textContent, /photo n’a pas pu être préparée sur cet appareil/);
    assert.equal(posts(f).length, 0);
  }
});

test("photo picker keeps HEIC and mislabeled originals for local conversion rather than refusing their names", async () => {
  const f = harness({ intercept: path => path === "/api/media/client/capabilities" ? response(200, { enabled: true }) : undefined }); await flush();
  const ordinary = new Blob(["synthetic ordinary photo"], { type: "image/jpeg" });
  const genericHeic = new Blob(["synthetic HEIC photo"], { type: "application/octet-stream" });
  Object.defineProperty(genericHeic, "name", { value: "camera.HEIC" });
  const heic = new Blob(["synthetic HEIC photo"], { type: "image/heic" });
  for (const file of [ordinary, heic, genericHeic]) {
    f.element("image-file").files = [file];
    for (const handler of f.element("image-file").events.get("change")) handler({}); await flush();
  }
  const state = f.inspect().states.get(f.inspect().selected);
  assert.deepEqual([...state.photoBatch.items].map(item => item.file), [ordinary, heic, genericHeic]);
  assert.doesNotMatch(f.element("chat-status").textContent, /copie JPEG/);
  assert.equal(f.calls.filter(call => call.options.method === "POST" && /\/(messages|assets)$/.test(call.path)).length, 0);
});

test("an unidentified phone key does not suppress a later explicit soft Enter", async () => {
  const f = harness(); await flush(); await composerDraft(f, "Phone draft");
  assert.equal(await composerEvent(f, "keydown", { key: "Unidentified", keyCode: 229 }), false);
  assert.equal(await composerEvent(f, "beforeinput", { inputType: "insertLineBreak" }), true);
  assert.equal(posts(f).length, 1);
});


test("photo requests allow server reception and processing while text and archive deadlines keep their budgets", async () => {
  const signals = new Map();
  const f = harness({ intercept(path, options) {
    if (!path.startsWith("/synthetic/deadline/")) return undefined;
    signals.set(path, options.signal);
    return new Promise((_resolve, reject) => options.signal.addEventListener("abort", () => reject(Object.assign(new Error("synthetic request aborted"), { name: "AbortError" })), { once: true }));
  } }); await flush();
  f.context.__photoBody = new Blob(["synthetic photo transfer"], { type: "image/jpeg" });
  for (const [kind, options, expected] of [
    ["photo", 'mutation:true,rawBody:__photoBody,contentType:"image/jpeg"', 90000],
    ["photo preparation", 'mutation:true,rawBody:__photoBody,contentType:"application/octet-stream",photoPreparation:true', 180000],
    ["text", 'mutation:true,body:{body:"ordinary text"}', 15000],
    ["archive", 'archive:true', 65000],
  ]) {
    const before = new Set(f.timers.keys());
    const path = `/synthetic/deadline/${kind}`;
    const pending = vm.runInContext(`request(${JSON.stringify(path)},{${options},verifyOwner:false})`, f.context).then(() => null, error => error);
    await flush();
    const added = [...f.timers].filter(([id]) => !before.has(id));
    assert.equal(added.length, 1, kind);
    assert.equal(added[0][1].at - f.context.Date.now(), expected, kind);
    assert.equal(signals.get(path).aborted, false);
    added[0][1].handler();
    assert.equal((await pending).name, "AbortError");
    assert.equal(signals.get(path).aborted, true);
    assert.equal(f.timers.has(added[0][0]), false, "request cleanup releases its deadline timer");
  }
});


function windowedHistoryFixture({ count = 800, role = "client", deletedFrom = null, intercept: custom = null, overview = false, photoAt = null, offscreenPhotos = false } = {}) {
  const cid = id(101), rows = Array.from({ length: count }, (_, i) => ({ id: id(10000 + i + 1), sequence: String(i + 1),
    sender: i % 2 ? "me" : "peer", body: deletedFrom !== null && i + 1 >= deletedFrom ? null : `Synthetic window ${i + 1}`,
    createdAt: now + i, deletedAt: deletedFrom !== null && i + 1 >= deletedFrom ? now + count + 1 : null, clientMessageId: null,
    ...(photoAt === i + 1 ? { media: { id: id(50000 + i), mime: "image/jpeg", width: 40, height: 40, thumbnailWidth: 40, thumbnailHeight: 40,
      thumbnailUrl: `/api/media/${role}/conversations/${cid}/messages/${id(10000 + i + 1)}/thumb`, fullUrl: `/api/media/${role}/conversations/${cid}/messages/${id(10000 + i + 1)}/full` } } : {}) }));
  const meta = { id: cid, clientId: id(1), clientPseudonym: "Synthetic window", peerName: "Synthetic window", createdAt: now,
    closedAt: null, lastActivityAt: now + count, latestSequence: String(count), latestEventSequence: String(count), lastReadSequence: "0", peerReadSequence: "0", unreadCount: 1, canSend: true };
  const originalGeometry = Element.prototype.getBoundingClientRect;
  if (offscreenPhotos) Element.prototype.getBoundingClientRect = function() { return this.syntheticRect ?? (this.classList.contains("photo-open") ? { top: 10000, bottom: 10100, height: 100 } : originalGeometry.call(this)); };
  const f = harness({ currentSession: session(1, "A".repeat(43), role), intercept(path, options, server, calls) {
    const override = custom?.(path, options, { rows, meta, server, calls }); if (override !== undefined) return override;
    const u = new URL(path, "https://example.invalid");
    if (path === `/api/chat/${role}/capabilities`) return response(200, { enabled: true, ...(overview ? { inbox: { enabled: true } } : {}) });
    if (path === `/api/media/${role}/capabilities`) return response(photoAt ? 200 : 404, { enabled: Boolean(photoAt) });
    if (path.endsWith("/conversation")) return response(200, structuredClone(meta));
    if (/\/conversations\?/.test(path)) return response(200, { conversations: [structuredClone(meta)], nextCursor: null, hasMore: false });
    if (u.pathname.endsWith("/inbox")) return response(200, { items: [{ conversation: structuredClone(meta), message: structuredClone(rows[0]), unread: true }], nextCursor: null, hasMore: false });
    if (u.pathname.endsWith("/messages") && options.method !== "POST") {
      const limit = Number(u.searchParams.get("limit") ?? 50), before = u.searchParams.get("before"), after = u.searchParams.get("after");
      let page = rows.filter(row => before === null || BigInt(row.sequence) < BigInt(before)).filter(row => after === null || BigInt(row.sequence) > BigInt(after));
      page = after === null ? page.slice(-limit) : page.slice(0, limit);
      const hasMoreBefore = Number(page[0]?.sequence) > 1, hasMoreAfter = Number(page.at(-1)?.sequence) < rows.length;
      return response(200, { conversation: structuredClone(meta), messages: structuredClone(page), eventCursor: meta.latestEventSequence,
        hasMoreBefore, hasMoreAfter, nextBefore: hasMoreBefore ? page[0].sequence : null, nextAfter: hasMoreAfter ? page.at(-1).sequence : null });
    }
    if (u.pathname.endsWith("/events")) return response(200, { conversation: structuredClone(meta), events: [], nextCursor: meta.latestEventSequence, hasMore: false });
    if (u.pathname.endsWith("/thumb")) return photoResponse();
    return undefined;
  } });
  return { f, rows, meta, restoreGeometry() { Element.prototype.getBoundingClientRect = originalGeometry; } };
}

test("overview accepts own text/photo/video and empty conversations in recent order without changing unread state", async () => {
  const make = (n, sender, extra = {}) => ({ conversation: { id: id(100 + n), peerName: `Client ${n}`, createdAt: now - 10000 }, unread: n === 4,
    message: sender ? { id: id(800 + n), sequence: String(n), sender, body: `Preview ${n}`, createdAt: now - n * 1000, deletedAt: null, ...extra } : null });
  const items = [make(1, "me"), make(2, "me", { media: {} }), make(3, "me", { video: {} }), make(4, "peer"), make(5, null)];
  const { f } = receivedFixture(path => path.startsWith("/api/chat/admin/inbox?") ? response(200, { items, hasMore: false, nextCursor: null }) : undefined);
  try {
    await flush(); const rows = f.element("received-list").children;
    assert.equal(rows.length, 5); assert.deepEqual(rows.map(row => row.dataset.receivedConversationId), items.map(item => item.conversation.id));
    assert.match(contents(rows[0]), /Vous :.*Preview 1/); assert.match(contents(rows[1]), /Vous :.*Photo.*Preview 2/); assert.match(contents(rows[2]), /Vous :.*Vidéo/);
    assert.match(contents(rows[4]), /Aucun message/); assert.equal(rows[3].classList.contains("is-unread"), true); assert.equal(rows[0].classList.contains("is-unread"), false);
    assert.equal(f.calls.some(call => /\/read$/.test(call.path)), false);
  } finally { await f.hide(); }
});

test("ordinary overview click opens the latest page and reopening an old cached target returns to the tail without losing a draft", async () => {
  const { f } = windowedHistoryFixture({ count: 121, role: "admin", overview: true });
  try {
    await flush(); for (const h of f.element("received-list").children[0].events.get("click")) h({}); await flush();
    let state = f.inspect().states.get(id(101)); assert.equal(state.messages.has("121"), true); assert.equal(state.hasMoreAfter, false);
    await f.context.selectConversation(id(101), { target: { sequence: "1", messageId: id(10001), conversationId: id(101) } });
    await flush(); state = f.inspect().states.get(id(101)); assert.equal(state.hasMoreAfter, true);
    f.element("message-body").value = "Pinned draft";
    await f.context.selectConversation(id(101), { focus: true }); await flush();
    state = f.inspect().states.get(id(101)); assert.equal(state.messages.has("121"), true); assert.equal(state.hasMoreAfter, false);
    assert.equal(state.notificationSequence, null); assert.equal(f.element("message-body").value, "Pinned draft");
  } finally { await f.hide(); }
});

test("history scroll loads older pages automatically and keeps a bounded window over ten thousand messages navigable in both directions", async () => {
  const { f } = windowedHistoryFixture({ count: 10000 });
  try {
    await flush(); const before = f.calls.filter(call => call.path.includes("/messages?")).length;
    f.element("message-scroll").scrollTop = 0;
    for (const h of f.element("message-scroll").events.get("wheel")) h({});
    for (const h of f.element("message-scroll").events.get("scroll")) h({}); await f.advance(1);
    assert.ok(f.calls.filter(call => call.path.includes("/messages?")).length > before);
    for (let i = 0; i < 8; i++) await f.click("older-messages");
    let state = f.inspect().states.get(id(101)); assert.equal(state.messages.size, 300); assert.equal(f.element("messages").children.length, 300);
    assert.equal(state.hasMoreAfter, true); assert.equal(f.element("newer-messages").hidden, false);
    const oldTail = BigInt([...state.messages.keys()].at(-1));
    await f.click("newer-messages"); state = f.inspect().states.get(id(101));
    assert.equal(state.messages.size, 300); assert.ok(BigInt([...state.messages.keys()].at(-1)) > oldTail);
    assert.equal(state.hasMoreBefore, true); assert.equal(state.nextBefore, [...state.messages.keys()].sort((a,b) => Number(a)-Number(b))[0]);
  } finally { await f.hide(); }
});

test("automatic history stops after three hidden pages, avoids false empty text and leaves an explicit retry", async () => {
  const { f } = windowedHistoryFixture({ count: 1000, deletedFrom: 100 });
  try {
    await flush(); f.element("message-scroll").scrollTop = 0; await f.advance(1);
    const historyCalls = f.calls.filter(call => /messages\?before=/.test(call.path));
    assert.equal(historyCalls.length, 3); assert.equal(f.element("messages").children.length, 0);
    assert.match(contents(f.element("empty-message")), /D’autres messages/);
    await f.advance(500); assert.equal(f.calls.filter(call => /messages\?before=/.test(call.path)).length, 3);
    await f.click("older-messages"); assert.equal(f.calls.filter(call => /messages\?before=/.test(call.path)).length, 4);
  } finally { await f.hide(); }
});

test("an automatic history response with a repeated cursor stops and a changed conversation rejects its late page", async () => {
  let delayed = false; const gate = pause();
  const { f, meta } = windowedHistoryFixture({ intercept(path) {
    if (path.includes("messages?before=")) {
      if (delayed) return gate.promise;
      const boundary = new URL(path, "https://example.invalid").searchParams.get("before");
      return response(200, { conversation: meta, messages: [], eventCursor: "800", hasMoreBefore: true, nextBefore: boundary, hasMoreAfter: true, nextAfter: "800" });
    }
  } });
  try {
    await flush(); f.element("message-scroll").scrollTop = 0;
    for (const h of f.element("message-scroll").events.get("wheel")) h({}); await f.advance(1);
    assert.equal(f.calls.filter(call => /messages\?before=/.test(call.path)).length, 1);
    await f.advance(500); assert.equal(f.calls.filter(call => /messages\?before=/.test(call.path)).length, 1);
    delayed = true; await f.click("older-messages"); await f.hide();
    gate.resolve(response(200, { conversation: meta, messages: [{ id: id(1), sequence: "1", sender: "peer", body: "Late private page", createdAt: now, deletedAt: null }], eventCursor: "800", hasMoreBefore: false, nextBefore: null })); await flush();
    assert.equal(f.element("workspace").hidden, true);
    assert.equal(contents(f.element("messages")).includes("Late private page"), false);
  } finally { await f.hide(); }
});

test("a latest-page response older than an observed deletion cannot reset the window or resurrect its body", async () => {
  const gate = pause(); let delay = false;
  const { f, meta } = windowedHistoryFixture({ intercept(path) { if (delay && path.endsWith("messages?limit=50")) return gate.promise; } });
  try {
    await flush(); const state = f.inspect().states.get(id(101)); delay = true;
    state.hasMoreAfter = true; state.nextAfter = "790"; await f.click("new-messages");
    f.context.__deleted = { ...state.messages.get("800"), body: null, deletedAt: now + 1000 };
    vm.runInContext('mergeEvents(currentState(), [{sequence:"801",kind:"delete",message:__deleted}],"801")', f.context);
    gate.resolve(response(200, { conversation: { ...meta, latestEventSequence: "800" }, messages: [{ ...f.context.__deleted, body: "Must never return", deletedAt: null }], eventCursor: "800", hasMoreBefore: true, nextBefore: "800", hasMoreAfter: false, nextAfter: null }));
    await flush(); assert.equal(state.eventCursor, "801"); assert.equal(state.messages.get("800").deletedAt, now + 1000);
    assert.equal(contents(f.element("messages")).includes("Must never return"), false);
  } finally { await f.hide(); }
});

test("offscreen message thumbnails wait for the viewport and are abandoned on hide", async () => {
  const fixture = windowedHistoryFixture({ count: 3, photoAt: 3, offscreenPhotos: true }); const { f } = fixture;
  try {
    await flush(); assert.equal(f.calls.filter(call => call.path.endsWith("/thumb")).length, 0);
    const photo = f.element("messages").querySelector(".photo-open"); assert.ok(photo);
    photo.syntheticRect = { top: 10, bottom: 70, height: 60 };
    for (const h of f.element("message-scroll").events.get("scroll")) h({}); await flush();
    assert.equal(f.calls.filter(call => call.path.endsWith("/thumb")).length, 1);
    await f.hide(); assert.equal(f.element("workspace").hidden, true);
    assert.equal(photo.querySelector("img")?.getAttribute("src") ?? null, null);
  } finally { fixture.restoreGeometry(); await f.hide(); }
});


test("a newer load cannot interleave with an unfinished older window request", async () => {
  const gate = pause(); let hold = false;
  const { f, meta } = windowedHistoryFixture({ intercept(path) { if (hold && path.includes("messages?before=")) return gate.promise; } });
  try {
    await flush(); const state = f.inspect().states.get(id(101)); state.hasMoreAfter = true; state.nextAfter = "800";
    hold = true; await f.click("older-messages"); const before = f.calls.filter(call => call.path.endsWith("messages?limit=50")).length;
    await f.click("new-messages");
    assert.equal(f.calls.filter(call => call.path.endsWith("messages?limit=50")).length, before);
    gate.resolve(response(200, { conversation: meta, messages: [{ id: id(10750), sequence: "750", sender: "peer", body: "Adjacent old row", createdAt: now, deletedAt: null }], eventCursor: "800", hasMoreBefore: true, nextBefore: "750", hasMoreAfter: true, nextAfter: "750" })); await flush();
    assert.equal(state.messages.has("750"), true); assert.equal(state.messages.has("800"), true);
  } finally { await f.hide(); }
});

test("an evicted deletion cannot be resurrected by a stale forward history page", async () => {
  let stale = false;
  const { f, meta } = windowedHistoryFixture({ intercept(path) {
    if (stale && /messages\?limit=50&after=/.test(path)) return response(200, { conversation: meta,
      messages: [{ id: id(10800), sequence: "800", sender: "me", body: "Deleted must stay absent", createdAt: now, deletedAt: null }],
      eventCursor: "800", hasMoreBefore: true, nextBefore: "800", hasMoreAfter: false, nextAfter: null });
  } });
  try {
    await flush(); const state = f.inspect().states.get(id(101));
    f.context.__deleted = { ...state.messages.get("800"), body: null, deletedAt: now + 1000 };
    vm.runInContext('mergeEvents(currentState(), [{sequence:"801",kind:"delete",message:__deleted}],"801")', f.context);
    for (let i = 0; i < 6; i++) await f.click("older-messages");
    assert.equal(state.messages.has("800"), false); assert.equal(state.historyTrimmed, true);
    stale = true; await f.click("newer-messages");
    assert.equal(state.messages.has("800"), false); assert.equal(state.eventCursor, "801");
    assert.equal(contents(f.element("messages")).includes("Deleted must stay absent"), false);
  } finally { await f.hide(); }
});


test("idle conversation cache is bounded while drafts and exact uncertain send identities stay pinned", async () => {
  const { f } = windowedHistoryFixture();
  try {
    await flush(); const states = f.inspect().states, current = states.get(id(101));
    const pending = { clientMessageId: "d".repeat(32), body: "Uncertain", status: "retry" };
    states.set(id(999), { ...current, id: id(999), draft: "Keep private draft", pending });
    for (let i = 200; i < 218; i++) states.set(id(i), { ...current, id: id(i), draft: "", pending: null });
    await f.context.selectConversation(id(101), { target: { sequence: "1", messageId: id(10001), conversationId: id(101) } }); await flush();
    assert.ok(states.size <= 8); assert.equal(states.get(id(999)).draft, "Keep private draft");
    assert.equal(states.get(id(999)).pending.clientMessageId, pending.clientMessageId); assert.ok(states.has(id(101)));
  } finally { await f.hide(); }
});


test("Tab and pointer activation preserve the history fallback while Home explicitly loads the focused history", async () => {
  const { f } = windowedHistoryFixture();
  try {
    await flush(); const scroll = f.element("message-scroll"), older = f.element("older-messages"); scroll.scrollTop = 0;
    for (const h of scroll.events.get("keydown")) h({ key: "Tab", target: scroll });
    for (const h of scroll.events.get("pointerdown")) h({ target: older });
    await f.advance(1);
    assert.equal(f.calls.filter(call => /messages\?before=/.test(call.path)).length, 0);
    assert.equal(older.hidden, false); assert.equal(older.disabled, false);
    let prevented = false;
    for (const h of scroll.events.get("keydown")) h({ key: "Home", target: scroll, preventDefault() { prevented = true; } });
    await f.advance(1); assert.equal(prevented, true);
    assert.ok(f.calls.some(call => /messages\?before=/.test(call.path)));
  } finally { await f.hide(); }
});


test("history gestures leave IME, browser shortcuts, descendant fields and pinch zoom native", async () => {
  const { f } = windowedHistoryFixture();
  try {
    await flush(); const scroll = f.element("message-scroll"); scroll.scrollTop = 77; let prevented = 0;
    for (const extra of [{ altKey: true }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { isComposing: true }, { keyCode: 229 }, { defaultPrevented: true }, { target: f.element("message-body") }]) {
      for (const h of scroll.events.get("keydown")) h({ key: "Home", target: scroll, preventDefault() { prevented++; }, ...extra });
    }
    for (const h of scroll.events.get("wheel")) { h({ ctrlKey: true }); h({ metaKey: true }); }
    for (const h of scroll.events.get("touchmove")) h({ touches: [{}, {}] });
    for (const h of scroll.events.get("pointerdown")) h({ target: scroll, pointerType: "touch" });
    await f.advance(1); assert.equal(prevented, 0); assert.equal(scroll.scrollTop, 77);
    assert.equal(f.calls.filter(call => /messages\?before=/.test(call.path)).length, 0);
    for (const h of scroll.events.get("keydown")) h({ key: "Home", target: scroll, preventDefault() { prevented++; } });
    await f.advance(1); assert.equal(prevented, 1); assert.ok(f.calls.some(call => /messages\?before=/.test(call.path)));
  } finally { await f.hide(); }
});

test("a mobile native photo picker retains the explicit choice through a delayed resume proof", async () => {
  for (const changeWhileHidden of [false, true]) {
    const proof = pause(); let holdProof = false, preparations = 0;
    const prepared = new Blob(["normalized small JPEG"], { type: "image/jpeg" });
    const f = harness({ prepare: async () => { preparations++; return prepared; }, intercept(path) {
      if (path === "/api/media/client/capabilities") return response(200, { enabled: true });
      if (holdProof && path === "/api/access/session") return proof.promise;
    } }); await flush();
    f.element("image-file").click = () => {}; await f.click("pick-image");
    const original = new Blob(["phone HEIC original"], { type: "image/heic" });
    await f.hide(); holdProof = true;
    if (!changeWhileHidden) await f.show();
    f.element("image-file").files = [original];
    for (const handler of f.element("image-file").events.get("change")) handler({}); await flush();
    const state = f.inspect().states.get(f.inspect().selected);
    assert.equal(state.imageDraft, null); assert.equal(preparations, 0);
    assert.equal(f.element("image-file").value, "");
    if (changeWhileHidden) await f.show();
    await f.send("Caption waits for selected photo"); assert.equal(posts(f).length, 0);
    holdProof = false; proof.resolve(response(200, structuredClone(f.state.currentSession))); await flush();
    assert.equal(state.imageDraft.file, original); assert.equal(state.imageDraft.prepared, prepared);
    assert.equal(preparations, 1); assert.ok(f.element("image-preview").querySelector("img"));
    assert.equal(f.calls.filter(call => call.options.method === "POST").length, 0);
  }
});

test("a native picker choice is discarded when resume proves another CSRF owner even for the same user", async () => {
  const proof = pause(); let holdProof = false, preparations = 0;
  const f = harness({ prepare: async file => { preparations++; return file; }, intercept(path) {
    if (path === "/api/media/client/capabilities") return response(200, { enabled: true });
    if (holdProof && path === "/api/access/session") return proof.promise;
  } }); await flush();
  f.element("image-file").click = () => {}; await f.click("pick-image"); await f.hide(); holdProof = true; await f.show();
  f.element("image-file").files = [new Blob(["selected by the prior owner"], { type: "image/heic" })];
  for (const handler of f.element("image-file").events.get("change")) handler({}); await flush();
  f.state.currentSession = session(1, "B".repeat(43)); holdProof = false;
  proof.resolve(response(200, structuredClone(f.state.currentSession))); await flush();
  assert.equal(f.inspect().sessionOwner.csrf, "B".repeat(43));
  assert.equal(f.inspect().states.get(f.inspect().selected).imageDraft, null);
  assert.equal(preparations, 0); assert.equal(f.calls.filter(call => call.options.method === "POST").length, 0);
});

test("a fifty-photo selection prepares only four visible previews and releases them when scrolling", async () => {
  let preparations = 0;
  const f = harness({ prepare: async () => { preparations++; return new Blob(["small prepared preview"], { type: "image/jpeg" }); },
    intercept: path => path === "/api/media/client/capabilities" ? response(200, { enabled: true }) : undefined }); await flush();
  f.element("image-file").files = Array.from({ length: 51 }, (_, index) => new Blob([`original ${index}`], { type: "image/heic" }));
  for (const handler of f.element("image-file").events.get("change")) handler({}); await flush();
  const batch = f.inspect().states.get(f.inspect().selected).photoBatch;
  assert.equal(batch.items.length, 50); assert.equal(preparations, 4); assert.equal(batch.items.filter(item => item.prepared).length, 4);
  const list = f.element("photo-batch-list"); list.syntheticRect = { left: 0, right: 400 };
  for (const [index, card] of [...list.children].entries()) card.syntheticRect = { left: (index - 10) * 100, right: (index - 9) * 100 };
  for (const handler of list.events.get("scroll")) handler({}); await flush();
  assert.equal(preparations, 8); assert.equal(batch.items.filter(item => item.prepared).length, 4);
  assert.deepEqual(batch.items.flatMap((item, index) => item.prepared ? [index] : []), [10, 11, 12, 13]);
  assert.equal(f.revoked.length, 4); assert.equal(f.calls.filter(call => call.options.method === "POST").length, 0);
});

test("an explicit upload429 uses bounded Retry-After while an uncertain message is never automatically repeated", async () => {
  let uploads = 0, sends = 0; const keys = [];
  const f = harness({ intercept(path, options) {
    if (path === "/api/media/client/capabilities") return response(200, { enabled: true });
    if (path === "/api/media/client/assets" && options.method === "POST") {
      uploads++;
      return uploads < 3 ? { ...response(429, { error: "try_again_later" }), headers: { get: name => name === "Retry-After" ? "1" : null } }
        : response(201, { asset: { id: id(909), thumbnailUrl: "/api/media/client/assets/" + id(909) + "/thumb" } });
    }
    if (path.startsWith("/api/media/client/conversations/") && path.endsWith("/messages") && options.method === "POST") {
      sends++; keys.push(JSON.parse(options.body).clientMessageId); throw new Error("message response lost");
    }
  } }); await flush();
  f.element("image-file").files = [new Blob(["original"], { type: "image/jpeg" })];
  for (const handler of f.element("image-file").events.get("change")) handler({}); await flush();
  await f.send("Caption"); assert.equal(uploads, 1); assert.equal(sends, 0);
  await f.advance(1000); assert.equal(uploads, 2); assert.equal(sends, 0);
  await f.advance(1000); assert.equal(uploads, 3); assert.equal(sends, 1);
  const pending = f.inspect().states.get(f.inspect().selected).pending;
  assert.equal(pending.mediaId, id(909)); assert.equal(pending.status, "retry");
  await f.advance(60000); assert.equal(uploads, 3); assert.equal(sends, 1);
  await f.click("retry-send"); assert.equal(uploads, 3); assert.equal(sends, 2); assert.equal(keys[0], keys[1]);
});

test("abandoning a stalled cloud photo read releases the preview queue for a newly proved owner", async () => {
  const read = pause(), input = new Uint8Array([11, 22, 33]);
  class CloudPhoto extends Blob { arrayBuffer() { return read.promise; } }
  const cloud = new CloudPhoto(["cloud placeholder"], { type: "image/jpeg" });
  const prepared = new Blob(["new owner normalized JPEG"], { type: "image/jpeg" });
  const f = harness({ prepare: (file, options) => file === cloud ? prepareImageUpload(file, options) : Promise.resolve(prepared),
    intercept: path => path === "/api/media/client/capabilities" ? response(200, { enabled: true }) : undefined }); await flush();
  f.element("image-file").files = [cloud]; for (const handler of f.element("image-file").events.get("change")) handler({}); await flush();
  await f.hide(); f.state.currentSession = session(2, "B".repeat(43)); await f.show();
  const next = new Blob(["new owner original"], { type: "image/png" });
  f.element("image-file").files = [next]; for (const handler of f.element("image-file").events.get("change")) handler({}); await flush();
  const state = f.inspect().states.get(f.inspect().selected);
  assert.equal(state.imageDraft.file, next); assert.equal(state.imageDraft.prepared, prepared);
  read.resolve(input.buffer); await flush();
  assert.deepEqual([...input], [0, 0, 0]); assert.equal(state.imageDraft.file, next);
  assert.equal(f.calls.filter(call => call.options.method === "POST").length, 0);
});

test("a failed uploaded-selection thumbnail retries only on a later render and rejects a late hidden request", async () => {
  const late = pause(); let attempts = 0, mode = "fail";
  const path = "/api/media/client/assets/" + id(1201) + "/thumb";
  const f = harness({ intercept(requestPath) {
    if (requestPath === "/api/media/client/capabilities") return response(200, { enabled: true });
    if (requestPath === path) {
      attempts++;
      if (mode === "fail") throw new Error("synthetic thumbnail network error");
      if (mode === "late") return late.promise;
      return photoResponse();
    }
  } }); await flush();
  const state = f.inspect().states.get(f.inspect().selected);
  state.photoBatch = createPhotoBatch([new Blob(["already acknowledged"])] , () => id(1200));
  const item = state.photoBatch.items[0]; item.file = null; item.mediaId = id(1201); item.asset = { id: id(1201), thumbnailUrl: path };
  vm.runInContext("renderMeta(currentState())", f.context); await flush();
  let image = f.element("photo-batch-list").querySelector("img");
  assert.equal(attempts, 1); assert.equal(image.dataset.assetId, undefined);
  await flush(); assert.equal(attempts, 1, "failure never schedules another attempt by itself");
  mode = "success"; vm.runInContext("renderMeta(currentState())", f.context); await flush();
  assert.equal(attempts, 2); assert.match(image.src, /^blob:/);
  // Clear the cached body, then leave one old request outstanding across hide.
  vm.runInContext("imageUrls.clear(); delete document.getElementById('photo-batch-list').querySelector('img').dataset.assetId", f.context);
  mode = "late"; vm.runInContext("renderMeta(currentState())", f.context); await flush(); assert.equal(attempts, 3);
  await f.hide(); assert.equal(image.dataset.assetId, undefined); assert.equal(image.src, "");
  mode = "success"; await f.show();
  image = f.element("photo-batch-list").querySelector("img");
  const resumedSource = image.src; assert.match(resumedSource, /^blob:/); assert.equal(attempts, 4);
  late.reject(new Error("old hidden request failed")); await flush();
  assert.equal(image.dataset.assetId, item.asset.id); assert.equal(image.src, resumedSource);
});

async function chooseSyntheticPhotos(f, files) {
  f.element("image-file").files = files;
  for (const handler of f.element("image-file").events.get("change")) handler({});
  await flush();
}

test("a captionless photo selection warns before leaving until explicitly removed", async () => {
  const f = harness({ intercept: path => path === "/api/media/client/capabilities" ? response(200, { enabled: true }) : undefined }); await flush();
  await chooseSyntheticPhotos(f, [new Blob(["photo one"]), new Blob(["photo two"])]);
  let prevented = false;
  const event = { preventDefault() { prevented = true; } };
  await f.event("beforeunload", event); assert.equal(prevented, true); assert.equal(event.returnValue, "");
  await f.click("photo-batch-clear"); prevented = false;
  await f.event("beforeunload", event); assert.equal(prevented, false);
  assert.equal(posts(f).length, 0);
});

test("a photo selection takes the edited caption after history failed before its first send", async () => {
  let failHistory = false, uploads = 0; const published = [];
  const f = harness({ intercept(path, options) {
    if (path === "/api/media/client/capabilities") return response(200, { enabled: true });
    if (failHistory && path.includes("/messages?")) return response(503, { error: "messaging_unavailable" });
    if (path === "/api/media/client/assets") return response(201, { asset: { id: id(1400 + uploads++) } });
    if (path.endsWith("/messages/batch")) { published.push(JSON.parse(options.body)); throw new Error("synthetic lost acknowledgement"); }
  } }); await flush();
  await chooseSyntheticPhotos(f, [new Blob(["photo one"]), new Blob(["photo two"])]);
  const state = f.inspect().states.get(f.inspect().selected); state.hasMoreAfter = true; failHistory = true;
  await f.send("Caption before failed history");
  assert.equal(state.photoBatch.started, false); assert.equal(published.length, 0); assert.equal(uploads, 0);
  failHistory = false; state.hasMoreAfter = false;
  await f.send("Edited caption to publish");
  assert.deepEqual(published[0].messages.map(item => item.caption), ["Edited caption to publish", ""]);
  const keys = published[0].messages.map(item => item.clientMessageId);
  await f.advance(60000); assert.equal(published.length, 1, "an uncertain POST is not repeated automatically");
  await f.send("Edited caption to publish");
  assert.deepEqual(published[1].messages.map(item => item.clientMessageId), keys);
  assert.equal(uploads, 2, "retry resolves the uploaded assets and original request keys");
});

test("a photo selection cannot publish while its old recoverable caption cannot be removed", async () => {
  const stored = persistentTabStore(); let writable = true, uploads = 0; const published = [];
  const store = { getItem: stored.getItem,
    setItem(key, value) { if (!writable) throw new Error("synthetic storage blocked"); stored.setItem(key, value); },
    removeItem(key) { if (!writable) throw new Error("synthetic storage blocked"); stored.removeItem(key); } };
  const f = harness({ draftStorage: store, intercept(path, options) {
    if (path === "/api/media/client/capabilities") return response(200, { enabled: true });
    if (path === "/api/media/client/assets") return response(201, { asset: { id: id(1500 + uploads++) } });
    if (path.endsWith("/messages/batch")) { published.push(JSON.parse(options.body)); throw new Error("synthetic lost acknowledgement"); }
  } }); await readyDraftFixture(f);
  await enterPersistentDraft(f, "Caption still recoverable");
  await chooseSyntheticPhotos(f, [new Blob(["photo one"]), new Blob(["photo two"])]);
  writable = false; await f.send("Caption still recoverable");
  const state = f.inspect().states.get(f.inspect().selected);
  assert.equal(published.length, 0); assert.equal(uploads, 0); assert.equal(state.photoBatch.started, false);
  assert.equal(f.element("message-body").disabled, false); assert.equal(f.element("message-body").value, "Caption still recoverable");
  assert.match(f.element("chat-status").textContent, /envoi n’a pas commencé/);
  const keys = state.photoBatch.items.map(item => item.clientMessageId);
  writable = true; await f.send("Caption still recoverable");
  assert.equal(published.length, 1); assert.deepEqual(published[0].messages.map(item => item.clientMessageId), keys);
  assert.deepEqual(JSON.parse([...stored.values.values()][0]).entries, [], "a lost media reply cannot resurrect its caption as a new text send");
});

test("photo sending waits for an offscreen preview before preparing another original", async () => {
  const deferred = pause(), files = Array.from({ length: 12 }, (_, index) => new Blob([`original ${index}`]));
  let active = 0, maximum = 0, preparations = 0, uploads = 0;
  const f = harness({ prepare: async file => {
    preparations++; active++; maximum = Math.max(maximum, active);
    try { if (file === files[8]) await deferred.promise; return new Blob(["normalized photo"], { type: "image/jpeg" }); }
    finally { active--; }
  }, intercept(path) {
    if (path === "/api/media/client/capabilities") return response(200, { enabled: true });
    if (path === "/api/media/client/assets") { uploads++; throw new Error("synthetic network interruption"); }
  } }); await flush();
  await chooseSyntheticPhotos(f, files); assert.equal(preparations, 4);
  const list = f.element("photo-batch-list"); list.syntheticRect = { left: 0, right: 400 };
  for (const [index, card] of list.children.entries()) card.syntheticRect = { left: (index - 8) * 100, right: (index - 7) * 100 };
  for (const handler of list.events.get("scroll")) handler({}); await flush(); assert.equal(preparations, 5);
  await f.send(""); assert.equal(preparations, 5); assert.equal(uploads, 0);
  deferred.resolve(); await flush();
  assert.equal(maximum, 1); assert.equal(uploads, 1); assert.equal(f.inspect().sendBusy, false);
});

test("a new single-photo send waits for preparation of a removed preview", async () => {
  const deferred = pause(), old = new Blob(["removed original"]), replacement = new Blob(["replacement original"]);
  let active = 0, maximum = 0, preparations = 0, uploads = 0;
  const f = harness({ prepare: async file => {
    preparations++; active++; maximum = Math.max(maximum, active);
    try { if (file === old) await deferred.promise; return new Blob(["normalized photo"], { type: "image/jpeg" }); }
    finally { active--; }
  }, intercept(path) {
    if (path === "/api/media/client/capabilities") return response(200, { enabled: true });
    if (path === "/api/media/client/assets") { uploads++; return response(413, {}); }
  } }); await flush();
  await chooseSyntheticPhotos(f, [old]); await f.click("cancel-image"); await chooseSyntheticPhotos(f, [replacement]);
  await f.send(""); assert.equal(preparations, 1); assert.equal(uploads, 0);
  deferred.resolve(); await flush();
  assert.ok(preparations >= 2, "the replacement can prepare again for its preview after a refused upload");
  assert.equal(maximum, 1); assert.equal(uploads, 1);
  assert.match(f.element("chat-status").textContent, /trop volumineuse pour le transfert/);
  assert.doesNotMatch(f.element("chat-status").textContent, /légende/);
  assert.equal(f.inspect().states.get(f.inspect().selected).pending, null);
});

test("single-photo retry reuses its normalized upload body after transient preview failure and a lost upload reply", async t => {
  for (const hideBeforeRetry of [false, true]) await t.test(hideBeforeRetry ? "same-owner visibility resume" : "same visible page", async () => {
    const original = new Blob(["synthetic camera original"], { type: "image/jpeg" });
    const normalized = new Blob(["synthetic normalized JPEG body"], { type: "image/jpeg" });
    let preparations = 0; const uploadedBodies = [], sentCommands = [];
    const f = harness({ prepare: async file => {
      preparations++;
      if (preparations === 1) throw Object.assign(new Error("transient preview read failure"), { code: "media_unavailable" });
      assert.equal(file, original, "an already normalized retry body must never return to preparation");
      return normalized;
    }, intercept(path, options) {
      if (path === "/api/media/client/capabilities") return response(200, { enabled: true });
      if (path === "/api/media/client/assets" && options.method === "POST") {
        uploadedBodies.push(options.body);
        if (uploadedBodies.length === 1) throw new Error("synthetic lost upload acknowledgement");
        return response(200, { asset: { id: id(1800) }, duplicate: true });
      }
      if (path.startsWith("/api/media/client/conversations/") && path.endsWith("/messages") && options.method === "POST") {
        const command = JSON.parse(options.body); sentCommands.push(command);
        return response(201, { message: { id: id(1801), sequence: "2", sender: "me", body: command.caption,
          clientMessageId: command.clientMessageId, createdAt: now, deletedAt: null } });
      }
    } }); await flush();
    await chooseSyntheticPhotos(f, [original]); assert.equal(preparations, 1); assert.equal(uploadedBodies.length, 0);
    await f.send("Keep this caption");
    const state = f.inspect().states.get(f.inspect().selected), key = state.pending?.clientMessageId;
    assert.equal(preparations, 2); assert.equal(uploadedBodies.length, 1); assert.equal(uploadedBodies[0], normalized);
    assert.equal(state.pending?.file, normalized); assert.equal(state.pending?.filePrepared, true); assert.equal(state.pending?.status, "retry");
    assert.equal(sentCommands.length, 0);
    if (hideBeforeRetry) { await f.hide(); await f.show(); }
    await f.advance(60000);
    assert.equal(preparations, 2); assert.equal(uploadedBodies.length, 1, "time and visibility never repeat an uncertain upload automatically");
    assert.equal(state.pending?.clientMessageId, key); assert.equal(state.pending?.filePrepared, true);
    await f.click("retry-send");
    assert.equal(preparations, 2); assert.equal(uploadedBodies.length, 2); assert.equal(uploadedBodies[1], uploadedBodies[0]);
    assert.equal(sentCommands.length, 1); assert.equal(sentCommands[0].clientMessageId, key);
    assert.equal(sentCommands[0].caption, "Keep this caption"); assert.equal(state.pending, null); assert.equal(state.imageDraft, null);
  });
});

test("a local photo preview failure remains visible after polling and an explicit preparation retry", async () => {
  let preparations = 0;
  const f = harness({ prepare: async () => {
    preparations++; throw Object.assign(new Error("synthetic cloud read unavailable"), { code: "media_unavailable" });
  }, intercept: path => path === "/api/media/client/capabilities" ? response(200, { enabled: true }) : undefined }); await flush();
  const original = new Blob(["synthetic camera original"], { type: "image/jpeg" });
  await chooseSyntheticPhotos(f, [original]);
  const state = f.inspect().states.get(f.inspect().selected), expected = "La photo n’a pas pu être préparée sur cet appareil. Réessaie cet envoi.";
  assert.equal(preparations, 1); assert.equal(state.imageDraft.previewError.code, "media_unavailable");
  assert.equal(f.element("image-preview").textContent, expected);
  assert.equal(f.element("image-draft-status").textContent, expected);
  assert.equal(f.element("image-draft-status").classList.contains("is-error"), true);
  await f.advance(3000);
  assert.equal(f.element("image-preview").textContent, expected); assert.equal(preparations, 1, "polling does not silently restart local preparation");
  await f.send("Preserve this caption"); assert.equal(preparations, 2); assert.equal(state.pending, null);
  await f.advance(3000);
  assert.equal(f.element("image-draft-status").textContent, expected); assert.equal(f.element("image-preview").textContent, expected);
  assert.equal(state.imageDraft.file, original); assert.equal(f.element("message-body").value, "Preserve this caption");
  assert.equal(f.calls.filter(call => call.options.method === "POST" && call.path.startsWith("/api/media/")).length, 0);
});

test("photo service and storage failures retain their HTTP diagnosis beside the selected photo", async t => {
  for (const status of [503, 507]) await t.test(String(status), async () => {
    let uploads = 0;
    const f = harness({ prepare: async () => new Blob(["normalized JPEG"], { type: "image/jpeg" }), intercept(path) {
      if (path === "/api/media/client/capabilities") return response(200, { enabled: true });
      if (path === "/api/media/client/assets") { uploads++; return response(status, { error: "media_unavailable" }); }
    } }); await flush();
    await chooseSyntheticPhotos(f, [new Blob(["synthetic original"], { type: "image/jpeg" })]); await f.send("Preserve this caption");
    const state = f.inspect().states.get(f.inspect().selected), key = state.pending.clientMessageId;
    const expected = status === 503 ? "Le service photo est momentanément indisponible. Réessaie cet envoi dans un moment." : "Le stockage des photos a atteint sa limite.";
    assert.equal(f.element("chat-status").textContent, expected); assert.equal(f.element("image-draft-status").textContent, expected);
    assert.equal(state.pending.photoError.status, status); assert.equal(state.pending.status, "retry");
    await f.advance(3000);
    assert.equal(f.element("image-draft-status").textContent, expected); assert.equal(uploads, 1);
    assert.equal(state.pending.clientMessageId, key); assert.equal(f.element("message-body").value, "Preserve this caption");
  });
});

const serverPreparationCapability = () => ({ enabled: true, preparation: { enabled: true, maxOriginalBytes: 134217728, maxOutputBytes: 2097152, maxPixels: 64000000 } });
function preparationReply(blob, { type = "image/jpeg", length = null, read = null, counts = null } = {}) {
  return { ok: true, status: 200, headers: { get: key => key.toLowerCase() === "content-type" ? type : key.toLowerCase() === "content-length" ? length : null },
    async blob() { if (counts) counts.blob++; return read ? await read() : blob; },
    async json() { if (counts) counts.json++; throw new Error("a prepared JPEG must not be parsed as JSON"); } };
}
async function preparedJpegFixture() {
  const { default: sharp } = await import("sharp");
  return new Blob([await sharp({ create: { width: 32, height: 24, channels: 3, background: { r: 110, g: 40, b: 80 } } }).jpeg().toBuffer()], { type: "image/jpeg" });
}
function requestOriginalPreparation(f, original, signal = null) {
  f.context.__preparationOriginal = original; f.context.__preparationSignal = signal;
  return vm.runInContext('request("/api/media/client/prepare",{state:currentState(),mutation:true,rawBody:__preparationOriginal,contentType:__preparationOriginal.type||"application/octet-stream",signal:__preparationSignal,photoPreparation:true})', f.context);
}

test("photo preparation sends only an allowed RAW extension hint and never a filename or an asset hint", async t => {
  const normalized = await preparedJpegFixture();
  for (const extension of ["dng", "nef", "arw", "cr2", "cr3", "raf", "rw2", "orf", "pef", "srw"]) await t.test(extension, async () => {
    const original = Object.assign(new Blob(["synthetic RAW original"], { type: "application/octet-stream" }), { name: `Private family photo.${extension.toUpperCase()}` });
    const f = harness({ intercept: path => path === "/api/media/client/prepare" ? preparationReply(normalized) : undefined }); await flush();
    await requestOriginalPreparation(f, original);
    const upload = f.calls.find(call => call.path.endsWith("/prepare"));
    assert.equal(upload.options.headers["X-Image-Format"], extension); assert.equal(upload.options.body, original);
    assert.equal(JSON.stringify(upload.options.headers).includes("Private family photo"), false);
  });
  for (const name of [undefined, "photo.jpg", "photo.tiff", "photo.mp4", "photo.nef.jpg", "photo.nef?download=1", "photo.nef\r\nX-Private: yes"]) await t.test(`no hint: ${JSON.stringify(name)}`, async () => {
    const original = Object.assign(new Blob(["synthetic original"], { type: "image/tiff" }), name == null ? {} : { name });
    const f = harness({ intercept: path => path === "/api/media/client/prepare" ? preparationReply(normalized) : undefined }); await flush();
    await requestOriginalPreparation(f, original);
    assert.equal(f.calls.find(call => call.path.endsWith("/prepare")).options.headers["X-Image-Format"], undefined);
  });
  await t.test("stored asset", async () => {
    const f = harness({ intercept: path => path === "/api/media/client/assets" ? response(200, { asset: { id: id(1950) } }) : undefined }); await flush();
    f.context.__preparationOriginal = Object.assign(normalized, { name: "Private family photo.NEF" });
    await vm.runInContext('request("/api/media/client/assets",{state:currentState(),mutation:true,rawBody:__preparationOriginal,contentType:"image/jpeg"})', f.context);
    assert.equal(f.calls.find(call => call.path.endsWith("/assets")).options.headers["X-Image-Format"], undefined);
  });
});

test("original-photo preparation reads only a valid bounded JPEG and preserves non-OK JSON errors", async t => {
  await t.test("JPEG response and owner proofs", async () => {
    const normalized = await preparedJpegFixture(), counts = { blob: 0, json: 0 };
    const f = harness({ intercept: path => path === "/api/media/client/prepare" ? preparationReply(normalized, { length: String(normalized.size), counts }) : undefined }); await flush();
    const original = new Blob(["synthetic original with no MIME"]), before = f.calls.length;
    assert.equal(await requestOriginalPreparation(f, original), normalized);
    const calls = f.calls.slice(before), upload = calls.find(call => call.path.endsWith("/prepare"));
    assert.equal(upload.options.body, original); assert.equal(upload.options.headers["Content-Type"], "application/octet-stream");
    assert.equal(upload.options.headers["X-CSRF-Token"], session().csrf); assert.equal(upload.options.cache, "no-store");
    assert.equal(calls.filter(call => call.path === "/api/access/session").length, 2);
    assert.deepEqual(counts, { blob: 1, json: 0 });
  });
  for (const status of [413, 415, 422, 429, 503]) await t.test(`HTTP${status}`, async () => {
    let json = 0, blob = 0;
    const f = harness({ intercept: path => path === "/api/media/client/prepare" ? { ok: false, status,
      headers: { get: key => key.toLowerCase() === "retry-after" ? "5" : null },
      json: async () => { json++; return { error: "synthetic_server_code" }; }, blob: async () => { blob++; throw new Error("refused response body must not become a photo"); } } : undefined }); await flush();
    await assert.rejects(requestOriginalPreparation(f, new Blob(["original"])), error => error.status === status && error.code === "synthetic_server_code" && error.retryAfter === 5);
    assert.equal(json, 1); assert.equal(blob, 0);
  });
  for (const invalid of ["type", "declared size", "empty", "oversized body"]) await t.test(invalid, async () => {
    const blob = new Blob([invalid === "empty" ? "" : invalid === "oversized body" ? new Uint8Array(2097153) : "synthetic body"], { type: "image/jpeg" });
    const counts = { blob: 0, json: 0 };
    const f = harness({ intercept: path => path === "/api/media/client/prepare" ? preparationReply(blob, { counts, type: invalid === "type" ? "image/png" : "image/jpeg", length: invalid === "declared size" ? "2097153" : null }) : undefined }); await flush();
    await assert.rejects(requestOriginalPreparation(f, new Blob(["original"])), error => error.code === "media_preparation_unavailable");
    assert.equal(counts.json, 0); assert.equal(counts.blob, ["empty", "oversized body"].includes(invalid) ? 1 : 0);
  });
});

test("chat preview and inline single preparation use the advertised fallback and keep its exact upload body", async t => {
  for (const inline of [false, true]) await t.test(inline ? "inline after a preview failure" : "selected preview", async () => {
    const normalized = await preparedJpegFixture(), originals = [], uploads = [], messages = []; let preparations = 0;
    const f = harness({ prepare: async (file, options) => {
      preparations++; if (inline && preparations === 1) throw Object.assign(new Error("synthetic transient local read failure"), { code: "media_unavailable" });
      return prepareImageUpload(file, options);
    }, intercept(path, options) {
      if (path === "/api/media/client/capabilities") return response(200, serverPreparationCapability());
      if (path === "/api/media/client/prepare") { originals.push(options.body); return preparationReply(normalized); }
      if (path === "/api/media/client/assets") {
        uploads.push(options.body); if (uploads.length === 1) throw new Error("synthetic lost stored-upload acknowledgement");
        return response(200, { asset: { id: id(1900) }, duplicate: true });
      }
      if (path.includes("/api/media/client/conversations/") && path.endsWith("/messages")) {
        const command = JSON.parse(options.body); messages.push(command);
        return response(201, { message: { id: id(1901), sequence: "2", sender: "me", body: command.caption, clientMessageId: command.clientMessageId, createdAt: now, deletedAt: null } });
      }
    } }); await flush();
    const original = new Blob(["synthetic raster original"], { type: "image/tiff" }); await chooseSyntheticPhotos(f, [original]);
    assert.equal(originals.length, inline ? 0 : 1); assert.equal(uploads.length, 0, "preparation does not store an asset or send a message");
    await f.send("Keep the fallback caption");
    const state = f.inspect().states.get(f.inspect().selected), key = state.pending.clientMessageId;
    assert.deepEqual(originals, [original]); assert.equal(uploads[0], normalized); assert.equal(state.pending.filePrepared, true);
    await f.advance(3000); assert.equal(originals.length, 1); assert.equal(uploads.length, 1);
    await f.click("retry-send");
    assert.equal(originals.length, 1); assert.equal(preparations, inline ? 2 : 1); assert.equal(uploads[1], normalized);
    assert.equal(messages.length, 1); assert.equal(messages[0].clientMessageId, key); assert.equal(messages[0].caption, "Keep the fallback caption");
  });
});

test("a batch prepares an original beyond its visible previews without changing batch identity or order", async () => {
  const normalized = await preparedJpegFixture(), originals = [], uploads = [], commands = [];
  const f = harness({ prepare: prepareImageUpload, intercept(path, options) {
    if (path === "/api/media/client/capabilities") return response(200, serverPreparationCapability());
    if (path === "/api/media/client/prepare") { originals.push(options.body); return preparationReply(normalized); }
    if (path === "/api/media/client/assets") { uploads.push(options.body); return response(201, { asset: { id: id(2000 + uploads.length) } }); }
    if (path.endsWith("/messages/batch")) {
      const values = JSON.parse(options.body).messages; commands.push(...values);
      return response(200, { results: values.map((value, index) => ({ clientMessageId: value.clientMessageId, duplicate: false,
        message: { id: id(2100 + index), sequence: String(2 + index), sender: "me", body: value.caption, clientMessageId: value.clientMessageId, createdAt: now, deletedAt: null } })) });
    }
  } }); await flush();
  const files = Array.from({ length: 5 }, (_, index) => new Blob([`original ${index}`], { type: "image/tiff" })); await chooseSyntheticPhotos(f, files);
  const state = f.inspect().states.get(f.inspect().selected), keys = state.photoBatch.items.map(item => item.clientMessageId);
  assert.equal(originals.length, 4); assert.equal(uploads.length, 0);
  await f.send("One batch caption");
  assert.deepEqual(originals, files); assert.equal(uploads.length, 5); assert.ok(uploads.every(value => value === normalized));
  assert.deepEqual(commands.map(value => value.clientMessageId), keys); assert.deepEqual(commands.map(value => value.caption), ["One batch caption", "", "", "", ""]);
  assert.equal(state.photoBatch, null);
});

test("preparation fallback refuses old owner or CSRF selections before POST and before adopting returned bytes", async t => {
  for (const boundary of ["before POST", "binary response"]) for (const changed of ["account", "CSRF"]) await t.test(`${boundary}: ${changed}`, async () => {
    const gate = pause(), normalized = await preparedJpegFixture(); let blocked = false, posted = 0;
    const f = harness({ prepare: (file, options) => options.convert(file, { signal: options.signal }), intercept(path) {
      if (path === "/api/media/client/capabilities") return response(200, serverPreparationCapability());
      if (blocked && boundary === "before POST" && path === "/api/access/session") return gate.promise;
      if (path === "/api/media/client/prepare") { posted++; return preparationReply(normalized, { read: boundary === "binary response" ? () => gate.promise : null }); }
    } }); await flush(); blocked = true;
    await chooseSyntheticPhotos(f, [new Blob(["old owner original"], { type: "image/tiff" })]);
    const next = changed === "account" ? session(2, "B".repeat(43)) : session(1, "B".repeat(43));
    f.state.currentSession = next; blocked = false; gate.resolve(boundary === "before POST" ? response(200, next) : normalized); await flush();
    assert.equal(posted, boundary === "before POST" ? 0 : 1); assert.equal(f.createdUrls.length, 0);
    assert.equal(f.inspect().sessionOwner.csrf, next.csrf); assert.equal(f.inspect().sessionOwner.id, next.user.id);
    assert.equal(f.inspect().states.get(f.inspect().selected).imageDraft, null);
    assert.equal(f.calls.filter(call => call.path === "/api/media/client/assets").length, 0);
  });
});

test("a removed or hidden selection cannot start a preparation POST after its delayed owner proof", async t => {
  for (const action of ["remove", "hide"]) await t.test(action, async () => {
    const proof = pause(), normalized = await preparedJpegFixture(); let block = false, posted = 0;
    const f = harness({ prepare: (file, options) => options.convert(file, { signal: options.signal }), intercept(path) {
      if (path === "/api/media/client/capabilities") return response(200, serverPreparationCapability());
      if (block && path === "/api/access/session") return proof.promise;
      if (path === "/api/media/client/prepare") { posted++; return preparationReply(normalized); }
    } }); await flush(); block = true;
    await chooseSyntheticPhotos(f, [new Blob(["selected original"], { type: "image/tiff" })]);
    if (action === "remove") await f.click("cancel-image"); else await f.hide();
    block = false; proof.resolve(response(200, session())); await flush();
    assert.equal(posted, 0); assert.equal(f.createdUrls.length, 0);
    assert.equal(f.calls.filter(call => call.path === "/api/media/client/assets").length, 0);
  });
});

test("hiding aborts preparation transport and a late binary reply cannot create a preview", async () => {
  const binary = pause(), normalized = await preparedJpegFixture(); let signal;
  const f = harness({ prepare: (file, options) => options.convert(file, { signal: options.signal }), intercept(path, options) {
    if (path === "/api/media/client/capabilities") return response(200, serverPreparationCapability());
    if (path === "/api/media/client/prepare") { signal = options.signal; return preparationReply(normalized, { read: () => binary.promise }); }
  } }); await flush();
  await chooseSyntheticPhotos(f, [new Blob(["selected original"], { type: "image/tiff" })]); assert.equal(signal.aborted, false);
  await f.hide(); assert.equal(signal.aborted, true); binary.resolve(normalized); await flush();
  assert.equal(f.createdUrls.length, 0); assert.equal(f.element("workspace").hidden, true);
  assert.equal(f.calls.filter(call => call.path === "/api/media/client/assets").length, 0);
});

test("lost preparation acknowledgement is not repeated by polling and HTTP errors retain their codes", async t => {
  for (const failure of ["network", 422, 429, 503]) await t.test(String(failure), async () => {
    let posts = 0;
    const f = harness({ prepare: prepareImageUpload, intercept(path) {
      if (path === "/api/media/client/capabilities") return response(200, serverPreparationCapability());
      if (path === "/api/media/client/prepare") { posts++; if (failure === "network") throw new Error("synthetic lost preparation reply"); return response(failure, { error: "synthetic_preparation_error" }); }
    } }); await flush();
    await chooseSyntheticPhotos(f, [new Blob(["selected original"], { type: "image/tiff" })]);
    const error = f.inspect().states.get(f.inspect().selected).imageDraft.previewError;
    assert.ok(error); if (failure !== "network") { assert.equal(error.status, failure); assert.equal(error.code, "synthetic_preparation_error"); }
    await f.advance(3000); assert.equal(posts, 1);
    assert.equal(f.calls.filter(call => call.path === "/api/media/client/assets").length, 0);
  });
});

test("current authorization failures from preparation close the client instead of installing returned data", async t => {
  for (const status of [401, 403]) await t.test(String(status), async () => {
    const f = harness({ prepare: (file, options) => options.convert(file, { signal: options.signal }), intercept(path) {
      if (path === "/api/media/client/capabilities") return response(200, serverPreparationCapability());
      if (path === "/api/media/client/prepare") return response(status, { error: "request_rejected" });
    } }); await flush(); await chooseSyntheticPhotos(f, [new Blob(["selected original"], { type: "image/tiff" })]);
    assert.equal(f.createdUrls.length, 0); assert.equal(f.inspect().sessionOwner, null); assert.deepEqual(f.redirects, ["/access"]);
  });
});

test("chat conversion is opt-in and respects the advertised original limit before transferring bytes", async t => {
  for (const advertised of [false, true]) await t.test(advertised ? "original exceeds the advertised limit" : "legacy media capability", async () => {
    let posts = 0, callback;
    const f = harness({ prepare: async (file, options) => {
      callback = options.convert;
      return callback ? callback(file, { signal: options.signal }) : new Blob(["locally normalized JPEG"], { type: "image/jpeg" });
    }, intercept(path) {
      if (path === "/api/media/client/capabilities") return response(200, advertised
        ? { enabled: true, preparation: { enabled: true, maxOriginalBytes: 4, maxOutputBytes: 2097152, maxPixels: 64000000 } }
        : { enabled: true });
      if (path === "/api/media/client/prepare") { posts++; throw new Error("unavailable conversion must not be requested"); }
    } }); await flush();
    await chooseSyntheticPhotos(f, [new Blob(["longer than the advertised original limit"], { type: "image/tiff" })]);
    assert.equal(posts, 0); assert.equal(typeof callback, advertised ? "function" : "undefined");
    const draft = f.inspect().states.get(f.inspect().selected).imageDraft;
    if (advertised) assert.equal(draft.previewError.code, "image_source_too_large");
    else assert.equal(draft.prepared.type, "image/jpeg");
  });
});

test("the advertised 128MiB fallback accepts an original beyond the former 32MiB boundary", async () => {
  const normalized = await preparedJpegFixture(); let posted = null;
  const f = harness({ prepare: (file, options) => options.convert(file, { signal: options.signal }), intercept(path, options) {
    if (path === "/api/media/client/capabilities") return response(200, serverPreparationCapability());
    if (path === "/api/media/client/prepare") { posted = options.body; return preparationReply(normalized); }
  } }); await flush();
  const original = new Blob([new Uint8Array(33554433)], { type: "image/tiff" });
  await chooseSyntheticPhotos(f, [original]);
  assert.equal(posted, original); assert.equal(posted.size, 33554433);
  assert.equal(f.inspect().states.get(f.inspect().selected).imageDraft.prepared, normalized);
  assert.equal(f.calls.filter(call => call.path === "/api/media/client/assets").length, 0);
});

test("a real JPEG labelled video/mp4 reaches photo preparation and never opens a client video route", async () => {
  const normalized = await preparedJpegFixture(); let preparedOriginal = null, uploaded = null;
  const original = new Blob([await normalized.arrayBuffer()], { type: "video/mp4" });
  const f = harness({ prepare: async file => { preparedOriginal = file; return normalized; }, intercept(path, options) {
    if (path === "/api/media/client/capabilities") return response(200, serverPreparationCapability());
    if (path === "/api/media/client/assets") { uploaded = options.body; return response(201, { asset: { id: id(2200) } }); }
    if (path.includes("/api/media/client/conversations/") && path.endsWith("/messages")) {
      const command = JSON.parse(options.body);
      return response(201, { message: { id: id(2201), sequence: "2", sender: "me", body: command.caption, clientMessageId: command.clientMessageId, createdAt: now, deletedAt: null } });
    }
  } }); await flush(); await chooseSyntheticPhotos(f, [original]);
  assert.equal(preparedOriginal, original); assert.equal(f.inspect().states.get(f.inspect().selected).imageDraft.prepared, normalized);
  assert.equal(f.inspect().states.get(f.inspect().selected).videoDraft, null);
  await f.send("Mislabeled photo caption"); assert.equal(uploaded, normalized);
  assert.equal(f.calls.find(call => call.path === "/api/media/client/assets").options.headers["Content-Type"], "image/jpeg");
  assert.equal(f.calls.filter(call => call.path.startsWith("/api/video/")).length, 0);
});

test("a real MP4 selected as a photo stays on image preparation and an image-format refusal never stores or sends it", async () => {
  const bytes = Buffer.from(await readFile(new URL("fixtures/video-decodable.mp4.base64", import.meta.url), "utf8"), "base64");
  let sentOriginal = null;
  const f = harness({ prepare: prepareImageUpload, intercept(path, options) {
    if (path === "/api/media/client/capabilities") return response(200, serverPreparationCapability());
    if (path === "/api/media/client/prepare") { sentOriginal = options.body; return response(415, { error: "media_format" }); }
  } }); await flush();
  const video = new Blob([bytes], { type: "video/mp4" }); await chooseSyntheticPhotos(f, [video]);
  const state = f.inspect().states.get(f.inspect().selected);
  assert.equal(sentOriginal, video); assert.equal(state.imageDraft.previewError.status, 415); assert.equal(state.imageDraft.previewError.code, "media_format");
  assert.equal(state.imageDraft.prepared, undefined); assert.equal(state.videoDraft, null);
  assert.equal(f.calls.filter(call => call.options.method === "POST" && call.path !== "/api/media/client/prepare").length, 0);
  assert.equal(f.calls.filter(call => call.path.startsWith("/api/video/")).length, 0);
});

test("a current preparation CSRF refusal refreshes the owner without repeating the conversion", async () => {
  let posts = 0;
  const f = harness({ prepare: (file, options) => options.convert(file, { signal: options.signal }), intercept(path) {
    if (path === "/api/media/client/capabilities") return response(200, serverPreparationCapability());
    if (path === "/api/media/client/prepare") { posts++; return response(403, { error: "csrf_failed" }); }
  } }); await flush(); await chooseSyntheticPhotos(f, [new Blob(["selected original"], { type: "image/tiff" })]);
  assert.deepEqual(f.redirects, []); assert.equal(f.inspect().sessionOwner.csrf, session().csrf);
  assert.equal(f.inspect().states.get(f.inspect().selected).imageDraft.previewError.code, "csrf_failed");
  await f.advance(3000); assert.equal(posts, 1); assert.deepEqual(f.redirects, []);
});

test("profile preparation uses account ownership across conversation selection and same-owner visibility resume", async t => {
  for (const role of ["client", "admin"]) await t.test(role, async () => {
    const binary = pause(), normalized = await preparedJpegFixture(); let adapter, hold = true, posted = 0;
    const f = harness({ currentSession: session(1, "A".repeat(43), role), profileFactory(value) { adapter = value; return { suspend() {}, resume() {}, destroy() {} }; },
      intercept(path, options) {
        if (path === `/api/chat/${role}/capabilities`) return response(200, { enabled: true, profile: { enabled: true, avatars: true } });
        if (path === `/api/media/${role}/capabilities`) return response(200, serverPreparationCapability());
        if (path === `/api/media/${role}/prepare`) { posted++; assert.equal(options.headers["X-Image-Format"], "nef"); return preparationReply(normalized, { read: hold ? () => binary.promise : null }); }
      } }); await flush();
    assert.equal(typeof adapter.convertImage, "function"); const original = Object.assign(new Blob(["profile original"], { type: "image/tiff" }), { name: "Private profile photo.NEF" });
    const converting = adapter.convertImage(original, { signal: new AbortController().signal }); await flush();
    vm.runInContext("selectionEpoch += 1", f.context); binary.resolve(normalized);
    assert.equal(await converting, normalized, "the account profile is independent from the selected conversation");
    await f.hide(); await f.show(); hold = false;
    assert.equal(await adapter.convertImage(original, { signal: new AbortController().signal }), normalized, "a resumed profile takes a fresh visibility ticket");
    assert.equal(posted, 2); assert.equal(f.calls.filter(call => call.path === `/api/media/${role}/assets`).length, 0);
  });
});

test("an old profile conversion callback cannot upload after account or CSRF replacement", async t => {
  for (const changed of ["account", "CSRF"]) await t.test(changed, async () => {
    let adapter, posted = 0;
    const f = harness({ profileFactory(value) { adapter = value; return { suspend() {}, resume() {}, destroy() {} }; }, intercept(path) {
      if (path === "/api/chat/client/capabilities") return response(200, { enabled: true, profile: { enabled: true, avatars: true } });
      if (path === "/api/media/client/capabilities") return response(200, serverPreparationCapability());
      if (path === "/api/media/client/prepare") { posted++; throw new Error("an old profile must not post a new original"); }
    } }); await flush(); const old = adapter;
    await f.hide(); f.state.currentSession = changed === "account" ? session(2, "B".repeat(43)) : session(1, "B".repeat(43)); await f.show();
    await assert.rejects(async () => old.convertImage(new Blob(["old profile original"]), { signal: new AbortController().signal }), error => error.stale === true);
    assert.equal(posted, 0); assert.equal(f.inspect().sessionOwner.csrf, "B".repeat(43));
  });
});

test("admin typing stays local with and without a cached contact avatar, while keeping the draft and send validation", async () => {
  for (const avatar of [true, false]) {
    const store = persistentTabStore();
    const f = harness({ currentSession: session(1, "A".repeat(43), "admin"), draftStorage: store,
      intercept: path => path === "/api/chat/admin/capabilities" ? response(200, { enabled: true, profile: { enabled: true, avatars: true } })
        : path.includes("/avatar?v=1") ? avatarResponse() : undefined });
    const conversation = f.conversation();
    if (avatar) conversation.peerAvatar = { version: "1", url: `/api/profile/admin/conversations/${conversation.id}/avatar?v=1` };
    await readyDraftFixture(f);
    await f.context.selectConversation(conversation.id); await flush();
    const contact = f.element("conversations").firstChild, before = f.calls.length;
    assert.equal(Boolean(contact.querySelector("img")), avatar);
    for (let i = 1; i <= 300; i++) await enterPersistentDraft(f, "a".repeat(i));
    assert.equal(f.calls.length, before);
    assert.equal(f.element("conversations").firstChild, contact);
    assert.equal(f.element("send").disabled, false);
    assert.ok([...store.values.values()].some(value => value.includes("a".repeat(300))));
    await enterPersistentDraft(f, "  ");
    assert.equal(f.element("send").disabled, true);
  }
});

test("admin navigation reuses authorized inbox avatars and hides and revokes them when the tab is hidden", async () => {
  const f = harness({ currentSession: session(1, "A".repeat(43), "admin"),
    intercept: path => path === "/api/chat/admin/capabilities" ? response(200, { enabled: true, profile: { enabled: true, avatars: true } })
      : path.includes("/avatar?v=1") ? avatarResponse() : undefined });
  const conversation = f.conversation();
  conversation.peerAvatar = { version: "1", url: `/api/profile/admin/conversations/${conversation.id}/avatar?v=1` };
  await readyDraftFixture(f); await flush();
  const url = f.element("conversations").querySelector("img").src;
  await f.context.selectConversation(conversation.id); await flush();
  assert.equal(f.element("peer-avatar").querySelector("img").src, url);
  await f.click("back-to-inbox");
  assert.equal(f.element("conversations").querySelector("img").src, url);
  assert.equal(f.calls.filter(call => call.path.includes("/avatar?v=1")).length, 1);
  await f.hide();
  assert.ok(f.revoked.includes(url));
  assert.equal(f.element("conversations").querySelectorAll("img").length, 0);
});

test("photo panels load only nearby thumbnails, drop queued work on close and ignore late intersections", async () => {
  for (const kind of ["gallery", "library"]) {
    const held = pause();
    const f = harness({ intercept: path => {
      if (path === "/api/media/client/capabilities") return response(200, { enabled: true });
      if (path.includes("/gallery?") || path.includes("/assets?")) {
        const items = Array.from({ length: 50 }, (_, i) => {
          const messageId = id(800 + i), photo = photoFixture(f, { messageId });
          return { ...photo, messageId, media: { ...photo.media, id: id(900 + i) } };
        });
        return response(200, { items, assets: items.map(item => ({ ...item.media, createdAt: now })), hasMore: false });
      }
      if (path.endsWith("/thumb")) return held.promise;
    } });
    await readyDraftFixture(f);
    let watch;
    f.context.IntersectionObserver = class {
      constructor(callback, options) {
        this.targets = new Set(); this.callback = callback;
        if (options.root === f.element("media-dialog")) watch = this;
      }
      observe(target) { this.targets.add(target); }
      unobserve(target) { this.targets.delete(target); }
      disconnect() { this.targets.clear(); }
    };
    await f.click("open-" + kind);
    const reads = () => f.calls.filter(call => call.path.endsWith("/thumb")).length;
    assert.equal(reads(), 0); assert.equal(watch.targets.size, 50);
    const entries = [...watch.targets].map((target, i) => ({ target, isIntersecting: i < 9 }));
    watch.callback(entries); await flush();
    assert.equal(reads(), 4);
    await f.click("close-media");
    assert.equal(watch.targets.size, 0);
    watch.callback(entries.map(entry => ({ ...entry, isIntersecting: true })));
    held.resolve(photoResponse()); await flush();
    assert.equal(reads(), 4);
    assert.equal(f.element("media-grid").children.length, 0);
  }
});

const rateLimited = (seconds = 11) => ({ ...response(429, { error: "try_again_later" }),
  headers: { get: name => name === "Retry-After" ? String(seconds) : null } });

test("session or send 429 distinguishes an unsent text from lost confirmation and preserves the exact retry key", async () => {
  for (const phase of ["before", "send", "after"]) {
    let armed = false, dispatched = false, message;
    const f = harness({ intercept(path, options) {
      if (!armed) return;
      if (path.endsWith("/messages") && options.method === "POST") {
        dispatched = true;
        const { body, clientMessageId } = JSON.parse(options.body);
        message = { id: id(990), sequence: "2", sender: "me", body, clientMessageId, createdAt: now, deletedAt: null };
        if (phase === "send") return rateLimited();
        return response(201, { message });
      }
      if (path.endsWith("/session") && (phase === "before" || (phase === "after" && dispatched))) return rateLimited();
    } });
    await readyDraftFixture(f); armed = true;
    await f.send("One synthetic message");
    const count = phase === "before" ? 0 : 1;
    assert.equal(posts(f).length, count);
    const key = f.inspect().states.get(f.inspect().selected).pending.clientMessageId;
    assert.match(contents(f.element("chat-status")), phase === "after" ? /Confirmation en attente/ : /Non envoyé/);
    assert.match(contents(f.element("chat-status")), /11 s/);
    assert.equal(f.element("message-body").value, "One synthetic message");
    const initial = f.calls.length; armed = false;
    await f.click("retry-send"); await f.advance(10000);
    assert.equal(posts(f).length, count);
    if (phase !== "send") assert.equal(f.calls.length, initial, "no automatic calls during a session cooldown");
    await f.advance(1000);
    assert.equal(posts(f).length, count, "no automatic resend at expiry");
    await f.click("retry-send");
    assert.equal(posts(f).length, count + 1);
    assert.equal(JSON.parse(posts(f).at(-1).options.body).clientMessageId, key);
    assert.equal(f.inspect().states.get(f.inspect().selected).pending, null);
  }
});

test("a throttled thumbnail waits, does not suspend text and retries only once while visible", async () => {
  let reads = 0;
  const f = harness({ intercept(path) {
    if (path === "/api/media/client/capabilities") return response(200, { enabled: true });
    if (path.endsWith("/messages?limit=50")) return response(200, { conversation: f.conversation(), messages: [photoFixture(f)], eventCursor: "1", hasMoreBefore: false });
    if (path.endsWith("/thumb")) { reads++; return rateLimited(9); }
  } });
  await readyDraftFixture(f); await flush(); assert.equal(reads, 1);
  await f.send("Still available"); assert.equal(posts(f).length, 1);
  await f.advance(8900); assert.equal(reads, 1);
  await f.advance(4000); assert.equal(reads, 2);
  await f.advance(24000); assert.equal(reads, 2);
});

test("a temporary media capability refusal recovers in the current conversation after Retry-After", async () => {
  let probes = 0;
  const f = harness({ intercept(path) {
    if (path === "/api/media/client/capabilities") return ++probes === 1 ? rateLimited(8) : response(200, { enabled: true });
  } });
  await readyDraftFixture(f); assert.equal(f.element("open-gallery").hidden, true);
  await f.advance(7900); assert.equal(probes, 1);
  await f.advance(2200); assert.equal(probes, 2); assert.equal(f.element("open-gallery").hidden, false);
  await f.advance(12000); assert.equal(probes, 2);
});

test("initial session throttling delays reconnection, with no automatic POST", async () => {
  let probes = 0;
  const f = harness({ intercept(path) {
    if (path.endsWith("/session") && ++probes === 1) return rateLimited(12);
  } });
  await flush(); await f.advance(11999); assert.equal(probes, 1); assert.equal(f.inspect().ready, false);
  await f.advance(1); await readyDraftFixture(f); assert.equal(posts(f).length, 0);
});

test("nearby gallery responses share only a proof that has not left the browser yet", async () => {
  const reads = Array.from({ length: 4 }, pause);
  let index = 0;
  const f = harness({ intercept(path) {
    if (path === "/api/media/client/capabilities") return response(200, { enabled: true });
    if (path.includes("/gallery?")) return response(200, { hasMore: false, items: reads.map((_, i) => {
      const messageId = id(900 + i);
      return { ...photoFixture(f, { messageId }), messageId };
    }) });
    if (path.endsWith("/thumb")) return reads[index++].promise;
  } });
  await readyDraftFixture(f); await f.click("open-gallery");
  assert.equal(index, 4);
  const proofs = () => f.calls.filter(call => call.path.endsWith("/session")).length;
  const before = proofs();
  for (const read of reads) {
    read.resolve(photoResponse()); await flush(); await f.advance(2);
  }
  assert.equal(proofs(), before);
  assert.equal(f.element("media-grid").querySelectorAll("img").length, 0);
  await f.advance(25);
  assert.equal(proofs() - before, 2, "one fresh check for headers and a newer one for bytes");
  assert.equal(f.element("media-grid").querySelectorAll("img").length, 4);
});

test("an event reconciles a committed POST after a session 429 without resending the text", async () => {
  let stored, wait = true;
  const f = harness({ intercept(path, options) {
    if (path.endsWith("/messages") && options.method === "POST") {
      const { body, clientMessageId } = JSON.parse(options.body);
      stored = { id: id(990), sequence: "2", sender: "me", body, clientMessageId, createdAt: now, deletedAt: null };
      return response(201, { message: stored });
    }
    if (stored && path.endsWith("/session") && wait) return rateLimited(5);
    if (stored && path.includes("/events?")) return response(200, {
      conversation: { ...f.conversation(), latestSequence: "2", latestEventSequence: "2" },
      events: [{ sequence: "2", kind: "message", message: stored }], nextCursor: "2", hasMore: false,
    });
  } });
  await readyDraftFixture(f); await f.send("Recorded once");
  assert.match(contents(f.element("chat-status")), /Confirmation en attente/);
  wait = false; await f.advance(5000);
  assert.equal(posts(f).length, 1);
  assert.equal(f.inspect().states.get(f.inspect().selected).pending, null);
  assert.equal(f.element("message-body").value, "");
  assert.equal(f.element("pending-controls").hidden, true);
  assert.equal(contents(f.element("messages")).match(/Recorded once/g)?.length, 1);
});

test("initial history recovers both drafts and uncertain sends without polling over them or posting", async () => {
  for (const role of ["client", "admin"]) for (const pending of [false, true]) for (const status of [503, 429]) {
    const draftStorage = persistentTabStore(), currentSession = session(1, "A".repeat(43), role);
    const first = harness({ currentSession, draftStorage, intercept(path, options) {
      if (pending && path.endsWith("/messages") && options.method === "POST") return response(503, {});
    } });
    await readyDraftFixture(first);
    if (role === "admin") await first.context.selectConversation(first.conversation().id);
    if (pending) await first.send("Keep"); else await enterPersistentDraft(first, "Keep");
    const key = first.context.currentState().pending?.clientMessageId;
    await first.event("pagehide");
    const saved = [...draftStorage.values.values()];
    let reads = 0;
    const next = harness({ currentSession, draftStorage, serverState: first.state, intercept(path) {
      if (path.endsWith("/messages?limit=50") && ++reads === 1) return status === 429 ? rateLimited(11) : response(503, {});
    } });
    await readyDraftFixture(next);
    if (status === 429) await next.click("retry-history");
    await next.advance(status === 429 ? 10999 : 2999);
    assert.equal(reads, 1); assert.equal(next.element("message-body").disabled, true);
    assert.deepEqual([...draftStorage.values.values()], saved);
    assert.equal(next.calls.some(c => c.path.includes("/events?")), false);
    await next.advance(2);
    assert.equal(reads, 2); assert.equal(next.element("message-body").value, "Keep");
    assert.equal(next.context.currentState().pending?.clientMessageId, key);
    assert.equal(posts(next).length, 0); await next.hide();
  }
});

test("reopening a known cursor retries one initial page, then waits for an explicit retry", async () => {
  let failures = 0;
  const f = harness({ currentSession: session(1, "A".repeat(43), "admin"), intercept(path) {
    if (path.endsWith("/messages?limit=50") && failures > 0) { failures--; return response(503, {}); }
  } });
  await readyDraftFixture(f);
  const id = f.conversation().id;
  await f.context.selectConversation(id); assert.equal(f.context.currentState().messages.size, 1);
  await f.click("back-to-inbox"); failures = 3;
  await f.context.selectConversation(id); await f.advance(30000);
  assert.equal(failures, 1); assert.equal(f.element("retry-history").hidden, false);
  assert.equal(f.calls.some(c => c.path.includes("/events?")), false);
  failures = 0; await f.click("retry-history");
  assert.equal(f.context.currentState().messages.size, 1); assert.equal(f.element("retry-history").hidden, true);
  assert.equal(f.element("message-body").disabled, false);
});

test("a retried admin draft does not mark a newer client request as answered after reload", async () => {
  for (const legacy of [false, true]) {
    const draftStorage = persistentTabStore(), currentSession = session(1, "A".repeat(43), "admin");
    const first = harness({ currentSession, draftStorage, intercept(path, options) {
      if (path.endsWith("/messages") && options.method === "POST") return response(503, {});
    } });
    await readyDraftFixture(first);
    const conversation = first.conversation();
    Object.assign(conversation, { lastReadSequence: "1", reply: { through: "1", version: "4", needed: true } });
    await first.context.selectConversation(conversation.id); await first.send("First reply");
    const sent = JSON.parse(posts(first)[0].options.body);
    assert.equal(sent.replyThrough, "1"); assert.equal(sent.replyVersion, "4");
    Object.assign(conversation, { lastReadSequence: "2", latestSequence: "2", latestEventSequence: "2",
      reply: { through: "2", version: "5", needed: true } });
    first.state.messages.get(conversation.id).push({ id: id(701), sequence: "2", sender: "peer", body: "More",
      createdAt: now, deletedAt: null, clientMessageId: null });
    await first.event("pagehide");
    if (legacy) {
      const [name, json] = [...draftStorage.values.entries()][0], data = JSON.parse(json);
      data.entries[0].pending = { clientMessageId: sent.clientMessageId };
      draftStorage.setItem(name, JSON.stringify(data)); delete sent.replyThrough; delete sent.replyVersion;
    }
    const next = harness({ currentSession, draftStorage, serverState: first.state });
    await readyDraftFixture(next); await next.click("retry-send");
    assert.deepEqual(JSON.parse(posts(next)[0].options.body), sent);
  }
});

test("a thumbnail deadline during the owner check is recoverable while the same row stays visible", async () => {
  let release, releaseProof, proof = false, reads = 0;
  const f = harness({ intercept(path, options, state) {
    if (path === "/api/media/client/capabilities") return response(200, { enabled: true });
    if (path.endsWith("/messages?limit=50")) return response(200, { conversation: f.conversation(),
      messages: [{ ...photoFixture(f, { sender: "peer" }), body: "" }], eventCursor: "1", hasMoreBefore: false });
    if (path.endsWith("/thumb")) {
      if (++reads > 1) return photoResponse();
      return new Promise(resolve => { release = () => { proof = true; resolve(photoResponse()); }; });
    }
    if (proof && path.endsWith("/session")) {
      proof = false;
      return new Promise(resolve => { releaseProof = () => resolve(response(200, state.currentSession)); });
    }
  } });
  await readyDraftFixture(f); await flush(); await f.advance(8000); release(); await flush();
  await f.advance(8000); releaseProof(); await flush(); await f.advance(30000);
  assert.equal(reads, 2); assert.ok(f.element("messages").querySelector(".photo-open").querySelector("img"));
});

test("a lost post-upload proof requires a same-owner HEAD before sending, never a second file transfer", async () => {
  for (const valid of [false, true]) {
    let lose = false, checked = 0; const payloads = [];
    const f = harness({ currentSession: session(1, "A".repeat(43), "admin"), intercept(path, options) {
      if (path.endsWith("/session") && lose) { lose = false; return response(503, {}); }
      if (options.method === "HEAD" && path === "/api/video/admin/assets/" + id(902) + "/content") {
        checked++;
        return { status: 200, headers: { get: name => name === "Content-Type" ? "video/mp4" : valid ? "23" : "17" } };
      }
      if (path.startsWith("/api/video/admin/") && path.endsWith("/messages")) {
        payloads.push(JSON.parse(options.body)); return rateLimited(10);
      }
      return videoCapability(path);
    } });
    await readyDraftFixture(f); const uploads = videoTransport(f); await selectVideo(f); await f.send("Caption");
    lose = true; uploads[0].complete(); await flush();
    const pending = f.context.currentState().pending;
    assert.equal(pending.videoId, null); assert.equal(payloads.length, 0);
    await f.click("retry-send"); assert.equal(checked, 1); assert.equal(uploads.length, 1);
    assert.equal(payloads.length, valid ? 1 : 0);
    if (valid) { assert.equal(payloads[0].videoId, id(902)); assert.equal(payloads[0].clientMessageId, pending.clientMessageId); }
  }
});

test("a rejected MP4 transfer waits for Retry-After even on a direct second send", async () => {
  const f = harness({ currentSession: session(1, "A".repeat(43), "admin"), intercept: videoCapability });
  await readyDraftFixture(f); const uploads = videoTransport(f); await selectVideo(f); await f.send("Wait");
  const xhr = uploads[0]; xhr.status = 429; xhr.responseText = "{}"; xhr.getResponseHeader = () => "45";
  xhr.events.get("load")(); await flush();
  assert.equal(f.element("retry-send").disabled, true);
  await f.advance(44999); await f.click("retry-send"); assert.equal(uploads.length, 1);
  await f.advance(1); assert.equal(f.element("retry-send").disabled, false);
  await f.click("retry-send"); assert.equal(uploads.length, 2);
});

test("an idle visible chat slows down after 30 seconds and a local edit wakes it once", async () => {
  const f = harness(); await readyDraftFixture(f);
  const polls = () => f.calls.filter(c => c.path.includes("/events?")).length;
  await f.advance(30000); assert.equal(polls(), 10);
  await f.advance(30000); assert.equal(polls(), 15);
  await enterPersistentDraft(f, "Wake"); await f.advance(0); assert.equal(polls(), 16);
  await f.advance(3000); assert.equal(polls(), 17);
});
