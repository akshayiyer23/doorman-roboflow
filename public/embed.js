/*!
 * Doorman embed. Keep your form: add one attribute and one script tag.
 *
 *   <form data-doorman="pricing-page"> ...your fields... </form>
 *   <script src="https://YOUR-DOORMAN/embed.js" async></script>
 *
 * On submit, Doorman scores the lead and replaces the form, in place, with one of
 * four actions: a booking calendar (embed), a message, a redirect, or a polite
 * reject. Or render your own UI from browser events (headless mode).
 *
 * FORM ATTRIBUTES (all optional except data-doorman)
 *   data-doorman="<form id>"          marks the form; the id picks its ICP config (forms.yaml)
 *   data-doorman-form-id="<form id>"  same, if data-doorman is left empty
 *   data-doorman-ui="none"            headless: no Doorman UI, only events
 *   data-doorman-endpoint="<url>"     Doorman deployment (default: where embed.js is served from)
 *   data-doorman-map-email="work_email"   map one of your field names to a Doorman field
 *     (also -map-name, -map-first-name, -map-last-name, -map-company, -map-role, -map-team-size, -map-need)
 *   data-doorman-loading-text="Checking..."
 *
 * FIELD ATTRIBUTES
 *   data-doorman-field="email"        on an input: "this field is the email" (beats every other rule)
 *   data-doorman-honeypot             on a hidden input real people never fill: marks bots
 * Without any mapping, common names are recognized (email, work_email, first_name + last_name, ...).
 *
 * EVENTS (dispatched on the form; they bubble to document)
 *   doorman:pending  { formId }                     submitted, waiting for a decision
 *   doorman:decided  { formId, leadId, path, action }  path = great | okay | bad
 *   doorman:error    { formId, message, fields }
 *
 * TALLY: wrap a Tally embed in <div data-doorman-tally="<form id>">. Questions are matched by
 * title (or data-doorman-map-email="Your work email" on the div).
 *
 * The older script-tag form (<script data-doorman-form="#selector" data-doorman-fields='{...}'>) still works.
 */
