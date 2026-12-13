"use strict";

import { normalizeInvitationCode } from "/invitation-code.js";

// UI sources are French; private values never enter the translation catalog.
const accessI18n = globalThis.JessieI18n ?? {
  t(source, params = {}) { return source.replace(/\{([A-Za-z][A-Za-z0-9_]*)\}/g, (whole, key) => Object.hasOwn(params, key) ? String(params[key]) : whole); },
  text(node, source, params = {}) { node.textContent = this.t(source, params); },
  attr(node, name, source, params = {}) { node.setAttribute(name, this.t(source, params)); },
  rawText(node, value) { node.textContent = value; },
  forget() {},
  dateParam(value, options = {}) { return new Date(value).toLocaleString("fr-FR", options); },
  numberParam(value, options = {}) { return value.toLocaleString("fr-FR", options); },
};

const element = (id) => document.getElementById(id);
const status = element("access-status");
const loginForm = element("client-login-form");
const registrationForm = element("registration-form");
const invitationCodeForm = element("invitation-code-form");
const connected = element("client-connected");
const verificationSection = element("email-verification");
const publicEntry = ["/", "/app", "/index.html"].includes(location.pathname);
let openConversation = publicEntry;
let invitationToken = null, invitationLink = null, invitationRetryAt = 0;
let codeEntry = false;
let verificationToken = null;
let verificationFlow = false;
let csrf = null;
let busy = false;
let generation = 0;
let cancelSessionCheck = null;
let checkingSession = false;
let sessionOwner = null;
let displayedSession = null;
let notificationsPanel = null;
let pendingPolls = 0;
let recoveryEnabled = null;
let recoveryCapabilityPending = false;
let recoveryCapabilityFailed = false;
let recoveryCapabilityEpoch = 0;
let submitEpoch = 0;
let sessionRefreshEpoch = 0;
let registrationPending = null;
let registrationInterrupted = false;
const controllers = new Set();
const visible = () => document.visibilityState === "visible";
const recoveryRetry = document.createElement("button"); recoveryRetry.id = "client-recovery-retry";
recoveryRetry.type = "button"; recoveryRetry.className = "button button-secondary"; recoveryRetry.hidden = true;
accessI18n.text(recoveryRetry, "Réessayer « Mot de passe oublié ? »");
element("client-recovery-link").parentElement.append(recoveryRetry);

// Tokens travel in URL fragments, never query strings, storage or page markup.
const notificationReference = globalThis.JessieNotificationLink?.read() ?? null;
{
  const entries = [...new URLSearchParams(location.hash.slice(1)).entries()];
  if (entries.length === 1 && /^[A-Za-z0-9_-]{43}$/.test(entries[0][1])) {
    if (entries[0][0] === "invitation") invitationLink = entries[0][1];
    if (entries[0][0] === "verification") { verificationToken = entries[0][1]; verificationFlow = true; }
  }
}
const cleanEntryPath = publicEntry ? "/" : "/access";
history.replaceState(null, "", notificationReference ? `${cleanEntryPath}#notification=${notificationReference}` : cleanEntryPath);

