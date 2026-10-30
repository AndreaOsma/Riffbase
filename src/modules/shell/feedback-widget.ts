/** Floating beta-feedback button — reports go to the operator by email and
 * as a Gitea issue with any attached screenshots committed straight into
 * the repo (backend/modules/feedback.py). Available to any active member,
 * including viewers. */
import { t } from "../../i18n";
import { API_FEEDBACK } from "../../config";
import { showToast } from "../../utils/toast";
import { icon } from "../../utils/icons";

const MAX_IMAGES = 3;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export function initFeedbackWidget(): void {
  if (document.getElementById("feedback-widget-btn")) return;

  const btn = document.createElement("button");
  btn.id = "feedback-widget-btn";
  btn.type = "button";
  btn.className = "feedback-widget-btn";
  btn.title = t("feedbackWidgetBtn");
  btn.setAttribute("aria-label", t("feedbackWidgetBtn"));
  btn.innerHTML = icon("message", { size: 22 });
  document.body.appendChild(btn);

  // The persistent transport dock (#persistent-player-dock, dock.ts) is a
  // full-width bar pinned to the same bottom-right corner with a much
  // higher z-index whenever something is playing — it was silently
  // covering this button the whole time. Its visibility is toggled
  // elsewhere via inline style.display, not a class, so watch for that
  // directly instead of touching every call site that shows/hides it.
  const syncDockOffset = () => {
    const dock = document.getElementById("persistent-player-dock");
    const dockVisible = !!dock && getComputedStyle(dock).display !== "none";
    btn.classList.toggle("feedback-widget-btn--above-dock", dockVisible);
  };
  syncDockOffset();
  const dockObserver = new MutationObserver(syncDockOffset);
  const watchForDock = () => {
    const dock = document.getElementById("persistent-player-dock");
    if (dock) {
      dockObserver.observe(dock, { attributes: true, attributeFilter: ["style"] });
      syncDockOffset();
    } else {
      // Dock element itself is created lazily on first render — poll briefly until it exists.
      window.setTimeout(watchForDock, 500);
    }
  };
  watchForDock();

  const openModal = () => {
    let images: string[] = [];

    const overlay = document.createElement("div");
    overlay.className = "confirm-overlay";
    overlay.innerHTML = `
      <div class="confirm-dialog" style="max-width:420px; width:100%;">
        <h3 style="margin:0 0 0.5rem;">${t("feedbackModalTitle")}</h3>
        <p style="margin:0 0 0.8rem; font-size:0.82rem; color:var(--muted);">${t("feedbackModalHint")}</p>
        <label for="feedback-type" style="display:block; font-size:0.78rem; color:var(--muted); margin-bottom:0.3rem;">${t("feedbackModalTypeLabel")}</label>
        <select id="feedback-type" class="auth-input" style="width:100%; margin-bottom:0.6rem;">
          <option value="bug">${t("feedbackTypeBug")}</option>
          <option value="idea">${t("feedbackTypeIdea")}</option>
          <option value="ui">${t("feedbackTypeUi")}</option>
          <option value="other">${t("feedbackTypeOther")}</option>
        </select>
        <textarea id="feedback-message" rows="5" class="auth-input" style="resize:vertical; width:100%;" placeholder="${t("feedbackModalPlaceholder")}"></textarea>
        <div style="margin-top:0.6rem;">
          <label class="btn btn-ghost btn-compact" for="feedback-images" style="display:inline-block; cursor:pointer;">${t("feedbackModalAttach")}</label>
          <input id="feedback-images" type="file" accept="image/*" multiple style="display:none;" />
          <div id="feedback-image-previews" style="display:flex; gap:0.4rem; flex-wrap:wrap; margin-top:0.5rem;"></div>
        </div>
        <div id="feedback-error" role="alert" style="display:none; margin-top:0.5rem; font-size:0.78rem; color:var(--danger);"></div>
        <div style="display:flex; justify-content:flex-end; gap:0.5rem; margin-top:1rem;">
          <button class="btn btn-ghost" id="feedback-cancel">${t("sessionsCancel")}</button>
          <button class="btn btn-primary" id="feedback-send">${t("feedbackModalSend")}</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);

    const close = () => overlay.remove();
    overlay.addEventListener("click", (ev) => { if (ev.target === overlay) close(); });
    overlay.querySelector("#feedback-cancel")?.addEventListener("click", close);

    const typeSelect = overlay.querySelector<HTMLSelectElement>("#feedback-type");
    const textarea = overlay.querySelector<HTMLTextAreaElement>("#feedback-message");
    const errorEl = overlay.querySelector<HTMLElement>("#feedback-error");
    const sendBtn = overlay.querySelector<HTMLButtonElement>("#feedback-send");
    const fileInput = overlay.querySelector<HTMLInputElement>("#feedback-images");
    const previews = overlay.querySelector<HTMLElement>("#feedback-image-previews");
    textarea?.focus();

    const showError = (msg: string) => {
      if (!errorEl) return;
      errorEl.textContent = msg;
      errorEl.style.display = "block";
    };

    const renderPreviews = () => {
      if (!previews) return;
      previews.innerHTML = images
        .map(
          (src, i) =>
            `<div style="position:relative;"><img src="${src}" style="width:56px; height:56px; object-fit:cover; border-radius:6px;" /><button type="button" data-remove-image="${i}" style="position:absolute; top:-6px; right:-6px; width:18px; height:18px; border-radius:50%; border:none; background:#ef4444; color:#fff; font-size:11px; line-height:1; cursor:pointer;">×</button></div>`,
        )
        .join("");
    };

    previews?.addEventListener("click", (ev) => {
      const rm = (ev.target as HTMLElement).closest("[data-remove-image]") as HTMLElement | null;
      if (!rm) return;
      const idx = Number(rm.dataset.removeImage);
      images = images.filter((_, i) => i !== idx);
      renderPreviews();
    });

    fileInput?.addEventListener("change", async () => {
      const files = Array.from(fileInput.files || []);
      fileInput.value = "";
      for (const file of files) {
        if (images.length >= MAX_IMAGES) {
          showError(t("feedbackModalTooMany"));
          break;
        }
        if (!file.type.startsWith("image/") || file.size > MAX_IMAGE_BYTES) {
          showError(t("feedbackModalImageTooBig"));
          continue;
        }
        try {
          images.push(await readAsDataUrl(file));
        } catch {
          /* ignore unreadable file */
        }
      }
      renderPreviews();
    });

    sendBtn?.addEventListener("click", async () => {
      const message = (textarea?.value || "").trim();
      if (!message) {
        showError(t("feedbackModalRequired"));
        return;
      }
      sendBtn.disabled = true;
      try {
        const res = await fetch(API_FEEDBACK, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ message, type: typeSelect?.value || "other", page_url: window.location.href, images }),
        });
        if (!res.ok) throw new Error("failed");
        close();
        showToast(t("feedbackSent"), "success", 2200);
      } catch {
        showError(t("feedbackModalError"));
        sendBtn.disabled = false;
      }
    });
  };

  btn.addEventListener("click", openModal);
}
