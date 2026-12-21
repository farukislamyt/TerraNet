let timeoutId;
export function showToast(message) {
  const toast = document.getElementById("toast");
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add("show");
  window.clearTimeout(timeoutId);
  timeoutId = window.setTimeout(() => toast.classList.remove("show"), 2400);
}