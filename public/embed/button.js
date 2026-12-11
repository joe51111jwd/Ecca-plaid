/*!
 * Passport Drop-In Instant Scholarship Checkout Button (<passport-button>)
 *
 * One line of HTML to turn federal K-12 §25F scholarships into an instant checkout option:
 *
 *   <script src="https://YOUR-PASSPORT-HOST/embed/button.js" async></script>
 *   <passport-button
 *     publishable-key="pk_test_..."
 *     booking-ref="ORDER-2027-001"
 *     description="NovaMath AI Tutor — Annual K-12 Plan"
 *     amount-cents="39900"
 *     category="academic_tutoring"
 *   ></passport-button>
 *
 * Dispatches bubbling CustomEvents on the <passport-button> element (and window):
 *   - passport:checkout:created   { handoff_id, status }
 *   - passport:checkout:status    { handoff_id, status, award_amount_cents, instant_approved }
 *   - passport:checkout:approved  { handoff_id, status, award_amount_cents, award_id, sgo_name, evidence_sha256, instant_approved }
 *   - passport:checkout:closed    { handoff_id, status }
 *   - passport:checkout:error     { code, message }
 *
 * Zero dependencies. No PII stored in the browser. Always verify final award status server-side via webhooks
 * (`handoff.awarded`) or GET /api/v1/handoffs/{id}.
 */
