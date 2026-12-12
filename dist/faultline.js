(() => {
  // engine.mjs
  var BOOKING = Object.freeze({
    operation: "WORK-318",
    service: "Boiler inspection",
    slot: "09:30\u201310:00",
    location: "Demo workshop"
  });
  var WEBHOOK = Object.freeze({ operation: "EVT-482", service: "invoice.paid", slot: "2026-12-11T09:30:00Z", location: "Account AC-204" });
  var fixtureFor = (scenario) => scenario === "webhook" ? WEBHOOK : BOOKING;
  var payloadFor = ({ config: config2 }) => ({ ...fixtureFor(config2.scenario), operation: config2.operationId });
  var changedField = (scenario) => scenario === "webhook" ? "service" : "slot";
  var changedValue = (scenario) => scenario === "webhook" ? "invoice.voided" : "11:00\u201311:30";
  function createRun({
    scenario = "booking",
    operationId = fixtureFor(scenario).operation,
    adapter = "baseline",
    fault = "after",
    stableKey = true,
    retries = 1
  } = {}) {
    if (!["booking", "webhook"].includes(scenario) || typeof operationId !== "string" || !operationId.trim() || !["baseline", "fixed"].includes(adapter) || !["after", "before", "none"].includes(fault) || typeof stableKey !== "boolean" || !Number.isInteger(retries) || retries < 1 || retries > 5)
      throw new Error("Invalid run configuration");
    return {
      config: { scenario, operationId: operationId.trim(), adapter, fault, stableKey, retries },
      phase: "ready",
      attempts: 0,
      visits: [],
      receipts: {},
      trace: [],
      observedId: null,
      conflict: false
    };
  }
  function event(run, kind, title, detail, fields) {
    run.trace.push({
      sequence: run.trace.length + 1,
      attempt: run.attempts,
      kind,
      title,
      detail,
      ...fields
    });
  }
  function fingerprintOf(payload) {
    return JSON.stringify([
      payload.operation,
      payload.service,
      payload.slot,
      payload.location
    ]);
  }
  function receive(run, key, payload, fingerprint) {
    const receipt2 = Object.hasOwn(run.receipts, key) ? run.receipts[key] : void 0;
    if (run.config.adapter === "fixed" && receipt2) {
      if (receipt2.fingerprint !== fingerprint) {
        event(
          run,
          "conflict",
          "409 \xB7 Key reused with a different payload",
          `Stored fingerprint: ${receipt2.fingerprint}. Incoming fingerprint: ${fingerprint}. Receiver rejects the mutation.`,
          { status: 409, key, fingerprint, storedFingerprint: receipt2.fingerprint }
        );
        return { status: 409 };
      }
      event(
        run,
        "replay",
        `Replay stored result \xB7 ${receipt2.id}`,
        run.config.scenario === "webhook" ? "Same event ID and payload. Return the original acknowledgement without applying the event again." : "Same key + same payload. Return the original visit without another effect.",
        { key, fingerprint, storedFingerprint: receipt2.fingerprint }
      );
      return { status: 200, id: receipt2.id };
    }
    const id = `${run.config.scenario === "webhook" ? "APP" : "VIS"}-${742 + run.visits.length}`;
    run.visits.push({ id, key, ...payload });
    if (run.config.adapter === "fixed") run.receipts = { ...run.receipts, [key]: { fingerprint, id } };
    event(
      run,
      "commit",
      `${run.config.scenario === "webhook" ? "Event applied" : "Committed"} \xB7 ${id}`,
      run.config.scenario === "webhook" ? run.config.adapter === "fixed" ? "Event application and event ID receipt committed together." : "Receiver applies the event without recording its ID." : run.config.adapter === "fixed" ? "Saved the visit and receipt together." : "Receiver creates a visit. It does not remember the operation key."
    );
    return { status: 201, id };
  }
  function attempt(run, payload = payloadFor(run), drop = false) {
    run.attempts += 1;
    const key = run.config.stableKey || run.attempts === 1 ? run.config.operationId : `${run.config.operationId}-retry-${run.attempts}`;
    const fingerprint = fingerprintOf(payload);
    const reachedReceiver = !(drop && run.config.fault === "before");
    event(
      run,
      "request",
      `${run.config.scenario === "webhook" ? "Webhook delivery" : "POST /visits"} \xB7 attempt ${run.attempts}`,
      `${run.config.scenario === "webhook" ? "Event ID (operation key)" : "Operation key"}: ${key}. Payload fingerprint: ${fingerprint}${!reachedReceiver ? " (request did not reach the receiver)" : run.config.adapter === "baseline" ? " (baseline does not compare fingerprints)" : ""}`,
      { key, fingerprint, reachedReceiver }
    );
    if (!reachedReceiver) {
      event(
        run,
        "drop",
        "Request lost \xB7 before commit",
        "The receiver sees nothing. The client has no confirmation."
      );
      return;
    }
    const result = receive(run, key, payload, fingerprint);
    if (result.status === 409) {
      run.conflict = true;
      return;
    }
    if (drop && run.config.fault === "after") {
      event(
        run,
        "drop",
        run.config.scenario === "webhook" ? "Acknowledgement lost \xB7 after application" : "Response lost \xB7 after commit",
        run.config.scenario === "webhook" ? "Acknowledgement lost. The sender timed out." : "The visit exists. The client times out and cannot tell whether it committed."
      );
      return;
    }
    run.observedId = result.id;
    event(
      run,
      "response",
      `${result.status} received \xB7 ${result.id}`,
      run.config.scenario === "webhook" ? "Sender receives the acknowledgement for this event." : "Client can now confirm this visit against receiver state."
    );
  }
  function sendFirst(state2) {
    if (state2.phase !== "ready") return state2;
    const run = structuredClone(state2);
    attempt(run, payloadFor(run), true);
    run.phase = "sent";
    return run;
  }
  function retry(state2) {
    if (state2.phase !== "sent" && state2.phase !== "retried") return state2;
    const run = structuredClone(state2);
    for (let i = 0; i < run.config.retries; i++) attempt(run);
    run.phase = "retried";
    return run;
  }
  function replayFixed(state2) {
    const run = sendFirst(createRun({ ...state2.config, adapter: "fixed" }));
    const retryCount = Math.max(state2.attempts - 1, state2.config.retries);
    for (let i = 0; i < retryCount; i++) attempt(run);
    run.phase = "retried";
    return run;
  }
  function probeConflict(state2, value = changedValue(state2.config.scenario)) {
    const payload = payloadFor(state2);
    const field = changedField(state2.config.scenario);
    const replacement = value.trim();
    if (state2.config.adapter !== "fixed" || !state2.visits.length || !state2.config.stableKey || !replacement || replacement === payload[field])
      return state2;
    const run = structuredClone(state2);
    attempt(run, { ...payload, [field]: replacement });
    return run;
  }
  function assertions(run) {
    const checks = {
      completion: !!run.observedId && run.visits.some((v) => v.id === run.observedId),
      uniqueness: run.visits.filter((v) => v.operation === run.config.operationId).length === 1
    };
    if (run.conflict) {
      const refusal = run.trace.find((e) => e.kind === "conflict");
      const stored = run.receipts[refusal.key];
      checks.conflictRejected = refusal.status === 409 && refusal.fingerprint !== refusal.storedFingerprint && stored?.fingerprint === refusal.storedFingerprint && checks.uniqueness && run.visits.some(
        (v) => v.key === refusal.key && v.id === stored.id && fingerprintOf(v) === stored.fingerprint
      ) && !run.trace.some((e) => e.attempt === refusal.attempt && e.kind === "commit");
    }
    return checks;
  }
  function receipt(run) {
    const { scenario, adapter } = run.config;
    const example = scenario === "webhook" ? "webhook event" : "booking";
    return {
      showcase: "Faultline",
      modelVersion: 1,
      disclosure: `Deterministic simulation of a fictional ${example}. In-memory receiver.${adapter === "fixed" ? " The effect and receipt commit together." : ""}`,
      ...run,
      assertions: assertions(run)
    };
  }

  // app.mjs
  var $ = (selector) => document.querySelector(selector);
  var state = createRun();
  var baseline = null;
  var fixtures = { booking: BOOKING, webhook: WEBHOOK };
  var config = () => ({
    scenario: $("#scenario").value,
    operationId: $("#operation-id").value.trim(),
    fault: $('[data-fault][aria-pressed="true"]').dataset.fault,
    stableKey: $("#stable-key").checked,
    retries: Number($("#retries").value)
  });
  var probeValue = $("#probe-value");
  var operation = $("#operation-id");
  var editingKey = false;
  function inputError(value, name) {
    if (value.length > 128 || Array.from(value).length > 64) return `Shorten the ${name} to 64 characters or fewer.`;
    if (!/[^\s\p{C}\p{Default_Ignorable_Code_Point}]/u.test(value)) return `Enter a visible ${name}.`;
    return "";
  }
  function updateProbeButton() {
    const { scenario } = state.config;
    const original = fixtures[scenario][changedField(scenario)];
    const error = inputError(probeValue.value, "replacement") || (probeValue.value.trim() === original ? `Enter a value different from ${original}.` : "");
    $("#probe").disabled = state.conflict || !!error;
    $("#probe-help").hidden = !error;
    $("#probe-help").textContent = error;
    probeValue.setAttribute("aria-invalid", String(!!error));
  }
  function reset() {
    if (inputError(operation.value, "key")) operation.value = state.config.operationId;
    state = createRun(config());
    operation.value = state.config.operationId;
    probeValue.value = changedValue(state.config.scenario);
    baseline = null;
    editingKey = false;
    lastTap = -Infinity;
    render();
  }
  function updateSettings(draft = config()) {
    const webhook = draft.scenario === "webhook";
    const name = webhook ? "event ID" : "operation key";
    const error = inputError(operation.value, name);
    const started = !!state.attempts;
    const dirty = Object.keys(draft).some((key) => draft[key] !== state.config[key]);
    const pending = started && (dirty || editingKey);
    operation.readOnly = started && !pending;
    operation.setAttribute("aria-invalid", String(!!error));
    $("#key-error").hidden = !error;
    $("#key-error").textContent = error;
    $("#change-key").hidden = !operation.readOnly;
    $("#change-key").textContent = webhook ? "Change ID for new run" : "Change key for new run";
    $("#restore").hidden = operation.readOnly || operation.value === fixtures[draft.scenario].operation;
    $("#operation-id-label").textContent = webhook ? "Event ID" : "Operation key";
    $("#stable-label").textContent = "Keep the same " + name;
    $("#key-warning").hidden = draft.stableKey;
    $("#key-warning").textContent = webhook ? "Each retry gets a new event ID. The receiver applies each one." : "Each retry gets a new key. The receiver creates a visit for each key.";
    $("#pending").hidden = !pending;
    $("#start-new").disabled = !!error || !dirty;
    $("#actions").hidden = pending;
    if (pending) {
      $("#guidance").hidden = $("#probe-setting").hidden = $("#quick-result").hidden = true;
    }
    $("#fixture-key").textContent = started ? state.config.operationId : error ? "\u2014" : draft.operationId;
    if (!started) {
      $("#primary").disabled = !!error;
      const label = error ? webhook ? "Check ID" : "Check key" : "Ready";
      status($("#run-status"), error ? "warn" : "info", label);
      const preview = label + ". " + $("#scenario-note").textContent;
      if ($("#announcement").textContent !== preview) $("#announcement").textContent = preview;
    }
  }
  function changeSettings() {
    const draft = config();
    if (!state.attempts) {
      if (!inputError(operation.value, "key")) state = createRun(draft);
      probeValue.value = changedValue(draft.scenario);
      const webhook = draft.scenario === "webhook";
      showSample(webhook, draft);
      showActions(webhook, false, assertions(state), draft);
    } else if (!editingKey) {
      showActions(state.config.scenario === "webhook", !!baseline, assertions(state));
      $("#quick-result").hidden = false;
    }
    updateSettings(draft);
  }
  function node(tag, className = "", text = "") {
    const el = document.createElement(tag);
    el.className = className;
    el.textContent = text;
    return el;
  }
  function status(el, tone, text) {
    el.className = "dp-status dp-" + tone;
    el.replaceChildren(node("span", "dp-dot"), node("span", "", text));
  }
  function showSample(webhook, settings = state.config) {
    const { scenario, fault } = settings;
    const fixture = fixtures[scenario];
    $("#effect-label").textContent = webhook ? "Applied" : "Visits";
    $("#completion-label").textContent = webhook ? "Acknowledgement received" : "Visit confirmed";
    $("#uniqueness-label").textContent = webhook ? "Event applied once" : "Exactly one visit";
    const key = webhook ? "Event ID" : "Operation key";
    $("#request").textContent = webhook ? "Webhook delivery" : "POST /visits";
    $("#fixture-service").textContent = fixture.service;
    $("#fixture-slot").textContent = fixture.slot;
    $("#probe-value-label").textContent = webhook ? "New event type" : "New time window";
    $("#record-key").textContent = key;
    $("#key-label").textContent = webhook ? key : "Operation";
    $("#payload-label").textContent = webhook ? "Event type" : "Service";
    $("#time-label").textContent = webhook ? "Occurred at" : "Time window";
    $("#path").hidden = !!state.attempts;
    $("#scenario-note").textContent = (webhook ? {
      after: "The receiver applies the event, then loses the acknowledgement.",
      before: "The delivery is lost before the receiver can apply the event.",
      none: "The delivery and acknowledgement both arrive."
    } : {
      after: "The service saves the visit, but the client never gets the response.",
      before: "The request drops before the service can save the visit.",
      none: "The service saves the visit and the client gets the response."
    })[fault];
    const link = (point) => node("span", fault === point ? "broken" : "", fault === point ? "\xD7" : "\u2192");
    $("#flow").replaceChildren(
      node("span", "", webhook ? "Delivery" : "Request"),
      link("before"),
      ...fault === "before" ? [node("span", "", "Receiver")] : [
        node("span", "", webhook ? "Apply event" : "Commit"),
        link("after"),
        node("span", "", webhook ? "Acknowledgement" : "Response")
      ]
    );
  }
  function changedPayload(event2) {
    const index = state.config.scenario === "webhook" ? 1 : 2;
    return [event2.storedFingerprint, event2.fingerprint].map((value) => JSON.parse(value)[index]);
  }
  function effectCount(run, webhook) {
    const count = run.visits.length;
    return count + " " + (webhook ? "application" : "visit") + (count === 1 ? "" : "s");
  }
  function showOutcome(webhook, fixed, checks) {
    const { attempts, visits, observedId, conflict } = state;
    const count = visits.length;
    const result = webhook ? "application" : "visit";
    const effects = count + " " + (webhook ? "event application" : "visit") + (count === 1 ? "" : "s");
    const refusal = conflict && state.trace.find((event2) => event2.kind === "conflict");
    const rejected = state.trace.at(-1)?.kind === "conflict";
    const comparison2 = fixed ? `Baseline ${effectCount(baseline, webhook)} \xB7 Idempotent ${effectCount(state, webhook)}` : "";
    const message = rejected ? `409 \xB7 Original ${webhook ? "event application" : "visit"} preserved.` : !attempts ? "Ready to send." : !count ? "Nothing reached the receiver." : !observedId ? webhook ? "Event applied. Acknowledgement lost." : "Visit saved. Response lost." : count > 1 ? `${effects} for one ${webhook ? "event" : "booking"}.` : `${observedId} confirmed. One ${result} in ${attempts} ${attempts === 1 ? "attempt" : "attempts"}.`;
    const [tone, label] = rejected ? ["err", "409 Conflict"] : !attempts ? ["info", "Ready"] : !observedId ? ["warn", "Timeout"] : count > 1 ? ["err", "Duplicate"] : ["ok", "Confirmed"];
    status($("#run-status"), tone, label);
    $("#outcome").hidden = !attempts;
    $("#adapter-label").textContent = fixed ? "Idempotent receiver" : "Baseline receiver";
    $("#state-callout").textContent = rejected ? `Rejected the change. Kept ${observedId}.` : message;
    $("#quick-result").hidden = !attempts;
    status($("#quick-result"), tone, fixed ? comparison2 + (conflict ? " \xB7 " + label : "") : message);
    $("#compare-link").hidden = $("#probe-result").hidden = !conflict;
    if (conflict) {
      $("#probe-result").replaceChildren(
        node("b", "", `Attempt ${refusal.attempt} \xB7 409 Conflict`),
        node("span", "", `Original ${webhook ? "event application" : "visit"} preserved \xB7 ${observedId}`),
        node("span", "difference", changedPayload(refusal).join(" \u2192 "))
      );
    } else {
      $("#probe-result").replaceChildren();
    }
    for (const [id, run] of [["baseline", baseline || state], ["fixed", fixed && state]]) {
      $("#" + id + "-attempts").textContent = run ? run.attempts : "\u2014";
      $("#" + id + "-count").textContent = run ? run.visits.length : "\u2014";
      $("#" + id + "-duplicate").hidden = !run || run.visits.length < 2;
      $("#" + id).className = run === state ? "dp-highlight" : "";
    }
    $("#conflict-label").textContent = webhook ? "Original application kept" : "Original visit kept";
    $("#conflict-label").hidden = $("#conflictRejected").hidden = !conflict;
    for (const [key, pass] of Object.entries(checks)) {
      if (attempts) status($("#" + key), pass ? "ok" : "err", pass ? "PASS" : "FAIL");
      else status($("#" + key), "pending", "Not run");
    }
    if (attempts) $("#announcement").textContent = `${$("#adapter-label").textContent}. ${message} ${comparison2 || effects}. Confirmation ${checks.completion ? "passes" : "fails"}. Uniqueness ${checks.uniqueness ? "passes" : "fails"}.`;
  }
  function showActions(webhook, fixed, checks, settings = state.config) {
    const { fault, retries, stableKey } = settings;
    const ready = state.phase === "ready";
    const retried = state.phase === "retried";
    const primary = $("#primary");
    primary.disabled = primary.hidden = fixed;
    if (ready) {
      primary.textContent = webhook ? "Send webhook delivery" : {
        none: "Send request",
        before: "Send & drop request",
        after: "Send & lose response"
      }[fault];
    } else if (!retried) {
      const action = fault === "none" ? webhook ? "Deliver again" : "Send again" : webhook ? "Retry delivery" : "Retry";
      primary.textContent = action + (retries > 1 ? " " + retries + " times" : "");
    } else {
      primary.textContent = "Replay with idempotency";
    }
    const batch = retries === 1 ? "Retry once" : `Retry ${retries} times`;
    $("#retry-more").textContent = state.conflict ? `Retry original ${webhook ? "delivery" : "request"} \xD7 ${retries}` : (fixed ? "Idempotent" : "Baseline") + " \xB7 " + batch;
    $("#retry-more").hidden = !retried;
    $("#retry-more").className = fixed && (!stableKey || state.conflict) ? "dp-btn dp-primary" : "dp-btn";
    $("#export").disabled = ready;
    $("#probe-setting").hidden = !fixed || !stableKey;
    $("#probe-field").hidden = state.conflict;
    $("#probe").hidden = !fixed || !stableKey || state.conflict;
    probeValue.disabled = state.conflict;
    updateProbeButton();
    $("#guidance").hidden = ready || fixed && checks.uniqueness;
    $("#guidance").textContent = $("#guidance").hidden ? "" : !retried ? fault === "none" ? webhook ? "Acknowledged. Deliver again to check for duplicates." : "Confirmed. Send again to check for duplicates." : "The sender timed out. Retry and check the receiver." : !fixed ? "Replay the same attempts with a fresh receiver that stores receipts." : webhook ? "A changed event ID prevents deduplication." : "A changed key prevents deduplication.";
  }
  function fingerprintLine(label, value) {
    const line = node("p", "fingerprint");
    const code = node("code", "", value);
    code.setAttribute("aria-label", label);
    code.addEventListener("keydown", (event2) => {
      if (event2.key !== "Home" && event2.key !== "End") return;
      event2.preventDefault();
      code.scrollLeft = event2.key === "Home" ? 0 : code.scrollWidth;
    });
    line.append(node("span", "", label + ": "), code);
    return line;
  }
  function comparison(event2) {
    const values = node("dl", "compared");
    const [stored, incoming] = changedPayload(event2);
    values.append(
      node("dt", "", "Stored"),
      node("dd", "", stored),
      node("dt", "", "Incoming"),
      node("dd", "", incoming)
    );
    const raw = node("details", "raw");
    raw.addEventListener("toggle", () => {
      if (raw.open) raw.scrollIntoView({ block: "nearest" });
    });
    raw.append(
      node("summary", "", "Raw fingerprints"),
      fingerprintLine("Stored fingerprint", event2.storedFingerprint),
      fingerprintLine("Incoming fingerprint", event2.fingerprint)
    );
    return [values, raw];
  }
  function updateRange() {
    const trace = $("#trace");
    const rows = trace.children;
    if (!rows.length) return;
    const top = trace.scrollTop;
    const bottom = top + trace.clientHeight;
    let start = 0;
    let end = rows.length - 1;
    while (start < end && rows[start].offsetTop + rows[start].offsetHeight <= top) start++;
    while (end > start && rows[end].offsetTop >= bottom) end--;
    $("#range").textContent = `Showing ${start + 1}\u2013${end + 1} of ${rows.length}`;
  }
  function jumpTo(row) {
    const target = row.querySelector("h3");
    target.focus({ preventScroll: true });
    $("#trace").scrollTop = row.offsetTop;
    row.scrollIntoView({ block: "nearest" });
  }
  var codeSizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver((entries) => {
    for (const { target } of entries) {
      const overflow = target.scrollWidth > target.clientWidth;
      if (overflow) target.tabIndex = 0;
      else target.removeAttribute("tabindex");
      target.parentElement.classList.toggle("scrollable", overflow);
    }
    updateRange();
  });
  function showEvidence(run) {
    const webhook = run.config.scenario === "webhook";
    const fixed = run.config.adapter === "fixed";
    const receiver = fixed ? "Idempotent" : "Baseline";
    $("#trace-title").textContent = run.attempts ? receiver + " trace" : "Event trace";
    $("#records-title").textContent = receiver + " records";
    $("#evidence-select").hidden = !baseline;
    $("#view-baseline").setAttribute("aria-pressed", String(!fixed));
    $("#view-fixed").setAttribute("aria-pressed", String(fixed));
    $("#trace-nav").hidden = !run.attempts;
    $("#jump-conflict").hidden = !run.conflict;
    const trace = $("#trace");
    const keyLabel = webhook ? "Event ID" : "Operation key";
    $("#empty").hidden = !!run.attempts;
    trace.hidden = !run.attempts;
    if (!run.attempts || trace.dataset.adapter !== run.config.adapter) {
      trace.replaceChildren();
    }
    trace.dataset.adapter = run.config.adapter;
    for (const event2 of run.trace.slice(trace.children.length)) {
      const { kind, title, sequence, attempt: attempt2, key, fingerprint } = event2;
      const line = node("li", kind);
      const body = node("div");
      const heading = node("h3", "", title);
      heading.setAttribute("tabindex", "-1");
      body.append(heading);
      if (kind === "request") {
        body.append(node("p", "", keyLabel + ": " + key), fingerprintLine("Payload fingerprint", fingerprint));
      } else if (kind === "conflict") {
        heading.id = "conflict-event";
        body.append(...comparison(event2));
      } else {
        body.append(node("p", "", event2.detail));
      }
      const tag = node("span");
      status(tag, { drop: "warn", conflict: "err", request: "info" }[kind] || "ok", kind);
      line.append(node("span", "", "#" + String(sequence).padStart(3, "0") + " \xB7 Try " + attempt2), body, tag);
      trace.append(line);
    }
    trace.scrollTop = trace.scrollHeight;
    $("#records").hidden = !run.visits.length;
    $("#record-type").textContent = webhook ? "Application" : "Visit";
    $("#visits").replaceChildren(...run.visits.map(({ id, key }) => {
      const row = node("tr");
      row.append(node("th", "", id), node("td", "", key));
      return row;
    }));
    $("#receipts").replaceChildren(...Object.entries(run.receipts).map(([key, { id, fingerprint }]) => {
      const row = node("div", "dp-block dp-ok");
      row.append(
        node("b", "", "Receipt " + id),
        node("p", "", keyLabel + ": " + key),
        fingerprintLine("Fingerprint", fingerprint)
      );
      return row;
    }));
    codeSizes?.disconnect();
    for (const code of document.querySelectorAll(".fingerprint code")) codeSizes?.observe(code);
    updateRange();
  }
  $("#trace").addEventListener("scroll", updateRange);
  $("#first").addEventListener("click", () => jumpTo($("#trace").firstElementChild));
  $("#latest").addEventListener("click", () => jumpTo($("#trace").lastElementChild));
  $("#jump-conflict").addEventListener("click", () => jumpTo($("#trace .conflict")));
  $("#view-baseline").addEventListener("click", () => {
    if ($("#trace").dataset.adapter !== "baseline") showEvidence(baseline);
  });
  $("#view-fixed").addEventListener("click", () => {
    if ($("#trace").dataset.adapter !== "fixed") showEvidence(state);
  });
  function render() {
    const fixed = state.config.adapter === "fixed";
    const webhook = state.config.scenario === "webhook";
    const checks = assertions(state);
    showSample(webhook);
    showOutcome(webhook, fixed, checks);
    showActions(webhook, fixed, checks);
    showEvidence(state);
    updateSettings(state.config);
  }
  var lastTap = -Infinity;
  function repeatedActivation(event2) {
    if (event2?.pointerType !== "touch") return event2?.detail > 1;
    const repeated = event2.timeStamp - lastTap < 350;
    lastTap = event2.timeStamp;
    return repeated;
  }
  $("#workbench").addEventListener("keydown", (event2) => {
    if (event2.repeat && event2.key === "Enter" && event2.target.matches("button, summary"))
      event2.preventDefault();
  });
  $("#primary").addEventListener("click", (event2) => {
    if (repeatedActivation(event2)) return;
    const moveFocus = document.activeElement === $("#primary") && state.phase === "retried";
    if (state.phase === "ready") {
      state = sendFirst(createRun(config()));
      operation.value = state.config.operationId;
    } else if (state.phase === "sent") state = retry(state);
    else if (state.config.adapter === "baseline") {
      baseline = structuredClone(state);
      state = replayFixed(state);
    }
    render();
    if (moveFocus) ($("#probe").hidden ? $("#retry-more") : probeValue).focus();
  });
  $("#retry-more").addEventListener("click", (event2) => {
    if (repeatedActivation(event2)) return;
    state = retry(state);
    render();
  });
  $("#probe").addEventListener("click", () => {
    const moveFocus = document.activeElement === $("#probe");
    state = probeConflict(state, probeValue.value);
    render();
    if (moveFocus && $("#probe").disabled) $("#retry-more").focus();
  });
  probeValue.addEventListener("input", updateProbeButton);
  $("#compare-link").addEventListener("click", () => {
    if ($("#trace").dataset.adapter !== "fixed") showEvidence(state);
    jumpTo($("#trace .conflict"));
  });
  function selectFault(fault) {
    for (const button of document.querySelectorAll("[data-fault]"))
      button.setAttribute("aria-pressed", String(button.dataset.fault === fault));
  }
  $("#reset").addEventListener("click", reset);
  $("#change-key").addEventListener("click", () => {
    editingKey = true;
    updateSettings();
    operation.focus();
  });
  $("#restore").addEventListener("click", () => {
    operation.value = fixtures[$("#scenario").value].operation;
    changeSettings();
    operation.focus();
  });
  $("#start-new").addEventListener("click", () => {
    reset();
    $("#primary").focus();
  });
  $("#cancel").addEventListener("click", () => {
    const { scenario, operationId, retries, stableKey, fault } = state.config;
    $("#scenario").value = scenario;
    operation.value = operationId;
    $("#retries").value = String(retries);
    $("#stable-key").checked = stableKey;
    selectFault(fault);
    editingKey = false;
    changeSettings();
    $("#change-key").focus();
  });
  for (const button of document.querySelectorAll("[data-fault]"))
    button.addEventListener("click", () => {
      if (config().fault === button.dataset.fault) return;
      selectFault(button.dataset.fault);
      changeSettings();
    });
  for (const el of [$("#stable-key"), $("#retries"), operation])
    el.addEventListener("change", changeSettings);
  operation.addEventListener("input", changeSettings);
  $("#scenario").addEventListener("change", () => {
    const { scenario, operationId } = state.config;
    operation.value = state.attempts && $("#scenario").value === scenario ? operationId : fixtures[$("#scenario").value].operation;
    changeSettings();
  });
  $("#export").addEventListener("click", () => {
    const blob = new Blob(
      [
        JSON.stringify(
          { current: receipt(state), baseline: baseline && receipt(baseline) },
          null,
          2
        )
      ],
      { type: "application/json" }
    );
    const url = URL.createObjectURL(blob);
    const a = node("a", "", "");
    a.href = url;
    a.download = "faultline-evidence.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1e3);
  });
  reset();
  $("#experiment").hidden = $("#events").hidden = $("#contract").hidden = false;
  $("#startup").hidden = true;
  $("#revision").hidden = false;
})();
document.getElementById('build').textContent = 'af4e203';
