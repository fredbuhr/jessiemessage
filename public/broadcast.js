import { createBroadcastState, clearBroadcast, suspendBroadcast, broadcastTicket, currentBroadcast, acceptBroadcastSession, resetContacts, contactPageQuery, acceptContacts, selectRecipient, clearSelection, updateComposition, previewTicket, acceptPreview, compositionValid, canReviewBroadcast, prepareCampaign, retryCampaign, rejectCampaign, parseCampaign, mergeCampaign, acceptCampaign, campaignNames, recipientNames, reasonNames, updateAudience, audienceValue, confirmationCount, parseRecipientPage } from "/broadcast-model.js";

const ui = globalThis.JessieI18n ?? {
  t(source, params = {}) { return source.replace(/\{([A-Za-z][A-Za-z0-9_]*)\}/g, (whole, key) => Object.hasOwn(params, key) ? String(params[key]) : whole); },
  text(element, source, params = {}) { element.textContent = this.t(source, params); },
  attr(element, name, source, params = {}) { element.setAttribute(name, this.t(source, params)); },
  rawText(element, value) { element.textContent = value; }, forget() {},
  dateParam(value, options = {}) { return new Date(value).toLocaleString("fr-FR", options); },
  numberParam(value, options = {}) { return value.toLocaleString("fr-FR", options); },
  messageParam(source, params = {}) { return this.t(source, params); }
};
const replace = (element, ...children) => { ui.forget(element); element.replaceChildren(...children); };

