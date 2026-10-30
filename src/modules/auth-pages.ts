import { t } from "../i18n";
import {
  API_AUTH_FORGOT_PASSWORD,
  API_AUTH_LOGIN,
  API_AUTH_RESET_PASSWORD,
  API_AUTH_SETUP,
  API_JOIN,
  BAND_NAME,
} from "../config";
import { formatInstrumentLabel, MEMBER_INSTRUMENT_SLUGS } from "../utils/instrument-label";
import { escapeHtml } from "../utils/sanitize";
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
          <p class="auth-hint auth-hint--link">
            <a href="#" id="login-forgot-link">${t("authForgotPasswordLink")}</a>
          </p>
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

  document.getElementById("login-forgot-link")?.addEventListener("click", (e) => {
    e.preventDefault();
    renderForgotPasswordPage(container, () => renderLoginPage(container, onSuccess));
  });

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
        credentials: "include",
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

export function renderForgotPasswordPage(container: HTMLElement, onBack: () => void): void {
  container.innerHTML = `
    <div class="auth-page">
      <div class="auth-card">
        <p class="auth-brand">${brandLabel()}</p>
        <h1 class="auth-title">${t("authForgotPasswordTitle")}</h1>
        <p class="auth-hint">${t("authForgotPasswordHint")}</p>
        <form id="forgot-form" autocomplete="on" novalidate>
          <div class="auth-field">
            <label class="auth-label" for="forgot-email">${t("authLoginEmailPh")}</label>
            <input
              id="forgot-email"
              class="auth-input"
              type="email"
              autocomplete="email"
              placeholder="${t("authLoginEmailPh")}"
              required
            />
          </div>
          <div id="forgot-success" class="auth-hint" role="status" hidden></div>
          <button id="forgot-btn" class="btn btn-primary btn-full" type="submit">
            <span id="forgot-btn-label">${t("authForgotPasswordBtn")}</span>
          </button>
          <p class="auth-hint auth-hint--link">
            <a href="#" id="forgot-back-link">${t("authBackToLogin")}</a>
          </p>
        </form>
      </div>
    </div>
  `;

  const form = document.getElementById("forgot-form") as HTMLFormElement;
  const emailEl = document.getElementById("forgot-email") as HTMLInputElement;
  const btn = document.getElementById("forgot-btn") as HTMLButtonElement;
  const btnLabel = document.getElementById("forgot-btn-label") as HTMLElement;
  const successEl = document.getElementById("forgot-success") as HTMLElement;

  document.getElementById("forgot-back-link")?.addEventListener("click", (e) => {
    e.preventDefault();
    onBack();
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = emailEl.value.trim();
    if (!email) return;

    setLoading(btn, btnLabel, true, t("authForgotPasswordSending"), t("authForgotPasswordBtn"));
    try {
      await fetch(API_AUTH_FORGOT_PASSWORD, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ email }),
      });
      // Same message whether or not the email exists — the backend already
      // responds identically either way, so the UI shouldn't leak the difference.
      successEl.textContent = t("authForgotPasswordSent");
      successEl.hidden = false;
      form.querySelector("button")?.setAttribute("disabled", "true");
      emailEl.disabled = true;
    } catch {
      showToast(t("authForgotPasswordSent"), "success", 3000);
    } finally {
      setLoading(btn, btnLabel, false, t("authForgotPasswordSending"), t("authForgotPasswordBtn"));
    }
  });

  emailEl.focus();
}

