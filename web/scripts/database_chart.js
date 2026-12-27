// Generated from frontend/src/home/database_chart.ts — npm run build
function databaseSeries(report, days) {
  const now = report.info.at, start = now - days * 86400;
  const samples = [
    ...report.samples.filter(([t]) => t >= start && t < now),
    [now, report.info.total]
  ];
  const values = samples.map((p) => p[1] / 1048576), min = Math.min(...values), max = Math.max(...values);
  const step = Math.max(0.1, Math.ceil((max - min) * 10 / 3) / 10), base = Math.max(0, Math.floor(min / step) * step - step * 0.2);
  return { now, start, samples, values, step, base };
}
function animateDbChart(canvas, ctx, previous, grid, left, right, r) {
  const plot = document.createElement("canvas");
  plot.width = canvas.width;
  plot.height = canvas.height;
  plot.getContext("2d").drawImage(canvas, 0, 0);
  ctx.resetTransform();
  glide(canvas, previous ? 320 : 700, (t) => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    if (previous) {
      ctx.globalAlpha = 1 - t;
      ctx.drawImage(previous, 0, 0);
      ctx.globalAlpha = t;
      ctx.globalCompositeOperation = "lighter";
    } else {
      const edge = Math.round((left + (right - left + 6) * t) * r);
      ctx.drawImage(grid, 0, 0);
      ctx.clearRect(0, 0, edge, canvas.height);
      ctx.beginPath();
      ctx.rect(0, 0, edge, canvas.height);
      ctx.clip();
    }
    ctx.drawImage(plot, 0, 0);
    ctx.restore();
  });
}
function drawDatabaseChart(root, days, canvas, report, mode) {
  settle(canvas);
  const { now, start, samples, values, step, base } = databaseSeries(report, days);
  const w = canvas.clientWidth, h = canvas.clientHeight, r = devicePixelRatio || 1;
  const animate = mode && canMove(canvas);
  const previous = animate && mode !== "enter" ? document.createElement("canvas") : null;
  if (previous) {
    previous.width = canvas.width;
    previous.height = canvas.height;
    previous.getContext("2d").drawImage(canvas, 0, 0);
  }
  canvas.width = w * r;
  canvas.height = h * r;
  const ctx = canvas.getContext("2d"), style = getComputedStyle(root), accent = style.getPropertyValue("--act");
  ctx.scale(r, r);
  ctx.font = "11px Pretendard,sans-serif";
  const left = ctx.measureText((base + step * 4).toFixed(1) + " MB").width + 10, right = w - 6, bottom = h - 24;
  const x = (t) => left + (t - start) / (now - start) * (right - left), y = (v) => bottom - (v - base) / (step * 4) * (bottom - 10);
  ctx.fillStyle = style.getPropertyValue("--dim");
  ctx.strokeStyle = style.getPropertyValue("--line");
  ctx.setLineDash([3, 4]);
  for (let i = 0; i <= 4; i++) {
    const val = base + step * i;
    ctx.fillText(val.toFixed(1) + " MB", 0, y(val) + 4);
    ctx.beginPath();
    ctx.moveTo(left, y(val));
    ctx.lineTo(right, y(val));
    ctx.stroke();
  }
  const count = w < 400 ? 3 : 6;
  for (let i = 0; i <= count; i++) {
    const t = start + (now - start) * i / count, date = new Date(t * 1e3);
    ctx.textAlign = i === 0 ? "left" : i === count ? "right" : "center";
    ctx.fillText(
      i === count ? "현재" : days === 1 ? date.toTimeString().slice(0, 5) : date.getMonth() + 1 + "." + String(date.getDate()).padStart(2, "0"),
      x(t),
      h - 3
    );
  }
  const grid = animate && !previous ? document.createElement("canvas") : null;
  if (grid) {
    grid.width = canvas.width;
    grid.height = canvas.height;
    grid.getContext("2d").drawImage(canvas, 0, 0);
  }
  ctx.setLineDash([]);
  ctx.strokeStyle = accent;
  ctx.fillStyle = accent;
  ctx.beginPath();
  samples.forEach(([t], i) => ctx.lineTo(x(t), y(values[i])));
  ctx.lineWidth = 2.4;
  ctx.lineJoin = "round";
  ctx.stroke();
  ctx.lineTo(right, bottom);
  ctx.lineTo(x(samples[0][0]), bottom);
  ctx.closePath();
  const fade = ctx.createLinearGradient(0, 0, 0, bottom);
  fade.addColorStop(0, accent);
  fade.addColorStop(1, "transparent");
  ctx.save();
  ctx.globalAlpha = 0.33;
  ctx.fillStyle = fade;
  ctx.fill();
  ctx.restore();
  ctx.beginPath();
  ctx.arc(right, y(values.at(-1)), 4, 0, Math.PI * 2);
  ctx.fill();
  if (samples.length < 3) {
    ctx.textAlign = "center";
    ctx.fillStyle = style.getPropertyValue("--dim");
    ctx.fillText("시간별 용량 기록을 수집하고 있습니다", (left + right) / 2, h * 0.44);
  }
  if (animate) animateDbChart(canvas, ctx, previous, grid, left, right, r);
}
