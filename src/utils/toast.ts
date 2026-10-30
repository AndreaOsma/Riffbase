/**
 * Small toast notification queue for non-blocking user feedback.
 */

export type ToastAction = {
  label: string;
  onClick: () => void;
};

export function showToast(
  message: string,
  variant: "success" | "error" | "info" = "info",
  ms = 3600,
  action?: ToastAction
): void {
  let stack = document.getElementById("toast-stack") as HTMLDivElement | null;
  if (!stack) {
    stack = document.createElement("div");
    stack.id = "toast-stack";
    stack.className = "toast-stack";
    // Status messages must reach screen readers without moving focus (WCAG 4.1.3).
    stack.setAttribute("aria-live", "polite");
    stack.setAttribute("aria-relevant", "additions");
    document.body.appendChild(stack);
  }
  const el = document.createElement("div");
  el.className = `toast toast--${variant}`;
  // Errors interrupt; everything else waits for the reader to finish.
  el.setAttribute("role", variant === "error" ? "alert" : "status");

  const messageEl = document.createElement("span");
  messageEl.textContent = message;
  el.appendChild(messageEl);

  if (action) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "toast-action";
    btn.textContent = action.label;
    btn.addEventListener(
      "click",
      () => {
        action.onClick();
        el.remove();
      },
      { once: true }
    );
    el.appendChild(btn);
  }

  stack.appendChild(el);
  setTimeout(() => el.remove(), ms);
}