const el = (id) => document.getElementById(id);
const state = createBroadcastState(); const controllers = new Set(); const campaigns = new Map(); const assets = new Map();
let cancelSessionCheck = null; let sessionPaused = false; let cookieRefreshAt = Date.now() + 300000; let pollTimer = null; let contactCursor = null; let contactMore = false; let contactsBusy = false;
let campaignRetryAt = 0, campaignTimer = null, videoRetryAt = 0, videoRetryTimer = null;
let historyCursor = null; let historyMore = false; let historyStarted = false; let historyBusy = false; let historyRetryAt = 0; let detailId = null; let detailEpoch = 0;
let historyAfter = null; let historyBack = []; let historyNumber = 1; let activityIds = new Set(); let archiveIds = new Set();
let photoAfter = null; let photoBack = []; let photoNumber = 1; let photoPageIds = new Set();
let photoCursor = null; let photoMore = false; let photosBusy = false; let photoEpoch = 0; let photoUrl = null;
let contactAfter = null; let contactBack = []; let selectedPage = 0; let contactsDirty = false;
let recipientPage = null; let recipientAfter = null; let recipientBack = []; let recipientEpoch = 0; let recipientsBusy = false; let detailElements = null;
let previewBusy = false; let sendBusy = false; let logoutBusy = false;
let videoDraft = null; let videoTransfer = null; let photoTransfer = null;
let photoPickerOwner = null; let photoSelection = null;
let videoPickerOwner = null; let videoSelection = null;
let photoGridEpoch = 0; const photoThumbUrls = new Map(); const photoThumbControllers = new Set();
let resumeTask = null;
let labelsLoaded = false; let resumeContacts = false;
const MAX_VIDEO_BYTES = 104857600;
const visible = () => document.visibilityState === "visible";
const validId = (value) => typeof value === "string" && value.length === 32 && /^[0-9a-f]{32}$/.test(value);
const node = (tag, value, className) => { const element = document.createElement(tag); if (value !== undefined) ui.text(element, value); if (className) element.className = className; return element; };
const rawNode = (tag, value, className) => { const element = node(tag, undefined, className); ui.rawText(element, value); return element; };
const textNode = (tag, source, params = {}, className) => { const element = node(tag, undefined, className); ui.text(element, source, params); return element; };
const stale = () => Object.assign(new Error("stale_response"), { stale: true });
function notice(text, error = false, target = "session-status", params = {}) { const element = el(target); ui.forget(element); ui.text(element, text, params); element.classList.toggle("is-error", error); }
function clearPhoto() { photoEpoch += 1; if (photoUrl) URL.revokeObjectURL(photoUrl); photoUrl = null; replace(el("photo-preview")); }
function clearPhotoGrid() {
  photoGridEpoch += 1;
  for (const controller of photoThumbControllers) { controller.abort(); controllers.delete(controller); }
  photoThumbControllers.clear();
  for (const url of photoThumbUrls.values()) URL.revokeObjectURL(url);
  photoThumbUrls.clear(); replace(el("photo-grid"));
}
function stopPhotoUpload() {
  const transfer = photoTransfer; photoTransfer = null;
  if (transfer) { transfer.controller.abort(); controllers.delete(transfer.controller); }
  el("photo-file").value = "";
}
function clearVideo() {
  const draft = videoDraft; videoDraft = null;
  if (videoTransfer) { videoTransfer.controller.abort(); videoTransfer = null; }
  for (const player of el("video-preview").querySelectorAll("video")) { player.pause?.(); player.removeAttribute("src"); player.load?.(); }
  replace(el("video-preview")); if (draft?.url) URL.revokeObjectURL(draft.url);
  el("video-file").value = ""; el("video-progress").value = 0;
}
function clearDisplay() {
  el("broadcast-content").hidden = true; el("logout").hidden = true; el("reload").hidden = true;
  for (const id of ["contacts", "selected", "preview-list", "history", "campaign-detail"]) replace(el(id));
  for (const id of ["session-status", "contacts-status", "preview-status", "send-status", "history-status", "photo-status", "video-status"]) notice("", false, id);
  el("campaign-form").reset(); el("filters").reset(); clearPhotoGrid(); stopPhotoUpload();
  for (const id of ["tag-filter", "group-filter"]) replace(el(id), Object.assign(node("option", id === "tag-filter" ? "Tous les tags" : "Tous les groupes"), { value: "" }));
  for (const id of ["more-contacts", "more-history", "previous-history", "first-history", "history-page", "more-photos", "previous-photos", "first-photos", "photo-page", "uncertain", "repeat-choice", "photo-field", "campaign-detail", "video-options", "video-progress", "upload-video", "remove-video", "cancel-video", "cancel-photo-upload", "remove-photo"]) el(id).hidden = true;
  el("audience-mode").value = "selected"; el("audience-options").hidden = true;
  el("composition").disabled = false; el("allow-repeat").checked = false; clearPhoto(); clearVideo();
}
function clearPrivate(isVisible = false) {
  clearTimeout(campaignTimer); clearTimeout(videoRetryTimer); campaignRetryAt = videoRetryAt = 0;
  photoPickerOwner = null; photoSelection = null; videoPickerOwner = null; videoSelection = null;
  for (const controller of controllers) controller.abort(); controllers.clear(); cancelSessionCheck?.(); clearTimeout(pollTimer); cancelSessionCheck = null; pollTimer = null; sessionPaused = false;
  clearBroadcast(state, { visible: isVisible }); resumeTask = null; labelsLoaded = false; resumeContacts = false; detailEpoch += 1; detailId = null; campaigns.clear(); assets.clear();
  contactCursor = null; contactMore = false; contactsBusy = false; contactAfter = null; contactBack = []; selectedPage = 0; contactsDirty = false;
  recipientPage = null; recipientAfter = null; recipientBack = []; recipientEpoch += 1; recipientsBusy = false; detailElements = null; historyCursor = null; historyMore = false; historyStarted = false; historyBusy = false; historyRetryAt = 0; historyAfter = null; historyBack = []; historyNumber = 1; activityIds.clear(); archiveIds.clear();
  photoAfter = null; photoBack = []; photoNumber = 1; photoPageIds.clear(); photoCursor = null; photoMore = false; photosBusy = false; previewBusy = false; sendBusy = false; clearDisplay();
}
function suspendPrivate() {
  if (!state.visible) return;
  resumeContacts = contactsBusy || !state.contacts.size;
  suspendBroadcast(state); sessionPaused = true; resumeTask = null;
  for (const controller of controllers) controller.abort(); controllers.clear(); cancelSessionCheck?.(); clearTimeout(pollTimer); cancelSessionCheck = null; pollTimer = null;
  detailEpoch += 1; recipientEpoch += 1; contactsBusy = false; historyBusy = false; photosBusy = false; previewBusy = false; sendBusy = false; recipientsBusy = false;
  if (videoTransfer) {
    const transfer = videoTransfer; transfer.draft.failed = true; videoTransfer = null;
    if (transfer.posted && !transfer.rejected) unconfirmedVideo();
    else notice("Chargement annulé. Tu peux choisir de nouveau une vidéo.", false, "video-status");
  }
  for (const player of el("video-preview").querySelectorAll("video")) { player.pause?.(); player.removeAttribute("src"); player.load?.(); }
  replace(el("video-preview")); if (videoDraft?.url) { URL.revokeObjectURL(videoDraft.url); videoDraft.url = null; }
  stopPhotoUpload(); clearPhotoGrid(); clearPhoto();
  el("broadcast-content").hidden = true; el("logout").hidden = true; el("reload").hidden = true;
}
async function resumePrivate() {
  if (!visible()) return;
  if (!state.session) { await bootstrap(); return; }
  if (resumeTask) return resumeTask.promise;
  if (state.visible && !sessionPaused) return;
  state.visible = true; sessionPaused = true;
  const ticket = broadcastTicket(state), task = { promise: null }; resumeTask = task;
  notice("Vérification de la connexion…");
  task.promise = (async () => {
    try {
      const auth = await request("/api/auth/session", { ticket });
      if (!acceptBroadcastSession(state, ticket, { ...auth, mediaEnabled: state.session.mediaEnabled, largeAudiencesEnabled: state.session.largeAudiencesEnabled, ...(state.session.videoEnabled === true ? { videoEnabled: true, ...(state.session.videoCreationEnabled === false ? { videoCreationEnabled: false } : {}) } : {}) })) {
        await bootstrap("La session a changé. Consulte l’historique avant de préparer une nouvelle diffusion."); return;
      }
      cookieRefreshAt = Date.now() + 300000;
      const session = await request("/api/broadcast/admin/session", { ticket });
      if (!acceptBroadcastSession(state, ticket, session)) { await bootstrap("La session a changé. Consulte l’historique avant de préparer une nouvelle diffusion."); return; }
      sessionPaused = false; armExpiry();
      el("campaign-title").value = state.draft.title; el("campaign-body").value = state.draft.body;
      el("broadcast-content").hidden = false; el("logout").hidden = false; el("reload").hidden = false;
      notice(""); renderSelection(); renderPreview();
      void resumePhotoSelection();
      if (videoSelection) resumeVideoSelection();
      else if (videoDraft) renderVideoDraft();
      if (assets.size) renderPhotoGrid();
      if (state.draft.mediaId) void showPhoto();
      if (resumeContacts && !state.pending) void loadContacts();
      if (!labelsLoaded) void loadLabels().catch(error => report(error, "contacts-status"));
      if (detailId) {
        detailElements = null; replace(el("campaign-detail"), node("p", "Chargement…", "status"));
        void showCampaign(detailId, true, true);
      }
      void loadHistory();
      scheduleHistory();
    } catch (error) {
      if (error.stale) return;
      if (error.status === 401) { signOut(); return; }
      el("broadcast-content").hidden = true; el("reload").hidden = false;
      notice("Les diffusions sont momentanément indisponibles. Actualise la page pour réessayer.", true);
    } finally { if (resumeTask === task) resumeTask = null; }
  })();
  return task.promise;
}
function signOut() { clearPrivate(); location.replace("/admin/login"); }
async function jpegBlob(response, limit, signal) {
  const length = response.headers.get("content-length");
  if (response.headers.get("content-type")?.split(";")[0] !== "image/jpeg"
    || length !== null && (!/^[1-9][0-9]*$/.test(length) || !Number.isSafeInteger(Number(length)) || Number(length) > limit)) throw new Error("invalid_media_response");
  let blob;
  if (response.body?.getReader) {
    const reader = response.body.getReader(), bytes = new Uint8Array(limit); let size = 0;
    try {
      while (true) {
        const chunk = await reader.read(); if (signal.aborted) throw stale(); if (chunk.done) break;
        if (!(chunk.value instanceof Uint8Array) || chunk.value.byteLength > limit - size) { await reader.cancel(); throw new Error("invalid_media_response"); }
        bytes.set(chunk.value, size); size += chunk.value.byteLength;
      }
      blob = new Blob([bytes.subarray(0, size)], { type: "image/jpeg" });
    } finally { bytes.fill(0); reader.releaseLock(); }
  } else {
    if (length === null) throw new Error("invalid_media_response");
    blob = await response.blob();
  }
  if (signal.aborted) throw stale();
  if (!blob.size || blob.size > limit || blob.type.split(";")[0] !== "image/jpeg" || length !== null && blob.size !== Number(length)) throw new Error("invalid_media_response");
  return blob;
}
async function request(path, { ticket = broadcastTicket(state), body, raw = null, binaryLimit = null, imageFormat, signal, timeout = 15000 } = {}) {
  const privateData = path !== "/api/broadcast/admin/session" && path !== "/api/auth/session";
  // Cookies can change in another window without a local visibility event.
  // Bind each private response to the account and CSRF proof that own this UI.
  if (privateData && sessionPaused) throw new Error("session_check_pending");
  if (signal?.aborted) throw stale();
  if (privateData) await verifySession(ticket);
  if (!currentBroadcast(state, ticket) || !visible() || signal?.aborted) throw stale();
  const controller = new AbortController(), abort = () => controller.abort(); controllers.add(controller); const timer = setTimeout(abort, timeout);
  signal?.addEventListener("abort", abort, { once: true }); if (signal?.aborted) controller.abort();
  try {
    if (controller.signal.aborted) throw stale();
    const response = await fetch(path, { method: body === undefined && raw === null ? "GET" : "POST", credentials: "same-origin", cache: "no-store", signal: controller.signal,
      headers: raw !== null ? { "Content-Type": raw.type || "application/octet-stream", "X-CSRF-Token": state.session?.csrf ?? "",
        ...(imageFormat ? { "X-Image-Format": imageFormat } : {}) }
        : body === undefined ? {} : { "Content-Type": "application/json", "X-CSRF-Token": state.session?.csrf ?? "" },
      body: raw !== null ? raw : body === undefined ? undefined : JSON.stringify(body) });
    let data;
    if (response.ok && binaryLimit !== null) {
      try { data = await jpegBlob(response, binaryLimit, controller.signal); }
      catch (error) { controller.abort(); throw error; }
    }
    else { try { data = await response.json(); } catch { data = {}; } }
    if (controller.signal.aborted) throw stale();
    if (!currentBroadcast(state, ticket) || !visible()) throw stale();
    if (privateData) await verifySession(ticket);
    if (!currentBroadcast(state, ticket) || !visible() || controller.signal.aborted) throw stale();
    if (!response.ok) {
      const retry = Number(response.headers?.get("retry-after"));
      throw Object.assign(new Error("request_failed"), { status: response.status, code: data.error,
        retryAfter: Number.isFinite(retry) && retry > 0 ? Math.max(1, Math.min(3600, Math.ceil(retry))) : 60 });
    }
    return data;
  } catch (error) { if (!currentBroadcast(state, ticket) || !visible()) throw stale(); throw error; }
  finally { clearTimeout(timer); controllers.delete(controller); signal?.removeEventListener("abort", abort); }
}
function errorText(error) {
  if (error.status === 429) return "Trop de demandes. Patiente un moment avant de réessayer.";
  if (error.code === "recipients_unavailable") return "Un destinataire n’est plus éligible. Vérifie de nouveau les destinataires.";
  if (error.code === "repeat_confirmation_required") return state.draft.videoId ? "Cette vidéo a déjà été partagée. Vérifie l’avertissement avant de confirmer." : "Cette photo a déjà été partagée. Vérifie l’avertissement avant de confirmer.";
  if (error.code === "media_unavailable") return state.draft.videoId ? "Cette vidéo n’est plus disponible. Choisis une autre vidéo." : "Cette photo n’est plus disponible. Choisis une autre photo.";
  if (error.status === 409) return "La demande ne peut pas être confirmée. Consulte l’historique avant de préparer une autre diffusion.";
  if (error.status === 403) return "Ta connexion doit être actualisée. Actualise la page, puis confirme de nouveau ta demande.";
  if (error.status === 404) return "Cet élément n’est plus accessible. Actualise la page.";
  if (error.status === 400 || error.status === 413) return "Vérifie le contenu et les destinataires de cette diffusion.";
  return "La connexion est interrompue. Réessaie dans un moment.";
}
function report(error, target) {
  if (error.stale) return;
  if (error.status === 401) { signOut(); return; }
  if (error.status === 403) { state.csrfFailed = true; el("reload").hidden = false; }
  if (error.status === 429 && target === "send-status") {
    const delay = (error.retryAfter ?? 60) * 1000;
    campaignRetryAt = Date.now() + delay;
    clearTimeout(campaignTimer);
    campaignTimer = setTimeout(() => { if (state.visible && visible() && !sessionPaused) renderControls(); }, delay);
  }
  if (error.status === 429 && target === "video-status") {
    const delay = (error.retryAfter ?? 60) * 1000;
    videoRetryAt = Date.now() + delay;
    clearTimeout(videoRetryTimer);
    videoRetryTimer = setTimeout(() => { if (state.visible && visible() && !sessionPaused) renderControls(); }, delay);
  }
  if (error.status === 429 && target === "history-status") historyRetryAt = Date.now() + (error.retryAfter ?? 60) * 1000;
  notice(errorText(error), true, target); renderControls();
}
function armExpiry(retry = false) {
  cancelSessionCheck?.();
  if (!state.session || !visible()) { cancelSessionCheck = null; return; }
  const ticket = broadcastTicket(state);
  cancelSessionCheck = globalThis.JessieSessionClock.scheduleSessionCheck(retry ? Date.now() + 30000 : Math.min(state.session.expiresAt, cookieRefreshAt), () => { void checkSession(ticket); }, { maxDelayMs: retry ? 30000 : 300000 });
}
async function checkSession(ticket) {
  if (!currentBroadcast(state, ticket) || !visible()) return;
  try {
    // Feature checks renew the SQL session, while this endpoint also renews the
    // browser cookie. Keep both proofs bound to the account owning this draft.
    const session = await request("/api/auth/session", { ticket });
    if (!acceptBroadcastSession(state, ticket, { ...session, mediaEnabled: state.session.mediaEnabled, largeAudiencesEnabled: state.session.largeAudiencesEnabled, ...(state.session.videoEnabled === true ? { videoEnabled: true, ...(state.session.videoCreationEnabled === false ? { videoCreationEnabled: false } : {}) } : {}) })) {
      if (state.visible) await bootstrap("La session a changé. Consulte l’historique avant de préparer une nouvelle diffusion."); else signOut();
      return;
    }
    cookieRefreshAt = Date.now() + 300000;
    await verifySession(ticket);
    const wasPaused = sessionPaused; sessionPaused = false;
    if (wasPaused) { el("broadcast-content").hidden = false; notice(""); renderControls(); scheduleHistory(); void resumePhotoSelection(); resumeVideoSelection(); }
  } catch (error) {
    if (error.stale) return;
    if (error.status === 401) { signOut(); return; }
    sessionPaused = true; clearTimeout(pollTimer); pollTimer = null; el("broadcast-content").hidden = true; el("reload").hidden = false;
    notice("Les diffusions sont momentanément indisponibles. Actualise la page pour réessayer.", true); armExpiry(true);
  }
}
async function verifySession(ticket) {
  let session;
  try { session = await request("/api/broadcast/admin/session", { ticket }); }
  catch (error) { error.proofFailure = true; throw error; }
  if (!acceptBroadcastSession(state, ticket, session)) { await bootstrap("La session a changé. Consulte l’historique avant de préparer une nouvelle diffusion."); throw stale(); }
  armExpiry();
}
function renderControls() {
  const frozen = !!state.pending, large = state.session?.largeAudiencesEnabled === true, manual = state.audienceMode === "selected", selected = confirmationCount(state);
  el("composition").disabled = frozen || sendBusy || state.csrfFailed;
  el("audience-options").hidden = !large; el("audience-mode").disabled = frozen || state.csrfFailed;
  ui.text(el("audience-intro"), large ? "Choisis quelques clients, tous tes clients ou tous les résultats de tes filtres." : "Les filtres affichent tes clients. Coche chaque destinataire ; changer de filtre conserve uniquement tes choix explicites.");
  el("audience-mode").value = state.audienceMode;
  el("filters").hidden = state.audienceMode === "all";
  for (const tag of ["input", "select", "button"]) for (const input of el("filters").querySelectorAll(tag)) input.disabled = frozen || state.csrfFailed;
  const videoWaiting = !!videoDraft && (!videoDraft.id || !videoDraft.ready || videoDraft.invalid);
  el("preview").disabled = frozen || previewBusy || !!photoTransfer || !!videoTransfer || videoWaiting || state.csrfFailed || manual && state.selected.size === 0 || state.audienceMode === "filtered" && contactsDirty;
  ui.text(el("preview"), previewBusy ? "Vérification…" : "Vérifier et préparer l’envoi");
  el("confirm").disabled = sendBusy || previewBusy || !!photoTransfer || !!videoTransfer || videoWaiting || !canReviewBroadcast(state);
  ui.text(el("confirm"), selected ? selected > 1 ? "Envoyer à {count} clients" : "Envoyer à {count} client" : "Envoyer la diffusion", { count: ui.numberParam(selected) });
  ui.text(el("acknowledge-label"), state.preview ? selected > 1 ? "Envoi individuel préparé pour {count} clients." : selected === 1 ? "Envoi individuel préparé pour {count} client." : "Aucun destinataire éligible pour cet envoi."
    : manual && state.selected.size ? state.selected.size > 1 ? "{count} destinataires choisis · à vérifier." : "{count} destinataire choisi · à vérifier." : "Destinataires à vérifier.", { count: ui.numberParam(state.preview ? selected : state.selected.size) });
  const help = previewBusy ? "Vérification des destinataires en cours…" : !state.preview ? "Clique sur « Vérifier et préparer l’envoi », puis vérifie le récapitulatif avant d’envoyer."
    : !compositionValid(state) ? "Ajoute un titre pour ton historique et un message ou une pièce jointe."
      : state.preview.repeatCount && !state.draft.allowRepeatMedia ? "Confirme le renvoi de la pièce jointe déjà partagée."
        : canReviewBroadcast(state) ? "Vérifie le contenu et les destinataires ci-dessus. Le bouton ci-dessous envoie cette diffusion."
          : "Modifie les destinataires non éligibles, puis vérifie de nouveau l’envoi.";
  ui.text(el("confirmation-help"), help);
  el("clear-selection").disabled = frozen || state.selected.size === 0; el("clear-selection").hidden = !manual;
  const selectedLabel = state.audienceMode === "all" ? "Tous mes clients" : state.audienceMode === "filtered" ? "Tous les clients correspondant aux filtres"
    : state.selected.size ? large ? state.selected.size > 1 ? "{count} destinataires choisis" : "{count} destinataire choisi"
      : state.selected.size > 1 ? "{count} / 100 destinataires choisis" : "{count} / 100 destinataire choisi" : "Aucun destinataire choisi";
  ui.text(el("selected-count"), selectedLabel, { count: ui.numberParam(state.selected.size) });
  el("selected").hidden = !manual;
  ui.text(el("audience-help"), state.audienceMode === "all" ? "Ton message sera envoyé à tous tes clients éligibles. Vérifie leur nombre avant de confirmer."
    : state.audienceMode === "filtered" ? "Tous les clients correspondant aux filtres sont concernés, y compris ceux des autres pages." : "Coche les clients de ton choix. Tes choix sont conservés entre les pages.");
  el("uncertain").hidden = state.pending?.status !== "uncertain";
  el("retry").disabled = sendBusy || state.csrfFailed || Date.now() < campaignRetryAt;
  el("contacts").hidden = state.audienceMode === "all" || contactsDirty;
  el("more-contacts").hidden = !contactMore || state.audienceMode === "all" || contactsDirty; el("more-contacts").disabled = contactsBusy || frozen;
  el("previous-contacts").hidden = !contactBack.length || state.audienceMode === "all" || contactsDirty; el("previous-contacts").disabled = contactsBusy || frozen;
  el("selected-previous").hidden = !manual || selectedPage === 0;
  el("selected-more").hidden = !manual || (selectedPage + 1) * 50 >= state.selected.size;
  for (const id of ["selected-previous", "selected-more"]) el(id).disabled = frozen || state.csrfFailed;
  el("selected-page").hidden = !manual || state.selected.size <= 50;
  ui.text(el("selected-page"), "Page {page} / {pages}", { page: ui.numberParam(selectedPage + 1), pages: ui.numberParam(Math.max(1, Math.ceil(state.selected.size / 50))) });
  el("more-history").hidden = !historyMore; el("more-history").disabled = historyBusy;
  el("previous-history").hidden = !historyBack.length; el("previous-history").disabled = historyBusy;
  el("history-page").hidden = historyNumber === 1 && !historyMore;
  el("first-history").hidden = historyNumber === 1; el("first-history").disabled = historyBusy;
  ui.text(el("history-page"), "Page {page}", { page: ui.numberParam(historyNumber) });
  el("more-photos").hidden = !photoMore; el("more-photos").disabled = photosBusy || frozen;
  el("previous-photos").hidden = !photoBack.length; el("previous-photos").disabled = photosBusy || frozen;
  el("photo-page").hidden = photoNumber === 1 && !photoMore;
  el("first-photos").hidden = photoNumber === 1; el("first-photos").disabled = photosBusy || frozen;
  ui.text(el("photo-page"), "Page {page}", { page: ui.numberParam(photoNumber) });
  const photoFrozen = frozen || sendBusy || !!photoTransfer || !!videoTransfer || state.csrfFailed;
  for (const id of ["load-photos", "pick-photo", "photo-file", "remove-photo"]) el(id).disabled = photoFrozen;
  for (const button of el("photo-grid").querySelectorAll("button")) button.disabled = photoFrozen;
  el("remove-photo").hidden = !state.draft.mediaId;
  el("cancel-photo-upload").hidden = !photoTransfer; el("cancel-photo-upload").disabled = frozen;
  for (const id of ["more-photos", "previous-photos", "first-photos"]) el(id).disabled = photoFrozen || photosBusy;
  el("video-options").hidden = state.session?.videoEnabled !== true || state.session.videoCreationEnabled === false;
  el("pick-video").disabled = frozen || !!photoTransfer || !!videoTransfer || state.csrfFailed || state.session?.videoCreationEnabled === false;
  el("video-file").disabled = frozen || !!photoTransfer || !!videoTransfer || state.csrfFailed || state.session?.videoCreationEnabled === false;
  el("upload-video").hidden = !videoDraft || !!videoDraft.id || videoDraft.failed === true || !!videoTransfer;
  el("upload-video").disabled = Date.now() < videoRetryAt || frozen || !!photoTransfer || !videoDraft?.ready || videoDraft.invalid || state.csrfFailed || state.session?.videoCreationEnabled === false;
  el("remove-video").hidden = !videoDraft || !!videoTransfer; el("remove-video").disabled = frozen || state.csrfFailed;
  el("cancel-video").hidden = !videoTransfer; el("cancel-video").disabled = frozen;
  el("video-progress").hidden = !videoTransfer;
  el("refresh-history").disabled = historyBusy;
  for (const input of el("contacts").querySelectorAll("input")) input.disabled = frozen || state.csrfFailed;
  for (const button of el("selected").querySelectorAll("button")) button.disabled = frozen || state.csrfFailed;
}
function renderSelection() {
  selectedPage = Math.min(selectedPage, Math.max(0, Math.ceil(state.selected.size / 50) - 1));
  const rows = [...state.selected.values()].slice(selectedPage * 50, (selectedPage + 1) * 50).map((recipient) => {
    const row = node("li"); const remove = node("button", "Retirer", "text-button"); remove.type = "button"; ui.attr(remove, "aria-label", "Retirer {name}", { name: recipient.pseudonym });
    remove.addEventListener("click", () => { if (selectRecipient(state, recipient.id, false)) { compositionChanged(); el("selected-count").focus?.({ preventScroll: true }); } }); row.append(rawNode("span", recipient.pseudonym), remove); return row;
  });
  replace(el("selected"), ...rows); renderContacts(); renderControls();
}
function renderContacts() {
  const focused = document.activeElement?.getAttribute?.("data-conversation-id"); let restore = null;
  const rows = [...state.contacts.values()].slice(0, 50).map((contact) => {
    const manual = state.audienceMode === "selected", row = node(manual ? "label" : "div", undefined, "contact-row");
    const name = rawNode("span", contact.nickname || contact.client.pseudonym); name.append(textNode("small", "{prefix}{status}", { prefix: contact.nickname ? `${contact.client.pseudonym} · ` : "", status: ui.messageParam(contact.canSend ? "Accès actif" : "Accès ou conversation non disponible") }));
    if (manual) {
      const checkbox = node("input"); checkbox.type = "checkbox"; checkbox.checked = state.selected.has(contact.id); checkbox.disabled = !!state.pending || state.csrfFailed;
      checkbox.setAttribute("data-conversation-id", contact.id); if (focused === contact.id) restore = checkbox;
      checkbox.addEventListener("change", () => { if (!selectRecipient(state, contact.id, checkbox.checked)) notice("Choisis au maximum 100 destinataires.", true, "contacts-status"); compositionChanged(); }); row.append(checkbox);
    }
    row.append(name); return row;
  }); replace(el("contacts"), ...rows); restore?.focus?.({ preventScroll: true });
}
function renderPreview() {
  replace(el("preview-list")); el("repeat-choice").hidden = !state.preview?.repeatCount;
  el("allow-repeat").checked = state.draft.allowRepeatMedia; el("preview-sample").hidden = !state.preview || !state.preview.audience && state.preview.recipients.length <= 50;
  if (!state.preview) { notice("", false, "preview-status"); return; }
  ui.text(el("repeat-label"), state.draft.videoId ? "Je souhaite renvoyer cette vidéo aux clients qui l’ont déjà reçue." : "Je souhaite renvoyer cette photo aux clients qui l’ont déjà reçue.");
  const rows = state.preview.recipients.slice(0, 50).map((recipient) => textNode("li", "{name} · {status}{repeat}", { name: recipient.client.pseudonym, status: ui.messageParam(recipient.eligible ? "Prêt à recevoir" : reasonNames[recipient.reason]), repeat: ui.messageParam(recipient.repeatMedia ? state.draft.videoId ? " · vidéo déjà partagée" : " · photo déjà partagée" : "") }));
  replace(el("preview-list"), ...rows);
  ui.text(el("preview-sample"), "Les {count} premiers clients sont affichés ci-dessous.", { count: ui.numberParam(rows.length) });
  const all = state.preview.eligibleCount === state.selected.size;
  const repeat = ui.messageParam(state.preview.repeatCount ? state.draft.videoId ? state.preview.repeatCount > 1 ? " Vidéo déjà partagée avec {count} clients." : " Vidéo déjà partagée avec {count} client." : state.preview.repeatCount > 1 ? " Photo déjà partagée avec {count} clients." : " Photo déjà partagée avec {count} client." : "", { count: ui.numberParam(state.preview.repeatCount) });
  if (state.preview.audience) {
    notice("{eligible} clients éligibles sur {total} · {excluded} exclus.{repeat}", state.preview.eligibleCount === 0, "preview-status", { eligible: ui.numberParam(state.preview.eligibleCount), total: ui.numberParam(state.preview.totalCount), excluded: ui.numberParam(state.preview.excludedCount), repeat });
  } else notice("{eligible} / {selected} destinataires éligibles.{repeat}{warning}", !all, "preview-status", { eligible: ui.numberParam(state.preview.eligibleCount), selected: ui.numberParam(state.selected.size), repeat, warning: ui.messageParam(all ? "" : " Retire les destinataires non éligibles avant de confirmer.") });
}
function compositionChanged() {
  const attachment = state.draft.mediaId || state.draft.videoId || videoDraft;
  state.acknowledged = false; el("campaign-body").maxLength = attachment ? 1000 : 4096;
  ui.text(el("body-help"), attachment ? "Légende facultative · 1 000 caractères maximum." : "De 1 à 4 096 caractères.");
  renderSelection(); renderPreview();
}
function contactQuery(afterId = null) {
  const query = new URLSearchParams({ limit: "50" });
  for (const [key, element] of [["q", "search"], ["tagId", "tag-filter"], ["groupId", "group-filter"]]) if (el(element).value) query.set(key, el(element).value);
  if (el("access-filter").value !== "all") query.set("access", el("access-filter").value);
  if (el("reminder-filter").value !== "all") query.set("reminder", el("reminder-filter").value);
  if (el("unread-filter").checked) query.set("unread", "1"); if (afterId) query.set("afterId", afterId); return query;
}
async function loadContacts(more = false, back = false) {
  if (state.pending || more && (contactsBusy || (back ? !contactBack.length : !contactMore))) return;
  const nextAfter = more ? back ? contactBack.at(-1) : contactCursor : null;
  const nextBack = more ? back ? contactBack.slice(0, -1) : [...contactBack, contactAfter] : [];
  const epoch = more ? state.filterEpoch : resetContacts(state, contactQuery().toString()); contactsBusy = true;
  if (!more) { contactCursor = null; contactMore = false; contactAfter = null; contactBack = []; contactsDirty = false; }
  renderContacts(); renderControls(); notice("Recherche…", false, "contacts-status");
  try {
    const page = await request(`/api/admin/crm/contacts?${contactPageQuery(state, nextAfter)}`);
    if (!acceptContacts(state, page, { epoch, replace: true })) return; contactCursor = page.nextCursor; contactMore = page.hasMore; contactAfter = nextAfter; contactBack = nextBack;
    renderContacts(); notice(state.contacts.size ? "" : "Aucun client ne correspond à ces filtres.", false, "contacts-status");
  } catch (error) { if (epoch === state.filterEpoch) report(error, "contacts-status"); }
  finally { if (epoch === state.filterEpoch) { contactsBusy = false; renderControls(); } }
}
async function loadLabels() {
  const ticket = broadcastTicket(state); const labels = []; let cursor = null;
  for (let pageIndex = 0; pageIndex < 10; pageIndex += 1) {
    const page = await request(`/api/admin/crm/labels?limit=100${cursor ? `&afterId=${cursor}` : ""}`, { ticket });
    if (!currentBroadcast(state, ticket)) throw stale();
    if (!Array.isArray(page.labels) || typeof page.hasMore !== "boolean" || page.hasMore && !validId(page.nextCursor)) throw new TypeError("invalid_labels");
    for (const label of page.labels) { if (!validId(label?.id) || !["tag", "group"].includes(label.kind) || typeof label.name !== "string" || label.name.length > 64) throw new TypeError("invalid_labels"); labels.push({ id: label.id, name: label.name, kind: label.kind }); }
    if (!page.hasMore) { cursor = null; break; } if (cursor !== null && page.nextCursor <= cursor) throw new TypeError("invalid_labels"); cursor = page.nextCursor;
  }
  if (cursor) throw new TypeError("too_many_labels");
  for (const [element, kind] of [["tag-filter", "tag"], ["group-filter", "group"]]) for (const label of labels.filter((value) => value.kind === kind).sort((a, b) => a.name.localeCompare(b.name, "fr"))) { const option = rawNode("option", label.name); option.value = label.id; el(element).append(option); }
  labelsLoaded = true;
}
async function preview() {
  if (state.audienceMode === "selected" && !state.selected.size || state.audienceMode === "filtered" && contactsDirty || previewBusy || state.pending || state.csrfFailed
    || photoTransfer || videoTransfer || videoDraft && (!videoDraft.id || !videoDraft.ready || videoDraft.invalid)) return;
  previewBusy = true; state.preview = null; state.acknowledged = false;
  const ticket = previewTicket(state); renderPreview();
  notice(ticket.videoId ? "Vérification des accès et de la vidéo…" : "Vérification des accès et de la photo…", false, "preview-status"); renderControls();
  try {
    const data = await request("/api/broadcast/admin/preview", { ticket, body: { ...(ticket.audience ? { audience: ticket.audience } : { conversationIds: ticket.ids }), mediaId: ticket.mediaId, ...(ticket.videoId ? { videoId: ticket.videoId } : {}) } });
    if (acceptPreview(state, ticket, data)) renderPreview();
  } catch (error) { report(error, "preview-status"); }
  finally { if (currentBroadcast(state, ticket)) { previewBusy = false; renderControls(); } }
}
async function loadPhotos(more = false, back = false) {
  if (!state.session?.mediaEnabled || photosBusy || photoTransfer || state.pending || more && (back ? !photoBack.length : !photoMore)) return;
  const afterId = more ? back ? photoBack.at(-1) : photoCursor : null;
  const nextBack = more ? back ? photoBack.slice(0, -1) : [...photoBack, photoAfter].slice(-100) : [];
  const nextNumber = more ? photoNumber + (back ? -1 : 1) : 1;
  const ticket = broadcastTicket(state); photosBusy = true; renderControls(); notice("Chargement de tes photos…", false, "photo-status");
  try {
    const page = await request(`/api/media/admin/assets?limit=20${afterId ? `&afterId=${afterId}` : ""}`, { ticket });
    if (!currentBroadcast(state, ticket)) return;
    if (!Array.isArray(page.assets) || page.assets.length > 20 || typeof page.hasMore !== "boolean" || page.nextCursor !== null && !validId(page.nextCursor)) throw new TypeError("invalid_assets");
    const incoming = new Map(); let previous = afterId;
    for (const value of page.assets) {
      const asset = parsePhotoAsset(value);
      if (previous !== null && asset.id <= previous) throw new TypeError("invalid_asset");
      incoming.set(asset.id, asset); previous = asset.id;
    }
    if (page.hasMore && (!incoming.size || page.nextCursor !== previous)) throw new TypeError("invalid_assets");
    const chosen = assets.get(state.draft.mediaId); assets.clear(); photoPageIds = new Set(incoming.keys());
    for (const [id, asset] of incoming) assets.set(id, asset);
    if (chosen && !assets.has(chosen.id)) assets.set(chosen.id, chosen);
    photoCursor = page.nextCursor; photoMore = page.hasMore; photoAfter = afterId; photoBack = nextBack; photoNumber = nextNumber;
    el("photo-field").hidden = false; renderPhotoGrid();
    notice(assets.size ? "Choisis une photo dans les aperçus." : "Aucune photo dans ta bibliothèque. Ajoute une photo avec le bouton ci-dessus.", false, "photo-status");
  } catch (error) { report(error, "photo-status"); }
  finally { if (currentBroadcast(state, ticket)) { photosBusy = false; renderControls(); } }
}
function parsePhotoAsset(value) {
  if (!validId(value?.id) || !Number.isSafeInteger(value.createdAt) || value.createdAt < 0
    || value.thumbnailUrl !== `/api/media/admin/assets/${value.id}/thumb`
    || ![value.width, value.height].every(number => Number.isInteger(number) && number >= 1 && number <= 2048)) throw new TypeError("invalid_asset");
  return { id: value.id, thumbnailUrl: value.thumbnailUrl, createdAt: value.createdAt, width: value.width, height: value.height };
}
function selectPhoto(mediaId) {
  if (!state.visible || sessionPaused || state.pending || sendBusy || photoTransfer || videoTransfer || state.csrfFailed || !visible() || mediaId !== null && !assets.has(mediaId)) return;
  if (mediaId) { clearVideo(); notice("", false, "video-status"); }
  if (!updateComposition(state, { mediaId })) return;
  compositionChanged(); updatePhotoSelection(); void showPhoto();
}
function updatePhotoSelection() {
  for (const button of el("photo-grid").querySelectorAll("button")) {
    const chosen = button.getAttribute("data-photo-id") === state.draft.mediaId;
    button.setAttribute("aria-pressed", String(chosen));
    ui.text(button.children[1], chosen ? "Photo choisie" : "Choisir cette photo");
  }
  renderControls();
}
function renderPhotoGrid() {
  clearPhotoGrid();
  const rows = [];
  for (const asset of assets.values()) {
    const button = node("button", undefined, "photo-option"); button.type = "button";
    button.setAttribute("data-photo-id", asset.id); button.setAttribute("aria-pressed", String(asset.id === state.draft.mediaId));
    const image = node("img"); image.alt = ""; image.width = 160; image.height = 120; image.decoding = "async"; image.hidden = true;
    const label = node("span", asset.id === state.draft.mediaId ? "Photo choisie" : "Choisir cette photo");
    const date = textNode("small", "{date} · {width} × {height}", { date: ui.dateParam(asset.createdAt), width: ui.numberParam(asset.width), height: ui.numberParam(asset.height) });
    const loading = node("small", "Chargement de l’aperçu…", "photo-loading");
    button.append(image, label, date, loading); button.addEventListener("click", () => selectPhoto(asset.id)); rows.push(button);
  }
  replace(el("photo-grid"), ...rows); renderControls();
  if (rows.length) void loadPhotoThumbnails([...assets.values()], rows);
}
async function loadPhotoThumbnails(page, buttons) {
  const ticket = broadcastTicket(state), epoch = photoGridEpoch;
  const current = () => currentBroadcast(state, ticket) && !sessionPaused && visible() && epoch === photoGridEpoch;
  const downloaded = new Map(); let cursor = 0;
  try {
    await verifySession(ticket); if (!current()) return;
    // A page holds at most twenty rows plus the selected asset. Four readers
    // bound traffic; no private blob is adopted before the closing owner proof.
    async function worker() {
      while (current() && cursor < page.length) {
        const asset = page[cursor++], controller = new AbortController();
        controllers.add(controller); photoThumbControllers.add(controller);
        const timer = setTimeout(() => controller.abort(), 15000);
        try {
          const response = await fetch(asset.thumbnailUrl, { credentials: "same-origin", cache: "no-store", signal: controller.signal });
          if (!response.ok || response.headers.get("content-type")?.split(";")[0] !== "image/jpeg") throw new Error("photo_unavailable");
          const blob = await response.blob(); if (!blob.size || blob.size > 524288) throw new Error("photo_unavailable");
          if (current()) downloaded.set(asset.id, blob);
        } catch { /* Keep each failed cell usable, without exposing a stale URL. */ }
        finally { clearTimeout(timer); photoThumbControllers.delete(controller); controllers.delete(controller); }
      }
    }
    await Promise.all(Array.from({ length: Math.min(4, page.length) }, worker));
    if (!current()) return; await verifySession(ticket); if (!current()) return;
    for (const button of buttons) {
      const assetId = button.getAttribute("data-photo-id"), blob = downloaded.get(assetId);
      if (!blob) { ui.text(button.children[3], "Aperçu indisponible"); continue; }
      const url = URL.createObjectURL(blob); photoThumbUrls.set(assetId, url);
      button.children[0].src = url; button.children[0].hidden = false; button.children[3].hidden = true;
    }
  } catch (error) { if (current()) report(error, "photo-status"); }
}
function openPhotoPicker() {
  if (el("pick-photo").disabled || !state.visible || sessionPaused || !visible() || !state.session?.mediaEnabled) return;
  photoPickerOwner = { id: state.session.id, csrf: state.session.csrf };
  el("photo-file").click();
}
async function choosePhotoFile() {
  const file = el("photo-file").files?.[0], owner = photoPickerOwner;
  el("photo-file").value = ""; photoPickerOwner = null;
  if (!file || !owner || owner.id !== state.session?.id || owner.csrf !== state.session?.csrf
    || state.pending || sendBusy || photoTransfer || videoTransfer || state.csrfFailed) return;
  // A native mobile picker can hide this page. Retain only an explicit,
  // unstarted selection until the same owner passes both resume proofs.
  photoSelection = { file, ...owner };
  if (!state.visible || sessionPaused || !visible()) { if (visible()) await resumePrivate(); return; }
  await resumePhotoSelection();
}
async function resumePhotoSelection() {
  if (!state.visible || sessionPaused || !visible()) return;
  const selection = photoSelection; photoSelection = null;
  if (selection && selection.id === state.session?.id && selection.csrf === state.session?.csrf) await uploadPhoto(selection.file);
}
async function uploadPhoto(file = el("photo-file").files?.[0]) {
  el("photo-file").value = "";
  if (!file || !state.visible || sessionPaused || !state.session?.mediaEnabled || state.pending || sendBusy || photoTransfer || videoTransfer || state.csrfFailed || !visible()) return;
  if (state.draft.body.length > 1000) { notice("Raccourcis ton texte à 1 000 caractères avant d’ajouter une photo.", true, "photo-status"); return; }
  const ticket = broadcastTicket(state), transfer = { controller: new AbortController() }; photoTransfer = transfer; controllers.add(transfer.controller);
  let timer = null;
  const current = () => currentBroadcast(state, ticket) && !sessionPaused && visible() && photoTransfer === transfer && !transfer.controller.signal.aborted;
  notice("Préparation et ajout de la photo…", false, "photo-status"); renderControls();
  try {
    const { prepareImageUpload, MAX_UPLOAD_BYTES } = await import("/image-preparation.js");
    if (!current()) throw stale();
    const capabilities = await request("/api/media/admin/capabilities", { ticket, signal: transfer.controller.signal })
      .catch(error => { if (error.status === 404) return null; throw error; });
    if (!current()) throw stale();
    const convert = capabilities?.preparation?.enabled === true ? async (original, { signal }) => {
      if (!current() || signal.aborted) throw stale();
      const capabilities = await request("/api/media/admin/capabilities", { ticket, signal });
      if (!current() || signal.aborted) throw stale();
      const preparation = capabilities?.preparation;
      if (preparation?.enabled !== true) throw Object.assign(new Error("media_format"), { code: "media_format" });
      if (!Number.isSafeInteger(preparation.maxOriginalBytes) || preparation.maxOriginalBytes < 1 || preparation.maxOriginalBytes > 134217728
        || preparation.maxOutputBytes !== 2097152 || preparation.maxPixels !== 64000000) throw new Error("invalid_media_response");
      if (original.size > preparation.maxOriginalBytes) throw Object.assign(new Error("request_too_large"), { status: 413, code: "request_too_large" });
      const imageFormat = /\.(dng|nef|arw|cr2|cr3|raf|rw2|orf|pef|srw)$/i.exec(original.name ?? "")?.[1].toLowerCase();
      return request("/api/media/admin/prepare", { ticket, raw: original, signal, imageFormat, binaryLimit: preparation.maxOutputBytes, timeout: 180000 });
    } : undefined;
    const prepared = await prepareImageUpload(file, { signal: transfer.controller.signal, convert });
    if (!current()) throw stale();
    if (!prepared || !Number.isSafeInteger(prepared.size) || prepared.size < 1 || prepared.size > MAX_UPLOAD_BYTES || typeof prepared.type !== "string" || !prepared.type.startsWith("image/")) throw new Error("invalid_prepared_photo");
    await verifySession(ticket); if (!current()) throw stale();
    timer = setTimeout(() => transfer.controller.abort(), 120000);
    transfer.posted = true;
    const response = await fetch("/api/media/admin/assets", { method: "POST", credentials: "same-origin", cache: "no-store", signal: transfer.controller.signal,
      headers: { "Content-Type": prepared.type, "X-CSRF-Token": state.session.csrf }, body: prepared });
    transfer.rejected = response.status >= 400 && response.status < 500;
    let value; try { value = await response.json(); } catch { value = {}; }
    if (!current()) throw stale(); await verifySession(ticket); if (!current()) throw stale();
    if (!response.ok) throw Object.assign(new Error("photo_upload_failed"), { status: response.status, code: value.error });
    if (typeof value.duplicate !== "boolean") throw new TypeError("invalid_asset");
    const asset = parsePhotoAsset(value.asset);
    // Keep one bounded library page and this explicit new selection.
    const pageAssets = [...assets.values()].filter(value => photoPageIds.has(value.id)); assets.clear();
    for (const row of pageAssets) assets.set(row.id, row);
    assets.set(asset.id, asset); clearVideo();
    if (!updateComposition(state, { mediaId: asset.id })) throw stale();
    photoTransfer = null; attachmentChanged(); renderPhotoGrid(); el("photo-field").hidden = false; void showPhoto();
    notice("Photo ajoutée et choisie. Vérifie les destinataires avant de confirmer la diffusion.", false, "photo-status");
  } catch (error) {
    if (error.stale) return;
    if (currentBroadcast(state, ticket) && visible() && photoTransfer === transfer && transfer.posted && !transfer.rejected) {
      if (error.status === 401) { signOut(); return; }
      if (error.status === 403) { state.csrfFailed = true; el("reload").hidden = false; }
      notice("L’ajout de la photo n’a pas été confirmé. Ta sélection précédente est conservée ; consulte la bibliothèque avant de réessayer.", true, "photo-status");
    } else if (error.status === 401 || error.status === 403) report(error, "photo-status");
    else if (currentBroadcast(state, ticket) && visible() && photoTransfer === transfer) notice(error.status === 429 ? "Trop de demandes. Patiente un moment avant de réessayer." : "La photo n’a pas été ajoutée. Ta sélection précédente est conservée ; choisis de nouveau une photo pour réessayer.", true, "photo-status");
  } finally {
    clearTimeout(timer); controllers.delete(transfer.controller);
    if (photoTransfer === transfer) { photoTransfer = null; renderControls(); }
  }
}
function cancelPhotoUpload() {
  if (!photoTransfer) return;
  const uncertain = photoTransfer.posted && !photoTransfer.rejected;
  stopPhotoUpload(); renderControls(); notice(uncertain ? "L’ajout de la photo n’a pas été confirmé. Ta sélection précédente est conservée ; consulte la bibliothèque avant de réessayer." : "Ajout de photo annulé. Ta sélection précédente est conservée.", !!uncertain, "photo-status");
}
async function showPhoto() {
  clearPhoto(); const asset = assets.get(state.draft.mediaId); if (!asset) return;
  const ticket = broadcastTicket(state); const epoch = photoEpoch; const controller = new AbortController(); controllers.add(controller); const timer = setTimeout(() => controller.abort(), 15000);
  try {
    await verifySession(ticket);
    const response = await fetch(asset.thumbnailUrl, { credentials: "same-origin", cache: "no-store", signal: controller.signal });
    if (!response.ok || response.headers.get("content-type")?.split(";")[0] !== "image/jpeg") throw Object.assign(new Error("photo_unavailable"), { status: response.status });
    const blob = await response.blob(); if (!blob.size || blob.size > 5242880) throw new Error("photo_unavailable");
    if (!currentBroadcast(state, ticket) || !visible() || epoch !== photoEpoch || asset.id !== state.draft.mediaId) return;
    await verifySession(ticket);
    if (!currentBroadcast(state, ticket) || !visible() || epoch !== photoEpoch || asset.id !== state.draft.mediaId) return;
    photoUrl = URL.createObjectURL(blob); const image = node("img"); image.alt = ""; ui.attr(image, "aria-label", "Photo choisie pour cette diffusion"); image.src = photoUrl; replace(el("photo-preview"), image); notice("", false, "photo-status");
  } catch (error) { if (currentBroadcast(state, ticket) && epoch === photoEpoch) report(error, "photo-status"); }
  finally { clearTimeout(timer); controllers.delete(controller); }
}
function attachmentChanged() {
  state.previewEpoch += 1; state.preview = null; state.draft.allowRepeatMedia = false;
  compositionChanged();
}
function openVideoPicker() {
  if (el("pick-video").disabled || !state.visible || sessionPaused || !visible() || state.session?.videoEnabled !== true || state.session.videoCreationEnabled === false) return;
  videoPickerOwner = { id: state.session.id, csrf: state.session.csrf };
  el("video-file").click();
}
function chooseVideo() {
  const file = el("video-file").files?.[0], owner = videoPickerOwner;
  el("video-file").value = ""; videoPickerOwner = null;
  if (!file || !owner || owner.id !== state.session?.id || owner.csrf !== state.session?.csrf || state.session?.videoEnabled !== true || state.session.videoCreationEnabled === false
    || state.pending || sendBusy || photoTransfer || videoTransfer || state.csrfFailed) return;
  videoSelection = { file, ...owner };
  if (!state.visible || sessionPaused || !visible()) { if (visible()) void resumePrivate(); return; }
  resumeVideoSelection();
}
function resumeVideoSelection() {
  if (!state.visible || sessionPaused || !visible()) return;
  const selection = videoSelection; videoSelection = null;
  if (!selection || selection.id !== state.session?.id || selection.csrf !== state.session?.csrf || state.session?.videoEnabled !== true || state.session.videoCreationEnabled === false
    || state.pending || sendBusy || photoTransfer || videoTransfer || state.csrfFailed) return;
  const file = selection.file;
  // Native file metadata is only a hint. The preview must decode and the
  // server independently validates the MP4 bytes before keeping an upload.
  const mp4 = file.type === "video/mp4" || ["", "application/mp4", "video/x-m4v"].includes(file.type) && /\.mp4$/i.test(file.name ?? "");
  if (!mp4 || !Number.isSafeInteger(file.size) || file.size < 1 || file.size > MAX_VIDEO_BYTES) {
    notice("Choisis une vidéo MP4 de 100 Mo maximum.", true, "video-status"); return;
  }
  if (state.draft.body.length > 1000) { notice("Raccourcis ton texte à 1 000 caractères avant d’ajouter une vidéo.", true, "video-status"); return; }
  clearVideo(); clearPhoto(); updateComposition(state, { mediaId: null, videoId: null }); updatePhotoSelection();
  videoDraft = { file, url: null, ready: false, invalid: false, id: null };
  renderVideoDraft(); attachmentChanged();
}
function unconfirmedVideo() {
  const link = node("a", "Consulter mes médias", "text-button"); link.href = "/admin/media"; link.target = "_blank"; link.rel = "noopener noreferrer";
  replace(el("video-status"), node("span", "L’ajout de la vidéo n’a pas été confirmé. Consulte ta bibliothèque avant tout nouvel ajout."), link);
  el("video-status").classList.toggle("is-error", true);
}
function renderVideoDraft() {
  const draft = videoDraft; if (!draft || !state.visible || sessionPaused || !visible()) return;
  const ticket = broadcastTicket(state); if (!draft.url) draft.url = URL.createObjectURL(draft.file);
  draft.ready = false;
  const player = node("video"); player.controls = true; player.preload = "metadata"; player.playsInline = true;
  ui.attr(player, "aria-label", "Vidéo choisie pour cette diffusion"); player.src = draft.url;
  player.addEventListener("loadedmetadata", () => {
    if (videoDraft !== draft || !currentBroadcast(state, ticket) || !visible()) return;
    draft.ready = true; draft.invalid = false;
    if (!draft.failed) notice(draft.id ? "Vidéo chargée. Vérifie maintenant les destinataires avant de confirmer la diffusion." : "Vérifie l’aperçu, puis charge la vidéo avant de vérifier les destinataires.", false, "video-status"); renderControls();
  });
  player.addEventListener("error", () => {
    if (videoDraft !== draft || !currentBroadcast(state, ticket) || !visible()) return;
    draft.ready = false; draft.invalid = true;
    if (!draft.failed) notice("Cette vidéo ne peut pas être lue. Choisis une autre vidéo MP4.", true, "video-status"); renderControls();
  });
  replace(el("video-preview"), player); if (!draft.failed) notice("Préparation de l’aperçu vidéo…", false, "video-status"); renderControls();
}
function removeVideo() {
  if (state.pending || sendBusy || photoTransfer || videoTransfer) return;
  clearVideo(); updateComposition(state, { videoId: null }); attachmentChanged(); notice("", false, "video-status");
}
async function uploadVideo() {
  const draft = videoDraft;
  if (Date.now() < videoRetryAt || !draft?.ready || draft.invalid || draft.id || draft.failed || photoTransfer || videoTransfer || state.session?.videoEnabled !== true || state.session.videoCreationEnabled === false || state.pending || sendBusy || state.csrfFailed || !visible()) return;
  const ticket = broadcastTicket(state), transfer = { controller: new AbortController(), cancelled: false, draft };
  videoTransfer = transfer; controllers.add(transfer.controller); el("video-progress").value = 0;
  notice("Chargement de la vidéo… {percent} %", false, "video-status", { percent: ui.numberParam(0) }); renderControls();
  const current = () => currentBroadcast(state, ticket) && visible() && videoDraft === draft && videoTransfer === transfer && !transfer.controller.signal.aborted;
  try {
    await verifySession(ticket); if (!current()) throw stale();
    const result = await new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest(); let done = false;
      const abort = () => { xhr.abort(); finish(Object.assign(new Error("video_upload_cancelled"), { cancelled: transfer.cancelled })); };
      const finish = (error, value) => {
        if (done) return; done = true; transfer.controller.signal.removeEventListener("abort", abort);
        if (error) reject(error); else resolve(value);
      };
      xhr.open("POST", "/api/video/admin/assets"); xhr.withCredentials = true; xhr.timeout = 300000;
      xhr.setRequestHeader("Content-Type", "video/mp4"); xhr.setRequestHeader("X-CSRF-Token", state.session.csrf);
      xhr.upload.addEventListener("progress", (event) => {
        if (!current() || !Number.isFinite(event.loaded)) return;
        const percent = Math.max(0, Math.min(100, Math.floor(event.loaded * 100 / draft.file.size)));
        el("video-progress").value = percent; notice("Chargement de la vidéo… {percent} %", false, "video-status", { percent: ui.numberParam(percent) });
      });
      xhr.addEventListener("load", () => {
        transfer.rejected = xhr.status >= 400 && xhr.status < 500;
        let value = {}; try { if (xhr.responseText.length <= 8192) value = JSON.parse(xhr.responseText); } catch {}
        if (xhr.status < 200 || xhr.status >= 300) {
          const wait = Number(xhr.getResponseHeader?.("Retry-After"));
          finish(Object.assign(new Error("video_upload_failed"), { status: xhr.status, code: value.error,
            retryAfter: wait > 0 ? Math.min(3600, Math.ceil(wait)) : 60 }));
          return;
        }
        if (!validId(value.id) || value.bytes !== draft.file.size || value.mime !== "video/mp4" || Object.keys(value).length !== 3) { finish(new Error("invalid_video_response")); return; }
        finish(null, value);
      });
      xhr.addEventListener("error", () => finish(new Error("video_upload_failed")));
      xhr.addEventListener("timeout", () => finish(new Error("video_upload_timeout")));
      xhr.addEventListener("abort", () => finish(Object.assign(new Error("video_upload_cancelled"), { cancelled: transfer.cancelled })));
      transfer.controller.signal.addEventListener("abort", abort, { once: true });
      if (!current()) { finish(stale()); return; }
      try { transfer.posted = true; xhr.send(draft.file); } catch (error) { finish(error); }
    });
    if (!current()) throw stale(); await verifySession(ticket); if (!current()) throw stale();
    if (!updateComposition(state, { videoId: result.id })) throw stale();
    draft.id = result.id; compositionChanged(); notice("Vidéo chargée. Vérifie maintenant les destinataires avant de confirmer la diffusion.", false, "video-status");
  } catch (error) {
    if (!currentBroadcast(state, ticket) || !visible() || videoDraft !== draft || videoTransfer !== transfer) return;
    draft.failed = error.status !== 429 || !transfer.rejected;
    if (error.status === 401) { signOut(); return; }
    if (error.status === 403) { state.csrfFailed = true; el("reload").hidden = false; }
    if (transfer.posted && !transfer.rejected) unconfirmedVideo();
    else if (error.cancelled || transfer.cancelled) notice("Chargement annulé. Tu peux choisir de nouveau une vidéo.", false, "video-status");
    else if (error.status === 401 || error.status === 403 || error.status === 429) report(error, "video-status");
    else notice(error.status === 413 ? "Choisis une vidéo MP4 de 100 Mo maximum." : "La vidéo n’a pas été ajoutée. Tu peux choisir de nouveau une vidéo.", true, "video-status");
  } finally {
    controllers.delete(transfer.controller);
    if (videoTransfer === transfer) { videoTransfer = null; renderControls(); }
  }
}
function cancelVideoUpload() {
  if (!videoTransfer) return;
  const transfer = videoTransfer; transfer.cancelled = true; transfer.draft.failed = true;
  videoTransfer = null; transfer.controller.abort(); controllers.delete(transfer.controller);
  if (transfer.posted && !transfer.rejected) unconfirmedVideo();
  else notice("Chargement annulé. Tu peux choisir de nouveau une vidéo.", false, "video-status");
  renderControls();
}
function newId() { return [...crypto.getRandomValues(new Uint8Array(16))].map((value) => value.toString(16).padStart(2, "0")).join(""); }
async function send(retry = false) {
  if (Date.now() < campaignRetryAt || !state.visible || !visible() || sessionPaused || sendBusy || photoTransfer || videoTransfer || !retry && videoDraft && (!videoDraft.id || !videoDraft.ready || videoDraft.invalid)) return;
  // Only this explicit final action acknowledges the prepared snapshot. The
  // eligibility request never queues a campaign and an uncertain retry keeps
  // its original payload and identifier.
  if (!retry) { if (!canReviewBroadcast(state) || previewBusy) return; state.acknowledged = true; }
  const payload = retry ? retryCampaign(state) : prepareCampaign(state, newId()); if (!payload) return;
  const ticket = broadcastTicket(state); sendBusy = true; renderControls(); notice("Confirmation de cette diffusion…", false, "send-status");
  try {
    const result = await request("/api/broadcast/admin/campaigns", { ticket, body: payload });
    const campaign = acceptCampaign(state, ticket, result); if (!campaign) return;
    rememberCampaign(campaign); el("campaign-form").reset(); updatePhotoSelection(); clearPhoto(); clearVideo(); notice("", false, "video-status"); compositionChanged();
    notice(campaign.counts.total > 1 ? "Diffusion enregistrée pour {count} clients. Suis les remises et les éventuels destinataires ignorés dans l’historique." : "Diffusion enregistrée pour {count} client. Suis les remises et les éventuels destinataires ignorés dans l’historique.", false, "send-status", { count: ui.numberParam(campaign.counts.total) });
    renderHistory(); await showCampaign(campaign.id); void loadHistory();
  } catch (error) {
    const definitiveRejected = !error.proofFailure && ([400, 413].includes(error.status) || error.status === 409 && ["recipients_unavailable", "media_unavailable", "repeat_confirmation_required", "limit_reached"].includes(error.code));
    if (rejectCampaign(state, ticket, { csrfFailed: error.status === 403, definitiveRejected })) { compositionChanged(); report(error, "send-status"); }
  }
  finally { if (currentBroadcast(state, ticket)) { sendBusy = false; renderControls(); } }
}
const countSummary = (campaign) => ui.messageParam("{delivered} remis · {pending} en attente · {skipped} ignorés · {cancelled} annulés · {failed} en échec", { delivered: ui.numberParam(campaign.counts.delivered), pending: ui.numberParam(campaign.counts.pending + campaign.counts.sending), skipped: ui.numberParam(campaign.counts.skipped), cancelled: ui.numberParam(campaign.counts.cancelled), failed: ui.numberParam(campaign.counts.failed) });
function renderHistory() {
  const rows = [...campaigns.values()].sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id)).map((campaign) => {
    const button = node("button", undefined, "history-row"); button.type = "button"; button.setAttribute("aria-pressed", String(detailId === campaign.id));
    button.append(rawNode("strong", campaign.title), textNode("span", "{status} · {date}", { status: ui.messageParam(campaignNames[campaign.status]), date: ui.dateParam(campaign.createdAt) }), textNode("span", "{counts}", { counts: countSummary(campaign) }));
    button.addEventListener("click", () => { void showCampaign(campaign.id); }); return button;
  }); replace(el("history"), ...rows);
}
const parseSessionCampaign = (input) => parseCampaign(input, { video: state.session?.videoEnabled === true });
function parseHistoryPage(page, afterId) {
  if (!Array.isArray(page?.campaigns) || page.campaigns.length > 20 || typeof page.hasMore !== "boolean" || page.nextCursor !== null && !validId(page.nextCursor)) throw new TypeError("invalid_history");
  let previous = afterId; const parsed = page.campaigns.map((value) => { const campaign = parseSessionCampaign(value); if (previous !== null && campaign.id <= previous) throw new TypeError("invalid_history"); previous = campaign.id; return campaign; });
  if (page.hasMore && (!parsed.length || previous !== page.nextCursor)) throw new TypeError("invalid_history"); return parsed;
}
function trimCampaigns() {
  const retained = new Set([...activityIds, ...archiveIds, detailId]);
  for (const id of campaigns.keys()) if (!retained.has(id)) campaigns.delete(id);
}
async function loadHistory(more = false, { restartArchive = false, back = false } = {}) {
  if (historyBusy || more && (back ? !historyBack.length : !historyMore)) return;
  const ticket = broadcastTicket(state); historyBusy = true; renderControls();
  try {
    const incoming = new Map(); let page = null, nextActivity = null, nextArchive = null;
    let afterId = historyAfter, nextBack = historyBack, nextNumber = historyNumber;
    if (!more) {
      // The bounded activity snapshot is replaced on each poll. The complete
      // archive and its cursor remain independent from newly created random IDs.
      const activity = await request("/api/broadcast/admin/activity", { ticket });
      if (!Array.isArray(activity?.campaigns) || activity.campaigns.length > 30) throw new TypeError("invalid_activity");
      for (const value of activity.campaigns) { const campaign = parseSessionCampaign(value); if (incoming.has(campaign.id)) throw new TypeError("invalid_activity"); incoming.set(campaign.id, campaign); }
      nextActivity = new Set(incoming.keys());
      // Archive rows may still show a campaign that just left the live window.
      // Refresh only retained live rows, in bounded batches, before releasing
      // old activity rows. The selected detail is polled independently too.
      const previousLive = [...campaigns.values()].filter(campaign => ["queued", "running"].includes(campaign.status)
        && (archiveIds.has(campaign.id) || detailId === campaign.id) && !incoming.has(campaign.id)).slice(0, 10);
      for (const campaign of previousLive) {
        try {
          const current = parseSessionCampaign(await request(`/api/broadcast/admin/campaigns/${campaign.id}/summary`, { ticket }));
          if (current.id !== campaign.id) throw new TypeError("invalid_history"); incoming.set(current.id, current);
        } catch (error) { if (error.status === 404 && !error.stale) forgetCampaign(campaign.id); else throw error; }
      }
    }
    if (more || !historyStarted || restartArchive) {
      afterId = more ? back ? historyBack.at(-1) : historyCursor : null;
      nextBack = more ? back ? historyBack.slice(0, -1) : [...historyBack, historyAfter].slice(-100) : [];
      nextNumber = more ? historyNumber + (back ? -1 : 1) : 1;
      page = await request(`/api/broadcast/admin/campaigns?limit=20${afterId ? `&afterId=${afterId}` : ""}`, { ticket });
      const parsed = parseHistoryPage(page, afterId); nextArchive = new Set(parsed.map(campaign => campaign.id));
      for (const campaign of parsed) incoming.set(campaign.id, mergeCampaign(incoming.get(campaign.id), campaign));
    }
    if (!currentBroadcast(state, ticket)) return;
    for (const campaign of incoming.values()) rememberCampaign(campaign);
    if (nextActivity) activityIds = nextActivity;
    if (nextArchive) archiveIds = nextArchive;
    if (page) { historyCursor = page.nextCursor; historyMore = page.hasMore; historyStarted = true; historyAfter = afterId; historyBack = nextBack; historyNumber = nextNumber; }
    trimCampaigns();
    renderHistory(); notice(campaigns.size ? restartArchive ? "Les 20 diffusions les plus récentes et les envois en cours sont actualisés. Les pages d’archives remplacent la page affichée. Le parcours reprend au début de l’historique." : "Les 20 diffusions les plus récentes et les envois en cours sont actualisés. Les pages d’archives remplacent la page affichée." : "Aucune diffusion pour le moment.", false, "history-status");
  } catch (error) { report(error, "history-status"); }
  finally { if (currentBroadcast(state, ticket)) { historyBusy = false; renderControls(); } }
}
function rememberCampaign(incoming) {
  const previous = campaigns.get(incoming.id), current = mergeCampaign(previous, incoming); campaigns.set(current.id, current);
  if (previous && current !== previous && current.counts.total < previous.counts.total && detailId === current.id) {
    recipientEpoch += 1; recipientPage = null; recipientAfter = null; recipientBack = []; recipientsBusy = false;
    renderRecipientPage();
    if (detailElements?.campaignId === current.id) void loadRecipientPage();
  }
  return current;
}
function forgetCampaign(id) {
  campaigns.delete(id); activityIds.delete(id); archiveIds.delete(id);
  if (detailId === id) {
    detailEpoch += 1; recipientEpoch += 1; detailId = null; recipientPage = null; recipientAfter = null; recipientBack = []; recipientsBusy = false; detailElements = null;
    replace(el("campaign-detail"), node("p", "Cette diffusion n’est plus accessible.", "small-copy"));
  }
  renderHistory();
}
function renderDetail(campaign) {
  const section = el("campaign-detail"); section.hidden = false;
  if (detailElements?.campaignId !== campaign.id) {
    const heading = rawNode("h3", campaign.title), summary = node("p", undefined, "small-copy"), body = node("p", undefined, "campaign-body"), photo = node("p", "Une photo jointe", "small-copy");
    const cancel = node("button", undefined, "button secondary"); cancel.type = "button"; cancel.addEventListener("click", () => { void cancelCampaign(campaign.id); });
    const paused = node("p", "L’autorisation de cette diffusion n’est plus valable. Les envois restants ont été interrompus. Prépare une nouvelle diffusion si tu souhaites les confirmer de nouveau.", "small-copy");
    const recipientStatus = node("p", undefined, "status"); recipientStatus.setAttribute("role", "status");
    const list = node("ul", undefined, "recipient-list"), pager = node("div", undefined, "recipient-pager");
    const previous = node("button", "Destinataires précédents", "button secondary"), more = node("button", "Autres destinataires", "button secondary");
    previous.id = "recipients-previous"; more.id = "recipients-more"; previous.type = more.type = "button";
    previous.addEventListener("click", () => { void loadRecipientPage("previous"); }); more.addEventListener("click", () => { void loadRecipientPage("next"); }); pager.append(previous, more);
    detailElements = { campaignId: campaign.id, heading, summary, body, photo, cancel, paused, recipientStatus, list, previous, more };
    replace(section, heading, summary, body, photo, cancel, paused, recipientStatus, list, pager);
  }
  const elements = detailElements; ui.rawText(elements.heading, campaign.title);
  ui.text(elements.summary, "{status} · {counts}", { status: ui.messageParam(campaignNames[campaign.status]), counts: countSummary(campaign) });
  if (campaign.body) ui.rawText(elements.body, campaign.body); else ui.text(elements.body, campaign.videoId ? "Vidéo sans légende" : "Photo sans légende");
  ui.text(elements.photo, campaign.videoId ? "Une vidéo jointe" : "Une photo jointe");
  elements.photo.hidden = !campaign.mediaId && !campaign.videoId; elements.paused.hidden = campaign.status !== "paused";
  elements.cancel.hidden = !["queued", "running"].includes(campaign.status) || campaign.counts.pending + campaign.counts.sending === 0;
  ui.text(elements.cancel, "Annuler les {count} envois en attente", { count: ui.numberParam(campaign.counts.pending + campaign.counts.sending) });
  renderRecipientPage();
}
function renderRecipientPage() {
  if (!detailElements || detailElements.campaignId !== detailId) return;
  const campaign = campaigns.get(detailId), page = recipientPage?.campaignId === detailId ? recipientPage : null;
  if (detailElements.renderedPage !== page) {
    replace(detailElements.list, ...(page?.recipients ?? []).map((recipient) => textNode("li", "{name} · {status}{reason}", { name: recipient.client.pseudonym, status: ui.messageParam(recipientNames[recipient.state]), reason: ui.messageParam(recipient.reason ? " · {reason}" : "", { reason: ui.messageParam(recipient.reason ? reasonNames[recipient.reason] : "") }) })));
    detailElements.renderedPage = page;
  }
  ui.text(detailElements.recipientStatus, page ? "Page {page} · {count} destinataires dans cette diffusion." : "Chargement…", { page: ui.numberParam(recipientBack.length + 1), count: ui.numberParam(campaign?.counts.total ?? 0) });
  detailElements.previous.hidden = recipientBack.length === 0; detailElements.more.hidden = !page?.hasMore;
  detailElements.previous.disabled = recipientsBusy; detailElements.more.disabled = recipientsBusy;
}
async function loadRecipientPage(direction = "first") {
  const id = detailId; if (!id || recipientsBusy || direction === "next" && !recipientPage?.hasMore || direction === "previous" && !recipientBack.length) return;
  const after = direction === "next" ? recipientPage.nextCursor : direction === "previous" ? recipientBack.at(-1) : direction === "current" ? recipientAfter : null;
  const back = direction === "next" ? [...recipientBack, recipientAfter] : direction === "previous" ? recipientBack.slice(0, -1) : direction === "current" ? [...recipientBack] : [];
  const epoch = ++recipientEpoch, detail = detailEpoch, ticket = broadcastTicket(state); recipientsBusy = true; renderRecipientPage();
  try {
    const page = parseRecipientPage(await request(`/api/broadcast/admin/campaigns/${id}/recipients?limit=50${after ? `&afterId=${after}` : ""}`, { ticket }), { campaignId: id, afterId: after });
    if (id !== detailId || detail !== detailEpoch || epoch !== recipientEpoch) return;
    recipientPage = page; recipientAfter = after; recipientBack = back; renderRecipientPage();
  } catch (error) { if (id === detailId && detail === detailEpoch && epoch === recipientEpoch) report(error, "history-status"); }
  finally { if (id === detailId && detail === detailEpoch && epoch === recipientEpoch) { recipientsBusy = false; renderRecipientPage(); } }
}
async function showCampaign(id, refresh = false, refreshRecipients = false) {
  if (!validId(id)) return;
  if (!refresh) {
    detailId = id; trimCampaigns(); detailEpoch += 1; recipientEpoch += 1; recipientPage = null; recipientAfter = null; recipientBack = []; recipientsBusy = false; detailElements = null;
    replace(el("campaign-detail"), node("p", "Chargement…", "status")); el("campaign-detail").hidden = false; renderHistory();
  }
  const epoch = detailEpoch;
  try {
    const result = parseSessionCampaign(await request(`/api/broadcast/admin/campaigns/${id}/summary`));
    if (result.id !== id) throw new TypeError("invalid_campaign_summary");
    if (detailId !== id || detailEpoch !== epoch) return;
    const current = rememberCampaign(result); renderDetail(current); renderHistory();
    if (!recipientPage && !recipientsBusy) await loadRecipientPage();
    else if (refreshRecipients) await loadRecipientPage("current");
  } catch (error) { if (detailId === id && detailEpoch === epoch) { if (error.status === 404 && !error.stale) forgetCampaign(id); report(error, "history-status"); } }
}
async function cancelCampaign(id) {
  if (state.csrfFailed || detailId !== id) return; const ticket = broadcastTicket(state); const epoch = detailEpoch;
  for (const button of el("campaign-detail").querySelectorAll("button")) button.disabled = true;
  try {
    const campaign = parseSessionCampaign(await request(`/api/broadcast/admin/campaigns/${id}/cancel`, { ticket, body: {} })); rememberCampaign(campaign); renderHistory();
    if (detailId === id && epoch === detailEpoch) { detailEpoch += 1; recipientEpoch += 1; recipientPage = null; recipientsBusy = false; recipientAfter = null; recipientBack = []; await showCampaign(id, true); } notice("Les envois encore en attente ont été annulés. Les messages déjà remis restent dans les conversations.", false, "history-status");
  } catch (error) { report(error, "history-status"); if (detailId === id && epoch === detailEpoch && !error.stale) void showCampaign(id, true); }
}
function scheduleHistory() {
  clearTimeout(pollTimer); if (!state.session || !visible() || sessionPaused) return;
  const ticket = broadcastTicket(state);
  pollTimer = setTimeout(async () => {
    if (!currentBroadcast(state, ticket) || !visible()) return;
    if (Date.now() < historyRetryAt) { scheduleHistory(); return; }
    try { await loadHistory(); if (currentBroadcast(state, ticket) && detailId && Date.now() >= historyRetryAt) await showCampaign(detailId, true); }
    finally { if (currentBroadcast(state, ticket) && visible()) scheduleHistory(); }
  }, Math.max(30000, historyRetryAt - Date.now()));
}
async function bootstrap(message = "") {
  if (!visible()) return; clearPrivate(true); const ticket = broadcastTicket(state); notice("Vérification de la connexion…");
  try {
    const session = await request("/api/broadcast/admin/session", { ticket });
    if (!acceptBroadcastSession(state, ticket, session)) { signOut(); return; } armExpiry();
    el("broadcast-content").hidden = false; el("logout").hidden = false; el("reload").hidden = false; el("photo-options").hidden = !state.session.mediaEnabled;
    notice(message); renderControls();
    await Promise.all([loadContacts(), loadHistory(), loadLabels().catch((error) => report(error, "contacts-status"))]);
    if (currentBroadcast(state, ticket)) scheduleHistory();
  } catch (error) {
    if (error.stale) return; if (error.status === 401) { signOut(); return; }
    clearDisplay(); notice(error.status === 404 ? "Les diffusions ne sont pas activées pour le moment." : "Les diffusions sont momentanément indisponibles. Actualise la page pour réessayer.", true); el("reload").hidden = false;
  }
}
async function logout() {
  if (logoutBusy || !state.session || !visible()) return; logoutBusy = true; const csrf = state.session.csrf; clearPrivate(); const epoch = state.epoch;
  notice("Déconnexion en cours…"); const controller = new AbortController(); controllers.add(controller); const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin", cache: "no-store", signal: controller.signal, headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf }, body: "{}" });
    if (epoch !== state.epoch || !visible()) return; if (response.ok || response.status === 401) signOut(); else await bootstrap("La déconnexion n’a pas été confirmée. Réessaie de te déconnecter.");
  } catch { if (epoch === state.epoch && visible()) await bootstrap("La déconnexion n’a pas été confirmée. Réessaie de te déconnecter."); }
  finally { clearTimeout(timer); controllers.delete(controller); logoutBusy = false; }
}
function filterValues() {
  return { q: el("search").value || "", tagId: el("tag-filter").value || null, groupId: el("group-filter").value || null,
    access: el("access-filter").value || "active", unread: !!el("unread-filter").checked, reminder: el("reminder-filter").value || "all" };
}
function filtersChanged() {
  if (state.pending || !state.session?.largeAudiencesEnabled) return;
  state.previewEpoch += 1; state.preview = null; state.draft.allowRepeatMedia = false;
  updateAudience(state, { filters: filterValues() }); contactsDirty = true; compositionChanged();
  notice("Clique sur Rechercher pour appliquer ces filtres.", false, "contacts-status");
}
el("audience-mode").addEventListener("change", () => {
  if (updateAudience(state, { mode: el("audience-mode").value, filters: filterValues() })) { compositionChanged(); if (state.audienceMode !== "all") void loadContacts(); }
});
el("filters").addEventListener("input", filtersChanged); el("filters").addEventListener("change", filtersChanged);
el("filters").addEventListener("submit", (event) => { event.preventDefault(); if (state.pending) return; updateAudience(state, { filters: filterValues() }); void loadContacts(); });
el("more-contacts").addEventListener("click", () => { void loadContacts(true); });
el("previous-contacts").addEventListener("click", () => { void loadContacts(true, true); });
el("selected-previous").addEventListener("click", () => { if (!state.pending && selectedPage > 0) { selectedPage -= 1; renderSelection(); } });
el("selected-more").addEventListener("click", () => { if (!state.pending && (selectedPage + 1) * 50 < state.selected.size) { selectedPage += 1; renderSelection(); } });
el("clear-selection").addEventListener("click", () => { if (clearSelection(state)) compositionChanged(); });
for (const [element, key] of [["campaign-title", "title"], ["campaign-body", "body"]]) el(element).addEventListener("input", () => { updateComposition(state, { [key]: el(element).value }); compositionChanged(); });
el("pick-photo").addEventListener("click", openPhotoPicker);
el("photo-file").addEventListener("change", () => { void choosePhotoFile(); });
el("photo-file").addEventListener("cancel", () => { photoPickerOwner = null; });
el("cancel-photo-upload").addEventListener("click", cancelPhotoUpload);
el("remove-photo").addEventListener("click", () => selectPhoto(null));
el("pick-video").addEventListener("click", openVideoPicker);
el("video-file").addEventListener("change", chooseVideo);
el("video-file").addEventListener("cancel", () => { videoPickerOwner = null; });
el("upload-video").addEventListener("click", () => { void uploadVideo(); });
el("remove-video").addEventListener("click", removeVideo);
el("cancel-video").addEventListener("click", cancelVideoUpload);
el("allow-repeat").addEventListener("change", () => { updateComposition(state, { allowRepeatMedia: el("allow-repeat").checked }); renderControls(); });
el("load-photos").addEventListener("click", () => { void loadPhotos(); }); el("more-photos").addEventListener("click", () => { void loadPhotos(true); }); el("previous-photos").addEventListener("click", () => { void loadPhotos(true, true); }); el("first-photos").addEventListener("click", () => { void loadPhotos(); });
el("preview").addEventListener("click", () => { void preview(); }); el("campaign-form").addEventListener("submit", (event) => { event.preventDefault(); void send(); });
el("retry").addEventListener("click", () => { void send(true); }); el("refresh-history").addEventListener("click", () => { void loadHistory(false, { restartArchive: true }); if (detailId) void showCampaign(detailId, true, true); });
el("more-history").addEventListener("click", () => { void loadHistory(true); }); el("previous-history").addEventListener("click", () => { void loadHistory(true, { back: true }); }); el("first-history").addEventListener("click", () => { void loadHistory(false, { restartArchive: true }); }); el("reload").addEventListener("click", () => { suspendPrivate(); void resumePrivate(); }); el("logout").addEventListener("click", () => { void logout(); });
document.addEventListener("visibilitychange", () => { if (visible()) void resumePrivate(); else suspendPrivate(); }); window.addEventListener("pagehide", () => suspendPrivate()); window.addEventListener("pageshow", (event) => { if (event.persisted && visible()) void resumePrivate(); });
window.addEventListener("online", () => { if (visible() && sessionPaused) void resumePrivate(); });
if (visible()) void bootstrap(); else clearPrivate();
