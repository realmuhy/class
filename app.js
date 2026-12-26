import { firebaseConfig, ADMIN_EMAIL, CLASS_NAME } from "./firebase-config.js";

const SDK = "https://www.gstatic.com/firebasejs/13.5.1";
const SECTIONS = ["slides", "notes", "exams"];
const LABELS = { slides: "Slides & PDFs", notes: "Notes", exams: "Exams" };
const NOTE_KINDS = { lecture: "Lecture note", formula: "Formula", summary: "Summary" };

// The boxes inside the ملازم tab, in order. "name" is what gets saved in Firestore.
const SUBJECTS = [
  { id: "calculus", name: "Calculus", ar: "التفاضل والتكامل" },
  { id: "arabic", name: "Arabic", ar: "اللغة العربية" },
  { id: "computer", name: "Computer Basics", ar: "أساسيات الحاسوب" },
  { id: "biology", name: "Biology", ar: "علم الأحياء" },
  { id: "logic", name: "Logic Design", ar: "التصميم المنطقي" },
  { id: "physics", name: "Physics", ar: "الفيزياء" },
  { id: "rights", name: "Democracy and Human Rights", ar: "الديمقراطية وحقوق الإنسان" },
];
const subjectInfo = (name) => SUBJECTS.find((s) => s.name === name);

// Admin form fields: [key, label, type, required, options]
const FIELDS = {
  slides: [
    ["subject", "Subject box (المادة)", "select", true, Object.fromEntries(SUBJECTS.map((s) => [s.name, `${s.name} - ${s.ar}`]))],
    ["title", "Title", "text", true],
    ["tag", "Week / lecture tag (e.g. Week 3)", "text", false],
    ["url", "Link to the PDF or slides", "text", true],
  ],
  notes: [
    ["subject", "Subject (المادة)", "text", true],
    ["title", "Title", "text", true],
    ["kind", "Type", "select", true, NOTE_KINDS],
    ["tag", "Week / lecture tag", "text", false],
    ["body", "Content", "textarea", true],
  ],
  exams: [
    ["subject", "Subject (المادة)", "text", true],
    ["title", "Exam name (e.g. Midterm)", "text", false],
    ["date", "Date and time", "datetime-local", true],
    ["room", "Room / hall (القاعة)", "text", true],
    ["topics", "Topics included", "textarea", false],
  ],
};

const data = { slides: [], notes: [], exams: [] };
const loaded = new Set();
let tab = "slides", query = "";
let folder = null;        // id of the open ملازم box, or null for the grid
let fb = null;            // Firebase functions and handles, once connected
let user = null;
let adminSection = "slides", editingId = null;
let lastBox = SUBJECTS[0].name; // so adding several files to one box is quick

const configured = !/PASTE_/.test(firebaseConfig.apiKey + firebaseConfig.projectId);
const $ = (s) => document.querySelector(s);
const view = $("#view"), adminView = $("#admin");

/* ---------- helpers ---------- */

// Builds elements with textContent only, so saved text is never run as HTML.
function el(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (k in node && k !== "list") node[k] = v;
    else node.setAttribute(k, v);
  }
  node.append(...kids.flat().filter((c) => c != null && c !== false && c !== ""));
  return node;
}

// Makes Arabic search forgiving: ignores harakat and treats أ إ آ ا (etc.) alike.
const normalize = (s) => String(s ?? "").toLowerCase()
  .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
  .replace(/[أإآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه")
  .replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d));

const toDate = (v) => (v?.toDate ? v.toDate() : new Date(v));

function matches(section, item) {
  if (!query) return true;
  const kind = section === "notes" ? NOTE_KINDS[item.kind] : "";
  const text = normalize([item.subject, subjectInfo(item.subject)?.ar, item.title, item.tag, item.body, item.room, item.topics, kind].join(" "));
  return normalize(query).split(/\s+/).every((word) => text.includes(word));
}

function hue(subject) {
  let h = 0;
  for (const c of normalize(subject).trim()) h = (h * 31 + c.codePointAt(0)) % 360;
  return h;
}

