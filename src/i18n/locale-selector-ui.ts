import { canChooseLocale, getLocale, setLocale, t } from "./index";
import type { Locale } from "./types";

const DEFAULT_SELECT_ID = "profile-lang-select";

export function localeSelectorMarkup(selectId = DEFAULT_SELECT_ID): string {
  return `<label class="profile-lang-field">
    <span class="profile-lang-field__label">${t("memberProfileLanguageLabel")}</span>
    <select id="${selectId}" class="profile-lang-select" aria-label="${t("memberProfileLanguageLabel")}">
      <option value="es">🇪🇸 ${t("localeNameEs")}</option>
      <option value="en">🇬🇧 ${t("localeNameEn")}</option>
    </select>
  </label>`;
}

export function bindLocaleSelector(
  root: ParentNode = document,
  selectId = DEFAULT_SELECT_ID,
): void {
  if (!canChooseLocale()) return;
  const ls = root.querySelector(`#${CSS.escape(selectId)}`) as HTMLSelectElement | null;
  if (!ls || ls.dataset.localeBound === "1") return;
  ls.dataset.localeBound = "1";
  ls.value = getLocale();
  ls.addEventListener("change", () => {
    setLocale(ls.value as Locale);
    window.location.reload();
  });
}