export function renderResetPasswordPage(container: HTMLElement, token: string, onSuccess: () => void): void {
  container.innerHTML = `
    <div class="auth-page">
      <div class="auth-card">
        <p class="auth-brand">${brandLabel()}</p>
        <h1 class="auth-title">${t("authResetPasswordTitle")}</h1>
        <form id="reset-form" autocomplete="on" novalidate>
          <div class="auth-field">
            <label class="auth-label" for="reset-password">${t("authResetPasswordNewPh")}</label>
            <input
              id="reset-password"
              class="auth-input"
              type="password"
              autocomplete="new-password"
              placeholder="${t("authResetPasswordNewPh")}"
              required
              minlength="8"
            />
            <small class="auth-hint-inline">${t("authSetupPasswordHint")}</small>
          </div>
          <div class="auth-field">
            <label class="auth-label" for="reset-password-confirm">${t("authResetPasswordConfirmPh")}</label>
            <input
              id="reset-password-confirm"
              class="auth-input"
              type="password"
              autocomplete="new-password"
              placeholder="${t("authResetPasswordConfirmPh")}"
              required
              minlength="8"
            />
          </div>
          <div id="reset-error" class="auth-error" role="alert" hidden></div>
          <button id="reset-btn" class="btn btn-primary btn-full" type="submit">
            <span id="reset-btn-label">${t("authResetPasswordBtn")}</span>
          </button>
        </form>
      </div>
    </div>
  `;

  const form = document.getElementById("reset-form") as HTMLFormElement;
  const passwordEl = document.getElementById("reset-password") as HTMLInputElement;
  const confirmEl = document.getElementById("reset-password-confirm") as HTMLInputElement;
  const btn = document.getElementById("reset-btn") as HTMLButtonElement;
  const btnLabel = document.getElementById("reset-btn-label") as HTMLElement;
  const errorEl = document.getElementById("reset-error") as HTMLElement;

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    errorEl.hidden = true;
    const password = passwordEl.value;
    const confirm = confirmEl.value;
    if (!password || password.length < 8) return;
    if (password !== confirm) {
      errorEl.textContent = t("authResetPasswordMismatch");
      errorEl.hidden = false;
      return;
    }

    setLoading(btn, btnLabel, true, t("authResetPasswordSaving"), t("authResetPasswordBtn"));
    try {
      const res = await fetch(API_AUTH_RESET_PASSWORD, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ token, password }),
      });
      if (res.ok) {
        showToast(t("authResetPasswordSuccess"), "success", 3000);
        onSuccess();
        return;
      }
      errorEl.textContent = t("authResetPasswordError");
      errorEl.hidden = false;
    } catch {
      showToast(t("authResetPasswordError"), "error", 2400);
    } finally {
      setLoading(btn, btnLabel, false, t("authResetPasswordSaving"), t("authResetPasswordBtn"));
    }
  });

  passwordEl.focus();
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
            <span class="auth-label">${t("authSetupModeLabel")}</span>
            <div class="auth-radio-group">
              <label class="auth-radio">
                <input type="radio" name="setup-act-type" value="band" checked />
                ${t("authSetupModeBand")}
              </label>
              <label class="auth-radio">
                <input type="radio" name="setup-act-type" value="solo" />
                ${t("authSetupModeSolo")}
              </label>
            </div>
          </div>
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
            <label class="auth-label" for="setup-org-name">${t("authSetupNameBandPh")}</label>
            <input
              id="setup-org-name"
              class="auth-input"
              type="text"
              autocomplete="organization"
              placeholder="${t("authSetupNameBandPh")}"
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
  const orgNameEl = document.getElementById("setup-org-name") as HTMLInputElement;
  const orgNameLabelEl = orgNameEl.closest(".auth-field")?.querySelector(".auth-label") as HTMLElement | null;
  const actTypeEls = Array.from(form.querySelectorAll<HTMLInputElement>("input[name='setup-act-type']"));
  const passwordEl = document.getElementById("setup-password") as HTMLInputElement;
  const btn = document.getElementById("setup-btn") as HTMLButtonElement;
  const btnLabel = document.getElementById("setup-btn-label") as HTMLElement;
  const errorEl = document.getElementById("setup-error") as HTMLElement;

  const currentActType = (): "band" | "solo" =>
    actTypeEls.find((el) => el.checked)?.value === "solo" ? "solo" : "band";

  const syncOrgNameCopy = (): void => {
    const label = currentActType() === "solo" ? t("authSetupNameSoloPh") : t("authSetupNameBandPh");
    orgNameEl.placeholder = label;
    if (orgNameLabelEl) orgNameLabelEl.textContent = label;
  };
  actTypeEls.forEach((el) => el.addEventListener("change", syncOrgNameCopy));
  syncOrgNameCopy();

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    errorEl.hidden = true;
    const email = emailEl.value.trim();
    const name = nameEl.value.trim() || undefined;
    const orgName = orgNameEl.value.trim() || undefined;
    const actType = currentActType();
    const password = passwordEl.value;
    if (!email || !password || password.length < 8) return;

    setLoading(btn, btnLabel, true, t("authSetupCreating"), t("authSetupBtn"));
    try {
      const res = await fetch(API_AUTH_SETUP, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ email, name, password, act_type: actType, org_name: orgName }),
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

/** Public self-serve join page (?view=join&code=...) — anyone with the
 * band's invite code picks their own name/email/password/instruments and
 * lands as a pending request; an admin still has to approve it from
 * Settings → Members before the account can log in. */
