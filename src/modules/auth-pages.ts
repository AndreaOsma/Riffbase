import { t } from "../i18n";
import { API_AUTH_LOGIN, API_AUTH_SETUP, BAND_NAME } from "../config";
import { showToast } from "../utils/toast";

type OnSuccess = () => void;

function setLoading(btn: HTMLButtonElement, label: HTMLElement, loading: boolean, loadingText: string, idleText: string): void {
  btn.disabled = loading;
  label.textContent = loading ? loadingText : idleText;
}

function brandLabel(): string {
  const name = (BAND_NAME || "").trim();
  return name && name.toUpperCase() !== "BAND" ? name : "Riffbase";
}

export function renderLoginPage(container: HTMLElement, onSuccess: OnSuccess): void {
  container.innerHTML = `
    <div class="auth-page">
      <div class="auth-card">
        <p class="auth-brand">${brandLabel()}</p>
        <h1 class="auth-title">${t("authLoginTitle")}</h1>
        <form id="login-form" autocomplete="on" novalidate>
          <div class="auth-field">
            <label class="auth-label" for="login-email">${t("authLoginEmailPh")}</label>
            <input
              id="login-email"
              class="auth-input"
              type="email"
              autocomplete="email"
              placeholder="${t("authLoginEmailPh")}"
              required
            />
          </div>
          <div class="auth-field">
            <label class="auth-label" for="login-password">${t("authLoginPasswordPh")}</label>
            <input
              id="login-password"
              class="auth-input"
              type="password"
              autocomplete="current-password"
              placeholder="${t("authLoginPasswordPh")}"
              required
            />
          </div>
          <div id="login-error" class="auth-error" role="alert" hidden></div>
          <button id="login-btn" class="btn btn-primary btn-full" type="submit">
            <span id="login-btn-label">${t("authLoginBtn")}</span>
          </button>
        </form>
      </div>
    </div>
  `;

  const form = document.getElementById("login-form") as HTMLFormElement;
  const emailEl = document.getElementById("login-email") as HTMLInputElement;
  const passwordEl = document.getElementById("login-password") as HTMLInputElement;
  const btn = document.getElementById("login-btn") as HTMLButtonElement;
  const btnLabel = document.getElementById("login-btn-label") as HTMLElement;
  const errorEl = document.getElementById("login-error") as HTMLElement;

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    errorEl.hidden = true;
    const email = emailEl.value.trim();
    const password = passwordEl.value;
    if (!email || !password) return;

    setLoading(btn, btnLabel, true, t("authLoginSigningIn"), t("authLoginBtn"));
    try {
      const res = await fetch(API_AUTH_LOGIN, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ email, password }),
      });
      if (res.ok) {
        onSuccess();
        return;
      }
      errorEl.textContent = t("authLoginError");
      errorEl.hidden = false;
      passwordEl.value = "";
      passwordEl.focus();
    } catch {
      showToast(t("authLoginError"), "error", 2000);
    } finally {
      setLoading(btn, btnLabel, false, t("authLoginSigningIn"), t("authLoginBtn"));
    }
  });

  emailEl.focus();
}

export function renderSetupPage(container: HTMLElement, onSuccess: OnSuccess): void {
  container.innerHTML = `
    <div class="auth-page">
      <div class="auth-card">
        <p class="auth-brand">${brandLabel()}</p>
        <h1 class="auth-title">${t("authSetupTitle")}</h1>
        <p class="auth-hint">${t("authSetupWelcome")}</p>
        <form id="setup-form" autocomplete="on" novalidate>
          <div class="auth-field">
            <label class="auth-label" for="setup-email">${t("authSetupEmailPh")}</label>
            <input
              id="setup-email"
              class="auth-input"
              type="email"
              autocomplete="email"
              placeholder="${t("authSetupEmailPh")}"
              required
            />
          </div>
          <div class="auth-field">
            <label class="auth-label" for="setup-name">${t("authSetupNamePh")}</label>
            <input
              id="setup-name"
              class="auth-input"
              type="text"
              autocomplete="name"
              placeholder="${t("authSetupNamePh")}"
            />
          </div>
          <div class="auth-field">
            <label class="auth-label" for="setup-password">${t("authSetupPasswordPh")}</label>
            <input
              id="setup-password"
              class="auth-input"
              type="password"
              autocomplete="new-password"
              placeholder="${t("authSetupPasswordPh")}"
              required
              minlength="8"
            />
            <small class="auth-hint-inline">${t("authSetupPasswordHint")}</small>
          </div>
          <div id="setup-error" class="auth-error" role="alert" hidden></div>
          <button id="setup-btn" class="btn btn-primary btn-full" type="submit">
            <span id="setup-btn-label">${t("authSetupBtn")}</span>
          </button>
        </form>
      </div>
    </div>
  `;

  const form = document.getElementById("setup-form") as HTMLFormElement;
  const emailEl = document.getElementById("setup-email") as HTMLInputElement;
  const nameEl = document.getElementById("setup-name") as HTMLInputElement;
  const passwordEl = document.getElementById("setup-password") as HTMLInputElement;
  const btn = document.getElementById("setup-btn") as HTMLButtonElement;
  const btnLabel = document.getElementById("setup-btn-label") as HTMLElement;
  const errorEl = document.getElementById("setup-error") as HTMLElement;

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    errorEl.hidden = true;
    const email = emailEl.value.trim();
    const name = nameEl.value.trim() || undefined;
    const password = passwordEl.value;
    if (!email || !password || password.length < 8) return;

    setLoading(btn, btnLabel, true, t("authSetupCreating"), t("authSetupBtn"));
    try {
      const res = await fetch(API_AUTH_SETUP, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ email, name, password }),
      });
      if (res.ok) {
        onSuccess();
        return;
      }
      const data = await res.json().catch(() => ({}));
      errorEl.textContent = (data as any).message || t("authSetupError");
      errorEl.hidden = false;
    } catch {
      showToast(t("authSetupError"), "error", 2000);
    } finally {
      setLoading(btn, btnLabel, false, t("authSetupCreating"), t("authSetupBtn"));
    }
  });

  emailEl.focus();
}