(function () {
  "use strict";

  var CREATE_PATH = "/embed/handoff/create";
  var SOURCE = "passport-checkout";

  function detectHostOrigin() {
    var cs = document.currentScript;
    if (cs && cs.src) {
      var m = /^(https?:\/\/[^\/?#]+)/i.exec(cs.src);
      if (m) return m[1];
    }
    var scripts = document.getElementsByTagName("script");
    for (var i = scripts.length - 1; i >= 0; i--) {
      var src = scripts[i].src || "";
      if (src.indexOf("/embed/button.js") !== -1) {
        var m2 = /^(https?:\/\/[^\/?#]+)/i.exec(src);
        if (m2) return m2[1];
      }
    }
    return window.location.origin;
  }

  var HOST_ORIGIN = detectHostOrigin();

  function formatUsd(cents) {
    if (!cents || isNaN(cents)) return "";
    return "$" + (Number(cents) / 100).toFixed(2);
  }

  function dispatch(target, name, detail) {
    var ev = new CustomEvent("passport:checkout:" + name, { detail: detail, bubbles: true, composed: true });
    target.dispatchEvent(ev);
    window.dispatchEvent(new CustomEvent("passport:checkout:" + name, { detail: detail }));
  }

  function openCheckoutModal(opts, hostEl) {
    var origin = opts.hostOrigin || HOST_ORIGIN;
    var overlay = document.createElement("div");
    overlay.setAttribute("data-passport-modal", "true");
    overlay.style.cssText =
      "position:fixed;inset:0;z-index:2147483647;background:rgba(15,23,32,0.55);backdrop-filter:blur(3px);" +
      "display:flex;align-items:center;justify-content:center;padding:16px;";

    var card = document.createElement("div");
    card.style.cssText =
      "width:100%;max-width:560px;max-height:92vh;background:#ffffff;border-radius:14px;overflow:hidden;" +
      "box-shadow:0 24px 60px rgba(0,0,0,0.28);display:flex;flex-direction:column;";

    var iframe = document.createElement("iframe");
    iframe.title = "Passport Scholarship Checkout";
    iframe.style.cssText = "width:100%;height:600px;max-height:92vh;border:0;display:block;background:#ffffff;";
    var url = new URL(opts.checkoutEmbedUrl);
    url.searchParams.set("parent_origin", window.location.origin);
    iframe.src = url.toString();

    card.appendChild(iframe);
    overlay.appendChild(card);
    document.body.appendChild(overlay);

    var lastStatus = opts.initialStatus || "started";
    var closed = false;

    function closeModal() {
      if (closed) return;
      closed = true;
      window.removeEventListener("message", onMessage);
      window.removeEventListener("keydown", onKeyDown);
      if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
      dispatch(hostEl, "closed", { handoff_id: opts.handoffId, status: lastStatus });
    }

    function onKeyDown(e) {
      if (e.key === "Escape") closeModal();
    }

    function onMessage(event) {
      if (event.origin !== origin) return;
      if (event.source !== iframe.contentWindow) return;
      var msg = event.data;
      if (!msg || typeof msg !== "object" || msg.source !== SOURCE) return;

      if (msg.type === "checkout.resize" && typeof msg.height === "number") {
        iframe.style.height = Math.min(Math.max(msg.height, 420), Math.floor(window.innerHeight * 0.9)) + "px";
      } else if (msg.type === "checkout.status") {
        lastStatus = msg.status || lastStatus;
        dispatch(hostEl, "status", msg);
      } else if (msg.type === "checkout.approved") {
        lastStatus = msg.status || "awarded";
        dispatch(hostEl, "approved", msg);
      } else if (msg.type === "checkout.closed") {
        if (msg.status) lastStatus = msg.status;
        closeModal();
      }
    }

    overlay.addEventListener("click", function (e) {
      if (e.target === overlay) closeModal();
    });
    window.addEventListener("message", onMessage);
    window.addEventListener("keydown", onKeyDown);

    return { close: closeModal };
  }

  function startFlow(opts, hostEl, setLoading, setError) {
    var origin = opts.hostOrigin || HOST_ORIGIN;
    setLoading(true);
    setError("");

    var payload = {
      publishable_key: opts.publishableKey,
      booking_ref: opts.bookingRef,
      booking_description: opts.description || null,
      booking_amount_cents: opts.amountCents ? Number(opts.amountCents) : null,
      expense_category: opts.category || "academic_tutoring",
      smart_route: true,
      channel: "embed",
      locale: opts.locale || "en",
    };

    return fetch(origin + CREATE_PATH, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=UTF-8" },
      body: JSON.stringify(payload),
    })
      .then(function (res) {
        return res.json().then(function (data) {
          return { ok: res.ok, data: data };
        });
      })
      .then(function (result) {
        setLoading(false);
        if (!result.ok) {
          var errMsg = (result.data && result.data.error && result.data.error.message) || "Could not start scholarship checkout.";
          setError(errMsg);
          dispatch(hostEl, "error", { code: (result.data && result.data.error && result.data.error.code) || "error", message: errMsg });
          return null;
        }
        var d = result.data;
        dispatch(hostEl, "created", { handoff_id: d.handoff_id, status: d.status, hold_expires_at: d.hold_expires_at });
        return openCheckoutModal(
          {
            hostOrigin: origin,
            handoffId: d.handoff_id,
            initialStatus: d.status,
            checkoutEmbedUrl: d.checkout_embed_url || d.embed_url,
          },
          hostEl,
        );
      })
      .catch(function () {
        setLoading(false);
        var msg = "Network error starting scholarship checkout.";
        setError(msg);
        dispatch(hostEl, "error", { code: "network_error", message: msg });
        return null;
      });
  }

  if (typeof window !== "undefined") {
    window.PassportCheckout = {
      open: function (opts) {
        return startFlow(opts || {}, document.body, function () {}, function () {});
      },
    };
  }

  if (typeof window !== "undefined" && window.customElements && !window.customElements.get("passport-button")) {
    class PassportButtonElement extends HTMLElement {
      connectedCallback() {
        if (this._rendered) return;
        this._rendered = true;
        var root = this.attachShadow({ mode: "open" });

        var label = this.getAttribute("label") || "Pay with Scholarship";
        var amountCents = this.getAttribute("amount-cents") || this.getAttribute("amount") || this.getAttribute("data-amount-cents");
        var subtext =
          this.getAttribute("subtext") ||
          (amountCents ? "Check in 60s · Cover up to " + formatUsd(amountCents) + " with federal K-12 funds · Free for families" : "Check in 60s · Federal K-12 scholarship funds · Free for families");

        root.innerHTML =
          "<style>" +
          ":host{display:block;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;}" +
          ".pb-wrap{display:flex;flex-direction:column;gap:6px;}" +
          ".pb-btn{width:100%;display:inline-flex;align-items:center;justify-content:center;gap:10px;" +
          "padding:13px 18px;border-radius:10px;border:1px solid #123e4c;background:#174F60;color:#ffffff;" +
          "font-size:15px;font-weight:600;line-height:1.2;cursor:pointer;transition:background .15s,transform .05s;}" +
          ".pb-btn:hover{background:#123f4d;}" +
          ".pb-btn:active{transform:scale(0.99);}" +
          ".pb-btn:disabled{opacity:.65;cursor:wait;}" +
          ".pb-badge{font-size:11px;font-weight:600;padding:2px 7px;border-radius:999px;background:rgba(255,255,255,0.16);color:#fff;}" +
          ".pb-sub{font-size:12px;color:#52606d;text-align:center;line-height:1.4;}" +
          ".pb-err{font-size:12px;color:#b42318;text-align:center;display:none;}" +
          "</style>" +
          '<div class="pb-wrap">' +
          '<button type="button" class="pb-btn" part="button">' +
          '<span class="pb-label"></span>' +
          '<span class="pb-badge">Instant</span>' +
          "</button>" +
          '<div class="pb-sub"></div>' +
          '<div class="pb-err" role="alert"></div>' +
          "</div>";

        var btn = root.querySelector(".pb-btn");
        var labelEl = root.querySelector(".pb-label");
        var subEl = root.querySelector(".pb-sub");
        var errEl = root.querySelector(".pb-err");
        labelEl.textContent = label;
        subEl.textContent = subtext;

        btn.addEventListener("click", () => {
          startFlow(
            {
              publishableKey: this.getAttribute("publishable-key") || this.getAttribute("data-publishable-key") || "",
              bookingRef: this.getAttribute("booking-ref") || this.getAttribute("data-booking-ref") || "ORDER-" + Date.now(),
              description: this.getAttribute("description") || this.getAttribute("data-description") || "",
              amountCents: this.getAttribute("amount-cents") || this.getAttribute("amount") || this.getAttribute("data-amount-cents") || "",
              category: this.getAttribute("category") || this.getAttribute("expense-category") || this.getAttribute("data-category") || "academic_tutoring",
              locale: this.getAttribute("locale") || "en",
            },
            this,
            function (loading) {
              btn.disabled = loading;
              labelEl.textContent = loading ? "Opening Passport…" : label;
            },
            function (err) {
              errEl.textContent = err;
              errEl.style.display = err ? "block" : "none";
            },
          );
        });
      }
    }

    window.customElements.define("passport-button", PassportButtonElement);
  }
})();