function bySubject(items) {
  const groups = new Map();
  const collator = new Intl.Collator(["ar", "en"], { numeric: true });
  [...items].sort((a, b) => collator.compare(a.subject, b.subject) || collator.compare(a.tag || "", b.tag || "") || collator.compare(a.title || "", b.title || ""))
    .forEach((i) => {
      const key = (i.subject || "Other").trim();
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(i);
    });
  return [...groups];
}

// Right-to-left for Arabic text, so a whole block lines up on the same side.
const direction = (s) => (/^[^A-Za-z\u0600-\u06FF]*[\u0600-\u06FF]/.test(s ?? "") ? "rtl" : "ltr");

const heading = (subject) => el("h2", { dir: "auto", style: `--hue:${hue(subject)}` }, subject);

function safeUrl(raw) {
  try {
    const u = new URL(raw, location.href);
    return ["http:", "https:"].includes(u.protocol) ? u : null;
  } catch { return null; }
}

// Direct-download link where the host supports one, otherwise null.
function downloadUrl(u) {
  if (u.hostname === "drive.google.com") {
    const id = u.pathname.match(/\/file\/d\/([^/]+)/)?.[1] || u.searchParams.get("id");
    return id ? `https://drive.google.com/uc?export=download&id=${encodeURIComponent(id)}` : null;
  }
  if (u.hostname.endsWith("dropbox.com")) {
    const d = new URL(u); d.searchParams.set("dl", "1"); return d.href;
  }
  return u.origin === location.origin ? u.href : null;
}

let toastTimer;
function toast(message) {
  $("#toast").textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("#toast").textContent = ""), 4000);
}

/* ---------- public views ---------- */

const RENDER = {
  slides: (items) => bySubject(items).flatMap(([subject, list]) => [
    heading(subjectInfo(subject) ? `${subject} - ${subjectInfo(subject).ar}` : subject),
    el("ul", { className: "list", style: `--hue:${hue(subject)}` }, list.map((s) => {
      const u = safeUrl(s.url);
      const dl = u && downloadUrl(u);
      return el("li", {},
        el("div", { className: "info", dir: direction(s.title) },
          el("h3", {}, s.title),
          s.tag && el("span", { className: "tag", dir: "auto" }, s.tag)),
        el("div", { className: "actions" },
          u && el("a", { className: "btn primary", href: u.href, target: "_blank", rel: "noopener" }, "Open"),
          dl && el("a", { className: "btn", href: dl, download: "", rel: "noopener" }, "Download")));
    })),
  ]),

  notes: (items) => bySubject(items).flatMap(([subject, list]) => [
    heading(subject),
    el("div", { className: "cards", style: `--hue:${hue(subject)}` }, list.map((n) =>
      el("article", { className: "card" },
        el("header", {},
          el("span", { className: "tag" }, NOTE_KINDS[n.kind] || "Note"),
          n.tag && el("span", { className: "tag", dir: "auto" }, n.tag)),
        el("h3", { dir: "auto" }, n.title),
        el("p", { className: n.kind === "formula" ? "body formula" : "body", dir: n.kind === "formula" ? "ltr" : "auto" }, n.body)))),
  ]),

  exams: (items) => {
    const now = Date.now();
    const DONE_AFTER = 3 * 3600e3; // an exam counts as finished 3 hours after it starts
    const sorted = [...items].sort((a, b) => toDate(a.date) - toDate(b.date));
    const upcoming = sorted.filter((e) => toDate(e.date).getTime() + DONE_AFTER > now);
    const past = sorted.filter((e) => !upcoming.includes(e)).reverse();

    const card = (e, extra) => {
      const when = toDate(e.date);
      const soon = when - now < 3 * 86400e3;
      const rtl = direction(e.subject) === "rtl";
      return el("article", { dir: rtl ? "rtl" : "ltr", className: `exam ${extra} ${soon && extra !== "past" ? "soon" : ""}` },
        el("h3", { dir: "auto" }, [e.subject, e.title].filter(Boolean).join(": ")),
        el("p", { className: "meta", dir: "ltr", style: rtl ? "text-align:right" : "" }, when.toLocaleString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true })),
        el("p", {}, rtl ? "القاعة: " : "Room: ", el("bdi", {}, e.room)),
        e.topics && el("p", { className: "body", dir: "auto" }, e.topics),
        extra !== "past" && el("div", { className: "count", role: "timer", "data-until": when.getTime() }));
    };

    return [
      ...upcoming.map((e, i) => card(e, i === 0 && !query ? "next" : "")),
      past.length && el("h2", {}, "Finished"),
      ...past.map((e) => card(e, "past")),
    ];
  },
};

