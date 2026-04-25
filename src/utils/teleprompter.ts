/**
 * Fullscreen teleprompter overlay for lyrics during rehearsal or performance.
 */

import { OpenSheetMusicDisplay } from "opensheetmusicdisplay";
import { t } from "../i18n";
import { countMusicXmlMeasures } from "./musicxml-measures";
import { renderTabPreviewGrid } from "./tab-preview-grid";

type TeleprompterOptions = {
  title: string;
  content: string;
  scoreXml?: string;
  tabText?: string;
  tabTitle?: string;
  initialShowScore?: boolean;
  initialShowTab?: boolean;
  initialFontPx?: number;
  initialScrollSpeed?: number;
  onFontChange?: (fontPx: number) => void;
  onScrollSpeedChange?: (speed: number) => void;
  transpose?: {
    enabled?: boolean;
    initialSemitones?: number;
    minSemitones?: number;
    maxSemitones?: number;
    onChangeContent?: (semitones: number) => string;
  };
  onClose?: () => void;
  initialActiveSectionIndex?: number;
};

type TeleprompterController = {
  update: (next: { title?: string; content?: string; scoreXml?: string; tabText?: string; tabTitle?: string; activeSectionIndex?: number }) => void;
  close: () => void;
};

const FONT_MIN = 24;
const FONT_MAX = 112;
const SPEED_MIN = 1;
const SPEED_MAX = 8;
const escapeHtml = (raw: string): string =>
  String(raw || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

function parseTabSections(raw: string): Array<{ label: string; tab: string }> {
  const text = String(raw || "").trim();
  if (!text) return [];
  const lines = text.split(/\r?\n/);
  const sections: Array<{ label: string; tab: string }> = [];
  let currentLabel = "";
  let currentBody: string[] = [];
  const flush = () => {
    const body = currentBody.join("\n").trim();
    if (!body) return;
    sections.push({ label: currentLabel || t("scoreSectionFull"), tab: body });
  };
  lines.forEach((line) => {
    const trimmed = line.trim();
    const isHeader = trimmed.startsWith("[") && trimmed.endsWith("]");
    if (isHeader) {
      flush();
      currentLabel = trimmed.slice(1, -1).trim() || t("scoreSectionFull");
      currentBody = [];
      return;
    }
    currentBody.push(line);
  });
  flush();
  return sections.length ? sections : [{ label: t("scoreSectionFull"), tab: text }];
}

export function openTeleprompterOverlay(options: TeleprompterOptions): TeleprompterController {
  const overlay = document.createElement("div");
  overlay.className = "teleprompter-overlay";
  let fontPx = Math.min(FONT_MAX, Math.max(FONT_MIN, options.initialFontPx ?? 56));
  let scrollSpeed = Math.min(SPEED_MAX, Math.max(SPEED_MIN, options.initialScrollSpeed ?? 2));
  let title = options.title;
  let content = options.content;
  let scoreXml = options.scoreXml || "";
  let tabText = options.tabText || "";
  let tabTitle = options.tabTitle || t("scorePanelTab");
  let activeSectionIndex = Number.isFinite(options.initialActiveSectionIndex as number) ? Number(options.initialActiveSectionIndex) : -1;
  const transposeEnabled = Boolean(options.transpose?.enabled && typeof options.transpose?.onChangeContent === "function");
  const transposeMin = Number.isFinite(options.transpose?.minSemitones as number) ? Number(options.transpose?.minSemitones) : -6;
  const transposeMax = Number.isFinite(options.transpose?.maxSemitones as number) ? Number(options.transpose?.maxSemitones) : 6;
  let transposeSemitones = Number.isFinite(options.transpose?.initialSemitones as number) ? Number(options.transpose?.initialSemitones) : 0;
  transposeSemitones = Math.max(transposeMin, Math.min(transposeMax, transposeSemitones));
  let showScore = Boolean(options.initialShowScore ?? scoreXml);
  let showTab = Boolean(options.initialShowTab ?? tabText);
  let autoscroll = false;
  let interval: number | null = null;
  let keyHandler: ((ev: KeyboardEvent) => void) | null = null;
  let scoreRenderToken = 0;
  let contentScrollTop = 0;

  const stopScroll = () => {
    if (interval !== null) {
      window.clearInterval(interval);
      interval = null;
    }
  };

  const close = () => {
    stopScroll();
    if (keyHandler) document.removeEventListener("keydown", keyHandler);
    overlay.remove();
    options.onClose?.();
  };

  const startScroll = () => {
    stopScroll();
    if (!autoscroll) return;
    const lyricsEl = overlay.querySelector(".teleprompter-content") as HTMLElement | null;
    if (!lyricsEl) return;
    interval = window.setInterval(() => {
      lyricsEl.scrollTop += scrollSpeed;
    }, 60);
  };

  const renderScore = async () => {
    const scoreContainer = overlay.querySelector("#tp-score") as HTMLElement | null;
    if (!scoreContainer || !showScore || !scoreXml) return;
    const token = ++scoreRenderToken;
    scoreContainer.innerHTML = `<div style="font-size:0.8rem; color:#bbb;">${t("songsScoreLoading")}</div>`;
    try {
      const totalM = countMusicXmlMeasures(scoreXml);
      const osmd = new OpenSheetMusicDisplay(scoreContainer, {
        autoResize: true,
        backend: "svg",
        drawingParameters: "compact",
        disableCursor: true,
        followCursor: false,
        pageFormat: "Endless",
        ...(totalM > 72 ? { drawFromMeasureNumber: 1, drawUpToMeasureNumber: 72 } : {}),
      });
      await osmd.load(scoreXml);
      if (token !== scoreRenderToken) return;
      osmd.Zoom = 0.78;
      await osmd.render();
    } catch {
      if (token !== scoreRenderToken) return;
      scoreContainer.innerHTML = `<div style="font-size:0.8rem; color:#ffb3b3;">${t("teleScoreRenderFail")}</div>`;
    }
  };

  const render = () => {
    overlay.innerHTML = `
      <div class="teleprompter-shell">
        <div class="teleprompter-toolbar">
          <span class="teleprompter-chip">${title}</span>
          <div class="teleprompter-actions">
            <button class="btn btn-ghost btn-compact" id="tp-font-down">A-</button>
            <span class="badge">${fontPx}px</span>
            <button class="btn btn-ghost btn-compact" id="tp-font-up">A+</button>
            <button class="btn btn-ghost btn-compact" id="tp-speed-down">S-</button>
            <span class="badge">${scrollSpeed}x</span>
            <button class="btn btn-ghost btn-compact" id="tp-speed-up">S+</button>
            ${transposeEnabled ? `<button class="btn btn-ghost btn-compact" id="tp-transpose-down">-1</button><span class="badge">${transposeSemitones > 0 ? "+" : ""}${transposeSemitones}</span><button class="btn btn-ghost btn-compact" id="tp-transpose-up">+1</button><button class="btn btn-ghost btn-compact" id="tp-transpose-reset">${t("songTransposeReset")}</button>` : ""}
            <button class="btn btn-ghost btn-compact" id="tp-toggle-scroll">${autoscroll ? t("teleStopScroll") : t("teleAutoScroll")}</button>
            <button class="btn btn-ghost btn-compact" id="tp-scroll-reset">${t("teleTop")}</button>
            ${scoreXml ? `<button class="btn btn-ghost btn-compact" id="tp-toggle-score">${showScore ? t("teleHideScore") : t("teleShowScore")}</button>` : ""}
            <button class="btn btn-primary btn-compact" id="tp-close">${t("teleClose")}</button>
          </div>
        </div>
        <div class="teleprompter-main ${((showScore && scoreXml) || (showTab && tabText)) ? "teleprompter-main--split" : ""}">
          <div class="teleprompter-content" style="font-size:${fontPx}px;"></div>
          ${showTab && tabText ? `<div class="teleprompter-tab"><div class="teleprompter-tab__title">${tabTitle}</div><div class="teleprompter-tab__body"></div></div>` : ""}
          ${showScore && scoreXml ? `<div class="teleprompter-score" id="tp-score"></div>` : ""}
        </div>
      </div>
    `;

    const contentEl = overlay.querySelector(".teleprompter-content") as HTMLElement | null;
    if (contentEl) {
      const blocks = String(content || "").split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
      const toVoiceClass = (head: string): string => {
        const h = head.toLowerCase();
        if (h.includes("lead") || h.includes("principal")) return "teleprompter-content__section--lead";
        if (h.includes("harm1") || h.includes("armonía 1") || h.includes("armonia 1")) return "teleprompter-content__section--harm1";
        if (h.includes("harm2") || h.includes("armonía 2") || h.includes("armonia 2")) return "teleprompter-content__section--harm2";
        if (h.includes("choir") || h.includes("coro")) return "teleprompter-content__section--choir";
        return "";
      };
      contentEl.innerHTML = blocks.map((blk, idx) => {
        const lines = blk.split("\n");
        const first = lines[0] || "";
        const rest = lines.slice(1).join("\n");
        const isHead = first.trim().startsWith("[") && first.trim().endsWith("]");
        const cls = isHead ? toVoiceClass(first) : "";
        const activeCls = idx === activeSectionIndex ? " teleprompter-content__section--active" : "";
        return `<div class="teleprompter-content__section ${cls}${activeCls}">${isHead ? `<div class="teleprompter-content__head">${escapeHtml(first)}</div>` : ""}<div>${escapeHtml(isHead ? rest : blk)}</div></div>`;
      }).join("");
      contentEl.scrollTop = contentScrollTop;
      contentEl.addEventListener("scroll", () => {
        contentScrollTop = contentEl.scrollTop;
      });
    }
    overlay.querySelector("#tp-close")?.addEventListener("click", close);
    overlay.querySelector("#tp-scroll-reset")?.addEventListener("click", () => {
      if (contentEl) {
        contentEl.scrollTop = 0;
        contentScrollTop = 0;
      }
    });
    overlay.querySelector("#tp-font-down")?.addEventListener("click", () => {
      fontPx = Math.max(FONT_MIN, fontPx - 4);
      options.onFontChange?.(fontPx);
      render();
    });
    overlay.querySelector("#tp-font-up")?.addEventListener("click", () => {
      fontPx = Math.min(FONT_MAX, fontPx + 4);
      options.onFontChange?.(fontPx);
      render();
    });
    overlay.querySelector("#tp-speed-down")?.addEventListener("click", () => {
      scrollSpeed = Math.max(SPEED_MIN, scrollSpeed - 1);
      options.onScrollSpeedChange?.(scrollSpeed);
      render();
    });
    overlay.querySelector("#tp-speed-up")?.addEventListener("click", () => {
      scrollSpeed = Math.min(SPEED_MAX, scrollSpeed + 1);
      options.onScrollSpeedChange?.(scrollSpeed);
      render();
    });
    overlay.querySelector("#tp-transpose-down")?.addEventListener("click", () => {
      if (!transposeEnabled || !options.transpose?.onChangeContent) return;
      transposeSemitones = Math.max(transposeMin, transposeSemitones - 1);
      content = options.transpose.onChangeContent(transposeSemitones);
      render();
    });
    overlay.querySelector("#tp-transpose-up")?.addEventListener("click", () => {
      if (!transposeEnabled || !options.transpose?.onChangeContent) return;
      transposeSemitones = Math.min(transposeMax, transposeSemitones + 1);
      content = options.transpose.onChangeContent(transposeSemitones);
      render();
    });
    overlay.querySelector("#tp-transpose-reset")?.addEventListener("click", () => {
      if (!transposeEnabled || !options.transpose?.onChangeContent) return;
      transposeSemitones = 0;
      content = options.transpose.onChangeContent(transposeSemitones);
      render();
    });
    overlay.querySelector("#tp-toggle-scroll")?.addEventListener("click", () => {
      autoscroll = !autoscroll;
      render();
    });
    overlay.querySelector("#tp-toggle-score")?.addEventListener("click", () => {
      if (!scoreXml) return;
      showScore = !showScore;
      render();
    });
    if (tabText) {
      const tabBtn = document.createElement("button");
      tabBtn.className = "btn btn-ghost btn-compact";
      tabBtn.id = "tp-toggle-tab";
      tabBtn.textContent = showTab ? t("teleHideTab") : t("teleShowTab");
      overlay.querySelector(".teleprompter-actions")?.insertBefore(tabBtn, overlay.querySelector("#tp-close"));
      tabBtn.addEventListener("click", () => {
        showTab = !showTab;
        render();
      });
      const tabBody = overlay.querySelector(".teleprompter-tab__body") as HTMLElement | null;
      if (tabBody) {
        const sections = parseTabSections(tabText);
        tabBody.innerHTML = sections.map((sec, idx) => `
          <div class="teleprompter-tab__section ${idx === activeSectionIndex ? "teleprompter-tab__section--active" : ""}">
            <div class="teleprompter-tab__section-title">[${escapeHtml(sec.label)}]</div>
            <div class="tab-preview-host teleprompter-tab__grid" role="img" aria-label="${escapeHtml(t("scoreTabPreviewAria"))}">
              ${renderTabPreviewGrid(sec.tab, { maxSteps: 96 })}
            </div>
          </div>
        `).join("");
      }
    }
    startScroll();
    void renderScore();
  };

  keyHandler = (ev: KeyboardEvent) => {
    if (ev.key === "Escape") {
      ev.preventDefault();
      close();
    }
  };
  document.addEventListener("keydown", keyHandler);
  document.body.appendChild(overlay);
  render();

  return {
    update(next) {
      if (typeof next.title === "string") title = next.title;
      if (typeof next.content === "string") content = next.content;
      if (typeof next.scoreXml === "string") {
        scoreXml = next.scoreXml;
        if (!scoreXml) showScore = false;
      }
      if (typeof next.tabText === "string") {
        tabText = next.tabText;
        if (!tabText) showTab = false;
      }
      if (typeof next.tabTitle === "string") tabTitle = next.tabTitle;
      if (Number.isFinite(next.activeSectionIndex as number)) activeSectionIndex = Number(next.activeSectionIndex);
      render();
    },
    close
  };
}
