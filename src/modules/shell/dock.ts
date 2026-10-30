import { t } from "../../i18n";
import { icon } from "../../utils/icons";

export function renderPersistentDock(wrapper: HTMLElement): void {
  if (document.getElementById("persistent-player-dock")) return;
  wrapper.innerHTML = `
      <div id="persistent-player-dock" class="transport-dock" style="display:none; position:fixed; bottom:0; left:0; right:0; z-index:9999; background:rgba(0,0,0,0.92); backdrop-filter:blur(20px); padding:0.75rem 1.25rem; border-top:1px solid rgba(255,255,255,0.1); align-items:center; gap:1.2rem; box-shadow: 0 -4px 30px rgba(0,0,0,0.6);">
        <div id="youtube-player-dock-container" style="position:absolute; bottom:100%; right:16px; margin-bottom:12px; width:min(380px, calc(100vw - 32px)); transform-origin: bottom right; transition: transform 0.3s cubic-bezier(0.4, 0, 0.2, 1), opacity 0.2s;"></div>
        <div style="flex:1; min-width:0; display:flex; flex-direction:column; gap:2px;">
          <span id="dock-song" style="font-weight:700; font-size:0.85rem; color:white; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">...</span>
          <span id="dock-rec" style="font-size:0.68rem; color:var(--muted); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;"></span>
        </div>
        <div style="display:flex; align-items:center; gap:0.6rem;">
          <button id="dock-seek-back" class="btn btn-ghost btn-compact" title="${t("dockSeekBack")}">⟲ 15s</button>
          <div style="display:flex; align-items:center; gap:0.2rem; background:rgba(255,255,255,0.05); padding:0.2rem 0.4rem; border-radius:8px; margin:0 0.5rem;">
             <button id="dock-loop-a" class="btn btn-ghost btn-compact" title="${t("dockLoopSetA")}" style="font-size:0.75rem; min-width:28px;">A</button>
             <button id="dock-loop-b" class="btn btn-ghost btn-compact" title="${t("dockLoopSetB")}" style="font-size:0.75rem; min-width:28px;">B</button>
             <button id="dock-loop-clear" class="btn btn-ghost btn-compact" title="${t("dockLoopClear")}" aria-label="${t("dockLoopClear")}" style="font-size:0.7rem; opacity:0.5;">${icon("close", { size: 14 })}</button>
          </div>
          <button id="dock-play" class="btn btn-primary" style="border-radius:50%; width:46px; height:44px; padding:0; display:flex; align-items:center; justify-content:center; font-size:1.1rem; box-shadow:0 0 20px rgba(var(--accent-rgb), 0.25);" aria-label="${t("playerPlay")}">${icon("play", { size: 20 })}</button>
          <button id="dock-seek-forward" class="btn btn-ghost btn-compact" title="${t("dockSeekForward")}">15s ⟳</button>
        </div>
        <div style="display:flex; align-items:center; gap:0.4rem; margin-left:auto;">
          <div style="display:flex; align-items:center; gap:0.3rem; margin-right:0.6rem; border:1px solid rgba(255,255,255,0.1); padding:2px 6px; border-radius:6px; background:rgba(0,0,0,0.3);">
            <span style="font-size:0.65rem; color:var(--muted); text-transform:uppercase;">${t("dockSpeed")}</span>
            <select id="dock-speed-select" style="background:transparent; border:none; color:var(--accent); font-size:0.75rem; font-weight:700; cursor:pointer; padding:0;">
              <option value="0.5">0.5x</option>
              <option value="0.75">0.75x</option>
              <option value="1.0" selected>1.0x</option>
              <option value="1.25">1.25x</option>
              <option value="1.5">1.5x</option>
            </select>
          </div>
          <button id="dock-metronome-toggle" class="btn btn-ghost btn-compact" title="${t("dockMetronome")}" aria-label="${t("dockMetronome")}" style="font-size:1rem; min-width:32px;">${icon("metronome")}</button>
          <span id="dock-time" style="font-family:ui-monospace, monospace; font-size:0.82rem; color:var(--accent); min-width:40px; text-align:right;">0:00</span>
          <div style="width:1px; height:24px; background:rgba(255,255,255,0.1); margin:0 4px;"></div>
          <button id="btn-dock-toggle-video" class="btn btn-ghost btn-compact" title="${t("dockToggleVideo")}" aria-label="${t("dockToggleVideo")}" style="display:none; font-size:1rem;">${icon("tv")}</button>
          <button id="btn-dock-close" class="btn btn-ghost btn-compact" style="opacity:0.5;" title="${t("dockClose")}" aria-label="${t("dockClose")}">${icon("close")}</button>
        </div>
      </div>
    `;
  setupDockEvents();
}

export function setupDockEvents(): void {
  const ds = document.getElementById("dock-speed-select") as HTMLSelectElement | null;
  ds?.addEventListener("change", () => {
    (window as unknown as { __setPlaybackSpeed?: (n: number) => void }).__setPlaybackSpeed?.(
      parseFloat(ds.value),
    );
  });

  document.getElementById("dock-play")?.addEventListener("click", () => {
    (window as unknown as { dockWavesurferPlayPause?: () => void }).dockWavesurferPlayPause?.();
  });

  document.getElementById("dock-seek-back")?.addEventListener("click", () => {
    (window as unknown as { seekGlobalAudio?: (n: number) => void }).seekGlobalAudio?.(-15);
  });

  document.getElementById("dock-seek-forward")?.addEventListener("click", () => {
    (window as unknown as { seekGlobalAudio?: (n: number) => void }).seekGlobalAudio?.(15);
  });

  document.getElementById("dock-loop-a")?.addEventListener("click", () => {
    (window as unknown as { setLoopA?: () => void }).setLoopA?.();
  });

  document.getElementById("dock-loop-b")?.addEventListener("click", () => {
    (window as unknown as { setLoopB?: () => void }).setLoopB?.();
  });

  document.getElementById("dock-loop-clear")?.addEventListener("click", () => {
    (window as unknown as { clearLoop?: () => void }).clearLoop?.();
  });

  document.getElementById("btn-dock-close")?.addEventListener("click", () => {
    const dock = document.getElementById("persistent-player-dock");
    if (dock) dock.style.display = "none";
  });

  document.getElementById("btn-dock-toggle-video")?.addEventListener("click", () => {
    const ytCont = document.getElementById("youtube-player-dock-container");
    if (ytCont) {
      const isHidden = ytCont.style.transform === "scale(0)";
      ytCont.style.transform = isHidden ? "scale(1)" : "scale(0)";
      ytCont.style.opacity = isHidden ? "1" : "0";
      ytCont.style.pointerEvents = isHidden ? "auto" : "none";
    }
  });

  document.getElementById("dock-metronome-toggle")?.addEventListener("click", () => {
    (window as unknown as { __toggleMetronome?: () => void }).__toggleMetronome?.();
    document.getElementById("dock-metronome-toggle")?.classList.toggle("btn-active-metronome");
  });
}
