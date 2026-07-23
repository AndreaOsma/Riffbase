/**
 * Fullscreen teleprompter overlay for lyrics during rehearsal or performance.
 */

import { t } from "../i18n";
import { countMusicXmlMeasures } from "./musicxml-measures";
import { renderTabPreviewGrid } from "./tab-preview-grid";

type TeleprompterOptions = {
  title: string;
  content: string;
  bpm?: number;
  sections?: Array<{ label: string; startMeasure: number; endMeasure: number }>;
  scoreXml?: string;
  tabText?: string;
  tabTitle?: string;
  initialShowScore?: boolean;
  initialShowTab?: boolean;
  initialFontPx?: number;
  initialScrollSpeed?: number;
  initialCountIn?: number;
  onFontChange?: (fontPx: number) => void;
  onScrollSpeedChange?: (speed: number) => void;
  transpose?: {
    enabled?: boolean;
    initialSemitones?: number;
    minSemitones?: number;
    maxSemitones?: number;
    onChangeContent?: (semitones: number) => string;
  };
  renderSectionText?: (text: string, semitones: number) => string;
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
    // Only push if there's actual tab data (at least one character that isn't a rest or pipe)
    const hasData = body.split("\n").some(line => {
      const parts = line.split("|");
      const content = parts.length > 1 ? parts[1] : parts[0];
      return /[0-9xXoO\*]/.test(content);
    });
    if (hasData) {
      sections.push({ label: currentLabel || t("scoreSectionFull"), tab: body });
    }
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

  return sections;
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
  let activeSectionIndex = Number.isFinite(options.initialActiveSectionIndex as number) ? Number(options.initialActiveSectionIndex) : -1;
  const transposeEnabled = Boolean(options.transpose?.enabled && typeof options.transpose?.onChangeContent === "function");
  const transposeMin = Number.isFinite(options.transpose?.minSemitones as number) ? Number(options.transpose?.minSemitones) : -6;
  const transposeMax = Number.isFinite(options.transpose?.maxSemitones as number) ? Number(options.transpose?.maxSemitones) : 6;
  let transposeSemitones = Number.isFinite(options.transpose?.initialSemitones as number) ? Number(options.transpose?.initialSemitones) : 0;
  transposeSemitones = Math.max(transposeMin, Math.min(transposeMax, transposeSemitones));
  let showScore = Boolean(options.initialShowScore ?? scoreXml);
  let showTab = Boolean(options.initialShowTab ?? tabText);
  let autoscroll = false;
  let countdownRemaining = Number.isFinite(options.initialCountIn as number) ? Number(options.initialCountIn) : 0;
  let countdownActive = countdownRemaining > 0;
  let countdownInterval: number | null = null;
  let interval: number | null = null;
  let keyHandler: ((ev: KeyboardEvent) => void) | null = null;
  let scoreRenderToken = 0;
  let contentScrollTop = 0;

  let isRhythmicMode = Boolean(options.bpm && options.sections?.length);
  let rhythmicStartTime = 0;
  let rhythmicStartScrollTop = 0;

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
    if (!autoscroll || countdownActive) return;
    const lyricsEl = overlay.querySelector(".teleprompter-content") as HTMLElement | null;
    if (!lyricsEl) return;

    if (isRhythmicMode && options.bpm) {
      rhythmicStartTime = performance.now();
      rhythmicStartScrollTop = lyricsEl.scrollTop;
      
      interval = window.setInterval(() => {
        const elapsedSec = (performance.now() - rhythmicStartTime) / 1000;
        // Logic: 1 measure = (4 * 60 / BPM) seconds.
        const totalMeasures = options.sections?.[options.sections.length - 1]?.endMeasure || 1;
        const totalDurationSec = (totalMeasures * 4) / (options.bpm! / 60);
        const scrollableHeight = lyricsEl.scrollHeight - lyricsEl.clientHeight;
        
        if (scrollableHeight > 0) {
          const progress = elapsedSec / totalDurationSec;
          const target = rhythmicStartScrollTop + (scrollableHeight * progress);
          // Apply some damping/smoothing if needed, but linear is usually best for teleprompters
          lyricsEl.scrollTop = target;
          
          if (progress >= 1.0) stopScroll();
        }
      }, 30);
    } else {
      interval = window.setInterval(() => {
        lyricsEl.scrollTop += scrollSpeed;
      }, 60);
    }
  };

  const renderScore = async () => {
    const scoreContainer = overlay.querySelector("#tp-score") as HTMLElement | null;
    if (!scoreContainer || !showScore || !scoreXml) return;
    const token = ++scoreRenderToken;
    scoreContainer.innerHTML = `<div style="font-size:0.8rem; color:#bbb;">${t("songsScoreLoading")}</div>`;
    try {
      const totalM = countMusicXmlMeasures(scoreXml);
      const { OpenSheetMusicDisplay } = await import("opensheetmusicdisplay");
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
        ${countdownActive ? `
          <div class="teleprompter-countdown-overlay">
            <div class="teleprompter-countdown-number">${countdownRemaining}</div>
          </div>
        ` : ""}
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
        <div class="teleprompter-main">
          <div class="teleprompter-content" style="font-size:${fontPx}px;"></div>
          ${showScore && scoreXml ? `<div class="teleprompter-score" id="tp-score"></div>` : ""}
        </div>
        <div id="tp-next-section-banner" style="display:none; position:fixed; bottom:2.8rem; left:50%; transform:translateX(-50%); background:rgba(0,0,0,0.65); color:rgba(255,255,255,0.7); font-size:0.8rem; padding:0.3rem 0.9rem; border-radius:99px; pointer-events:none; z-index:10;"></div>
      </div>
    `;

    const contentEl = overlay.querySelector(".teleprompter-content") as HTMLElement | null;
    if (contentEl) {
      const blocks = String(content || "").split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
      const tabSections = parseTabSections(tabText);
      
      // Extract singer name from "[TYPE · Singer]" header and hash to a color.
      const VOICE_BORDER = [
        "rgba(212,114,168,0.95)", "rgba(82,183,136,0.95)",  "rgba(99,169,255,0.98)",
        "rgba(255,195,90,0.95)",  "rgba(255,130,90,0.95)",  "rgba(168,130,255,0.95)",
        "rgba(90,210,220,0.95)",  "rgba(255,100,100,0.95)",
      ];
      const toVoiceStyle = (head: string): string => {
        const m = head.match(/\·\s*(.+?)\s*\]$/);
        const voice = m ? m[1].trim().toLowerCase() : "";
        if (!voice) return "";
        let h = 5381;
        for (let i = 0; i < voice.length; i++) h = ((h << 5) + h) ^ voice.charCodeAt(i);
        const idx = (h >>> 0) % VOICE_BORDER.length;
        return `border-left-color:${VOICE_BORDER[idx]};`;
      };

      const sectionLabels: string[] = [];
      contentEl.innerHTML = blocks.map((blk, idx) => {
        const lines = blk.split("\n");
        const first = lines[0] || "";
        const rest = lines.slice(1).join("\n");
        const isHead = first.trim().startsWith("[") && first.trim().endsWith("]");
        const voiceStyle = isHead ? toVoiceStyle(first) : "";
        const activeCls = idx === activeSectionIndex ? " teleprompter-content__section--active" : "";

        const label = isHead ? first.slice(1, -1).trim() : "";
        if (isHead) sectionLabels.push(label);

        const matchingTab = tabSections.find(s => s.label === label);
        const hasTabData = matchingTab?.tab && /[0-9xXoO\*]/.test(matchingTab.tab);

        const tabHtml = (matchingTab && showTab && hasTabData) ? `
          <div class="teleprompter-tab-inline">
            <div class="tab-preview-host" style="background:rgba(0,0,0,0.3); border-radius:4px; padding:0.5rem; margin:0.5rem 0;">
              ${renderTabPreviewGrid(matchingTab.tab, { maxSteps: 96 })}
            </div>
          </div>
        ` : "";

        const rawText = isHead ? rest : blk;
        const bodyHtml = options.renderSectionText
          ? options.renderSectionText(rawText, transposeSemitones)
          : escapeHtml(rawText);

        return `
          <div class="teleprompter-content__section${activeCls}" style="${voiceStyle}" data-section-idx="${idx}" data-section-label="${escapeHtml(label)}">
            ${isHead ? `<div class="teleprompter-content__head">${escapeHtml(first)}</div>` : ""}
            ${tabHtml}
            <div class="teleprompter-lyrics-text">${bodyHtml}</div>
          </div>
        `;
      }).join("");

      // Section jump buttons bar
      if (sectionLabels.length > 1) {
        const jumpBar = document.createElement("div");
        jumpBar.className = "tp-section-jump-bar";
        jumpBar.style.cssText = "display:flex; gap:0.35rem; flex-wrap:wrap; padding:0.5rem 0.8rem; border-top:1px solid rgba(255,255,255,0.1); background:rgba(0,0,0,0.3); flex-shrink:0;";
        jumpBar.innerHTML = sectionLabels.map((lbl, i) =>
          `<button class="btn btn-ghost btn-compact tp-jump-btn" data-label="${escapeHtml(lbl)}" style="font-size:0.66rem; padding:0.15rem 0.5rem;">${escapeHtml(lbl || `§${i + 1}`)}</button>`
        ).join("");
        contentEl.after(jumpBar);
      }

      // Next-section preview observer
      const nextBanner = document.getElementById("tp-next-section-banner");
      if (nextBanner && typeof IntersectionObserver !== "undefined") {
        const sectionEls = Array.from(contentEl.querySelectorAll<HTMLElement>("[data-section-idx]"));
        const visibleSet = new Set<number>();
        const observer = new IntersectionObserver((entries) => {
          entries.forEach(e => {
            const idx = Number((e.target as HTMLElement).dataset.sectionIdx);
            if (e.isIntersecting) visibleSet.add(idx); else visibleSet.delete(idx);
          });
          const lastVisible = Math.max(-1, ...visibleSet);
          const nextEl = sectionEls[lastVisible + 1];
          const nextLabel = nextEl?.dataset.sectionLabel;
          nextBanner.textContent = nextLabel ? `→ ${nextLabel}` : "";
          nextBanner.style.display = nextLabel ? "" : "none";
        }, { root: contentEl, threshold: 0.1 });
        sectionEls.forEach(el => observer.observe(el));
      }

      contentEl.scrollTop = contentScrollTop;
      contentEl.addEventListener("scroll", () => {
        contentScrollTop = contentEl.scrollTop;
      });
    }

    // Single Event Delegation listener for all teleprompter buttons
    if (!overlay.dataset.bound) {
      overlay.addEventListener("click", (e) => {
        const target = e.target as HTMLElement;
        const btn = target.closest("button");
        if (!btn) return;
        
        const id = btn.id;
        if (id === "tp-close") { close(); }
        else if (id === "tp-scroll-reset") {
          if (contentEl) { contentEl.scrollTop = 0; contentScrollTop = 0; }
        }
        else if (id === "tp-font-down") {
          fontPx = Math.max(FONT_MIN, fontPx - 4);
          options.onFontChange?.(fontPx);
          render();
        }
        else if (id === "tp-font-up") {
          fontPx = Math.min(FONT_MAX, fontPx + 4);
          options.onFontChange?.(fontPx);
          render();
        }
        else if (id === "tp-speed-down") {
          scrollSpeed = Math.max(SPEED_MIN, scrollSpeed - 1);
          options.onScrollSpeedChange?.(scrollSpeed);
          render();
        }
        else if (id === "tp-speed-up") {
          scrollSpeed = Math.min(SPEED_MAX, scrollSpeed + 1);
          options.onScrollSpeedChange?.(scrollSpeed);
          render();
        }
        else if (id === "tp-transpose-down") {
          if (!transposeEnabled || !options.transpose?.onChangeContent) return;
          transposeSemitones = Math.max(transposeMin, transposeSemitones - 1);
          content = options.transpose.onChangeContent(transposeSemitones);
          render();
        }
        else if (id === "tp-transpose-up") {
          if (!transposeEnabled || !options.transpose?.onChangeContent) return;
          transposeSemitones = Math.min(transposeMax, transposeSemitones + 1);
          content = options.transpose.onChangeContent(transposeSemitones);
          render();
        }
        else if (id === "tp-transpose-reset") {
          if (!transposeEnabled || !options.transpose?.onChangeContent) return;
          transposeSemitones = 0;
          content = options.transpose.onChangeContent(transposeSemitones);
          render();
        }
        else if (id === "tp-toggle-scroll") {
          autoscroll = !autoscroll;
          render();
        }
        else if (id === "tp-toggle-score") {
          if (!scoreXml) return;
          showScore = !showScore;
          render();
        }
        else if (id === "tp-toggle-tab") {
          showTab = !showTab;
          render();
        }
        else if (btn.classList.contains("tp-jump-btn")) {
          const targetLabel = btn.dataset.label;
          const targetEl = overlay.querySelector<HTMLElement>(`[data-section-label="${CSS.escape(targetLabel || "")}"]`);
          if (targetEl) {
            const lyricsEl = overlay.querySelector(".teleprompter-content") as HTMLElement | null;
            if (lyricsEl) {
              const offsetTop = targetEl.offsetTop;
              lyricsEl.scrollTo({ top: offsetTop - 16, behavior: "smooth" });
            }
          }
        }
      });
      overlay.dataset.bound = "1";
    }

    if (countdownActive && !countdownInterval) {
      countdownInterval = window.setInterval(() => {
        countdownRemaining -= 1;
        if (countdownRemaining <= 0) {
          countdownActive = false;
          if (countdownInterval !== null) {
            window.clearInterval(countdownInterval);
            countdownInterval = null;
          }
          render();
        } else {
          const numEl = overlay.querySelector(".teleprompter-countdown-number");
          if (numEl) numEl.textContent = String(countdownRemaining);
        }
      }, 1000);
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
      if (Number.isFinite(next.activeSectionIndex as number)) activeSectionIndex = Number(next.activeSectionIndex);
      render();
    },
    close
  };
}