// The ملازم tab: a grid of subject boxes, or the files inside one box.
function renderSlides() {
  const open = SUBJECTS.find((s) => s.id === folder);
  if (!open) {
    return [el("div", { className: "boxes" }, SUBJECTS.map((s) => {
      const n = data.slides.filter((i) => i.subject === s.name).length;
      return el("a", { className: "box", href: `#slides/${s.id}`, style: `--hue:${hue(s.name)}` },
        el("strong", { dir: "rtl" }, s.ar),
        el("span", {}, s.name),
        el("small", {}, !loaded.has("slides") ? "Loading…" : n === 1 ? "1 file" : `${n} files`));
    }))];
  }
  const items = data.slides.filter((i) => i.subject === open.name);
  return [
    el("p", {}, el("a", { className: "btn", href: "#slides" }, "All subjects (كل المواد)")),
    ...(items.length ? RENDER.slides(items) : [
      heading(`${open.name} - ${open.ar}`),
      el("p", { className: "empty" }, loaded.has("slides") ? "No files in this box yet." : "Loading…"),
    ]),
  ];
}

function tick() {
  let expired = false;
  document.querySelectorAll(".count[data-until]").forEach((box) => {
    const left = Math.floor((box.dataset.until - Date.now()) / 1000);
    if (left <= 0) {
      if (!box.classList.contains("started")) {
        box.classList.add("started");
        box.textContent = "Exam time has started";
      }
      if (left < -3 * 3600) expired = true;
      return;
    }
    const parts = [["days", Math.floor(left / 86400)], ["hours", Math.floor(left / 3600) % 24], ["min", Math.floor(left / 60) % 60], ["sec", left % 60]];
    if (!box.children.length) box.append(...parts.map(([name]) => el("div", {}, el("strong"), name)));
    parts.forEach(([, n], i) => (box.children[i].firstChild.textContent = String(n).padStart(2, "0")));
  });
  if (expired) render();
}

function render() {
  document.querySelectorAll("[data-tab]").forEach((b) => {
    const t = b.dataset.tab;
    b.setAttribute("aria-selected", t === tab);
    b.querySelector("b").textContent = query && data[t] ? data[t].filter((i) => matches(t, i)).length || "" : "";
  });
  view.hidden = tab === "admin";
  adminView.hidden = tab !== "admin";
  if (tab === "admin") return renderAdminList();

  if (tab === "slides" && !query) return view.replaceChildren(...renderSlides());
  const items = data[tab].filter((i) => matches(tab, i));
  if (!loaded.has(tab)) view.replaceChildren(el("p", { className: "empty" }, "Loading…"));
  else if (!items.length) {
    view.replaceChildren(el("p", { className: "empty" }, query
      ? `Nothing in ${LABELS[tab]} matches “${query}”. Numbers on the tabs show matches elsewhere.`
      : `No ${LABELS[tab].toLowerCase()} yet. Check back soon.`));
  } else view.replaceChildren(...RENDER[tab](items).filter(Boolean));
  tick();
}

/* ---------- admin ---------- */

const isAdmin = () => !!user && user.emailVerified && user.email.toLowerCase() === ADMIN_EMAIL.trim().toLowerCase();

