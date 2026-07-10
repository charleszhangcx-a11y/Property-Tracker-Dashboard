/*
 * Market Overview — city-first six-layer summary for the V1 dashboard.
 *
 * Self-contained: reads the shared presentation model (data/market_overview.json,
 * produced by scripts/build_presentation_data.py) and renders the city-first
 * overview + Data Quality / System Status. It does NOT recompute anything and does
 * NOT touch the ABS map / filters / inspector (app.js). Degrades gracefully if the
 * model is missing (e.g. opened from disk without a local server/build).
 *
 * Guardrails honoured: no master score, suburb ranking/league table, forecast,
 * fair value, recommendation, or buy/sell output. Domain city-summary measures are
 * labelled authoritative; row-level measures are labelled diagnostic. Legacy
 * buyer-posture data may remain in the model for compatibility but is not rendered.
 */
(function () {
  "use strict";

  var CITIES = ["Sydney", "Melbourne"];

  function esc(v) {
    if (v === null || v === undefined || v === "") return "—";
    return String(v).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }
  function pct(v) { return v === null || v === undefined || v === "" ? "—" : esc(v) + "%"; }
  function signedPct(v) {
    if (v === null || v === undefined || v === "") return "—";
    var n = Number(v);
    return Number.isFinite(n) ? (n > 0 ? "+" : "") + n.toFixed(1) + "%" : esc(v) + "%";
  }
  function money(v) {
    if (v === null || v === undefined || v === "") return "—";
    var n = Number(v);
    return Number.isFinite(n) ? "$" + Math.round(n).toLocaleString("en-AU") : esc(v);
  }
  function el(id) { return document.getElementById(id); }

  function kv(label, value) {
    return '<div class="mo-kv"><span class="mo-k">' + esc(label) + '</span><span class="mo-v">' + value + "</span></div>";
  }

  function tapeCard(city, t) {
    if (!t) return '<p class="mo-na">Market Tape not available for ' + esc(city) + ".</p>";
    var h12 = (t.horizons && t.horizons["12w"]) || {};
    return (
      '<div class="mo-regime"><span class="mo-badge mo-' + esc((t.regime || "").toLowerCase()) + '">' +
      esc(t.regime) + " / " + esc(t.direction) + "</span></div>" +
      kv("Persistence", esc(t.persistence)) +
      kv("Market functioning", esc(t.market_functioning)) +
      kv("Horizon alignment", esc(t.horizon_alignment)) +
      kv("Clearance (12w)", pct(h12.clearance_rate) + " <span class='mo-dim'>vs seasonal " + esc(h12.clearance_vs_seasonal_norm) + "pp</span>") +
      kv("Confidence (12w)", esc(h12.confidence)) +
      '<p class="mo-interp">' + esc(t.interpretation) + "</p>"
    );
  }

  function supplyCard(city, s) {
    if (!s) return '<p class="mo-na">Supply &amp; Liquidity not available.</p>';
    var r = s.recurrence || { bands: {} };
    var b = r.bands || {};
    function band(k) { return b[k] ? pct(b[k].pct_of_eligible) : "—"; }
    return (
      kv("Scheduled (latest wk)", esc(s.scheduled)) +
      kv("Pass-in (12w)", pct(s.pass_in_rate_pct_12w)) +
      kv("Withdrawal (12w)", pct(s.withdrawal_rate_pct_12w)) +
      kv("Postponement (row-level)", pct(s.postponement_rate_pct_rowlevel)) +
      kv("Recurrence bands <span class='mo-dim'>(% of eligible)</span>",
        "cont " + band("continuation") + " · short " + band("short_relisting") +
        " · delayed " + band("delayed_relisting") + " · long-gap " + band("long_gap_recurrence")) +
      '<p class="mo-dim">' + esc(s.scope_note) + " Recurrence identity: " + esc(r.identity_method) +
      "; eligible " + esc(r.eligible_events) + ", insufficient " + esc(r.insufficient_identity_count) + ".</p>"
    );
  }

  function priceCard(city, p) {
    if (!p) return '<p class="mo-na">Price Condition not available.</p>';
    var h = p.horizons || {};
    var s = p.summary || {};
    var dwell = p.dwelling_segments || {};
    function row(k) {
      var x = h[k]; if (!x) return "";
      return kv("Price condition (" + k + ")",
        "median " + signedPct(x.median_price_change_pct) + " · adjusted " + signedPct(x.adjusted_price_change_pct) +
        " <span class='mo-dim'>" + esc(x.price_direction) + " · " +
        esc(x.tape_price_relationship) + " · " + esc(x.confidence) + "</span>");
    }
    function dwelling(seg) {
      var x = (dwell[seg] && dwell[seg]["12w"]) || {};
      return esc(seg) + " median " + signedPct(x.median_price_change_pct) +
        " <span class='mo-dim'>adjusted " + signedPct(x.adjusted_price_change_pct) + "</span>";
    }
    return row("4w") + row("8w") + row("12w") +
      kv("Persistence", esc(s.price_persistence)) +
      kv("12w median", money((h["12w"] || {}).current_median_price) +
        " <span class='mo-dim'>from " + esc((h["12w"] || {}).current_usable_price_count) + " usable prices</span>") +
      kv("Disclosure (12w)", pct((h["12w"] || {}).current_disclosure_rate_pct) +
        " <span class='mo-dim'>eligible " + esc((h["12w"] || {}).eligible_strata) + "/" +
        esc((h["12w"] || {}).candidate_strata) + " strata</span>") +
      kv("House / Unit-Townhouse", dwelling("House") + " · " + dwelling("Unit/Townhouse")) +
      (s.warnings_12w ? '<p class="mo-dim mo-secondary">Warning: ' + esc(s.warnings_12w) + "</p>" : "") +
      '<p class="mo-dim">Median price is descriptive; constant-mix adjusted movement is the primary analytical price-change measure. No fair value or forecast.</p>';
  }

  function breadthCard(city, b) {
    if (!b) return '<p class="mo-na">Breadth not available.</p>';
    function lvl(k, label) {
      var x = b[k]; if (!x) return "";
      return kv(label,
        "cooling " + pct(x.cooling_pct_unweighted) + " unwtd · " + pct(x.cooling_pct_volume_weighted) +
        " vol-wtd <span class='mo-dim'>(" + esc(x.eligible_segments) + "/" + esc(x.candidate_segments) +
        " eligible) · " + esc(x.confirmation) + "</span>");
    }
    return lvl("council", "Council") + lvl("dwelling", "Dwelling") + lvl("council_dwelling", "Council×dwelling") +
      '<p class="mo-dim">Breadth shows whether movement is broad, tilted, mixed, or concentrated across eligible local segments. It is not an independent confirmation source.</p>';
  }

  function cityAssessmentCard(city, a, t, p) {
    if (!a) return '<p class="mo-na">City Assessment not available.</p>';
    var h12 = (t && t.horizons && t.horizons["12w"]) || {};
    var pc12 = (p && p.horizons && p.horizons["12w"]) || {};
    var horizon = a.assessment_horizon_weeks || 12;
    var trace = (a.evidence_trace || []).length
      ? '<ol class="mo-trace">' + a.evidence_trace.map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") + "</ol>"
      : "";
    return (
      '<div class="mo-regime"><span class="mo-badge">' + esc(a.assessment_state) + "</span></div>" +
      kv("Assessment horizon", esc(horizon) + " weeks") +
      kv("Short-term headline direction", esc((t || {}).direction)) +
      kv("12w Market Tape direction", esc(h12.direction || a.market_tape_direction)) +
      kv("12w Price Condition direction", esc(pc12.price_direction || a.price_direction)) +
      kv("Reason", esc(a.primary_reason_code)) +
      kv("Decision rule", esc(a.decision_rule)) +
      kv("Tape / price / breadth", esc(a.market_tape_direction) + " · " +
        esc(a.tape_price_relationship) + " · " + esc(a.breadth_confirmation_label)) +
      kv("Stage 3 anchor", esc(a.city_anchor_qualification)) +
      '<p class="mo-interp">' + esc(a.assessment_summary) + "</p>" +
      trace +
      '<p class="mo-dim">' + esc(a.scope_label) + ". " + esc(a.scope_warning) + "</p>" +
      '<p class="mo-dim">' + esc(a.price_selection_bias_warning) + "</p>" +
      '<p class="mo-dim">' + esc(a.private_treaty_gap_warning) + "</p>"
    );
  }

  function localCard(city, l) {
    if (!l) return '<p class="mo-na">Local Interpretation not available.</p>';
    var examples = l.production_examples || [];
    var priceContext = l.city_price_context || {};
    var dwellingContext = l.dwelling_price_context || {};
    function localDwelling(seg) {
      var x = dwellingContext[seg] || {};
      return esc(seg) + " median " + signedPct(x.median_price_change_pct) +
        " <span class='mo-dim'>adjusted " + signedPct(x.adjusted_price_change_pct) + "</span>";
    }
    var rows = examples.length
      ? examples.map(function (x) {
          return '<tr><td>' + esc(x.level) + '</td><td>' + esc(x.segment) + '</td><td>' +
            esc(x.text) + '</td><td>' + esc(x.city_regime_level || "") + ' / ' +
            esc(x.city_regime_direction || "") + '</td><td>' + esc(x.breadth_confirmation_12w || "") + '</td><td>' +
            esc(x.persistence_weeks) + '</td><td>' +
            esc(x.volatility_state) + '</td><td>' + esc(x.sample_reported_4w) + " / " +
            esc(x.sample_auction_4w) + '</td><td>' + esc(x.city_relative_delta_pp || "") +
            '</td><td>' + esc(x.excluded_evidence || "") + '</td></tr>';
        }).join("")
      : '<tr><td colspan="10">No council or dwelling rows are production-eligible this week.</td></tr>';
    var diagnostic = l.diagnostic_counts || {};
    return (
      kv("Production-eligible rows", esc(l.production_eligible_count)) +
      kv("City Anchor Qualification", esc(l.city_anchor_qualification)) +
      '<p class="mo-dim">' + esc(l.owner_use_warning) + "</p>" +
      kv("Diagnostic rows", "council×dwelling " + esc(diagnostic.council_dwelling || 0) +
        " · suburb " + esc(diagnostic.suburb || 0)) +
      kv("City price context", "12w adjusted " + signedPct(priceContext.adjusted_price_change_pct_12w) +
        " <span class='mo-dim'>" + esc(priceContext.price_persistence) + "</span>") +
      kv("Dwelling price context", localDwelling("House") + " · " + localDwelling("Unit/Townhouse")) +
      '<table class="mo-table"><thead><tr><th>Level</th><th>Segment</th><th>City-relative interpretation</th><th>City tape</th><th>12w breadth</th><th>Persisted</th><th>Stability</th><th>Sample</th><th>Delta</th><th>Excluded</th></tr></thead><tbody>' +
      rows + "</tbody></table>" +
      '<p class="mo-dim">Council and dwelling only can be production-eligible. Council×dwelling and suburb rows remain diagnostic.</p>'
    );
  }

  function fhbCard(city, f) {
    if (!f) return '<p class="mo-na">FHB participation not available.</p>';
    return kv("FHB share", pct(f.fhb_share_pct) + " <span class='mo-dim'>" + esc(f.period) + "</span>") +
      kv("Scope", esc(f.scope) + (f.is_national_fallback ? ' <span class="mo-warn-chip">national fallback</span>' : "")) +
      '<p class="mo-dim">Participation context, not a signal.' + (f.is_national_fallback ?
        " NSW/VIC state series not yet available — showing the national figure." : "") + "</p>";
  }

  function cityColumn(city, sections) {
    var priceCondition = sections.price_condition || { cities: {} };
    function box(title, authority, body) {
      return '<div class="mo-box"><h4>' + esc(title) + ' <span class="mo-auth">' + esc(authority) + "</span></h4>" + body + "</div>";
    }
    return (
      '<div class="mo-citycol"><h3>' + esc(city) + "</h3>" +
      box("Market Tape", "authoritative", tapeCard(city, (sections.market_tape.cities || {})[city])) +
      box("Price Condition", "derived", priceCard(city, (priceCondition.cities || {})[city])) +
      box("Auction Supply & Liquidity", "mixed", supplyCard(city, (sections.auction_supply_liquidity.cities || {})[city])) +
      box("Breadth", "diagnostic", breadthCard(city, (sections.breadth.cities || {})[city])) +
      box("Demand participation (FHB)", "context", fhbCard(city, (sections.demand_participation.cities || {})[city])) +
      box("City Assessment", "12w qualitative rule", cityAssessmentCard(city, (sections.city_assessment.cities || {})[city], (sections.market_tape.cities || {})[city], (priceCondition.cities || {})[city])) +
      box("Local Interpretation", "canonical", localCard(city, (sections.local_interpretation.cities || {})[city])) +
      "</div>"
    );
  }

  function frameworkTable(status) {
    var rows = status.map(function (s) {
      return "<tr><td>" + esc(s.layer) + '</td><td><span class="mo-status">' + esc(s.status) +
        "</span></td><td>" + esc(s.detail) + "</td></tr>";
    }).join("");
    return '<table class="mo-table"><thead><tr><th>Layer</th><th>Status</th><th>Implementation</th></tr></thead><tbody>' +
      rows + "</tbody></table>";
  }

  function dataQuality(model) {
    var dq = model.sections.data_quality || {};
    var warn = (model.warnings || []);
    var warnHtml = warn.length
      ? '<ul class="mo-warnlist">' + warn.map(function (w) { return "<li>" + esc(w) + "</li>"; }).join("") + "</ul>"
      : '<p class="mo-dim">No warnings.</p>';
    return (
      kv("Latest analytical week", esc(model.latest_analytical_week)) +
      kv("Latest imported week", esc(model.latest_imported_week) +
        (model.processed_lags_import ? ' <span class="mo-warn-chip">rebuild pending</span>' : "")) +
      kv("Record count", esc(dq.record_count)) +
      kv("Schema / commit", esc(model.schema_version) + " · " + esc(model.repo_commit)) +
      "<h4>Build warnings</h4>" + warnHtml
    );
  }

  function render(model) {
    var mo = el("marketOverview");
    if (!mo) return;
    var fresh = model.processed_lags_import
      ? '<div class="mo-banner">Analytical outputs are built to <b>' + esc(model.latest_analytical_week) +
        "</b>; a newer week (<b>" + esc(model.latest_imported_week) +
        "</b>) has been imported and the weekly rebuild is pending.</div>"
      : "";
    mo.innerHTML =
      '<div class="panel-header"><div><h2>Market Overview</h2>' +
      '<p class="mo-dim">City-first reading for ' + esc(model.latest_analytical_week) +
      ". Domain city-summary measures are authoritative; row-level measures are diagnostic. " +
      "No single market-health score, no suburb ranking.</p></div></div>" +
      fresh +
      '<div class="mo-twocol">' + CITIES.map(function (c) { return cityColumn(c, model.sections); }).join("") + "</div>" +
      '<div class="mo-box"><h4>Six-layer framework status</h4>' + frameworkTable(model.framework_status) + "</div>";

    var dq = el("dataQuality");
    if (dq) {
      dq.innerHTML = '<div class="panel-header"><div><h2>Data Quality &amp; System Status</h2>' +
        '<p class="mo-dim">Source freshness, coverage and build warnings. Standard statuses, no completion percentages.</p>' +
        "</div></div>" + dataQuality(model);
    }
  }

  function fail(msg) {
    var mo = el("marketOverview");
    if (mo) mo.innerHTML = '<div class="panel-header"><h2>Market Overview</h2></div>' +
      '<p class="mo-na">' + esc(msg) + " Run <code>python3 scripts/build_presentation_data.py</code> and reload.</p>";
  }

  function init() {
    if (!el("marketOverview")) return;
    fetch("data/market_overview.json", { cache: "no-store" })
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function (model) {
        if (!model || model.schema_version == null) throw new Error("bad model");
        render(model);
      })
      .catch(function () { fail("Market overview data is not available."); });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
