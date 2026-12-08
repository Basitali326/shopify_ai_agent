/* Qiyafa AI Fitting Assistant — storefront widget.
 * Vanilla JS, no dependencies. English + Arabic (RTL). Built to WCAG 2.2 AA:
 * labelled controls, keyboard operable, focus management, live region for
 * replies, captions on video, 24px+ targets, reduced-motion support.
 * All model/user text is inserted with textContent (never innerHTML).
 */
(function () {
  "use strict";
  var root = document.getElementById("qiyafa-assistant-root");
  if (!root || root.hidden) return;

  var PROXY = root.dataset.proxyBase || "/apps/qiyafa";
  var productId = root.dataset.productId || null;
  var productTitle = root.dataset.productTitle || "";

  var T = {
    en: {
      open: "Fitting assistant",
      title: "Qiyafa Fitting Assistant",
      close: "Close assistant",
      input: "Ask about fit, fabric, sizing or modifications",
      send: "Send",
      lang: "العربية",
      langLabel: "Switch to Arabic",
      thinking: "Assistant is typing…",
      error: "Sorry, the assistant is unavailable right now. Please try again.",
      busy: "The assistant is busy. Please try again in a moment.",
      helpful: "Helpful",
      notHelpful: "Not helpful",
      choose: "I'd like this modification: ",
      previewAlt: "AI illustration of the garment with: ",
      previewNote: "AI illustration — the finished garment may differ slightly.",
      confirm: "Confirm pre-order",
      confirmTitle: "Pre-order with modifications",
      emailOpt: "Email (optional, for your invoice)",
      checkout: "Complete your pre-order",
      formTitle: "Request a personal fitting",
      name: "Full name",
      email: "Email",
      phone: "Phone (optional, with country code)",
      message: "How can we help?",
      consent: "I agree to be contacted about my fitting request.",
      submit: "Send request",
      sent: "Thank you! Our team will contact you soon.",
      required: "This field is required.",
      invalidEmail: "Enter a valid email address.",
      limit: "The assistant is not available right now.",
      starters: ["How does this fit?", "What fabric is it?", "Which modifications are available?"],
    },
    ar: {
      open: "مساعد القياس",
      title: "مساعد القياس من قيافة",
      close: "إغلاق المساعد",
      input: "اسأل عن المقاس أو القماش أو التعديلات",
      send: "إرسال",
      lang: "English",
      langLabel: "التبديل إلى الإنجليزية",
      thinking: "المساعد يكتب…",
      error: "عذراً، المساعد غير متاح حالياً. يرجى المحاولة مرة أخرى.",
      busy: "المساعد مشغول. يرجى المحاولة بعد قليل.",
      helpful: "مفيد",
      notHelpful: "غير مفيد",
      choose: "أرغب في هذا التعديل: ",
      previewAlt: "رسم توضيحي بالذكاء الاصطناعي للقطعة مع: ",
      previewNote: "صورة توضيحية بالذكاء الاصطناعي — قد تختلف القطعة النهائية قليلاً.",
      confirm: "تأكيد الطلب المسبق",
      confirmTitle: "طلب مسبق مع تعديلات",
      emailOpt: "البريد الإلكتروني (اختياري، للفاتورة)",
      checkout: "أكمل طلبك المسبق",
      formTitle: "اطلب جلسة قياس شخصية",
      name: "الاسم الكامل",
      email: "البريد الإلكتروني",
      phone: "الهاتف (اختياري، مع رمز الدولة)",
      message: "كيف يمكننا مساعدتك؟",
      consent: "أوافق على التواصل معي بخصوص طلب القياس.",
      submit: "إرسال الطلب",
      sent: "شكراً لك! سيتواصل فريقنا معك قريباً.",
      required: "هذا الحقل مطلوب.",
      invalidEmail: "أدخل بريداً إلكترونياً صحيحاً.",
      limit: "المساعد غير متاح حالياً.",
      starters: ["كيف يكون المقاس؟", "ما نوع القماش؟", "ما التعديلات المتاحة؟"],
    },
  };

  var lang = (root.dataset.locale || document.documentElement.lang || "en").slice(0, 2) === "ar" ? "ar" : "en";
  try { lang = localStorage.getItem("qiyafa-lang") || lang; } catch (e) { /* storage unavailable (private mode) */ }

  var state = { token: null, chatUrl: null, conversationId: null, busy: false, settings: null };
  var storeKey = "qiyafa-convo-" + (productId || "site") + "-" + lang;

  // ---------- helpers ----------
  function t(k) { return T[lang][k]; }
  function el(tag, attrs, children) {
    var n = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === "text") n.textContent = attrs[k];
      else if (k === "class") n.className = attrs[k];
      else if (k.slice(0, 2) === "on") n.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] !== null && attrs[k] !== undefined && attrs[k] !== false) n.setAttribute(k, attrs[k] === true ? "" : attrs[k]);
    });
    (children || []).forEach(function (c) { if (c) n.appendChild(typeof c === "string" ? document.createTextNode(c) : c); });
    return n;
  }
  function visitorId() {
    try {
      var v = localStorage.getItem("qiyafa-visitor");
      if (!v) { v = Math.random().toString(36).slice(2) + Date.now().toString(36); localStorage.setItem("qiyafa-visitor", v); }
      return v;
    } catch (e) { return undefined; }
  }
  function postProxy(path, body) {
    return fetch(PROXY + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
      credentials: "same-origin",
    }).then(function (r) { return r.json().then(function (j) { if (!r.ok) throw j; return j; }); });
  }

  // ---------- DOM ----------
  var launcher = el("button", { class: "qy-launcher", type: "button", "aria-expanded": "false", "aria-controls": "qy-panel" });
  var launcherLabel = el("span");
  launcher.appendChild(el("span", { class: "qy-launcher-icon", "aria-hidden": "true", text: "✦" }));
  launcher.appendChild(launcherLabel);

  var panel = el("div", { id: "qy-panel", class: "qy-panel", role: "dialog", "aria-modal": "false", "aria-labelledby": "qy-title", hidden: true });
  var title = el("h2", { id: "qy-title", class: "qy-title" });
  var langBtn = el("button", { type: "button", class: "qy-lang", onclick: switchLang });
  var closeBtn = el("button", { type: "button", class: "qy-close", onclick: closePanel }, [el("span", { "aria-hidden": "true", text: "×" })]);
  var header = el("div", { class: "qy-header" }, [title, el("div", { class: "qy-header-actions" }, [langBtn, closeBtn])]);
  var log = el("div", { class: "qy-log", role: "log", "aria-live": "polite", "aria-relevant": "additions", tabindex: "0" });
  var status = el("div", { class: "qy-status", role: "status", "aria-live": "polite" });
  var starters = el("div", { class: "qy-starters" });
  var inputId = "qy-input";
  var inputLabel = el("label", { for: inputId, class: "qy-visually-hidden" });
  var input = el("textarea", { id: inputId, class: "qy-input", rows: "1", maxlength: "2000", autocomplete: "off" });
  var sendBtn = el("button", { type: "submit", class: "qy-send" });
  var form = el("form", { class: "qy-form", onsubmit: function (e) { e.preventDefault(); sendMessage(input.value); } }, [inputLabel, input, sendBtn]);
  panel.appendChild(header); panel.appendChild(log); panel.appendChild(starters); panel.appendChild(status); panel.appendChild(form);

  var container = el("div", { class: "qy-root" }, [panel, launcher]);
  document.body.appendChild(container);

  input.addEventListener("keydown", function (e) {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendMessage(input.value); }
  });
  panel.addEventListener("keydown", function (e) { if (e.key === "Escape") closePanel(); });

  function applyLanguage() {
    container.setAttribute("dir", lang === "ar" ? "rtl" : "ltr");
    container.setAttribute("lang", lang);
    launcherLabel.textContent = t("open");
    title.textContent = t("title");
    langBtn.textContent = t("lang");
    langBtn.setAttribute("aria-label", t("langLabel"));
    langBtn.setAttribute("lang", lang === "ar" ? "en" : "ar");
    closeBtn.setAttribute("aria-label", t("close"));
    inputLabel.textContent = t("input");
    input.setAttribute("placeholder", t("input"));
    sendBtn.textContent = t("send");
  }

  function applyTheme(s) {
    if (!s) return;
    container.style.setProperty("--qy-primary", s.primaryColor);
    container.style.setProperty("--qy-accent", s.accentColor);
    container.style.setProperty("--qy-on-primary", s.textColor);
    container.classList.toggle("qy-left", s.position === "left");
  }

  // ---------- session ----------
  function startSession() {
    var saved = null;
    try { saved = sessionStorage.getItem(storeKey); } catch (e) { /* storage unavailable (private mode) */ }
    return postProxy("/session", { productId: productId, language: lang, visitorId: visitorId(), conversationId: saved })
      .then(function (s) {
        if (!s.enabled) { addNotice(t("limit")); form.hidden = true; return; }
        state.token = s.token; state.chatUrl = s.chatUrl; state.conversationId = s.conversationId; state.settings = s.settings;
        try { sessionStorage.setItem(storeKey, s.conversationId); } catch (e) { /* storage unavailable (private mode) */ }
        applyTheme(s.settings);
        log.textContent = "";
        if (s.history && s.history.length) {
          s.history.forEach(function (m) { addBubble(m.role, m.text, m.id, m.rating); });
        } else {
          addBubble("assistant", s.settings.greeting);
          renderStarters();
        }
      })
      .catch(function () { addNotice(t("error")); });
  }

  function renderStarters() {
    starters.textContent = "";
    t("starters").forEach(function (q) {
      starters.appendChild(el("button", { type: "button", class: "qy-chip", text: q, onclick: function () { sendMessage(q); } }));
    });
  }

  // ---------- rendering ----------
  function addBubble(role, text, messageId, rating) {
    var b = el("div", { class: "qy-msg qy-" + role });
    var body = el("p", { class: "qy-text", text: text || "" });
    b.appendChild(body);
    if (role === "assistant" && messageId) addRating(b, messageId, rating);
    log.appendChild(b);
    log.scrollTop = log.scrollHeight;
    return { node: b, body: body };
  }
  function addNotice(text) {
    log.appendChild(el("p", { class: "qy-notice", text: text }));
  }
  function addRating(bubble, messageId, current) {
    var group = el("div", { class: "qy-rating", role: "group", "aria-label": t("helpful") + " / " + t("notHelpful") });
    [[1, "👍", t("helpful")], [-1, "👎", t("notHelpful")]].forEach(function (r) {
      var btn = el("button", {
        type: "button", class: "qy-rate", "aria-label": r[2], "aria-pressed": current === r[0] ? "true" : "false",
        onclick: function () {
          Array.prototype.forEach.call(group.children, function (c) { c.setAttribute("aria-pressed", "false"); });
          btn.setAttribute("aria-pressed", "true");
          postProxy("/rate", { messageId: messageId, rating: r[0] }).catch(function () {});
        },
      }, [el("span", { "aria-hidden": "true", text: r[1] })]);
      group.appendChild(btn);
    });
    bubble.appendChild(group);
  }

  function renderUi(ev) {
    var card;
    if (ev.type === "modification_options") {
      card = el("div", { class: "qy-card" });
      var list = el("ul", { class: "qy-options" });
      ev.options.forEach(function (o) {
        var price = o.priceDelta > 0 ? " (+" + o.priceDelta.toFixed(2) + ")" : "";
        list.appendChild(el("li", {}, [
          el("button", { type: "button", class: "qy-option", onclick: function () { sendMessage(t("choose") + o.name); } }, [
            el("strong", { text: o.name + price }),
            el("span", { text: o.description }),
          ]),
        ]));
      });
      card.appendChild(list);
    } else if (ev.type === "preview") {
      card = el("figure", { class: "qy-card qy-preview" }, [
        el("img", { src: ev.imageUrl, alt: t("previewAlt") + ev.caption, loading: "lazy", width: "512", height: "512" }),
        el("figcaption", { text: ev.caption + " — " + t("previewNote") }),
      ]);
    } else if (ev.type === "tutorial") {
      var video = el("video", { controls: true, preload: "metadata", playsinline: true, poster: ev.posterUrl || null, "aria-label": ev.title });
      video.appendChild(el("source", { src: ev.videoUrl, type: "video/mp4" }));
      if (ev.captionsUrl) video.appendChild(el("track", { kind: "captions", src: ev.captionsUrl, srclang: lang, label: lang === "ar" ? "العربية" : "English", default: true }));
      card = el("figure", { class: "qy-card qy-video" }, [video, el("figcaption", { text: ev.title })]);
    } else if (ev.type === "preorder_confirm") {
      card = renderPreorder(ev);
    } else if (ev.type === "contact_form") {
      card = renderContactForm(ev.reason);
    }
    if (card) { log.appendChild(card); log.scrollTop = log.scrollHeight; }
  }

  function field(id, label, input) {
    return el("div", { class: "qy-field" }, [el("label", { for: id, text: label }), input, el("p", { id: id + "-err", class: "qy-error", "aria-live": "polite" })]);
  }

  function renderPreorder(ev) {
    var uid = "qy-po-" + ev.requestId;
    var email = el("input", { id: uid + "-email", type: "email", autocomplete: "email", class: "qy-field-input" });
    var list = el("ul", { class: "qy-summary" });
    ev.modifications.forEach(function (m) {
      list.appendChild(el("li", { text: m.name + (m.priceDelta > 0 ? " (+" + m.priceDelta.toFixed(2) + ")" : "") }));
    });
    var btn = el("button", { type: "submit", class: "qy-primary-btn", text: t("confirm") });
    var out = el("div", { role: "status" });
    var f = el("form", {
      class: "qy-card qy-preorder", "aria-labelledby": uid + "-h",
      onsubmit: function (e) {
        e.preventDefault();
        btn.disabled = true;
        postProxy("/preorder", { requestId: ev.requestId, email: email.value || undefined })
          .then(function (r) {
            out.textContent = "";
            out.appendChild(el("a", { href: r.invoiceUrl, class: "qy-primary-btn", target: "_blank", rel: "noopener", text: t("checkout") }));
            out.querySelector("a").focus();
          })
          .catch(function () { btn.disabled = false; out.textContent = t("error"); });
      },
    }, [
      el("h3", { id: uid + "-h", text: t("confirmTitle") + ": " + ev.productTitle }),
      list,
      field(uid + "-email", t("emailOpt"), email),
      btn, out,
    ]);
    return f;
  }

  function renderContactForm(reason) {
    var uid = "qy-cf-" + Date.now();
    var name = el("input", { id: uid + "-name", type: "text", autocomplete: "name", required: true, "aria-describedby": uid + "-name-err", class: "qy-field-input" });
    var email = el("input", { id: uid + "-email", type: "email", autocomplete: "email", required: true, "aria-describedby": uid + "-email-err", class: "qy-field-input" });
    var phone = el("input", { id: uid + "-phone", type: "tel", autocomplete: "tel", class: "qy-field-input" });
    var msg = el("textarea", { id: uid + "-msg", rows: "3", class: "qy-field-input" });
    msg.value = reason || "";
    var consent = el("input", { id: uid + "-consent", type: "checkbox", required: true, "aria-describedby": uid + "-consent-err" });
    var btn = el("button", { type: "submit", class: "qy-primary-btn", text: t("submit") });
    var out = el("p", { role: "status" });
    var form = el("form", { class: "qy-card qy-contact", novalidate: true, "aria-labelledby": uid + "-h" }, [
      el("h3", { id: uid + "-h", text: t("formTitle") }),
      field(uid + "-name", t("name"), name),
      field(uid + "-email", t("email"), email),
      field(uid + "-phone", t("phone"), phone),
      field(uid + "-msg", t("message"), msg),
      el("div", { class: "qy-check" }, [consent, el("label", { for: uid + "-consent", text: t("consent") })]),
      el("p", { id: uid + "-consent-err", class: "qy-error", "aria-live": "polite" }),
      btn, out,
    ]);
    function setErr(input, id, text) {
      document.getElementById(id + "-err").textContent = text || "";
      input.setAttribute("aria-invalid", text ? "true" : "false");
    }
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var firstBad = null;
      setErr(name, uid + "-name", name.value.trim() ? "" : t("required")); if (!name.value.trim()) firstBad = firstBad || name;
      var emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value.trim());
      setErr(email, uid + "-email", emailOk ? "" : (email.value ? t("invalidEmail") : t("required"))); if (!emailOk) firstBad = firstBad || email;
      setErr(consent, uid + "-consent", consent.checked ? "" : t("required")); if (!consent.checked) firstBad = firstBad || consent;
      if (firstBad) { firstBad.focus(); return; }
      btn.disabled = true;
      postProxy("/contact", {
        name: name.value.trim(), email: email.value.trim(), phone: phone.value.trim() || undefined,
        message: msg.value.trim(), conversationId: state.conversationId || undefined,
        productId: productId || undefined, consent: true,
      }).then(function () {
        Array.prototype.forEach.call(form.elements, function (x) { x.disabled = true; });
        out.textContent = t("sent");
      }).catch(function () { btn.disabled = false; out.textContent = t("error"); });
    });
    setTimeout(function () { name.focus(); }, 50);
    return form;
  }

  // ---------- chat ----------
  function sendMessage(text) {
    text = (text || "").trim();
    if (!text || state.busy || !state.token) return;
    state.busy = true; sendBtn.disabled = true; starters.textContent = "";
    input.value = "";
    addBubble("user", text);
    var reply = null;
    status.textContent = t("thinking");

    fetch(state.chatUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + state.token },
      body: JSON.stringify({ message: text }),
    }).then(function (res) {
      if (res.status === 401) { return startSession().then(function () { throw new Error("retry"); }); }
      if (!res.ok || !res.body) throw new Error("http " + res.status);
      var reader = res.body.getReader();
      var decoder = new TextDecoder();
      var buf = "";
      function pump() {
        return reader.read().then(function (r) {
          if (r.done) return;
          buf += decoder.decode(r.value, { stream: true });
          var parts = buf.split("\n\n"); buf = parts.pop();
          parts.forEach(function (chunk) {
            if (chunk.indexOf("data: ") !== 0) return;
            var ev; try { ev = JSON.parse(chunk.slice(6)); } catch (e) { return; }
            if (ev.type === "text") {
              if (!reply) reply = addBubble("assistant", "");
              reply.body.textContent += ev.text;
              log.scrollTop = log.scrollHeight;
            } else if (ev.type === "ui") {
              reply = null; // text after a card starts a new bubble
              renderUi(ev.event);
            } else if (ev.type === "done") {
              if (reply && ev.messageId) addRating(reply.node, ev.messageId, null);
            } else if (ev.type === "error") {
              addNotice(ev.message === "busy" ? t("busy") : t("error"));
            }
          });
          return pump();
        });
      }
      return pump();
    }).catch(function (e) {
      if (e && e.message === "retry") return;
      addNotice(t("error"));
    }).then(function () {
      state.busy = false; sendBtn.disabled = false; status.textContent = "";
      input.focus();
    });
  }

  // ---------- open/close ----------
  var started = false;
  function openPanel() {
    panel.hidden = false;
    launcher.setAttribute("aria-expanded", "true");
    if (!started) { started = true; startSession(); }
    input.focus();
  }
  function closePanel() {
    panel.hidden = true;
    launcher.setAttribute("aria-expanded", "false");
    launcher.focus();
  }
  function switchLang() {
    lang = lang === "ar" ? "en" : "ar";
    try { localStorage.setItem("qiyafa-lang", lang); } catch (e) { /* storage unavailable (private mode) */ }
    storeKey = "qiyafa-convo-" + (productId || "site") + "-" + lang;
    applyLanguage();
    startSession();
  }
  launcher.addEventListener("click", function () { panel.hidden ? openPanel() : closePanel(); });

  applyLanguage();
  if (productTitle) launcher.setAttribute("title", productTitle);
})();
