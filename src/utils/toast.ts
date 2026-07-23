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
    document.body.appendChild(stack);
  }
  const el = document.createElement("div");
  el.className = `toast toast--${variant}`;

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
