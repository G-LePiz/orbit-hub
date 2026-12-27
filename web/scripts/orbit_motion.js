// Generated from frontend/src/shared/orbit_motion.ts — npm run build
function orbitEmblem(prefix) {
  const template = document.createElement("template");
  template.innerHTML = originalMark;
  const svg = template.content.querySelector("svg.orbit-mark");
  svg.querySelectorAll("[id]").forEach((node) => {
    const name = node.id;
    node.id = prefix + name;
    for (const el of svg.querySelectorAll("[clip-path],[stroke],[fill]")) {
      for (const attr of ["fill", "stroke", "clip-path"]) {
        if (el.getAttribute(attr) === "url(#" + name + ")")
          el.setAttribute(attr, "url(#" + node.id + ")");
      }
    }
  });
  svg.setAttribute("viewBox", "0 0 120 120");
  return svg;
}
function transitionEmblem(phase) {
  const box = document.createElement("div");
  box.className = "welcomePlanet";
  box.setAttribute("aria-hidden", "true");
  const svg = orbitEmblem("transition" + phase);
  box.append(svg);
  const entering = phase === "in";
  const orbits = svg.querySelectorAll(":scope > path, :scope > clipPath + g path");
  for (const path of orbits) {
    const tilt = path.getAttribute("transform")?.startsWith("rotate(-") ? -1 : 1;
    const angles = entering ? [0, tilt * 8, 0] : [0, -tilt * 17];
    path.animate(
      angles.map((a) => ({ transform: "rotate(" + (23 * tilt + a) + "deg)" })),
      {
        duration: entering ? 480 : 380,
        easing: "ease-in-out",
        fill: "forwards"
      }
    );
    path.style.transformOrigin = "60px 60px";
    path.removeAttribute("transform");
  }
  for (const [index, moon] of Array.from(svg.querySelectorAll(":scope > circle")).slice(1).entries()) {
    const sign = index === 0 ? 1 : -1;
    moon.style.transformOrigin = "60px 60px";
    const angles = entering ? [0, sign * 8, 0] : [0, -sign * 17];
    moon.animate(
      angles.map((a) => ({ transform: "rotate(" + a + "deg)" })),
      { duration: entering ? 480 : 380, easing: "ease-in-out", fill: "forwards" }
    );
  }
  return box;
}
