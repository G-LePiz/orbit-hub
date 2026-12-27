// Generated from frontend/src/shared/validation.ts — npm run build
document.addEventListener(
  "invalid",
  (e) => {
    e.preventDefault();
    const field = e.target, v = field.validity;
    field.fieldNote?.remove();
    const note = field.fieldNote = document.createElement("small");
    note.className = "field-error";
    note.setAttribute("role", "alert");
    note.textContent = v.valueMissing ? "필수 항목입니다." : v.tooShort ? field.minLength + "자 이상 입력하세요." : v.customError ? field.validationMessage : "형식에 맞게 입력하세요.";
    field.after(note);
    field.setAttribute("aria-invalid", "true");
    if (field.form?.querySelector(":invalid") === field) field.focus();
  },
  true
);
document.addEventListener(
  "input",
  (e) => {
    const field = e.target;
    if (!field.fieldNote) return;
    field.fieldNote.remove();
    field.fieldNote = null;
    field.removeAttribute("aria-invalid");
  },
  true
);
