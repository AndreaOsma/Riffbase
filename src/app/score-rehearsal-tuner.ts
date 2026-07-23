import { mountTunerUi, type TunerUiController } from "../utils/tuner-ui";

let controller: TunerUiController | null = null;

export function registerTunerPanel(): void {
  const toggleBtn = document.getElementById("btn-tuner-toggle");
  const panel = document.getElementById("tuner-panel");
  if (!toggleBtn || !panel) return;

  if (!controller) {
    controller = mountTunerUi(panel, "panel");
  }

  toggleBtn.addEventListener("click", () => {
    const visible = panel.style.display !== "none";
    panel.style.display = visible ? "none" : "";
    toggleBtn.classList.toggle("btn-primary", !visible);
    toggleBtn.classList.toggle("btn-ghost", visible);
    if (visible && controller?.isMicActive()) controller.stopMic();
  });
}

export function stopRehearsalTuner(): void {
  controller?.stopMic();
}
