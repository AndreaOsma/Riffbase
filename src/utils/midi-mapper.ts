/**
 * MIDI Pedal Mapping and Global Command Execution
 */

import { t } from "../i18n";
import { showToast } from "./toast";
import { icon } from "./icons";

type MidiAction = "playPause" | "nextSong" | "prevSong" | "scrollUp" | "scrollDown";

const MIDI_MAP_KEY = "studio-midi-map";

export class MidiMapper {
  private map: Record<number, MidiAction> = {};
  private learningAction: MidiAction | null = null;
  private onMapUpdate: () => void = () => {};

  constructor() {
    this.load();
  }

  setUpdateCallback(cb: () => void) {
    this.onMapUpdate = cb;
  }

  private load() {
    try {
      const raw = localStorage.getItem(MIDI_MAP_KEY);
      if (raw) this.map = JSON.parse(raw);
    } catch { }
  }

  private save() {
    localStorage.setItem(MIDI_MAP_KEY, JSON.stringify(this.map));
    this.onMapUpdate();
  }

  startLearning(action: MidiAction) {
    this.learningAction = action;
    showToast(t("midiLearnWaiting"), "info", 5000);
  }

  getMappingFor(action: MidiAction): number | undefined {
    return Object.keys(this.map).map(Number).find(k => this.map[k] === action);
  }

  clearMapping(action: MidiAction) {
    const key = this.getMappingFor(action);
    if (key !== undefined) {
      delete this.map[key];
      this.save();
    }
  }

  handleMidiMessage(event: any) {
    const [command, note, velocity] = event.data;
    
    // Simple implementation: map based on Note On (144) or Control Change (176) combined with the note/cc number
    // We'll create a unique hash for the key
    const isNoteOn = command >= 144 && command <= 159 && velocity > 0;
    const isControlChange = command >= 176 && command <= 191 && velocity > 0;
    const isProgramChange = command >= 192 && command <= 207;

    if (!isNoteOn && !isControlChange && !isProgramChange) return;

    // A simple identifier for the button pressed (command type + note/cc number)
    const keyId = command * 1000 + note;

    if (this.learningAction) {
      this.map[keyId] = this.learningAction;
      this.learningAction = null;
      this.save();
      showToast(t("midiMappedToast", { note }), "success", 2000);
      return;
    }

    const action = this.map[keyId];
    if (action) this.executeAction(action);
  }

  private executeAction(action: MidiAction) {
    switch (action) {
      case "playPause":
        (window as any).dockWavesurferPlayPause?.();
        break;
      case "nextSong":
        document.getElementById("btn-perf-next")?.click();
        break;
      case "prevSong":
        document.getElementById("btn-perf-prev")?.click();
        break;
      case "scrollDown":
        window.scrollBy({ top: 400, behavior: "smooth" });
        break;
      case "scrollUp":
        window.scrollBy({ top: -400, behavior: "smooth" });
        break;
    }
  }
}

export const globalMidiMapper = new MidiMapper();

export function renderMidiSettings(container: HTMLElement) {
  const actions: { id: MidiAction, label: string }[] = [
    { id: "playPause", label: t("midiActionPlay") },
    { id: "nextSong", label: t("midiActionNext") },
    { id: "prevSong", label: t("midiActionPrev") },
    { id: "scrollDown", label: t("midiActionScrollDown") },
    { id: "scrollUp", label: t("midiActionScrollUp") },
  ];

  const render = () => {
    container.innerHTML = `
      <div class="panel" style="border:1px solid var(--accent);">
        <h3 style="margin-top:0; color:var(--accent);">${t("midiMappingTitle")}</h3>
        <div class="stack" style="gap:0.5rem;">
          ${actions.map(a => {
            const mappedCode = globalMidiMapper.getMappingFor(a.id);
            return `
              <div style="display:flex; justify-content:space-between; align-items:center; padding:0.5rem; background:rgba(255,255,255,0.03); border-radius:6px;">
                <span style="font-size:0.85rem;">${a.label}</span>
                <div style="display:flex; gap:0.5rem; align-items:center;">
                  ${mappedCode !== undefined ? `<span class="badge badge-success">${t("midiMappedChannel", { code: mappedCode })}</span>` : `<span class="badge" style="color:var(--muted);">${t("midiUnmapped")}</span>`}
                  <button class="btn btn-ghost btn-compact btn-midi-learn" data-action="${a.id}">${t("midiLearn")}</button>
                  ${mappedCode !== undefined ? `<button class="btn btn-ghost btn-compact btn-midi-clear" data-action="${a.id}" aria-label="${t("genericDelete")}">${icon("close", { size: 14 })}</button>` : ""}
                </div>
              </div>
            `;
          }).join("")}
        </div>
      </div>
    `;

    container.querySelectorAll(".btn-midi-learn").forEach(b => b.addEventListener("click", () => {
      const action = (b as HTMLElement).dataset.action as MidiAction;
      globalMidiMapper.startLearning(action);
      b.textContent = t("midiLearnWaitingBtn");
      (b as HTMLElement).style.color = "var(--accent)";
    }));

    container.querySelectorAll(".btn-midi-clear").forEach(b => b.addEventListener("click", () => {
      const action = (b as HTMLElement).dataset.action as MidiAction;
      globalMidiMapper.clearMapping(action);
    }));
  };

  globalMidiMapper.setUpdateCallback(render);
  render();
}
