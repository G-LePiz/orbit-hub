// Generated from frontend/src/home/theme.ts — npm run build
function clock24() {
  try {
    return localStorage.getItem("orbitHub.clock") === "24";
  } catch {
    return false;
  }
}
function clockText(date, seconds = false) {
  const two = (n) => String(n).padStart(2, "0"), h = date.getHours(), tail = ":" + two(date.getMinutes()) + (seconds ? ":" + two(date.getSeconds()) : "");
  return clock24() ? two(h) + tail : (h < 12 ? "오전 " : "오후 ") + (h % 12 || 12) + tail;
}
function tick() {
  $("#time").textContent = clockText(/* @__PURE__ */ new Date());
}
tick();
setInterval(tick, 1e4);
function theme(dark) {
  document.body.classList.toggle("dark", dark);
  try {
    localStorage.setItem("orbitHub.dark", dark ? "1" : "0");
  } catch {
  }
  $("#theme").innerHTML = icon(
    dark ? "M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5M12 7a5 5 0 1 0 .01 0" : "M20.5 14A9 9 0 0 1 10 3.5 9 9 0 1 0 20.5 14Z"
  );
  sky();
  plot();
}
let themeBusy = false, themeTimer;
const themeControl = $("#theme");
themeControl.onclick = async () => {
  if (themeBusy) return;
  const dark = !document.body.classList.contains("dark");
  function apply() {
    theme(dark);
    try {
      savePref("orbitAirTheme", dark ? "dark" : "light");
    } catch {
    }
  }
  if (entryReduced.matches) {
    apply();
    return;
  }
  clearTimeout(themeTimer);
  themeControl.classList.add("twirl");
  if (document.startViewTransition) {
    themeBusy = true;
    const { left, top, width, height } = themeControl.getBoundingClientRect();
    const x = left + width / 2, y = top + height / 2;
    const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y)) + 2;
    const style = document.documentElement.style;
    style.setProperty("--origin-x", x + "px");
    style.setProperty("--origin-y", y + "px");
    style.setProperty("--reach", radius + "px");
    try {
      const change = document.startViewTransition(apply);
      change.ready.catch(() => {
      });
      await change.finished;
    } catch {
      if (document.body.classList.contains("dark") !== dark) apply();
    } finally {
      themeBusy = false;
      themeControl.classList.remove("twirl");
      for (const k of ["--origin-x", "--origin-y", "--reach"]) style.removeProperty(k);
    }
  } else {
    document.body.classList.add("themeFade");
    apply();
    themeTimer = setTimeout(() => {
      document.body.classList.remove("themeFade");
      themeControl.classList.remove("twirl");
    }, 410);
  }
};
let d = false;
try {
  d = loadPref("orbitAirTheme") === "dark";
} catch {
}
theme(d);
dashboardReady = true;
showDashboard(true);
document.body.classList.remove("booting");
