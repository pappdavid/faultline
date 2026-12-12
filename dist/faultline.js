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
      run.config.scenario === "webhook" ? run.config.adapter === "fixed" ? "Event application and event ID receipt committed together." : "Receiver applies the event without recording its ID." : run.config.adapter === "fixed" ? "Visit and idempotency receipt committed atomically in the model." : "Receiver creates a visit. It does not remember the operation key."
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
        run.config.scenario === "webhook" ? "The event was applied. The sender receives no acknowledgement and retries." : "The visit exists. The client times out and cannot tell whether it committed."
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
    operationId: $("#operation-id").value.trim() || fixtures[$("#scenario").value].operation,
    fault: $('[data-fault][aria-pressed="true"]').dataset.fault,
    stableKey: $("#stable-key").checked,
    retries: Number($("#retries").value)
  });
  var probeValue = $("#probe-value");
  function updateProbeButton() {
    const { scenario } = state.config;
    const original = fixtures[scenario][changedField(scenario)];
    const replacement = probeValue.value.trim();
    const invalid = !replacement || replacement === original;
    $("#probe").disabled = state.conflict || invalid;
    $("#probe-help").hidden = !invalid;
    $("#probe-help").textContent = invalid ? `Enter a value different from ${original}.` : "";
    probeValue.setAttribute("aria-invalid", String(invalid));
  }
  function reset() {
    state = createRun(config());
    $("#operation-id").value = state.config.operationId;
    probeValue.value = changedValue(state.config.scenario);
    baseline = null;
    render();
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
  function showSample(webhook) {
    const { scenario, fault, stableKey, operationId } = state.config;
    const fixture = fixtures[scenario];
    const key = webhook ? "Event ID" : "Operation key";
    $("#request").textContent = webhook ? "Webhook delivery" : "POST /visits";
    $("#fixture-key").textContent = operationId;
    $("#fixture-service").textContent = fixture.service;
    $("#fixture-slot").textContent = fixture.slot;
    $("#probe-value-label").textContent = webhook ? "New event type" : "New time window";
    $("#operation-id-label").textContent = $("#record-key").textContent = key;
    $("#key-label").textContent = webhook ? key : "Operation";
    $("#payload-label").textContent = webhook ? "Event type" : "Service";
    $("#time-label").textContent = webhook ? "Occurred at" : "Time window";
    $("#stable-label").textContent = "Keep the same " + (webhook ? "event ID" : "operation key");
    $("#key-warning").hidden = stableKey;
    $("#key-warning").textContent = webhook ? "Each retry gets a new event ID. The receiver applies each one." : "Each retry gets a new key. The receiver creates a visit for each key.";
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
  function changedPayload() {
    const { scenario } = state.config;
    const original = fixtures[scenario][changedField(scenario)];
    return original + " \u2192 " + probeValue.value.trim();
  }
  function showOutcome(webhook, fixed, checks) {
    const { attempts, visits, observedId, conflict } = state;
    const count = visits.length;
    const result = webhook ? "application" : "visit";
    const effects = count + " " + (webhook ? "event application" : "visit") + (count === 1 ? "" : "s");
    const message = conflict ? `409 \xB7 Original ${webhook ? "event application" : "visit"} preserved.` : !attempts ? "Ready to send." : !count ? "Nothing reached the receiver." : !observedId ? webhook ? "Event applied. Acknowledgement lost." : "Visit saved. Response lost." : count > 1 ? `${effects} for one ${webhook ? "event" : "booking"}.` : `${observedId} confirmed. One ${result} in ${attempts} ${attempts === 1 ? "attempt" : "attempts"}.`;
    const [tone, label] = conflict ? ["err", "409 Conflict"] : !attempts ? ["info", "Ready"] : !observedId ? ["warn", "Timeout"] : count > 1 ? ["err", "Duplicate"] : ["ok", "Confirmed"];
    status($("#run-status"), tone, label);
    $("#outcome").hidden = !attempts;
    $("#adapter-label").textContent = fixed ? "Idempotent receiver" : "Baseline receiver";
    $("#state-callout").textContent = conflict ? `Rejected the change. Kept ${observedId}.` : message;
    $("#quick-result").hidden = !attempts || conflict;
    status($("#quick-result"), tone, message);
    $("#compare-link").hidden = $("#probe-result").hidden = !conflict;
    if (conflict) {
      $("#probe-result").replaceChildren(
        node("b", "", message),
        node("span", "", "Receipt " + observedId + " unchanged."),
        node("span", "difference", changedPayload())
      );
    } else {
      $("#probe-result").replaceChildren();
    }
    $("#effect-label").textContent = webhook ? "Applied" : "Visits";
    for (const [id, run] of [["baseline", baseline || state], ["fixed", fixed && state]]) {
      $("#" + id + "-attempts").textContent = run ? run.attempts : "\u2014";
      $("#" + id + "-count").textContent = run ? run.visits.length : "\u2014";
      $("#" + id).className = run === state ? "dp-highlight" : "";
    }
    $("#completion-label").textContent = webhook ? "Acknowledgement received" : "Visit confirmed";
    $("#uniqueness-label").textContent = webhook ? "Event applied once" : "Exactly one visit";
    $("#conflict-label").textContent = webhook ? "Original application kept" : "Original visit kept";
    $("#conflict-label").hidden = $("#conflictRejected").hidden = !conflict;
    for (const [key, pass] of Object.entries(checks)) {
      if (attempts) status($("#" + key), pass ? "ok" : "err", pass ? "PASS" : "FAIL");
      else status($("#" + key), "pending", "Not run");
    }
    $("#announcement").textContent = !attempts ? "Experiment reset. " + $("#scenario-note").textContent : `${$("#adapter-label").textContent}. ${message} ${effects}. Confirmation ${checks.completion ? "passes" : "fails"}. Uniqueness ${checks.uniqueness ? "passes" : "fails"}.`;
  }
  function showActions(webhook, fixed, checks) {
    const { fault, retries, stableKey } = state.config;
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
    code.setAttribute("tabindex", "0");
    code.setAttribute("aria-label", label);
    line.append(node("span", "", label + ": "), code);
    return line;
  }
  function showEvidence(webhook) {
    const trace = $("#trace");
    const keyLabel = webhook ? "Event ID" : "Operation key";
    $("#empty").hidden = !!state.attempts;
    trace.hidden = !state.attempts;
    if (!state.attempts || trace.dataset.adapter !== state.config.adapter) {
      trace.replaceChildren();
    }
    trace.dataset.adapter = state.config.adapter;
    for (const event2 of state.trace.slice(trace.children.length)) {
      const { kind, title, sequence, attempt: attempt2, key, fingerprint } = event2;
      const line = node("li", kind);
      const body = node("div");
      body.append(node("strong", "", title));
      if (kind === "request") {
        body.append(node("p", "", keyLabel + ": " + key), fingerprintLine("Payload fingerprint", fingerprint));
      } else if (kind === "conflict") {
        body.append(
          node("p", "difference", changedPayload()),
          fingerprintLine("Stored fingerprint", event2.storedFingerprint),
          fingerprintLine("Incoming fingerprint", fingerprint)
        );
      } else {
        body.append(node("p", "", event2.detail));
      }
      const tag = node("span");
      status(tag, { drop: "warn", conflict: "err", request: "info" }[kind] || "ok", kind);
      line.append(node("span", "", "#" + String(sequence).padStart(3, "0") + " \xB7 Try " + attempt2), body, tag);
      trace.append(line);
    }
    trace.scrollTop = trace.scrollHeight;
    $("#records").hidden = !state.visits.length;
    $("#record-type").textContent = webhook ? "Application" : "Visit";
    $("#visits").replaceChildren(...state.visits.map(({ id, key }) => {
      const row = node("tr");
      row.append(node("th", "", id), node("td", "", key));
      return row;
    }));
    $("#receipts").replaceChildren(...Object.entries(state.receipts).map(([key, { id, fingerprint }]) => {
      const row = node("div", "dp-block dp-ok");
      row.append(
        node("b", "", "Receipt " + id),
        node("p", "", keyLabel + ": " + key),
        fingerprintLine("Fingerprint", fingerprint)
      );
      return row;
    }));
  }
  function render() {
    const fixed = state.config.adapter === "fixed";
    const webhook = state.config.scenario === "webhook";
    const checks = assertions(state);
    showSample(webhook);
    showOutcome(webhook, fixed, checks);
    showActions(webhook, fixed, checks);
    showEvidence(webhook);
  }
  $("#primary").addEventListener("click", () => {
    const moveFocus = document.activeElement === $("#primary") && state.phase === "retried";
    if (state.phase === "ready") state = sendFirst(state);
    else if (state.phase === "sent") state = retry(state);
    else if (state.config.adapter === "baseline") {
      baseline = structuredClone(state);
      state = replayFixed(state);
    }
    render();
    if (moveFocus && $("#primary").disabled) $("#retry-more").focus();
  });
  $("#retry-more").addEventListener("click", () => {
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
    const trace = $("#trace");
    const conflict = trace.querySelector(".conflict");
    trace.scrollTop = conflict.offsetTop + conflict.offsetHeight - trace.clientHeight;
  });
  $("#reset").addEventListener("click", reset);
  for (const button of document.querySelectorAll("[data-fault]"))
    button.addEventListener("click", () => {
      for (const b of document.querySelectorAll("[data-fault]")) {
        b.setAttribute("aria-pressed", String(b === button));
      }
      reset();
    });
  for (const el of [$("#stable-key"), $("#retries"), $("#operation-id")])
    el.addEventListener("change", reset);
  $("#scenario").addEventListener("change", () => {
    $("#operation-id").value = fixtures[$("#scenario").value].operation;
    reset();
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
})();
document.getElementById('build').textContent = '0a0cc6e';
