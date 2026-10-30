/**
 * Optional frontend extensions: files under src/extensions/ (not every build ships them).
 * Core modules never import them by name — they are discovered here at build time.
 */
import type { ShowToast } from "../types/api";

export type OrgSectionContext = {
  orgId: number;
  showToast: ShowToast;
};

export type FrontendExtension = {
  /** Runs once when the organization page mounts (e.g. to read return-from-redirect params). */
  onOrganizationMount?: (showToast: ShowToast) => void;
  /** Extra panel HTML for the selected organization; "" to show nothing. */
  organizationSection?: (ctx: OrgSectionContext) => Promise<string>;
  /** Wires event listeners for the HTML returned by organizationSection. */
  bindOrganizationSection?: (root: HTMLElement, ctx: OrgSectionContext) => void;
};

const modules = import.meta.glob<{ default: FrontendExtension }>("../extensions/*.ts", { eager: true });

export const extensions: FrontendExtension[] = Object.keys(modules)
  .sort()
  .map((key) => modules[key].default);
