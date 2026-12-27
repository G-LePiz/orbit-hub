// Generated from frontend/src/offline.ts — npm run build
const RETRY_SECONDS = 10;
let seconds = RETRY_SECONDS;
const retryButton = document.querySelector("button"), statusText = document.querySelector("p");
async function retry() {
  if (retryButton.disabled) return;
  retryButton.disabled = true;
  statusText.textContent = "연결을 확인하고 있습니다.";
  try {
    const r = await fetch("/login", { cache: "no-store", signal: AbortSignal.timeout(8e3) });
    if (r.ok) return location.replace("/");
  } catch {
  }
  seconds = RETRY_SECONDS;
  retryButton.disabled = false;
  statusText.textContent = seconds + "초 후 자동으로 다시 연결합니다.";
}
retryButton.onclick = retry;
window.addEventListener("online", retry);
setInterval(() => {
  if (!retryButton.disabled) {
    if (--seconds <= 0) retry();
    else statusText.textContent = seconds + "초 후 자동으로 다시 연결합니다.";
  }
}, 1e3);