const AUTH_ERRORS = {
  "auth/invalid-credential": "Wrong email or password.",
  "auth/too-many-requests": "Too many attempts. Wait a few minutes and try again.",
  "auth/network-request-failed": "No internet connection. Try again when you are online.",
  "auth/operation-not-allowed": "Enable Email/Password sign-in in the Firebase console.",
};
const explain = (err) => AUTH_ERRORS[err.code]
  || (err.code === "permission-denied" ? "Firestore refused the change. Check that the email in your published rules matches your admin email." : err.message);

// Rebuilds the whole admin screen. Only called on sign-in changes and section/edit switches,
// so live updates never wipe what you are typing.
function renderAdmin() {
  if (!fb) {
    adminView.replaceChildren(el("div", { className: "panel" },
      el("h2", {}, "Admin is not available yet"),
      el("p", {}, configured ? "Could not connect to Firebase. Check your internet connection and reload." : "Paste your Firebase keys into firebase-config.js. The README lists the steps.")));
    return;
  }
  if (!user) return adminView.replaceChildren(loginPanel());

  const signOutBtn = el("button", { className: "btn", type: "button", onclick: () => fb.signOut(fb.auth) }, "Sign out");
  const who = el("div", { className: "panel row" }, el("span", {}, `Signed in as ${user.email}`), signOutBtn);

  if (user.email.toLowerCase() !== ADMIN_EMAIL.trim().toLowerCase()) {
    return adminView.replaceChildren(who, el("p", { className: "empty" }, "This account is not the admin. You can still read everything in the other tabs."));
  }
  if (!user.emailVerified) {
    return adminView.replaceChildren(who, el("div", { className: "panel" },
      el("h2", {}, "Verify your email once"),
      el("p", {}, "Send the verification email, open the link in it (check spam), then come back and continue."),
      el("div", { className: "actions" },
        el("button", { className: "btn primary", type: "button", onclick: async () => {
          try { await fb.sendEmailVerification(user); toast("Verification email sent"); } catch (e) { toast(explain(e)); }
        } }, "Send verification email"),
        el("button", { className: "btn", type: "button", onclick: async () => {
          try {
            await user.reload();
            await user.getIdToken(true); // refresh the token the security rules read
            if (user.emailVerified) renderAdmin(); else toast("Not verified yet. Open the link in the email first.");
          } catch (e) { toast(explain(e)); }
        } }, "I have verified, continue"))));
  }

  const sectionPicker = el("div", { className: "seg" }, SECTIONS.map((s) =>
    el("button", { className: "btn", type: "button", "aria-pressed": s === adminSection, onclick: () => { adminSection = s; editingId = null; renderAdmin(); } }, LABELS[s])));

  adminView.replaceChildren(who, sectionPicker, itemForm(), el("div", { id: "adminList" }));
  renderAdminList();
}

function loginPanel() {
  const email = el("input", { type: "email", required: true, autocomplete: "username", dir: "ltr" });
  const password = el("input", { type: "password", required: true, autocomplete: "current-password", dir: "ltr" });
  const button = el("button", { className: "btn primary" }, "Sign in");
  return el("div", { className: "panel" },
    el("h2", {}, "Admin sign in"),
    el("p", { className: "meta" }, "Only the class admin needs this. Everyone else can read without signing in."),
    el("form", { onsubmit: async (ev) => {
      ev.preventDefault();
      button.disabled = true;
      try { await fb.signInWithEmailAndPassword(fb.auth, email.value.trim(), password.value); }
      catch (e) { toast(explain(e)); button.disabled = false; }
    } }, el("label", {}, "Email", email), el("label", {}, "Password", password), button,
      el("button", { className: "btn", type: "button", onclick: async () => {
        if (!email.value) return toast("Type your email first");
        try { await fb.sendPasswordResetEmail(fb.auth, email.value.trim()); toast("If that account exists, a reset email is on its way"); }
        catch (e) { toast(explain(e)); }
      } }, "Reset password")));
}

// Date -> value for <input type="datetime-local"> in the viewer's own time zone.
const toLocalInput = (d) => new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