(function () {
  "use strict";
  if (window.Doorman && window.Doorman.version) return; // loaded twice

  var VERSION = "2";
  var FIELDS = ["name", "email", "company", "role", "team_size", "need"];

  // Common names forms use for each field, checked in order (case-insensitive).
  var ALIASES = {
    email: ["email", "work_email", "workemail", "business_email", "email_address", "emailaddress", "e-mail", "mail"],
    name: ["name", "full_name", "fullname", "your_name", "contact_name"],
    first_name: ["first_name", "firstname", "fname", "given_name", "first"],
    last_name: ["last_name", "lastname", "lname", "family_name", "surname", "last"],
    company: ["company", "company_name", "companyname", "organization", "organisation", "org", "account", "business"],
    role: ["role", "title", "job_title", "jobtitle", "position", "job_role"],
    team_size: ["team_size", "teamsize", "company_size", "companysize", "employees", "headcount", "size"],
    need: ["need", "message", "comments", "comment", "notes", "details", "how_can_we_help", "help", "description"],
  };

  // Scoped styles: every class starts with "doorman-" so the host site's CSS
  // isn't affected. Host pages can restyle the result screens with CSS
  // variables (all optional); fonts and text color inherit from the page.
  //   --doorman-accent, --doorman-accent-hover, --doorman-accent-text   the button
  //   --doorman-radius                                                  corner rounding
  //   --doorman-title-font, --doorman-title-size, --doorman-title-transform, --doorman-title-spacing
  //   --doorman-link-font, --doorman-error, --doorman-cal-border, --doorman-cal-bg
  var CSS =
    ".doorman-panel{font:inherit;color:inherit;padding:4px 0}" +
    ".doorman-title{font-family:var(--doorman-title-font,inherit);font-size:var(--doorman-title-size,1.25em);font-weight:600;" +
    "text-transform:var(--doorman-title-transform,none);letter-spacing:var(--doorman-title-spacing,normal);margin:0 0 .4em;line-height:1.15}" +
    ".doorman-text{margin:0 0 1.25em;opacity:.8;line-height:1.5}" +
    ".doorman-button{display:inline-block;padding:.75em 1.3em;border-radius:var(--doorman-radius,6px);background:var(--doorman-accent,#4f46e5);" +
    "color:var(--doorman-accent-text,#fff)!important;text-decoration:none;font-weight:600;font-family:var(--doorman-link-font,inherit)}" +
    ".doorman-button:hover{background:var(--doorman-accent-hover,#4338ca)}" +
    ".doorman-link{display:inline-block;margin-top:.9em;font-size:.875em;color:inherit;opacity:.75;text-decoration:underline;" +
    "background:none;border:0;padding:0;cursor:pointer;font-family:var(--doorman-link-font,inherit)}" +
    ".doorman-cal{width:100%;height:680px;border:var(--doorman-cal-border,0);border-radius:var(--doorman-radius,8px);background:var(--doorman-cal-bg,#fff)}" +
    ".doorman-error{margin-top:.75em;font-size:.875em;color:var(--doorman-error,#b91c1c)}" +
    "form.doorman-loading{opacity:.7}" +
    ".doorman-sales{margin-top:1.5em;padding:1em;border:1px dashed currentColor;border-radius:var(--doorman-radius,6px);font-size:.875em}" +
    ".doorman-sales h4{margin:0 0 .75em;font-size:1em;font-weight:600}" +
    ".doorman-sales dl{margin:0;display:grid;grid-template-columns:max-content 1fr;gap:.35em 1em}" +
    ".doorman-sales dt{opacity:.65}.doorman-sales dd{margin:0}" +
    ".doorman-sales .doorman-text{margin:1em 0 0}" +
    ".doorman-sales pre{margin:.4em 0 0;padding:.75em;white-space:pre-wrap;font:inherit;font-size:.95em;border-radius:4px;background:rgba(127,127,127,.1)}";

  function injectStyles() {
    if (document.getElementById("doorman-styles")) return;
    var style = document.createElement("style");
    style.id = "doorman-styles";
    style.textContent = CSS;
    document.head.appendChild(style);
  }

  var script = document.currentScript || document.querySelector('script[src*="embed.js"][data-doorman-form], script[src*="embed.js"]');
  var scriptEndpoint = script && script.src ? new URL(script.src, location.href).origin : location.origin;

  function attr(el, name) {
    var v = el && el.getAttribute(name);
    return v === null || v === undefined ? undefined : v;
  }

  function settingsFor(el, legacy) {
    var mapping = {};
    // Legacy JSON map on the script tag (or the form): {"email":"work_email"}
    [legacy && attr(script, "data-doorman-fields"), attr(el, "data-doorman-fields")].forEach(function (json) {
      if (!json) return;
      try {
        var parsed = JSON.parse(json);
        Object.keys(parsed).forEach(function (k) { mapping[k] = parsed[k]; });
      } catch {
        console.warn("[doorman] data-doorman-fields is not valid JSON; ignoring it");
      }
    });
    FIELDS.concat(["first_name", "last_name"]).forEach(function (f) {
      var v = attr(el, "data-doorman-map-" + f.replace(/_/g, "-"));
      if (v) mapping[f] = v;
    });
    return {
      formId: attr(el, "data-doorman") || attr(el, "data-doorman-form-id") || (legacy && attr(script, "data-doorman-form-id")) || undefined,
      endpoint: (attr(el, "data-doorman-endpoint") || (legacy && attr(script, "data-doorman-endpoint")) || scriptEndpoint).replace(/\/$/, ""),
      headless: (attr(el, "data-doorman-ui") || "").toLowerCase() === "none",
      loadingText: attr(el, "data-doorman-loading-text") || "One moment...",
      mapping: mapping,
    };
  }

  // ---------- reading the visitor's answers ----------

  function controls(form) {
    return Array.prototype.filter.call(form.elements, function (c) {
      return c.name || c.hasAttribute("data-doorman-field") || c.hasAttribute("data-doorman-honeypot");
    });
  }

  function valueOf(c) {
    if ((c.type === "checkbox" || c.type === "radio") && !c.checked) return "";
    return typeof c.value === "string" ? c.value.trim() : "";
  }

  function norm(s) {
    return String(s || "").toLowerCase().replace(/[\s-]+/g, "_");
  }

  // Order of precedence: data-doorman-field on an input > the form's map
  // attributes > common field names.
  function findValue(list, field, mapping) {
    var i, c;
    for (i = 0; i < list.length; i++) if (list[i].getAttribute("data-doorman-field") === field) return valueOf(list[i]);
    if (mapping[field]) {
      for (i = 0; i < list.length; i++) if (list[i].name === mapping[field] || list[i].id === mapping[field]) return valueOf(list[i]);
    }
    var aliases = ALIASES[field] || [field];
    for (var a = 0; a < aliases.length; a++) {
      for (i = 0; i < list.length; i++) {
        c = list[i];
        if (c.hasAttribute("data-doorman-honeypot") || c.type === "hidden" || c.type === "submit" || c.type === "password") continue;
        if (norm(c.name) === aliases[a] || norm(c.id) === aliases[a]) {
          var v = valueOf(c);
          if (v) return v;
        }
      }
    }
    if (field === "email") {
      // Last resort: the only email input on the form.
      for (i = 0; i < list.length; i++) if (list[i].type === "email" && valueOf(list[i])) return valueOf(list[i]);
    }
    return "";
  }

  function collectLead(form, settings) {
    var list = controls(form);
    var lead = { source_url: location.href };
    if (settings.formId) lead.form_id = settings.formId;
    FIELDS.forEach(function (f) {
      var v = findValue(list, f, settings.mapping);
      if (v) lead[f] = v;
    });
    if (!lead.name) {
      var full = [findValue(list, "first_name", settings.mapping), findValue(list, "last_name", settings.mapping)].filter(Boolean).join(" ");
      if (full) lead.name = full;
    }
    // The bot trap must be marked explicitly: many real forms have a genuine "website" field.
    list.forEach(function (c) {
      if (c.hasAttribute("data-doorman-honeypot") && valueOf(c)) lead.website = valueOf(c);
    });
    return lead;
  }

  // ---------- talking to Doorman ----------

  function getJson(res) {
    return res.json().then(function (body) {
      if (!res.ok) throw body;
      return body;
    });
  }

  // Clay mode: the lead is "pending" while Clay enriches it. Ask every second;
  // the server decides within its timeout (falling back to "okay" on its own),
  // so the 25s cap only matters if the network itself fails.
  function waitForDecision(settings, result) {
    var deadline = Date.now() + 25000;
    var url = settings.endpoint + "/api/lead/" + encodeURIComponent(result.leadId) + "?token=" + encodeURIComponent(result.readToken);
    return new Promise(function (resolve) {
      function poll(delay) {
        setTimeout(function () {
          fetch(url, { cache: "no-store" })
            .then(getJson)
            .then(function (body) {
              if (body.status === "decided") return resolve(body);
              if (Date.now() > deadline) return resolve({});
              poll(body.retryAfterMs || 1000);
            })
            .catch(function () {
              if (Date.now() > deadline) return resolve({});
              poll(1500);
            });
        }, delay);
      }
      poll(result.retryAfterMs || 1000);
    });
  }

  function submitLead(lead, settings) {
    return fetch(settings.endpoint + "/api/submit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(lead),
    })
      .then(getJson)
      .then(function (result) {
        return result.status === "pending" ? waitForDecision(settings, result).then(function (d) { d.leadId = result.leadId; return d; }) : result;
      });
  }

  // ---------- events and UI ----------

  function emit(target, name, detail) {
    target.dispatchEvent(new CustomEvent(name, { bubbles: true, detail: detail }));
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text; // textContent, never innerHTML: nothing from the server is parsed as HTML
    return node;
  }

  // The result panel sits right after the target; the target is hidden, not
  // removed, so the host page's own JavaScript/framework never loses track of it.
  function showPanel(target, children) {
    var panel = target.nextElementSibling;
    if (!panel || !panel.classList.contains("doorman-panel")) {
      panel = el("div", "doorman-panel");
      panel.setAttribute("aria-live", "polite");
      target.insertAdjacentElement("afterend", panel);
    }
    panel.replaceChildren.apply(panel, children);
    panel.hidden = false;
    target.hidden = true;
    return panel;
  }

  function backToForm(target) {
    var panel = target.nextElementSibling;
    if (panel && panel.classList.contains("doorman-panel")) panel.hidden = true;
    target.hidden = false;
    var email = target.querySelector && (target.querySelector("[data-doorman-field=email]") || target.querySelector("input[type=email]"));
    if (email) email.focus();
  }

  // Cal.com booking page in a plain iframe, prefilled with name and email.
  function calendar(calLink, lead) {
    var url = new URL("https://cal.com/" + calLink);
    if (lead.name) url.searchParams.set("name", lead.name);
    if (lead.email) url.searchParams.set("email", lead.email);
    url.searchParams.set("layout", "month_view");
    var frame = el("iframe", "doorman-cal");
    frame.src = url.toString();
    frame.title = "Book a time";
    var link = el("a", "doorman-link", "Open the booking page if the calendar doesn't load");
    link.href = url.toString();
    link.target = "_blank";
    link.rel = "noopener";
    return [frame, link];
  }

  // Demo only: what sales would see. The server sends salesView for the demo
  // page's sample leads, never for real submissions.
  function salesPanel(view) {
    var box = el("div", "doorman-sales");
    box.appendChild(el("h4", null, "What sales sees (demo only)"));
    var list = el("dl");
    var bonus = view.bonus && view.bonus.points ? "+" + view.bonus.points + ' ("' + view.bonus.keyword + '")' : "None";
    [
      ["Score", view.score === null ? "Not scored" : view.score + " / 100"],
      ["Path", view.path],
      ["Reason", view.reason],
      ["Use case", view.useCase || "None found"],
      ["Buying signal", view.buyingSignal || "None found"],
      ["Keyword bonus", bonus],
    ].forEach(function (row) {
      list.appendChild(el("dt", null, row[0]));
      list.appendChild(el("dd", null, String(row[1])));
    });
    box.appendChild(list);
    box.appendChild(el("p", "doorman-text", view.slack ? "Slack alert:" : "No Slack alert: only great fits ping sales."));
    if (view.slack) box.appendChild(el("pre", null, view.slack));
    return box;
  }

  function renderAction(target, action, lead, salesView) {
    // Bot-trap replies and anything unexpected get a plain thank-you.
    if (!action || !action.type) {
      return showPanel(target, [el("h3", "doorman-title", "Thanks, we got it."), el("p", "doorman-text", "We'll be in touch shortly.")]);
    }
    var children = [el("h3", "doorman-title", action.headline)];
    if (action.message) children.push(el("p", "doorman-text", action.message));

    if (action.type === "embed" && action.calLink) children = children.concat(calendar(action.calLink, lead));
    if (action.button) {
      var button = el("a", "doorman-button", action.button.label);
      button.href = action.button.url;
      button.target = "_top";
      children.push(button);
    }
    if (action.link) {
      var link = el("a", "doorman-link", action.link.label);
      link.href = action.link.url;
      link.target = "_top";
      if (action.button) children.push(el("br"));
      children.push(link);
    }
    if (action.retry) {
      var retry = el("button", "doorman-link", action.retry);
      retry.type = "button";
      retry.addEventListener("click", function () { backToForm(target); });
      if (action.button || action.link) children.push(el("br"));
      children.push(retry);
    }
    if (salesView) children.push(salesPanel(salesView));
    showPanel(target, children);
    if (action.type === "redirect" && action.url) {
      setTimeout(function () { window.top.location.assign(action.url); }, 600);
    }
  }

  function errorMessage(err) {
    var fields = err && err.fields ? Object.keys(err.fields).map(function (k) { return [].concat(err.fields[k]).join(" "); }).join(" ") : "";
    return fields || "Something went wrong. Please try again.";
  }

  function renderError(form, message) {
    form.hidden = false;
    var box = form.querySelector(".doorman-error") || el("p", "doorman-error");
    box.textContent = message;
    form.appendChild(box);
  }

  // The full cycle for one lead: events always; UI unless headless.
  function run(target, lead, settings, ui) {
    emit(target, "doorman:pending", { formId: settings.formId || null });
    ui.start();
    return submitLead(lead, settings)
      .then(function (result) {
        var action = result.action || null;
        emit(target, "doorman:decided", { formId: settings.formId || null, leadId: result.leadId || null, path: action ? action.path : null, action: action });
        if (!settings.headless) renderAction(target, action, lead, result.salesView);
      })
      .catch(function (err) {
        var message = errorMessage(err);
        emit(target, "doorman:error", { formId: settings.formId || null, message: message, fields: (err && err.fields) || null });
        if (!settings.headless) ui.error(message);
      })
      .then(function () { ui.done(); });
  }

  // ---------- attaching to forms ----------

  var attached = typeof WeakSet === "function" ? new WeakSet() : { has: function () { return false; }, add: function () {} };

  function attach(form, legacy) {
    if (!form || attached.has(form)) return;
    attached.add(form);
    injectStyles();
    var settings = settingsFor(form, legacy);
    form.addEventListener("submit", function (event) {
      event.preventDefault();
      var button = form.querySelector("[type=submit]");
      var label = button && (button.tagName === "INPUT" ? button.value : button.textContent);
      var setLabel = function (t) { if (button) { if (button.tagName === "INPUT") button.value = t; else button.textContent = t; } };
      var old = form.querySelector(".doorman-error");
      if (old) old.remove();
      run(form, collectLead(form, settings), settings, {
        start: function () {
          form.setAttribute("aria-busy", "true");
          if (settings.headless) return;
          form.classList.add("doorman-loading");
          if (button) { button.disabled = true; setLabel(settings.loadingText); }
        },
        error: function (message) { renderError(form, message); },
        done: function () {
          form.removeAttribute("aria-busy");
          form.classList.remove("doorman-loading");
          if (button) { button.disabled = false; setLabel(label); }
        },
      });
    });
  }

  // ---------- Tally ----------
  // Tally's embed tells the parent page "Tally.FormSubmitted" with the answers.
  // We map them by question title and run the same Doorman cycle.

  function tallyLead(payload, settings) {
    var byTitle = {};
    (payload.fields || []).forEach(function (f) {
      var v = f.answer && (f.answer.value !== undefined ? f.answer.value : f.answer.raw);
      if (Array.isArray(v)) v = v.join(", ");
      if (v !== undefined && v !== null && String(v).trim()) byTitle[norm(f.title)] = String(v).trim();
    });
    var lead = { source_url: location.href };
    if (settings.formId) lead.form_id = settings.formId;
    FIELDS.concat(["first_name", "last_name"]).forEach(function (f) {
      var keys = settings.mapping[f] ? [norm(settings.mapping[f])] : ALIASES[f] || [f];
      for (var i = 0; i < keys.length; i++) if (byTitle[keys[i]]) { lead[f] = byTitle[keys[i]]; break; }
    });
    if (!lead.email) {
      Object.keys(byTitle).some(function (k) { if (/e_?mail/.test(k)) { lead.email = byTitle[k]; return true; } return false; });
    }
    if (!lead.name && (lead.first_name || lead.last_name)) lead.name = [lead.first_name, lead.last_name].filter(Boolean).join(" ");
    delete lead.first_name;
    delete lead.last_name;
    return lead;
  }

  function listenForTally() {
    window.addEventListener("message", function (event) {
      if (!/^https:\/\/([a-z0-9-]+\.)?tally\.so$/.test(event.origin)) return;
      if (typeof event.data !== "string" || event.data.indexOf("Tally.FormSubmitted") === -1) return;
      var data;
      try { data = JSON.parse(event.data); } catch { return; }
      var wrappers = document.querySelectorAll("[data-doorman-tally]");
      for (var i = 0; i < wrappers.length; i++) {
        var frame = wrappers[i].querySelector("iframe");
        if (frame && frame.contentWindow === event.source) {
          var wrapper = wrappers[i];
          var settings = settingsFor(wrapper, false);
          settings.formId = attr(wrapper, "data-doorman-tally") || settings.formId;
          injectStyles();
          run(wrapper, tallyLead(data.payload || {}, settings), settings, { start: function () {}, error: function () {}, done: function () {} });
          return;
        }
      }
    });
  }

  // ---------- start ----------

  function scan(root) {
    var forms = (root.querySelectorAll ? root : document).querySelectorAll("form[data-doorman], form[data-doorman-form-id]");
    Array.prototype.forEach.call(forms, function (f) { attach(f, false); });
  }

  function init() {
    // Legacy: <script data-doorman-form="#selector">
    var legacySelector = attr(script, "data-doorman-form");
    if (legacySelector) {
      var legacyForm = document.querySelector(legacySelector);
      if (legacyForm) attach(legacyForm, true);
      else console.warn("[doorman] no form matches data-doorman-form=" + legacySelector);
    }
    scan(document);
    // Forms added later (single-page apps, modals).
    if (typeof MutationObserver === "function") {
      new MutationObserver(function (records) {
        records.forEach(function (r) {
          Array.prototype.forEach.call(r.addedNodes, function (n) {
            if (n.nodeType !== 1) return;
            if (n.matches && n.matches("form[data-doorman], form[data-doorman-form-id]")) attach(n, false);
            else if (n.querySelectorAll) scan(n);
          });
        });
      }).observe(document.documentElement, { childList: true, subtree: true });
    }
  }

  listenForTally();
  window.Doorman = {
    version: VERSION,
    attach: function (form) { attach(form, false); },
    // Exposed for headless sites and tests.
    collectLead: function (form) { return collectLead(form, settingsFor(form, false)); },
    tallyLead: function (payload, mapping) { return tallyLead(payload, { mapping: mapping || {}, formId: undefined }); },
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
