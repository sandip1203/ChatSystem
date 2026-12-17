/**
 * A2UI v0.8 renderer (vanilla JS, no build step).
 *
 * Messages : surfaceUpdate, dataModelUpdate, beginRendering, deleteSurface
 * Standard : Column, Row, Card, Text, Divider, Icon, TextField, CheckBox,
 *            DateTimeInput, MultipleChoice, Slider, Button
 * Custom   : FormWizard  (multi-step form shell: header, progress, review, submit)
 *
 *   const r = new A2UIRenderer({ mountSurface: (id) => el, onAction: (payload) => ws.send(...) });
 *   r.processMessage(msg);
 */
(function (global) {
  "use strict";

  const I = (name, size, cls) => global.Icons.el(name, size, cls);

  // ---------- data model helpers ----------
  const splitPath = (path) => String(path || "/").split("/").filter(Boolean);
  const getPath = (obj, path) => splitPath(path).reduce((a, k) => (a == null ? undefined : a[k]), obj);

  function setPath(obj, path, value) {
    const keys = splitPath(path);
    if (!keys.length) return;
    let cur = obj;
    keys.slice(0, -1).forEach((k) => {
      if (typeof cur[k] !== "object" || cur[k] === null) cur[k] = {};
      cur = cur[k];
    });
    cur[keys[keys.length - 1]] = value;
  }

  function contentsToObject(entries) {
    const out = {};
    (entries || []).forEach((e) => {
      if ("valueString" in e) out[e.key] = e.valueString;
      else if ("valueNumber" in e) out[e.key] = e.valueNumber;
      else if ("valueBoolean" in e) out[e.key] = e.valueBoolean;
      else if ("valueMap" in e) out[e.key] = contentsToObject(e.valueMap);
      else if ("valueList" in e) out[e.key] = e.valueList;
    });
    return out;
  }

  function h(tag, attrs, ...children) {
    const node = document.createElement(tag);
    Object.entries(attrs || {}).forEach(([k, v]) => {
      if (v == null || v === false) return;
      if (k === "class") node.className = v;
      else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v === true ? "" : v);
    });
    children.flat().forEach((c) => c != null && c !== false && node.append(c));
    return node;
  }

  const isEmpty = (v) => v == null || v === "" || v === false || (Array.isArray(v) && v.length === 0);

  let uid = 0;
  const nextId = () => `a2ui-${++uid}`;

  // Heuristic icons for inputs / options (purely visual)
  function fieldIcon(label, kind) {
    const l = String(label).toLowerCase();
    if (kind === "obscured") return "lock";
    if (/e-?mail/.test(l)) return "mail";
    if (/phone|mobile|contact number/.test(l)) return "phone";
    if (/address|city|location|street|country/.test(l)) return "pin";
    if (/name/.test(l)) return "user";
    if (kind === "number") return "hash";
    return null;
  }
  function optionIcon(value, label) {
    const v = `${value} ${label}`.toLowerCase();
    if (/\bfemale\b|\bwoman\b/.test(v)) return "venus";
    if (/\bmale\b|\bman\b/.test(v)) return "mars";
    if (/\bother\b|non-binary|prefer not/.test(v)) return "users";
    return null;
  }

  // ---------- renderer ----------
  class A2UIRenderer {
    constructor({ mountSurface, onAction }) {
      this.mountSurface = mountSurface;
      this.onAction = onAction;
      this.surfaces = new Map();
    }

    reset() {
      this.surfaces.clear();
    }

    surface(id) {
      if (!this.surfaces.has(id)) {
        this.surfaces.set(id, { id, components: new Map(), data: {}, root: null, el: null, locked: false, wizard: null });
      }
      return this.surfaces.get(id);
    }

    processMessage(msg) {
      if (msg.surfaceUpdate) {
        const s = this.surface(msg.surfaceUpdate.surfaceId);
        msg.surfaceUpdate.components.forEach((c) => s.components.set(c.id, c));
        if (s.root) this.render(s);
      } else if (msg.dataModelUpdate) {
        const { surfaceId, path, contents } = msg.dataModelUpdate;
        const s = this.surface(surfaceId);
        const value = contentsToObject(contents);
        if (!path || path === "/") Object.assign(s.data, value);
        else setPath(s.data, path, Object.assign(getPath(s.data, path) || {}, value));
        if (s.root) this.render(s);
      } else if (msg.beginRendering) {
        const { surfaceId, root, styles } = msg.beginRendering;
        const s = this.surface(surfaceId);
        s.root = root;
        s.styles = styles || {};
        this.render(s);
      } else if (msg.deleteSurface) {
        const s = this.surfaces.get(msg.deleteSurface.surfaceId);
        if (s && s.el) s.el.remove();
        this.surfaces.delete(msg.deleteSurface.surfaceId);
      }
    }

    // ----- hooks used by the chat app -----
    /** Mark a surface as submitted. `values` (field name -> value) restores data on replay. */
    lock(surfaceId, values) {
      const s = this.surfaces.get(surfaceId);
      if (!s) return;
      if (values) Object.entries(values).forEach(([k, v]) => setPath(s.data, `/form/${k}`, v));
      s.locked = true;
      if (s.root) this.render(s);
    }

    /** Show a server-side error; `fields` are names of invalid fields. */
    setError(surfaceId, message, fields = []) {
      const s = this.surfaces.get(surfaceId);
      if (!s || !s.el) return;
      s.busy = false;
      if (s.wizard && s.wizard.api) {
        s.wizard.api.serverError(message, fields.map((f) => `/form/${f}`));
        return;
      }
      s.el.querySelector(".a2ui-error")?.remove();
      if (message) s.el.append(h("div", { class: "a2ui-error", role: "alert" }, message));
    }

    // ----- rendering -----
    render(s) {
      if (!s.el) {
        s.el = h("div", { class: "a2ui-surface", "data-surface-id": s.id });
        this.mountSurface(s.id).append(s.el);
      }
      if (s.styles && s.styles.primaryColor) s.el.style.setProperty("--a2ui-primary", s.styles.primaryColor);
      s.el.classList.toggle("a2ui-locked", s.locked);
      s.el.replaceChildren(this.renderComponent(s, s.root));
      if (s.locked) s.el.querySelectorAll("input, textarea, select").forEach((n) => (n.disabled = true));
    }

    resolve(s, bound, fallback = "") {
      if (bound == null) return fallback;
      if (typeof bound !== "object") return bound;
      if ("literalString" in bound) return bound.literalString;
      if ("literalNumber" in bound) return bound.literalNumber;
      if ("literalBoolean" in bound) return bound.literalBoolean;
      if ("path" in bound) {
        const v = getPath(s.data, bound.path);
        return v === undefined ? fallback : v;
      }
      return fallback;
    }

    childIds(children) {
      if (!children) return [];
      return Array.isArray(children) ? children : children.explicitList || [];
    }

    renderComponent(s, id) {
      const def = s.components.get(id);
      if (!def) return h("div", { class: "a2ui-missing" }, `Missing component: ${id}`);
      const [type, props] = Object.entries(def.component)[0];
      const fn = this[`render${type}`];
      if (!fn) return h("div", { class: "a2ui-missing" }, `Unsupported component: ${type}`);
      return fn.call(this, s, props, id);
    }

    // ----- layout -----
    renderColumn(s, p) {
      return h("div", { class: "a2ui-column" }, this.childIds(p.children).map((c) => this.renderComponent(s, c)));
    }

    renderRow(s, p) {
      const row = h("div", { class: "a2ui-row" });
      this.childIds(p.children).forEach((c) => {
        const child = this.renderComponent(s, c);
        if (child.querySelector?.("textarea, .a2ui-chips.wide") || child.matches?.(".a2ui-span-full")) {
          child.classList.add("a2ui-span-full");
        }
        row.append(child);
      });
      return row;
    }

    renderCard(s, p) {
      return h("div", { class: "a2ui-card" }, this.renderComponent(s, p.child));
    }

    renderDivider() {
      return h("hr", { class: "a2ui-divider" });
    }

    renderIcon(s, p) {
      return h("span", { class: "a2ui-icon" }, I(String(this.resolve(s, p.name, "alert")), 18));
    }

    renderText(s, p) {
      const tags = { h1: "h2", h2: "h3", h3: "h3", h4: "h4", h5: "h5", caption: "label", body: "p" };
      const tag = tags[p.usageHint] || "span";
      return h(tag, { class: `a2ui-text a2ui-text-${p.usageHint || "plain"}` }, String(this.resolve(s, p.text)));
    }

    // ----- inputs -----
    renderTextField(s, p) {
      const inputId = nextId();
      const kind = p.textFieldType || "shortText";
      const label = String(this.resolve(s, p.label));
      const path = p.text && p.text.path;
      const placeholder = this.resolve(s, p.placeholder, "") || (kind === "longText" ? "Type here…" : `Enter ${label.toLowerCase()}`);
      const regex = p.validationRegexp ? new RegExp(p.validationRegexp) : null;
      const onInput = (e) => {
        if (path) setPath(s.data, path, e.target.value);
        e.target.closest(".a2ui-field")?.classList.remove("has-error");
      };
      const onBlur = (e) => {
        const bad = regex && e.target.value && !regex.test(e.target.value);
        e.target.closest(".a2ui-field")?.classList.toggle("has-error", !!bad);
      };

      let input;
      if (kind === "longText") {
        input = h("textarea", { id: inputId, class: "a2ui-input", rows: 3, placeholder, oninput: onInput, onblur: onBlur });
      } else {
        input = h("input", {
          id: inputId,
          class: "a2ui-input",
          type: { number: "number", obscured: "password", date: "date" }[kind] || "text",
          placeholder,
          oninput: onInput,
          onblur: onBlur,
        });
      }
      input.value = this.resolve(s, p.text, "");
      const iconName = kind === "longText" ? null : fieldIcon(label, kind);
      const control = h("div", { class: `a2ui-control${iconName ? " has-icon" : ""}` }, iconName && I(iconName, 16, "a2ui-lead"), input);
      return h(
        "div",
        { class: `a2ui-field${kind === "longText" ? " a2ui-span-full" : ""}`, "data-path": path },
        h("label", { class: "a2ui-text a2ui-text-caption", for: inputId }, label),
        control
      );
    }

    renderCheckBox(s, p) {
      const path = p.value && p.value.path;
      const input = h("input", {
        type: "checkbox",
        onchange: (e) => {
          if (path) setPath(s.data, path, e.target.checked);
          e.target.closest(".a2ui-field")?.classList.remove("has-error");
        },
      });
      input.checked = !!this.resolve(s, p.value, false);
      return h(
        "div",
        { class: "a2ui-field a2ui-span-full", "data-path": path },
        h("label", { class: "a2ui-checkbox" }, input, h("span", { class: "a2ui-box" }, I("check", 14)), h("span", {}, String(this.resolve(s, p.label))))
      );
    }

    renderDateTimeInput(s, p) {
      const type = p.enableDate && p.enableTime ? "datetime-local" : p.enableTime ? "time" : "date";
      const path = p.value && p.value.path;
      const input = h("input", {
        class: "a2ui-input",
        type,
        oninput: (e) => {
          if (path) setPath(s.data, path, e.target.value);
          e.target.closest(".a2ui-field")?.classList.remove("has-error");
        },
      });
      input.value = this.resolve(s, p.value, "");
      return h(
        "div",
        { class: "a2ui-field-inner", "data-path": path },
        h("div", { class: "a2ui-control has-icon" }, I(type === "time" ? "clock" : "calendar", 16, "a2ui-lead"), input)
      );
    }

    renderMultipleChoice(s, p) {
      const path = p.selections && p.selections.path;
      let selected = this.resolve(s, p.selections, []);
      if (!Array.isArray(selected)) selected = selected ? [selected] : [];
      if (path) setPath(s.data, path, selected);

      const max = p.maxAllowedSelections || p.options.length;
      const options = p.options.map((o) => ({ label: String(this.resolve(s, o.label)), value: o.value }));
      const clearError = (node) => node.closest(".a2ui-field")?.classList.remove("has-error");

      if (max === 1 && options.length > 6) {
        const select = h(
          "select",
          {
            class: "a2ui-input",
            onchange: (e) => {
              if (path) setPath(s.data, path, e.target.value ? [e.target.value] : []);
              clearError(e.target);
            },
          },
          h("option", { value: "" }, "Select…"),
          options.map((o) => h("option", { value: o.value }, o.label))
        );
        select.value = selected[0] || "";
        return h("div", { class: "a2ui-field-inner", "data-path": path }, h("div", { class: "a2ui-control a2ui-select" }, select, I("chevron-down", 16, "a2ui-trail")));
      }

      const wide = max > 1 || options.length > 3;
      const wrap = h("div", { class: `a2ui-chips${wide ? " wide" : ""}`, role: max === 1 ? "radiogroup" : "group", "data-path": path });
      const sync = () =>
        wrap.querySelectorAll(".a2ui-chip").forEach((chip) => {
          const on = selected.includes(chip.dataset.value);
          chip.classList.toggle("selected", on);
          chip.setAttribute("aria-pressed", on);
        });
      options.forEach((o) => {
        const ic = optionIcon(o.value, o.label);
        wrap.append(
          h(
            "button",
            {
              type: "button",
              class: "a2ui-chip",
              "data-value": o.value,
              onclick: (e) => {
                if (s.locked) return;
                if (max === 1) selected = selected[0] === o.value ? [] : [o.value];
                else if (selected.includes(o.value)) selected = selected.filter((v) => v !== o.value);
                else if (selected.length < max) selected = [...selected, o.value];
                if (path) setPath(s.data, path, selected);
                clearError(e.currentTarget);
                sync();
              },
            },
            ic && I(ic, 15),
            h("span", {}, o.label)
          )
        );
      });
      sync();
      return wrap;
    }

    renderSlider(s, p) {
      const path = p.value && p.value.path;
      const min = p.minValue ?? 0;
      const max = p.maxValue ?? 100;
      const value = Number(this.resolve(s, p.value, min));
      const out = h("span", { class: "a2ui-slider-value" }, String(value));
      const paint = (input) => input.style.setProperty("--pct", `${((input.value - min) / (max - min || 1)) * 100}%`);
      const input = h("input", {
        type: "range",
        class: "a2ui-slider",
        min,
        max,
        step: Number.isInteger(min) && Number.isInteger(max) ? 1 : "any",
        oninput: (e) => {
          const v = Number(e.target.value);
          if (path) setPath(s.data, path, v);
          out.textContent = String(v);
          paint(e.target);
        },
      });
      input.value = value;
      paint(input);
      return h("div", { class: "a2ui-slider-row", "data-path": path }, input, out);
    }

    renderButton(s, p, id) {
      return h(
        "button",
        {
          type: "button",
          class: `a2ui-button${p.primary ? " primary" : ""}`,
          onclick: (e) => {
            if (s.locked || !p.action) return;
            e.currentTarget.classList.add("loading");
            this.fireAction(s, p.action, id);
          },
        },
        this.renderComponent(s, p.child)
      );
    }

    fireAction(s, action, sourceComponentId) {
      const context = {};
      (action.context || []).forEach(({ key, value }) => (context[key] = this.resolve(s, value, null)));
      this.onAction({
        userAction: { name: action.name, surfaceId: s.id, sourceComponentId, timestamp: new Date().toISOString(), context },
      });
    }

    // ----- custom: FormWizard -----
    renderFormWizard(s, p, id) {
      const steps = p.steps || [];
      const hasReview = !!p.review;
      const total = steps.length + (hasReview ? 1 : 0);
      const multi = total > 1;
      const w = (s.wizard = s.wizard || { step: 0, visited: 0 });
      const allFields = steps.flatMap((st) => st.fields || []);

      const fmt = (f) => {
        const v = getPath(s.data, f.path);
        if (f.type === "checkbox") return v ? "Yes" : "No";
        if (isEmpty(v)) return "—";
        if (Array.isArray(v)) return v.map((x) => (f.options && f.options[x]) || x).join(", ");
        return String(v);
      };

      // Header
      const badge = s.locked
        ? h("span", { class: "wz-badge done" }, I("check", 14), "Submitted")
        : multi
        ? h("span", { class: "wz-badge" })
        : null;
      const header = h(
        "div",
        { class: "wz-header" },
        h("div", { class: "wz-icon" }, I(global.Icons.has(p.icon) ? p.icon : "clipboard", 22)),
        h(
          "div",
          { class: "wz-titles" },
          h("h3", { class: "wz-title" }, String(this.resolve(s, p.title))),
          p.description && h("p", { class: "wz-desc" }, String(this.resolve(s, p.description)))
        ),
        badge
      );

      // Submitted: compact read-only summary
      if (s.locked) {
        return h("div", { class: "wz-card is-locked" }, header, this._review(steps, fmt, null));
      }

      // Progress
      const labels = [...steps.map((st) => String(this.resolve(s, st.title))), ...(hasReview ? ["Review & Submit"] : [])];
      const progress = multi
        ? h(
            "ol",
            { class: "wz-progress" },
            labels.map((label, i) =>
              h(
                "li",
                { class: "wz-step", "data-i": i },
                h("button", { type: "button", class: "wz-dot", onclick: () => i <= w.visited && go(i), "aria-label": label }, h("span", { class: "n" }, String(i + 1)), I("check", 14, "ok")),
                h("span", { class: "wz-label" }, label)
              )
            )
          )
        : null;

      // Panes
      const panes = steps.map((st) => h("div", { class: "wz-pane" }, this.renderComponent(s, st.child)));
      const reviewPane = hasReview ? h("div", { class: "wz-pane" }) : null;
      const body = h("div", { class: "wz-body" }, panes, reviewPane);

      // Footer
      const errorBox = h("div", { class: "wz-error", role: "alert", hidden: true });
      const back = h("button", { type: "button", class: "wz-btn ghost", onclick: () => go(w.step - 1) }, I("arrow-left", 16), "Back");
      const next = h("button", { type: "button", class: "wz-btn primary", onclick: () => onNext() });
      const footer = h(
        "div",
        { class: "wz-footer" },
        h("div", { class: "wz-secure" }, I("shield", 16), h("span", {}, "Your information is secure and confidential.")),
        h("div", { class: "wz-actions" }, back, next)
      );

      const card = h("div", { class: "wz-card" }, header, progress, body, errorBox, footer);

      const showError = (msg) => {
        errorBox.hidden = !msg;
        errorBox.replaceChildren(...(msg ? [I("alert", 16), h("span", {}, msg)] : []));
      };

      const markInvalid = (paths) => {
        card.querySelectorAll(".has-error").forEach((n) => n.classList.remove("has-error"));
        paths.forEach((path) => {
          const node = card.querySelector(`[data-path="${CSS.escape(path)}"]`);
          (node?.closest(".a2ui-field") || node?.closest(".a2ui-column") || node)?.classList.add("has-error");
        });
      };

      const invalidIn = (fields) =>
        fields.filter((f) => {
          const v = getPath(s.data, f.path);
          if (f.required && isEmpty(v)) return true;
          return f.pattern && !isEmpty(v) && !new RegExp(f.pattern).test(String(v));
        });

      const go = (i) => {
        w.step = Math.max(0, Math.min(total - 1, i));
        w.visited = Math.max(w.visited, w.step);
        panes.forEach((pane, k) => (pane.hidden = k !== w.step));
        if (reviewPane) {
          reviewPane.hidden = w.step !== steps.length;
          if (!reviewPane.hidden) reviewPane.replaceChildren(this._review(steps, fmt, go));
        }
        card.querySelectorAll(".wz-step").forEach((li) => {
          const k = Number(li.dataset.i);
          li.classList.toggle("active", k === w.step);
          li.classList.toggle("complete", k < w.step || (k <= w.visited && k !== w.step));
          li.classList.toggle("reachable", k <= w.visited);
        });
        if (badge && multi) badge.textContent = `Step ${w.step + 1} of ${total}`;
        const last = w.step === total - 1;
        back.hidden = w.step === 0;
        next.replaceChildren(h("span", {}, last ? String(this.resolve(s, p.submitLabel, "Submit")) : "Continue"), I(last ? "check" : "arrow-right", 16));
        showError(null);
      };

      const onNext = () => {
        if (s.busy) return;
        const isReview = hasReview && w.step === steps.length;
        if (!isReview) {
          const bad = invalidIn(steps[w.step].fields || []);
          if (bad.length) {
            markInvalid(bad.map((f) => f.path));
            showError(`Please complete: ${bad.map((f) => f.label).join(", ")}`);
            return;
          }
        }
        if (w.step < total - 1) return go(w.step + 1);

        // Final submit: validate everything, then jump to the first failing step
        const bad = invalidIn(allFields);
        if (bad.length) {
          const idx = steps.findIndex((st) => (st.fields || []).some((f) => f.path === bad[0].path));
          go(idx);
          markInvalid(bad.map((f) => f.path));
          showError(`Please complete: ${bad.map((f) => f.label).join(", ")}`);
          return;
        }
        s.busy = true;
        next.classList.add("loading");
        this.fireAction(s, p.action, id);
      };

      w.api = {
        serverError: (msg, paths) => {
          next.classList.remove("loading");
          const idx = steps.findIndex((st) => (st.fields || []).some((f) => paths.includes(f.path)));
          if (idx >= 0) go(idx);
          markInvalid(paths);
          showError(msg);
        },
      };

      go(Math.min(w.step, total - 1));
      return card;
    }

    _review(steps, fmt, go) {
      return h(
        "div",
        { class: "wz-review" },
        steps.map((st, i) =>
          h(
            "section",
            { class: "wz-review-section" },
            h(
              "div",
              { class: "wz-review-head" },
              h("span", {}, String(st.title?.literalString ?? st.title ?? `Step ${i + 1}`)),
              go && h("button", { type: "button", class: "wz-link", onclick: () => go(i) }, I("pencil", 13), "Edit")
            ),
            h(
              "dl",
              {},
              (st.fields || []).map((f) => h("div", { class: "wz-review-row" }, h("dt", {}, f.label), h("dd", {}, fmt(f))))
            )
          )
        )
      );
    }
  }

  global.A2UIRenderer = A2UIRenderer;
})(window);