function itemForm() {
  const section = adminSection, id = editingId;
  const item = data[section].find((i) => i.id === id) || {};
  const inputs = {};

  const rows = FIELDS[section].map(([key, label, type, required, options]) => {
    let input;
    if (type === "select") {
      input = el("select", {}, Object.entries(options).map(([value, text]) => el("option", { value }, text)));
    } else if (type === "textarea") input = el("textarea", { dir: "auto" });
    else input = el("input", { type, dir: key === "url" ? "ltr" : "auto" });
    input.required = required;
    if (key === "subject") input.setAttribute("list", "subjects");
    if (section === "slides" && key === "subject") input.value = lastBox;
    if (item[key] != null) input.value = key === "date" ? toLocalInput(toDate(item[key])) : item[key];
    inputs[key] = input;
    return el("label", {}, label, input);
  });

  const subjects = [...new Set(SECTIONS.flatMap((s) => data[s].map((i) => i.subject)))];
  const save = el("button", { className: "btn primary" }, id ? "Save changes" : "Add item");

  const submit = async (ev) => {
    ev.preventDefault();
    const record = {};
    for (const [key, input] of Object.entries(inputs)) record[key] = input.value.trim();
    const missing = FIELDS[section].find(([key, , , required]) => required && !record[key]);
    if (missing) return toast(`Fill in: ${missing[1]}`);
    if (record.url && !safeUrl(record.url)) return toast("Use a link that starts with https://");
    if (record.date) record.date = fb.Timestamp.fromDate(new Date(record.date));
    record.updatedAt = fb.serverTimestamp();

    save.disabled = true;
    // Firestore queues writes while offline, so warn instead of looking stuck.
    const slow = setTimeout(() => toast("Waiting for a connection. The change will upload when you are online."), 4000);
    try {
      if (id) await fb.updateDoc(fb.doc(fb.db, section, id), record);
      else await fb.addDoc(fb.collection(fb.db, section), record);
      toast(id ? "Changes saved" : "Item added");
      if (section === "slides") lastBox = record.subject;
      if (adminSection === section && editingId === id) {
        editingId = null;
        renderAdmin();
      }
    } catch (e) {
      toast(explain(e));
      save.disabled = false;
    } finally { clearTimeout(slow); }
  };

  return el("div", { className: "panel", id: "formPanel" },
    el("h2", {}, id ? "Edit item" : `Add to ${LABELS[section]}`),
    el("form", { onsubmit: submit }, rows,
      el("datalist", { id: "subjects" }, subjects.map((s) => el("option", { value: s }))),
      el("div", { className: "actions" }, save,
        id && el("button", { className: "btn", type: "button", onclick: () => { editingId = null; renderAdmin(); } }, "Cancel"))));
}

function renderAdminList() {
  const box = $("#adminList");
  if (!box || !isAdmin()) return;
  const section = adminSection;
  const items = data[section].filter((i) => matches(section, i));
  if (section === "exams") items.sort((a, b) => toDate(a.date) - toDate(b.date));
  else items.sort((a, b) => String(a.subject).localeCompare(String(b.subject)));

  if (!items.length) return box.replaceChildren(el("p", { className: "empty" }, query ? "No items match your search." : "Nothing here yet. Add the first item above."));

  box.replaceChildren(el("ul", { className: "list" }, items.map((item) => {
    const name = item.title || item.body || item.room || "";
    return el("li", {},
      el("div", { className: "info" },
        el("h3", { dir: "auto" }, item.subject),
        el("div", { className: "meta", dir: "auto" }, name.length > 80 ? name.slice(0, 80) + "…" : name)),
      el("div", { className: "actions" },
        el("button", { className: "btn", type: "button", onclick: () => {
          editingId = item.id; renderAdmin(); $("#formPanel").scrollIntoView({ block: "center" });
        } }, "Edit"),
        el("button", { className: "btn danger", type: "button", onclick: async () => {
          if (!confirm(`Delete this item from ${LABELS[section]}?\n\n${item.subject} ${name.slice(0, 80)}`)) return;
          try {
            await fb.deleteDoc(fb.doc(fb.db, section, item.id));
            toast("Item deleted");
            if (editingId === item.id) { editingId = null; renderAdmin(); }
          } catch (e) { toast(explain(e)); }
        } }, "Delete")));
  })));
}

