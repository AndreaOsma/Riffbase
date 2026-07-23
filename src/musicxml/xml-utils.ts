/**
 * Small helpers for working with MusicXML as text or DOM.
 */

import { t } from "../i18n";

export function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function directChildElements(node: Element, tagName: string): Element[] {
  const out: Element[] = [];
  const want = tagName.toLowerCase();
  for (const c of Array.from(node.children)) {
    if (c.tagName.toLowerCase() === want) out.push(c);
  }
  return out;
}

export function directChildText(node: Element, tagName: string): string {
  const hit = directChildElements(node, tagName)[0];
  return (hit?.textContent || "").trim();
}

/**
 * Parses a MusicXML string into a `Document`, or throws on parser errors.
 */
export function parseMusicXml(xml: string): Document {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  const parseErr = doc.querySelector("parsererror");
  if (parseErr) throw new Error(t("musicxmlInvalid"));
  return doc;
}
