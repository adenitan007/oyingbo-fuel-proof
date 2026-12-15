/* Day batch: keeps every stamped photo of the day together on this phone.
   "End day" closes the batch; the photos can then be saved to the gallery or
   sent to WhatsApp in one go, and cleared from the phone afterwards.
   Used by both the locomotive app and the generator app. */
(function () {
  const CHUNK = 30; // photos per share; WhatsApp and most share sheets handle this comfortably

  const css = `
.db-wrap{display:grid;gap:14px}
.db-head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:baseline;gap:6px 12px}
.db-head h2{margin:0}
.db-sub{font-size:14px;color:var(--muted)}
.db-sub b{color:var(--ink)}
.db-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(64px,1fr));gap:6px}
.db-grid button{padding:0;border:1px solid var(--line);border-radius:4px;overflow:hidden;aspect-ratio:1;background:var(--bg);cursor:zoom-in}
.db-grid img{width:100%;height:100%;object-fit:cover;display:block}
.db-empty{font-size:14px;color:var(--muted);border:1px dashed var(--line);border-radius:6px;padding:14px;text-align:center}
.db-btns{display:flex;flex-wrap:wrap;gap:8px}
.db-btns button{flex:1 1 150px}
.db-btns button.db-end{background:var(--rail);border-color:var(--rail);color:var(--rail-ink)}
.db-btns button.db-warn{border-color:var(--warn);color:var(--warn)}
.db-btns button.db-arm{background:var(--warn);border-color:var(--warn);color:#fff}
.db-old{border-top:1px solid var(--line);padding-top:12px;display:grid;gap:10px}
.db-old h3{margin:0;font:700 17px/1.2 var(--display);letter-spacing:.04em;text-transform:uppercase}
.db-msg{font-size:14px;color:var(--muted);min-height:1.2em}
.db-msg.ok{color:var(--ok)}.db-msg.err{color:var(--warn)}`;

  const $el = (tag, attrs = {}, html = "") => { const e = document.createElement(tag); Object.assign(e, attrs); if (html) e.innerHTML = html; return e; };
  const fmtDay = (d) => new Date(d).toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short", year: "numeric", timeZone: "Africa/Lagos" });
  const fmtTime = (d) => new Date(d).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Africa/Lagos" });

  function makeStore(name) {
    let p = null;
    const open = () => (p ||= new Promise((res) => {
      try { const q = indexedDB.open(name, 1); q.onupgradeneeded = () => q.result.createObjectStore("items", { keyPath: "id" }); q.onsuccess = () => res(q.result); q.onerror = () => res(null); }
      catch (e) { res(null); }
    }));
    const tx = async (mode, fn) => { const d = await open(); if (!d) return null; return new Promise((res, rej) => { const t = d.transaction("items", mode); const r = fn(t.objectStore("items")); t.oncomplete = () => res(r && r.result); t.onerror = () => rej(t.error); }); };
    const mem = new Map();
    return {
      async put(item) { try { if (await open()) { await tx("readwrite", (s) => s.put(item)); return true; } } catch (e) {} mem.set(item.id, item); return false; },
      async all() { let a = []; try { a = (await tx("readonly", (s) => s.getAll())) || []; } catch (e) {} mem.forEach((v, k) => { if (!a.some((x) => x.id === k)) a.push(v); }); return a; },
      async del(id) { mem.delete(id); try { await tx("readwrite", (s) => s.delete(id)); } catch (e) {} },
    };
  }

  function init(opts) {
    const { dbName, mount, summarize } = opts;
    const n = (k) => `${k} photo${k === 1 ? "" : "s"}`;
    const store = makeStore(dbName);
    const KEY = dbName + "-state";
    const loadState = () => { try { return JSON.parse(localStorage.getItem(KEY) || "null") || null; } catch (e) { return null; } };
    const saveState = (s) => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) {} };
    let state = loadState() || { current: { id: "B" + Date.now(), startedAt: new Date().toISOString() }, ended: [] };
    saveState(state);

    const style = $el("style"); style.textContent = css; document.head.appendChild(style);
    let items = [], urls = [], sent = {}, armed = {};

    function filesFor(list) { return list.map((it) => new File([it.blob], it.rec.id + ".jpg", { type: "image/jpeg" })); }
    function chunkOf(batchId, list) { const start = sent[batchId] || 0; return { start, part: list.slice(start, start + CHUNK) }; }

    async function share(batchId, list, withText, msgEl, btn, base) {
      if (!list.length) return;
      const { start, part } = chunkOf(batchId, list);
      const files = filesFor(part);
      const text = withText ? summarize(list.map((i) => i.rec), list.length > CHUNK ? `Photos ${start + 1}–${start + part.length} of ${list.length}` : "") : undefined;
      if (navigator.canShare && navigator.canShare({ files })) {
        try {
          await navigator.share(withText ? { files, text } : { files });
          sent[batchId] = start + part.length >= list.length ? 0 : start + part.length;
          const more = sent[batchId] ? ` Tap again for photos ${sent[batchId] + 1}–${Math.min(sent[batchId] + CHUNK, list.length)}.` : "";
          if (btn) btn.textContent = shareLabel(batchId, list, base);
          setMsg(msgEl, (withText ? `Sent ${part.length} photo${part.length === 1 ? "" : "s"} to the share sheet.` : `If you chose “Save Images” (iPhone) or Gallery/Photos (Android), ${part.length} photo${part.length === 1 ? " is" : "s are"} now in your gallery.`) + more, "ok");
        } catch (e) {
          if (e.name === "AbortError") setMsg(msgEl, "Cancelled. Nothing was sent.");
          else setMsg(msgEl, "This phone couldn't share that many at once. Try Save all to gallery, then send from the gallery.", "err");
        }
        return;
      }
      // No multi-file share support: download each photo instead.
      setMsg(msgEl, `Saving ${list.length} photos to Downloads…`);
      for (const it of list) {
        const a = $el("a", { href: URL.createObjectURL(it.blob), download: it.rec.id + ".jpg" });
        document.body.appendChild(a); a.click(); a.remove();
        await new Promise((r) => setTimeout(r, 350));
      }
      setMsg(msgEl, `Saved ${list.length} photos to Downloads. If the browser asks, allow multiple downloads. In the Gallery app, open the Downloads album.` + (withText ? " This phone can't send several photos straight to WhatsApp; attach them from the gallery." : ""), "ok");
    }

    function setMsg(el, t, cls) { if (!el) return; el.textContent = t; el.className = "db-msg " + (cls || ""); }

    function armButton(btn, key, label, armedLabel, action) {
      btn.addEventListener("click", () => {
        if (armed[key]) { clearTimeout(armed[key]); armed[key] = null; action(); return; }
        btn.textContent = armedLabel; btn.classList.add("db-arm");
        armed[key] = setTimeout(() => { armed[key] = null; btn.textContent = label; btn.classList.remove("db-arm"); }, 4000);
      });
    }

    function thumbs(list) {
      const g = $el("div", { className: "db-grid" });
      list.forEach((it) => {
        const u = URL.createObjectURL(it.blob); urls.push(u);
        const b = $el("button", { type: "button", title: it.rec.id }, `<img src="${u}" alt="Stamped photo ${it.rec.id}">`);
        b.addEventListener("click", () => { const z = document.getElementById("zoom"), zi = document.getElementById("zoomImg"); if (z && zi) { zi.src = u; z.showModal(); } });
        g.appendChild(b);
      });
      return g;
    }

    function shareLabel(batchId, list, base) {
      const s = sent[batchId] || 0;
      if (list.length <= CHUNK) return base;
      return `${base} (${s + 1}–${Math.min(s + CHUNK, list.length)})`;
    }

    async function render() {
      items = (await store.all()).sort((a, b) => a.ts - b.ts);
      urls.forEach((u) => URL.revokeObjectURL(u)); urls = [];
      const byBatch = (id) => items.filter((i) => i.batchId === id);
      // drop ended batches that are empty (already cleared)
      state.ended = state.ended.filter((b) => byBatch(b.id).length);
      saveState(state);

      const wrap = $el("div", { className: "db-wrap" });
      const cur = byBatch(state.current.id);
      const head = $el("div", { className: "db-head" }, `<h2>Day batch</h2><span class="db-sub">Started ${fmtDay(state.current.startedAt)} ${fmtTime(state.current.startedAt)} · <b>${n(cur.length)}</b></span>`);
      wrap.appendChild(head);
      if (cur.length) wrap.appendChild(thumbs(cur));
      else wrap.appendChild($el("div", { className: "db-empty" }, `Every photo you stamp today is kept here on this phone. When the day's work is done, tap <b>End day</b> to save them all or send them to WhatsApp together.`));
      const msg = $el("div", { className: "db-msg", role: "status" });
      if (cur.length) {
        const btns = $el("div", { className: "db-btns" });
        const end = $el("button", { type: "button", className: "db-end" }, "End day");
        armButton(end, "end", "End day", `Tap again to end the day (${n(cur.length)})`, () => {
          state.ended.unshift({ id: state.current.id, startedAt: state.current.startedAt, endedAt: new Date().toISOString() });
          state.current = { id: "B" + Date.now(), startedAt: new Date().toISOString() };
          saveState(state); render();
        });
        const wa = $el("button", { type: "button" }, shareLabel(state.current.id, cur, "Send all to WhatsApp"));
        wa.addEventListener("click", () => share(state.current.id, cur, true, msg, wa, "Send all to WhatsApp"));
        const gal = $el("button", { type: "button" }, shareLabel(state.current.id + "g", cur, "Save all to gallery"));
        gal.addEventListener("click", () => share(state.current.id + "g", cur, false, msg, gal, "Save all to gallery"));
        btns.append(end, wa, gal);
        wrap.appendChild(btns);
      }
      wrap.appendChild(msg);

      state.ended.forEach((b) => {
        const list = byBatch(b.id);
        const sec = $el("div", { className: "db-old" }, `<h3>Ended ${fmtDay(b.endedAt)} · ${n(list.length)}</h3><span class="db-sub">${fmtDay(b.startedAt)} ${fmtTime(b.startedAt)} – ${fmtTime(b.endedAt)}. Save or send these, then clear them from the phone. The register online keeps every entry either way.</span>`);
        sec.appendChild(thumbs(list));
        const m = $el("div", { className: "db-msg", role: "status" });
        const btns = $el("div", { className: "db-btns" });
        const wa = $el("button", { type: "button", className: "db-end" }, shareLabel(b.id, list, "Send all to WhatsApp"));
        wa.addEventListener("click", () => share(b.id, list, true, m, wa, "Send all to WhatsApp"));
        const gal = $el("button", { type: "button" }, shareLabel(b.id + "g", list, "Save all to gallery"));
        gal.addEventListener("click", () => share(b.id + "g", list, false, m, gal, "Save all to gallery"));
        const clr = $el("button", { type: "button", className: "db-warn" }, "Clear from phone");
        armButton(clr, "clr" + b.id, "Clear from phone", "Tap again to clear — saved them?", async () => {
          for (const it of list) await store.del(it.id);
          render();
        });
        btns.append(wa, gal, clr);
        sec.append(btns, m);
        wrap.appendChild(sec);
      });

      mount.replaceChildren(wrap);
    }

    render();
    return {
      async add(rec, blob) { await store.put({ id: rec.id, batchId: state.current.id, rec, blob, ts: Date.now() }); render(); },
      refresh: render,
    };
  }

  window.DayBatch = { init };
})();