/* ---------- start ---------- */

function banner(message) {
  $("#banner").textContent = message;
  $("#banner").hidden = false;
}

// Sample content, shown only until Firebase keys are added.
function loadDemo() {
  const inDays = (d, h) => { const x = new Date(Date.now() + d * 86400e3); x.setHours(h, 0, 0, 0); return x; };
  Object.assign(data, {
    slides: [
      { id: "1", subject: "Calculus", title: "Limits", tag: "Week 3", url: "https://example.com/limits.pdf" },
      { id: "2", subject: "Calculus", title: "Derivatives", tag: "Week 4", url: "https://example.com/derivatives.pdf" },
      { id: "3", subject: "Logic Design", title: "Logic gates", tag: "Week 2", url: "https://example.com/gates.pdf" },
    ],
    notes: [
      { id: "1", subject: "Calculus", title: "التكامل بالتجزئة", kind: "formula", tag: "المحاضرة 5", body: "∫ u dv = uv − ∫ v du" },
      { id: "2", subject: "Logic Design", title: "AND vs OR", kind: "summary", tag: "Week 4", body: "AND: true only if both inputs are true.\nOR: true if any input is true." },
    ],
    exams: [
      { id: "1", subject: "Logic Design", title: "Midterm", date: inDays(5, 9), room: "Hall B2", topics: "Number systems, logic gates, truth tables" },
      { id: "2", subject: "Calculus", title: "امتحان يومي", date: inDays(12, 11), room: "قاعة 4", topics: "التكامل بالتعويض والتجزئة" },
    ],
  });
  SECTIONS.forEach((s) => loaded.add(s));
}

async function connect() {
  const [appSdk, authSdk, store] = await Promise.all(
    ["app", "auth", "firestore"].map((name) => import(`${SDK}/firebase-${name}.js`)));
  const app = appSdk.initializeApp(firebaseConfig);
  // Keeps a copy on the device: faster repeat visits, fewer reads, works offline.
  const db = store.initializeFirestore(app, {
    localCache: store.persistentLocalCache({ tabManager: store.persistentMultipleTabManager() }),
  });
  const auth = authSdk.getAuth(app);
  fb = { ...authSdk, ...store, auth, db };

  SECTIONS.forEach((section) => fb.onSnapshot(fb.collection(db, section), { includeMetadataChanges: true }, (snap) => {
    // Ignore an empty first answer from the local cache: the server has not replied yet.
    if (snap.metadata.fromCache && snap.empty && !loaded.has(section)) return;
    data[section] = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    loaded.add(section);
    render();
  }, (err) => {
    console.error(err);
    loaded.add(section);
    banner("Could not load the class content. Check that the Firestore rules are published, then reload.");
    render();
  }));

  fb.onAuthStateChanged(auth, (u) => { user = u; editingId = null; renderAdmin(); });
}

function setTab(path) {
  const [name, box] = path.split("/");
  folder = name === "slides" ? box || null : null;
  tab = [...SECTIONS, "admin"].includes(name) ? name : "slides";
  render();
  window.scrollTo(0, 0);
}

document.title = CLASS_NAME;
$("#className").textContent = CLASS_NAME;
$("#search").addEventListener("input", (e) => { query = e.target.value.trim(); render(); });
document.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => { location.hash = b.dataset.tab; }));
addEventListener("hashchange", () => setTab(location.hash.slice(1)));
setInterval(tick, 1000);

setTab(location.hash.slice(1));
if (!configured) {
  loadDemo();
  banner("Preview with sample content. Add your Firebase keys in firebase-config.js to show your class's real content.");
  renderAdmin();
  render();
} else {
  connect().catch((e) => {
    console.error(e);
    SECTIONS.forEach((s) => loaded.add(s));
    banner("Could not connect to Firebase. Check your internet connection and reload.");
    renderAdmin();
    render();
  });
}
