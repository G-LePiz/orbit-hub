// Generated from frontend/src/home/alerts.ts — npm run build
const bell = $("#healthBell"), strip = $("#healthStrip");
let report = null, seen = [], downSince = 0, downEvent = null;
try {
  seen = JSON.parse(loadPref("healthRead") || "[]");
  if (!Array.isArray(seen)) seen = [];
} catch {
}
const severity = ["해제", "주의", "위험"];
const stamp = (e) => new Date(e.time * 1e3).toLocaleString("ko-KR", {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit"
});
let fleetAlarms = [];
function alarmList() {
  const live = [...report?.active || []];
  live.push(...fleetAlarms);
  if (downEvent) live.push(downEvent);
  return live.sort((a, b) => b.level - a.level || b.time - a.time);
}
function allNotes() {
  const active = alarmList(), ids = new Set(active.map((x) => x.id));
  const history = [...report?.events || [], ...fleetPastNotes()];
  return active.concat(history.filter((x) => !ids.has(x.id)).sort((a, b) => b.time - a.time));
}
function markNotes(items) {
  seen = [.../* @__PURE__ */ new Set([...items.map((x) => x.id), ...seen])].slice(0, 500);
  try {
    savePref("healthRead", JSON.stringify(seen));
  } catch {
  }
  paintHealth();
}
function paintHealth() {
  const count = allNotes().filter((x) => !seen.includes(x.id)).length;
  bell.querySelector("b").textContent = count ? count > 99 ? "99+" : String(count) : "";
  bell.setAttribute("aria-label", "알림 센터 · 읽지 않음 " + count + "건");
  const live = alarmList(), first = live[0], recent = report?.events[0];
  const item = first || (!recent?.level && Date.now() / 1e3 - recent?.time < 15 ? recent : null);
  strip.hidden = !item;
  if (item && (strip.dataset.note !== item.id + "-" + live.length || strip.querySelector("b").textContent !== item.title + " · " + item.reason)) {
    strip.dataset.note = item.id + "-" + live.length;
    strip.dataset.level = item.level;
    strip.querySelector("strong").textContent = severity[item.level];
    strip.querySelector("b").textContent = item.title + " · " + item.reason;
    strip.querySelector("small").textContent = live.length > 1 ? "외 " + (live.length - 1) + "건  ›" : "상세 보기  ›";
    strip.onclick = () => noteDetail(item);
  }
  if (dlg.open && $("#healthItems")) fillHealth();
  if (dlg.open) refreshGuide();
}
