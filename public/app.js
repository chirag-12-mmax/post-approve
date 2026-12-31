// Small helpers. Every page also works without this file, except adding a picture and choosing a time.
const $ = (s) => document.querySelector(s);
document.querySelectorAll("[data-local]").forEach((t) => { t.textContent = new Date(t.dateTime).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }); });
document.addEventListener("submit", (e) => { const m = e.submitter?.dataset.confirm || e.target.dataset.confirm; if (m && !confirm(m)) e.preventDefault(); });
document.querySelectorAll("[data-copy]").forEach((b) => b.addEventListener("click", async () => { await navigator.clipboard.writeText($("#" + b.dataset.copy).textContent); b.textContent = "Copied"; setTimeout(() => (b.textContent = "Copy"), 1500); }));
if (document.body.dataset.refresh) setTimeout(() => location.reload(), document.body.dataset.refresh * 1000);

// Writing takes a while: say so, and do not let a second press start it again.
document.querySelectorAll("form[data-busy]").forEach((f) => { const b = f.querySelector("button"), label = b.textContent; f.addEventListener("submit", () => { b.textContent = f.dataset.busy; setTimeout(() => (b.disabled = true)); }); addEventListener("pageshow", () => { b.disabled = false; b.textContent = label; }); });

const box = $(".review"), form = $("#approve");
if (box && form) {
  const text = form.elements.text, go = $("#go"), later = $("#later"), goLabel = go.textContent, note = $("#file-note");
  const saved = text.value;
  let busy = false;
  const count = () => {
    const link = text.dataset.link, n = text.value.length + (link && !text.value.includes(link) ? link.length + 2 : 0), max = +text.dataset.max;
    $("#count").textContent = `${n} / ${max} characters`; $("#count").classList.toggle("over", n > max);
    go.disabled = busy || n > max;
  };
  text.addEventListener("input", count); count();
  later.addEventListener("input", () => { const t = later.value ? new Date(later.value).getTime() : 0; form.elements.run_at.value = t || ""; go.textContent = t ? "Approve and schedule" : goLabel; });
  // A second press must not send the form twice.
  form.addEventListener("submit", (e) => { if (e.defaultPrevented) return; if (busy) { e.preventDefault(); return; } busy = true; setTimeout(() => { go.disabled = true; }); });
  addEventListener("pageshow", (e) => { if (e.persisted) location.reload(); });

  const jpeg = async (blob) => {
    const b = await createImageBitmap(blob), s = Math.min(1, 1440 / b.width, 1800 / b.height), k = document.createElement("canvas"), c = k.getContext("2d");
    k.width = Math.round(b.width * s); k.height = Math.round(b.height * s); c.fillStyle = "#fff"; c.fillRect(0, 0, k.width, k.height); c.drawImage(b, 0, 0, k.width, k.height);
    return new Promise((ok, no) => k.toBlob((x) => (x ? ok(x) : no(new Error("This picture could not be read."))), "image/jpeg", 0.92));
  };
  const upload = async (blob, only) => {
    busy = true; count(); note.className = "small"; note.textContent = "Saving…";
    try {
      const r = await fetch(`${box.dataset.target}/media${only ? "?only=1" : ""}`, { method: "PUT", body: blob, headers: { "x-csrf": box.dataset.csrf, accept: "application/json" } }), d = await r.json();
      if (!r.ok) throw new Error(d.error);
      // Keep typed changes: save them, which also reloads the page with the new picture.
      if (text.value !== saved) { busy = false; form.requestSubmit(form.querySelector("[formaction$='/save']")); } else location.reload();
    } catch (e) { note.className = "small over"; note.textContent = e.message || "The file could not be saved."; busy = false; count(); }
  };
  $("#file").addEventListener("change", async (e) => { const f = e.target.files[0]; if (!f) return; try { await upload(f.type.startsWith("image/") ? await jpeg(f) : f, false); } catch (err) { note.className = "small over"; note.textContent = "This file could not be read."; } });
  // Words on a plain background, 4:5, drawn here in the browser so every script (Gujarati, Hindi, English) works.
  $("#make")?.addEventListener("click", async () => {
    const words = $("#words").value.trim(); if (!words) return;
    await document.fonts.load("800 90px Manrope");
    const k = document.createElement("canvas"), c = k.getContext("2d"), W = (k.width = 1080), H = (k.height = 1350), [bg, ink, mark] = [["#2530a0", "#fff", "#ff9d73"], ["#d9572b", "#fff", "#ffe2b8"], ["#12493a", "#fff", "#f2c14e"], ["#f6e7cf", "#2a1d14", "#c2410c"]][[...words].reduce((n, x) => n + x.codePointAt(0), 0) % 4];
    c.fillStyle = bg; c.fillRect(0, 0, W, H); c.fillStyle = mark; c.fillRect(90, 120, 120, 14);
    let size = 132, lines;
    do {
      size -= 4; c.font = `800 ${size}px Manrope, "Noto Sans Gujarati", "Gujarati Sangam MN", "Noto Sans Devanagari", system-ui, sans-serif`; lines = [];
      for (const part of words.split("\n")) { let line = ""; for (const w of part.split(/\s+/)) { const next = line ? `${line} ${w}` : w; if (line && c.measureText(next).width > W - 180) { lines.push(line); line = w; } else line = next; } lines.push(line); }
    } while (size > 44 && (lines.length * size * 1.25 > H - 460 || lines.some((l) => c.measureText(l).width > W - 180)));
    c.fillStyle = ink; c.textBaseline = "top"; lines.forEach((l, i) => c.fillText(l, 90, 190 + i * size * 1.25));
    c.font = "700 38px Manrope, system-ui, sans-serif"; c.fillStyle = mark; c.fillText(box.dataset.name, 90, H - 130, W - 180);
    k.toBlob((b) => upload(b, false), "image/jpeg", 0.92);
  });
  // Instagram takes only JPEG. Convert a picture that came in another format, for this account only.
  if (box.dataset.network === "instagram" && box.dataset.mime.startsWith("image/") && box.dataset.mime !== "image/jpeg") { note.textContent = "Preparing the picture for Instagram…"; fetch(box.dataset.media).then((r) => r.blob()).then(jpeg).then((b) => upload(b, true)).catch(() => { note.textContent = "Please add a JPEG picture for Instagram."; }); }
}
