// Generated from frontend/src/home/fleet_pairing.ts — npm run build
function fleetAction(parent, label, run) {
  const button = make("button", "link", label, parent);
  button.type = "button";
  button.onclick = run;
  return button;
}
function fleetNotice(parent) {
  const note = make("p", "hubError", "", parent);
  note.setAttribute("role", "alert");
  return note;
}
function pairFleet(item) {
  openBox("조회 연결", "");
  const form = make("form", "hubForm", null, detail);
  const field = hubField(
    form,
    item.name + " · " + new URL(item.origin).host,
    "",
    "조회 키 붙여넣기",
    400
  );
  field.type = "password";
  make(
    "p",
    "hubHint",
    "대상 NAS의 설정 → NAS 전환 → 통합 모니터링에서 조회 키를 발급하세요. 외부 주소는 이 NAS의 serviceOrigins 허용 목록에 등록해야 합니다.",
    form
  );
  const note = fleetNotice(form);
  const actions = make("div", "hubActions", null, form);
  fleetAction(actions, "취소", showFleet);
  const submit = make("button", "save", "연결", actions);
  submit.type = "submit";
  form.onsubmit = async (e) => {
    e.preventDefault();
    submit.disabled = true;
    const code = field.value.trim();
    field.value = "";
    const row = await fleetApi("pair", item.origin, code);
    if (!hubs.links.some((entry) => entry.origin === item.origin)) {
      void fleetApi("remove", item.origin);
      return;
    }
    field.value = "";
    submit.disabled = false;
    if (row.error) {
      note.textContent = fleetMessage(row.error);
      return;
    }
    fleetPending.delete(item.origin);
    fleetSamples.set(item.origin, row);
    if (form.isConnected && dlg.open) showFleet();
    void refreshFleet();
  };
}
async function manageFleet() {
  openBox("이 NAS의 조회 키", "");
  const box = make("div", "fleetKeys", null, detail);
  make(
    "p",
    "hubHint",
    "신뢰하는 Orbit Hub 소유자에게만 공유하세요. 모델·건강 점수·사용률과 주의·위험 건수를 조회할 수 있습니다. 폐기 또는 재발급할 때까지 유효합니다.",
    box
  );
  const state = make("p", "hubHint", "확인 중", box);
  const note = fleetNotice(box);
  const controls = make("div", "hubActions", null, box);
  const field = make("input", "fleetCode", null, box);
  field.readOnly = true;
  field.hidden = true;
  field.setAttribute("aria-label", "조회 키");
  field.onclick = () => field.select();
  async function updateKey(op) {
    controls.replaceChildren();
    field.hidden = true;
    field.value = "";
    const result = await fleetApi(op);
    if (!box.isConnected || !dlg.open) return;
    note.textContent = result.error ? fleetMessage(result.error) : "";
    state.textContent = result.issued ? "발급됨 · 폐기 전까지 유효" : result.error ? "" : "발급된 키 없음";
    if (result.code && box.isConnected && dlg.open) {
      dlg.addEventListener(
        "close",
        () => {
          field.value = "";
        },
        { once: true }
      );
      field.value = result.code;
      field.hidden = false;
      field.select();
      make("p", "hubHint", "지금만 표시됩니다. 복사 후 안전하게 전달하세요.", box);
    }
    if (!result.error) {
      fleetAction(controls, result.issued ? "재발급" : "발급", () => {
        if (!result.issued || confirm("기존 연결을 해제하고 재발급할까요?")) void updateKey("issue");
      });
      if (result.issued)
        fleetAction(controls, "폐기", () => {
          if (confirm("이 키를 쓰는 모든 연결을 해제할까요?")) void updateKey("revoke");
        });
    }
    fleetAction(controls, "목록", showFleet);
  }
  await updateKey("info");
}