export function renderJoinPage(container: HTMLElement, code: string): void {
  container.innerHTML = `<div class="auth-page"><div class="auth-card">${t("authJoinChecking")}</div></div>`;

  void (async () => {
    let bandName = "";
    try {
      const res = await fetch(`${API_JOIN}/${encodeURIComponent(code)}`);
      const data = (await res.json().catch(() => ({}))) as { valid?: boolean; band_name?: string };
      if (!res.ok || !data.valid) {
        container.innerHTML = `
          <div class="auth-page">
            <div class="auth-card">
              <p class="auth-brand">${brandLabel()}</p>
              <h1 class="auth-title">${t("authJoinInvalidTitle")}</h1>
              <p class="auth-hint">${t("authJoinInvalidBody")}</p>
            </div>
          </div>`;
        return;
      }
      bandName = data.band_name || brandLabel();
    } catch {
      container.innerHTML = `
        <div class="auth-page">
          <div class="auth-card">
            <p class="auth-brand">${brandLabel()}</p>
            <h1 class="auth-title">${t("authJoinInvalidTitle")}</h1>
            <p class="auth-hint">${t("authJoinInvalidBody")}</p>
          </div>
        </div>`;
      return;
    }

    container.innerHTML = `
      <div class="auth-page">
        <div class="auth-card">
          <p class="auth-brand">${brandLabel()}</p>
          <h1 class="auth-title">${t("authJoinTitle", { band: bandName })}</h1>
          <p class="auth-hint">${t("authJoinBody")}</p>
          <form id="join-form" autocomplete="on" novalidate>
            <div class="auth-field">
              <label class="auth-label" for="join-name">${t("authSetupNamePh")}</label>
              <input id="join-name" class="auth-input" type="text" autocomplete="name" placeholder="${t("authSetupNamePh")}" />
            </div>
            <div class="auth-field">
              <label class="auth-label" for="join-email">${t("authSetupEmailPh")}</label>
              <input id="join-email" class="auth-input" type="email" autocomplete="email" placeholder="${t("authSetupEmailPh")}" required />
            </div>
            <div class="auth-field">
              <label class="auth-label" for="join-password">${t("authSetupPasswordPh")}</label>
              <input id="join-password" class="auth-input" type="password" autocomplete="new-password" placeholder="${t("authSetupPasswordPh")}" required minlength="8" />
              <small class="auth-hint-inline">${t("authSetupPasswordHint")}</small>
            </div>
            <div class="auth-field">
              <span class="auth-label">${t("membersInstruments")}</span>
              <div class="instrument-chips" id="join-instrument-chips">
                ${MEMBER_INSTRUMENT_SLUGS.map(
                  (val) =>
                    `<button type="button" class="instrument-chip" data-instrument="${val}">${escapeHtml(formatInstrumentLabel(val))}</button>`,
                ).join("")}
              </div>
            </div>
            <div id="join-error" class="auth-error" role="alert" hidden></div>
            <button id="join-btn" class="btn btn-primary btn-full" type="submit">
              <span id="join-btn-label">${t("authJoinBtn")}</span>
            </button>
          </form>
        </div>
      </div>`;

    const form = document.getElementById("join-form") as HTMLFormElement;
    const nameEl = document.getElementById("join-name") as HTMLInputElement;
    const emailEl = document.getElementById("join-email") as HTMLInputElement;
    const passwordEl = document.getElementById("join-password") as HTMLInputElement;
    const btn = document.getElementById("join-btn") as HTMLButtonElement;
    const btnLabel = document.getElementById("join-btn-label") as HTMLElement;
    const errorEl = document.getElementById("join-error") as HTMLElement;
    const chipsEl = document.getElementById("join-instrument-chips") as HTMLElement;

    chipsEl.addEventListener("click", (ev) => {
      const chip = (ev.target as HTMLElement).closest(".instrument-chip") as HTMLButtonElement | null;
      if (chip) chip.classList.toggle("instrument-chip--active");
    });

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      errorEl.hidden = true;
      const instruments = Array.from(
        chipsEl.querySelectorAll<HTMLButtonElement>(".instrument-chip--active"),
      ).map((c) => c.dataset.instrument || "").filter(Boolean);
      setLoading(btn, btnLabel, true, t("authSetupCreating"), t("authJoinBtn"));
      try {
        const res = await fetch(`${API_JOIN}/${encodeURIComponent(code)}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: nameEl.value.trim() || undefined,
            email: emailEl.value.trim(),
            password: passwordEl.value,
            instruments,
          }),
        });
        if (res.ok) {
          container.innerHTML = `
            <div class="auth-page">
              <div class="auth-card">
                <p class="auth-brand">${brandLabel()}</p>
                <h1 class="auth-title">${t("authJoinSentTitle")}</h1>
                <p class="auth-hint">${t("authJoinSentBody")}</p>
              </div>
            </div>`;
          return;
        }
        const data = await res.json().catch(() => ({}));
        errorEl.textContent = (data as { message?: string }).message || t("authSetupError");
        errorEl.hidden = false;
      } catch {
        showToast(t("authSetupError"), "error", 2000);
      } finally {
        setLoading(btn, btnLabel, false, t("authSetupCreating"), t("authJoinBtn"));
      }
    });

    emailEl.focus();
  })();
}
