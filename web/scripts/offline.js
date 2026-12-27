// Generated from frontend/src/offline.ts — npm run build
let seconds = 10, b = document.querySelector("button"), p = document.querySelector("p");
async function retry() {
  if (b.disabled) return;
  b.disabled = true;
  p.textContent = "연결을 확인하고 있습니다.";
  try {
    const r = await fetch("/login", { cache: "no-store", signal: AbortSignal.timeout(8e3) });
    if (r.ok) return location.replace("/");
  } catch {
  }
  seconds = 10;
  b.disabled = false;
  p.textContent = "10초 후 자동으로 다시 연결합니다.";
}
b.onclick = retry;
setInterval(() => {
  if (!b.disabled) {
    if (--seconds <= 0) retry();
    else p.textContent = seconds + "초 후 자동으로 다시 연결합니다.";
  }
}, 1e3);