function notice(message, error = false) { accessI18n.text(status, message); status.classList.toggle("is-error", error); }
function invalidate() {
  generation += 1; recoveryCapabilityEpoch += 1; recoveryCapabilityPending = false;
  notificationsPanel?.clear(); notificationsPanel = null;
  cancelSessionCheck?.(); cancelSessionCheck = null;
  for (const controller of controllers) controller.abort(); controllers.clear();
}
function setBusy(value) { busy = value; for (const button of document.querySelectorAll("button")) if (button.getAttribute("data-jm-language") === null) button.disabled = value; }
function validClientSession(session) {
  const user = session?.user; const access = session?.access;
  const date = (value) => Number.isSafeInteger(value) && value >= 0 && value <= 253402300799999;
  return user?.role === "client" && typeof user.id === "string" && user.id.length === 32 && /^[a-f0-9]{32}$/.test(user.id)
    && typeof user.pseudonym === "string" && user.pseudonym.length <= 64 && user.pseudonym.isWellFormed()
    && typeof session.csrf === "string" && session.csrf.length === 43 && /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(session.csrf)
    && date(session.expiresAt) && session.expiresAt > Date.now() && ["pending", "active", "expired"].includes(access?.state)
    && access.admissionPolicy === "manual_invitation" && ["emailVerified", "invitationConsumed", "ageAssured", "approved"].every((key) => typeof access[key] === "boolean")
    && (access.expiresAt === null || date(access.expiresAt));
}
function sameClientOwner(first, second) { return first.user.id === second.user.id && first.user.role === second.user.role && first.csrf === second.csrf; }
function signedOut(message = "", { allowRecovery = true } = {}) {
  invalidate(); csrf = null; displayedSession = null; sessionOwner = null; pendingPolls = 0;
  element("client-chat-link").hidden = true;
  element("access-retry").hidden = true;
  element("access-intro").hidden = false;
  loginForm.hidden = Boolean(invitationToken || verificationToken || codeEntry);
  registrationForm.hidden = !invitationToken;
  invitationCodeForm.hidden = !codeEntry || Boolean(invitationToken || verificationToken);
  verificationSection.hidden = !verificationToken;
  element("verify-email-button").hidden = true;
  connected.hidden = true;
  element("entry-role-choice").hidden = true;
  element("resend-section").hidden = codeEntry;
  accessI18n.text(element("access-title"), invitationToken ? "Bienvenue dans mon espace." : "Bienvenue.");
  loginForm.reset(); clearPrivateAccessSummary();
  notice(message);
  updateRecoveryLink({ allowLoad: allowRecovery });
}
function openDestination(path) {
  location.replace(path + (notificationReference ? `#notification=${notificationReference}` : ""));
}
function showEntry(entry) {
  const exact = (value, keys) => value && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
  if (!exact(entry, ["status", "client", "administrator"]) || !["available", "unavailable"].includes(entry.status)) throw new Error("invalid_entry");
  const { client, administrator } = entry;
  const paths = { signed_out: "/access", pending: "/access", expired: "/access", active: "/messages" };
  if (client !== null && (!exact(client, ["state", "href"]) || !Object.hasOwn(paths, client.state)
    || client.href !== paths[client.state] && !(client.state === "active" && client.href === "/access"))) throw new Error("invalid_entry");
  if (administrator !== null && (!exact(administrator, ["state", "href"]) || administrator.state !== "connected" || administrator.href !== "/admin")) throw new Error("invalid_entry");
  if (entry.status === "unavailable" || client === null && administrator === null) throw new Error("entry_unavailable");
  if (administrator && client && client.state !== "signed_out") {
    signedOut("", { allowRecovery: false }); loginForm.hidden = true; element("resend-section").hidden = true;
    invitationCodeForm.hidden = true;
    element("client-recovery-link").hidden = true; recoveryRetry.hidden = true;
    accessI18n.text(element("access-title"), "Choisis ton espace.");
    element("entry-client-link").href = client.href + (notificationReference ? `#notification=${notificationReference}` : "");
    element("entry-admin-link").href = notificationReference ? `/admin/messages#notification=${notificationReference}` : "/admin";
    element("entry-role-choice").hidden = false;
    return;
  }
  if (administrator) { openDestination(notificationReference ? "/admin/messages" : "/admin"); return; }
  if (client && client.state !== "signed_out") { openDestination(client.href); return; }
  signedOut();
}
function signedIn(session) {
  if (!validClientSession(session)) throw new Error("invalid_client_session");
  if (displayedSession && !connected.hidden && sameClientOwner(displayedSession, session)
    && displayedSession.user.pseudonym === session.user.pseudonym
    && Object.keys(session.access).every((key) => session.access[key] === displayedSession.access[key])) {
    displayedSession = session;
    planSessionCheck(session.expiresAt, session.access.state === "pending" && pendingPolls < 60 ? 15000 : 300000);
    return;
  }
  displayedSession = session;
  codeEntry = false; invitationCodeForm.reset(); invitationCodeForm.hidden = true;
  invalidate(); csrf = session.csrf; loginForm.reset(); registrationForm.reset();
  element("client-chat-link").hidden = true;
  element("client-chat-note").hidden = true;
  accessI18n.rawText(element("client-chat-note"), "");
  element("access-intro").hidden = true;
  element("access-retry").hidden = true;
  loginForm.hidden = true; registrationForm.hidden = true; connected.hidden = false;
  updateRecoveryLink();
  verificationSection.hidden = !verificationToken;
  accessI18n.text(element("access-title"), "Ton espace privé.");
  accessI18n.rawText(element("client-name"), session.user.pseudonym);
  const access = session.access;
  const stateMessage = access.state === "active" ? "On reprend notre conversation ?"
    : access.state === "expired" ? "Ton accès est arrivé à son terme. Écris-moi pour le renouveler."
    : !access.emailVerified ? "Confirme ton e-mail pour continuer."
    : "Ton e-mail est confirmé. Reconnecte-toi pour activer ton accès.";
  accessI18n.text(element("client-access-state"), stateMessage);
  const list = element("client-checks"); accessI18n.forget(list); list.replaceChildren(); list.hidden = true;
  element("client-validity").hidden = access.state !== "active" || access.expiresAt === null;
  if (!element("client-validity").hidden) accessI18n.text(element("client-validity"), "Ton accès est ouvert jusqu’au {date}.", { date: accessI18n.dateParam(access.expiresAt) });
  else accessI18n.rawText(element("client-validity"), "");
  element("renewal-contact").hidden = access.state !== "expired";
  element("check-client-access").hidden = access.state !== "pending";
  element("resend-section").hidden = access.emailVerified;
  if (sessionOwner !== session.user.id || access.state !== "pending") pendingPolls = 0;
  sessionOwner = session.user.id;
  planSessionCheck(session.expiresAt, access.state === "pending" && pendingPolls < 60 ? 15000 : 300000);
  if (session.user.role === "client" && access.state === "active") {
    void loadChatAccess();
    if (globalThis.JessieNotifications) {
      const ticket = generation, owner = { id: session.user.id, csrf };
      notificationsPanel = globalThis.JessieNotifications.mount(element("notifications-client-host"), {
        role: "client", owner, isCurrent: () => ticket === generation && visible() && !connected.hidden && csrf === owner.csrf,
      });
    }
  }
}
function updateRecoveryLink({ allowLoad = false } = {}) {
  element("client-recovery-link").hidden = recoveryEnabled !== true || loginForm.hidden || !visible();
  recoveryRetry.hidden = recoveryEnabled !== null || !recoveryCapabilityFailed || recoveryCapabilityPending || loginForm.hidden || !visible();
  recoveryRetry.disabled = busy || recoveryCapabilityPending;
  if (allowLoad && visible() && !loginForm.hidden && recoveryEnabled === null && !recoveryCapabilityPending) void loadRecoveryCapability();
}
async function loadRecoveryCapability() {
  if (!visible() || loginForm.hidden || recoveryEnabled !== null || recoveryCapabilityPending) return;
  const epoch = ++recoveryCapabilityEpoch;
  recoveryCapabilityPending = true; recoveryCapabilityFailed = false; updateRecoveryLink();
  try {
    const capability = await request("/api/access/recovery/capabilities");
    if (epoch !== recoveryCapabilityEpoch || !visible()) return;
    if (capability?.enabled !== true || capability.password?.minLength !== 8 || capability.password?.maxLength !== 128) throw new Error("invalid_recovery_capability");
    recoveryEnabled = true;
  } catch (error) {
    if (error.stale || epoch !== recoveryCapabilityEpoch || !visible()) return;
    recoveryEnabled = error.status === 404 ? false : null;
    recoveryCapabilityFailed = error.status !== 404;
  } finally {
    if (epoch === recoveryCapabilityEpoch) { recoveryCapabilityPending = false; updateRecoveryLink(); }
  }
}
recoveryRetry.addEventListener("click", () => { if (!busy) void loadRecoveryCapability(); });
async function loadChatAccess() {
  const ticket = generation;
  try {
    const capability = await request("/api/chat/client/capabilities");
    if (ticket !== generation) return;
    if (capability.enabled !== true) { element("client-chat-note").hidden = false; accessI18n.text(element("client-chat-note"), "La conversation sera bientôt disponible. Tu peux revenir ici pour la retrouver."); return; }
    if ((openConversation || notificationReference) && visible()) { openDestination("/messages"); return; }
    element("client-chat-link").hidden = false;
    element("client-chat-note").hidden = true;
    accessI18n.rawText(element("client-chat-note"), "");
  } catch (error) {
    if (error.stale) return;
    if (error.status === 404) { element("client-chat-note").hidden = false; accessI18n.text(element("client-chat-note"), "La conversation sera bientôt disponible. Tu peux revenir ici pour la retrouver."); return; }
    if (error.status === 401 || error.status === 403) signedOut("Ton accès doit être vérifié. Reconnecte-toi pour continuer.");
    else sessionUnavailable();
  }
}
async function request(path, { body, mutation = false, authenticated = false } = {}) {
  const headers = {};
  if (mutation) { headers["Content-Type"] = "application/json"; headers[authenticated ? "X-CSRF-Token" : "X-Jessie-Request"] = authenticated ? csrf ?? "" : "1"; }
  const controller = new AbortController(); controllers.add(controller);
  const ticket = generation;
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(path, { method: mutation ? "POST" : "GET", credentials: "same-origin", cache: "no-store", headers, body: mutation ? JSON.stringify(body ?? {}) : undefined, signal: controller.signal });
    let data;
    try { data = await response.json(); }
    catch { throw Object.assign(new Error("invalid_response"), { status: response.ok ? undefined : response.status }); }
    if (ticket !== generation) throw Object.assign(new Error("stale_response"), { stale: true });
    if (!response.ok) {
      const seconds = Number(response.headers?.get?.("Retry-After"));
      throw Object.assign(new Error("request_failed"), { status: response.status, code: data.error,
        retryAfter: seconds > 0 ? Math.min(seconds, 3600) : 0 });
    }
    return data;
  } catch (error) {
    if (ticket !== generation) throw Object.assign(new Error("stale_response"), { stale: true });
    throw error;
  } finally { clearTimeout(timeout); controllers.delete(controller); }
}
function errorMessage(error) {
  if (error.status === 401) return "Le lien ou les identifiants sont invalides ou expirés.";
  if (error.status === 429) return "Trop de tentatives. Patiente un moment avant de réessayer.";
  if (error.status === 403) return "La demande a été refusée. Recharge la page puis réessaie.";
  if (error.status === 400) return error.code === "registration_failed" ? "L’inscription n’a pas pu être finalisée. Vérifie ton invitation et tes informations." : "Vérifie les informations saisies.";
  return "L’accès est indisponible pour le moment. Réessaie dans quelques instants.";
}
async function submit(action) {
  if (busy || !visible()) return; const epoch = ++submitEpoch; setBusy(true);
  try { await action(); } catch (error) {
    if (!error.stale) notice(error.loginUnconfirmed
      ? "La connexion a peut-être abouti, mais sa vérification a échoué. Actualise la page pour vérifier ta session avant de réessayer."
      : errorMessage(error), true);
  }
  finally { if (epoch === submitEpoch) { globalThis.JessiePasswordFields?.resetAll(); for (const input of document.querySelectorAll('input[type="password"]')) input.value = ""; setBusy(false); updateRecoveryLink(); } }
}
loginForm.addEventListener("submit", (event) => {
  invitationLink = null;
  event.preventDefault(); void submit(async () => {
    notice("Connexion en cours…");
    const email = element("login-email").value;
    let login;
    try { login = await request("/api/access/login", { mutation: true, body: { email, password: element("login-password").value } }); }
    catch (error) {
      if (!error.stale && error.status === 401) {
        element("resend-email").value = email;
        notice("Connexion impossible avec cet e-mail et ce mot de passe. Si tu viens de t’inscrire, vérifie ton e-mail ou demande un nouveau lien ci-dessous.", true);
        return;
      }
      throw error;
    }
    try {
      if (!validClientSession(login)) throw new Error("invalid_client_session");
      // Another window may replace the cookie after the login response. Only
      // the final GET can identify the session currently owned by this page.
      const current = await request("/api/access/session");
      if (!validClientSession(current)) throw new Error("invalid_client_session");
      const unchanged = sameClientOwner(login, current);
      verificationFlow = false;
      openConversation = true;
      signedIn(current);
      if (unchanged && !current.access.emailVerified) element("resend-email").value = email;
      notice(unchanged ? "" : "La connexion a changé. Cet espace correspond à ta session actuelle.");
    } catch (error) { if (!error.stale) error.loginUnconfirmed = true; throw error; }
  });
});
registrationForm.addEventListener("submit", (event) => {
  event.preventDefault(); void submit(async () => {
    if (!invitationToken || !element("age-declared").checked) { notice("L’invitation et la déclaration de majorité sont nécessaires.", true); return; }
    notice("Création du compte…");
    const email = element("registration-email").value;
    const operation = {}; registrationPending = operation;
    try { await request("/api/access/register", { mutation: true, body: { invitationToken, email, pseudonym: element("registration-name").value, password: element("registration-password").value, ageDeclared: true } }); }
    catch (error) {
      if (error.stale) throw error;
      if (!error.status || error.status >= 500) { uncertainRegistration(email); return; }
      if ([400, 401].includes(error.status)) {
        element("resend-email").value = email;
        notice("L’inscription n’a pas pu être finalisée. Si tu as déjà créé ton compte, connecte-toi ou demande un nouvel e-mail de confirmation ci-dessous.", true);
        return;
      }
      throw error;
    } finally { if (registrationPending === operation) registrationPending = null; }
    invitationToken = null; registrationForm.reset(); signedOut("Ton compte est créé. L’e-mail de confirmation est en cours d’envoi. Vérifie aussi tes indésirables ; tu peux demander un nouvel e-mail ci-dessous. Après confirmation, connecte-toi pour accéder à la messagerie.");
    element("login-email").value = email; element("resend-email").value = email;
  });
});
function returnToLogin() { invitationLink = null; codeEntry = false; invitationToken = null; verificationToken = null; invitationCodeForm.reset(); registrationForm.reset(); signedOut(); element("login-email").focus(); }
function uncertainRegistration(email = "") {
  returnToLogin();
  element("login-email").value = email; element("resend-email").value = email;
  element("resend-section").open = true;
  notice("L’inscription a peut-être abouti. Vérifie tes e-mails, puis connecte-toi. Tu peux demander un nouvel e-mail de confirmation ci-dessous ; inutile de créer un autre compte.", true);
}
element("show-login").addEventListener("click", returnToLogin);
element("cancel-invitation-code").addEventListener("click", returnToLogin);
element("verification-login-button").addEventListener("click", returnToLogin);
element("show-invitation-code").addEventListener("click", () => {
  if (busy || !visible()) return; invitationLink = null; invitationToken = null; codeEntry = true; signedOut(); element("invitation-code").focus();
});
function invitationSummary(invitation) {
  if (!invitation || !Number.isSafeInteger(invitation.expiresAt) || invitation.expiresAt < 0 || invitation.expiresAt > 253402300799999
    || !(invitation.accessDays === null || Number.isSafeInteger(invitation.accessDays) && invitation.accessDays >= 1 && invitation.accessDays <= 3650)) throw new Error("invalid_invitation");
  accessI18n.text(element("invitation-summary"), invitation.accessDays === null
    ? "Invitation valable jusqu’au {date}. Accès sans limite de durée après confirmation de ton e-mail."
    : "Invitation valable jusqu’au {date}. Accès prévu pour {days} jours après confirmation de ton e-mail.",
  { date: accessI18n.dateParam(invitation.expiresAt), ...(invitation.accessDays === null ? {} : { days: accessI18n.numberParam(invitation.accessDays) }) });
}
invitationCodeForm.addEventListener("submit", (event) => {
  event.preventDefault(); void submit(async () => {
    const code = normalizeInvitationCode(element("invitation-code").value);
    if (code === null) { notice("Ce code doit contenir 20 lettres ou chiffres. Colle le code complet reçu de Jessie.", true); return; }
    notice("Vérification du code…");
    let invitation;
    try { invitation = await request("/api/access/invitation", { mutation: true, body: { token: code } }); }
    catch (error) { if (!error.stale && [400, 401, 404].includes(error.status)) { notice("Ce code n’est pas disponible. Si tu as déjà créé ton compte, choisis « J’ai déjà un compte » pour te connecter ou demander un nouvel e-mail. Sinon, demande une nouvelle invitation à Jessie.", true); return; } throw error; }
    invitationSummary(invitation);
    invitationToken = code; codeEntry = false; invitationCodeForm.reset(); signedOut(); element("registration-email").focus();
  });
});
async function confirmEmailFromLink() {
  if (!verificationToken) return;
  await submit(async () => {
    element("verify-email-button").hidden = true;
    notice("Confirmation de ton e-mail en cours…");
    try { await request("/api/access/verify-email", { mutation: true, body: { token: verificationToken } }); }
    catch (error) {
      if (error.stale) throw error;
      if (![400, 401].includes(error.status)) { element("verify-email-button").hidden = false; throw error; }
      returnToLogin();
      notice("Ce lien de confirmation est invalide, expiré ou déjà utilisé. Connecte-toi si ton e-mail est confirmé, ou demande un nouvel e-mail ci-dessous.", true);
      return;
    }
    returnToLogin();
    notice("Ton adresse e-mail est vérifiée. Connecte-toi pour ouvrir ta conversation.");
  });
}
element("verify-email-button").addEventListener("click", () => { void confirmEmailFromLink(); });
element("resend-form").addEventListener("submit", (event) => {
  event.preventDefault(); void submit(async () => {
    await request("/api/access/resend-verification", { mutation: true, body: { email: element("resend-email").value } });
    element("resend-form").reset(); notice("Si les informations correspondent à un compte en attente, un nouvel e-mail de vérification sera envoyé.");
  });
});
async function logout(all) { await submit(async () => {
  await request(all ? "/api/access/logout-all" : "/api/access/logout", { mutation: true, authenticated: true });
  signedOut(all ? "Toutes tes sessions sont déconnectées." : "Tu es déconnecté.");
}); }
element("client-logout").addEventListener("click", () => { void logout(false); });
element("client-logout-all").addEventListener("click", () => { if (busy || !visible() || !csrf) return; if (window.confirm(accessI18n.t("Déconnecter tous tes appareils ? Tu devras te reconnecter sur chacun d’eux."))) void logout(true); });
function planSessionCheck(expiresAt, maxDelayMs = 300000) {
  cancelSessionCheck?.();
  cancelSessionCheck = globalThis.JessieSessionClock.scheduleSessionCheck(expiresAt, () => {
    cancelSessionCheck = null;
    if (!visible()) return;
    if (busy || checkingSession) { planSessionCheck(Date.now() + 15000, 15000); return; }
    pendingPolls += 1; void refreshSession();
  }, { maxDelayMs });
}
function sessionUnavailable() {
  hideAccess();
  accessI18n.text(element("access-title"), "Ton espace privé.");
  notice("La connexion est interrompue. Réessaie dès que le réseau revient.", true);
  element("access-retry").hidden = false;
  planSessionCheck(Date.now() + 30000, 30000);
}
async function refreshSession() {
  if (busy || checkingSession || !visible()) return;
  if (invitationLink && Date.now() < invitationRetryAt) {
    element("access-retry").hidden = false; notice("Trop de tentatives. Patiente un moment avant de réessayer.", true); return;
  }
  if (registrationInterrupted) { registrationInterrupted = false; uncertainRegistration(); return; }
  // A mailbox link can belong to a different client than the existing cookie.
  // Keep its explicit sign-in intent until credentials and current owner pass.
  if (verificationFlow) { signedOut(); if (verificationToken) await confirmEmailFromLink(); return; }
  checkingSession = true;
  const epoch = ++sessionRefreshEpoch;
  const submission = submitEpoch;
  try {
    const session = await request(publicEntry ? "/api/entry" : "/api/access/session");
    if (epoch === sessionRefreshEpoch && submission === submitEpoch && visible()) {
      if (publicEntry) showEntry(session); else signedIn(session);
      if (invitationLink && !loginForm.hidden) await inspectInvitationLink();
      else invitationLink = null;
    }
  } catch (error) {
    if (error.stale || epoch !== sessionRefreshEpoch || submission !== submitEpoch || !visible()) return;
    if (error.status === 401 && invitationLink) await inspectInvitationLink();
    else if (error.status === 401) signedOut();
    else sessionUnavailable();
  } finally { if (epoch === sessionRefreshEpoch) checkingSession = false; }
}
element("check-client-access").addEventListener("click", () => { if (!busy && !checkingSession) { pendingPolls = 0; void refreshSession(); } });
element("access-retry").addEventListener("click", () => { void refreshSession(); });
window.addEventListener("online", () => { if (visible()) void refreshSession(); });
async function inspectInvitationLink() {
  // Retain only the unconfirmed link in this tab. Never replay a registration.
  const token = invitationLink;
  try {
    const invitation = await request("/api/access/invitation", { mutation: true, body: { token } });
    if (token !== invitationLink || !visible()) return;
    invitationSummary(invitation);
    invitationToken = token; invitationLink = null; signedOut();
  } catch (error) {
    if (error.stale || token !== invitationLink || !visible()) return;
    if (error.status && error.status < 500 && ![408, 429].includes(error.status)) invitationLink = null;
    invitationRetryAt = Date.now() + (error.retryAfter ?? 0) * 1000;
    signedOut(errorMessage(error));
    element("access-retry").hidden = !invitationLink;
  }
}
function clearPrivateAccessSummary() {
  for (const id of ["client-name", "client-access-state", "client-validity", "client-chat-note"]) accessI18n.rawText(element(id), "");
  const checks = element("client-checks"); accessI18n.forget(checks); checks.replaceChildren();
  for (const id of ["client-validity", "renewal-contact", "check-client-access"]) element(id).hidden = true;
}
function hideAccess() {
  if (registrationPending) { registrationInterrupted = true; registrationPending = null; }
  submitEpoch += 1; sessionRefreshEpoch += 1; checkingSession = false; invalidate(); csrf = null; displayedSession = null; setBusy(false);
  cancelSessionCheck?.(); cancelSessionCheck = null;
  element("access-retry").hidden = true;
  loginForm.hidden = true; registrationForm.hidden = true; invitationCodeForm.hidden = true; verificationSection.hidden = true; connected.hidden = true;
  element("entry-role-choice").hidden = true;
  element("resend-section").hidden = true; element("client-chat-link").hidden = true;
  clearPrivateAccessSummary();
  for (const form of [loginForm, registrationForm, invitationCodeForm, element("resend-form")]) form.reset();
  updateRecoveryLink(); notice("");
}
document.addEventListener("visibilitychange", () => { if (visible()) void refreshSession(); else hideAccess(); });
window.addEventListener("pagehide", hideAccess);
window.addEventListener("pageshow", (event) => { if (event.persisted) void refreshSession(); });
void refreshSession();
