const DOMAIN_RESULT_ORDER = [
  "Sold",
  "Sold prior to auction",
  "Sold after auction",
  "Passed in",
  "Passed in max bid",
  "Postponed",
  "Withdrawn",
  "Cancelled",
];
const MISSING_COUNCIL_VALUE = "__MISSING_COUNCIL__";
// Max detail rows rendered per result section. Counts/medians/trends are still
// computed over the full filtered set; only the rendered table is capped so the
// browser never builds hundreds of thousands of DOM rows at once.
const RECORD_RENDER_CAP = 200;
const MAP_VIRTUAL_PADDING_RATIO = 1;

const state = {
  snapshot: null,
  auctionHistory: null,
  lgaBoundaries: null,
  salBoundaries: null,
  mapLayer: "suburb",
  councilMapViewBox: null,
  filters: {
    city: "SYDNEY",
    auctionMonth: "ALL",
    council: "ALL",
    suburbs: [],
    outcome: "ALL",
    dwelling: "ALL",
    bedroom: "ALL",
    search: "",
    stationRange: "ANY",
    shoppingRange: "ANY",
    groceryRange: "ANY",
    schoolRange: "ANY",
  },
  sort: {
    field: "price",
    direction: "desc",
  },
};

const money = new Intl.NumberFormat("en-AU", {
  style: "currency",
  currency: "AUD",
  maximumFractionDigits: 0,
});

function byId(id) {
  return document.getElementById(id);
}

async function loadSnapshot() {
  const response = await fetch("data/latest.json", { cache: "no-store" });
  if (!response.ok) throw new Error("No dashboard snapshot found. Run python3 scripts/build_dashboard.py first.");
  state.snapshot = await response.json();
  // Paint the lightweight header immediately; the heavy row-level data loads next.
  try { renderMeta(); } catch (_error) {}
  setLoadingStatus("Loading auction records...");
  // Row-level records live in a separate file so the first screen stays small.
  // Fall back to inline records for older (un-split) builds.
  state.snapshot.auction_records = await loadAuctionRecords(state.snapshot);
  state.lgaBoundaries = await loadLgaBoundaries();
  state.salBoundaries = await loadSalBoundaries();
  hydrateFilters();
  render();
  // Trend history is large and only feeds the trend charts, so load it after the
  // main page is interactive, then refresh just the trend panels.
  const trendLoading = `<div class="empty-state">Loading trend history...</div>`;
  for (const id of ["trendChart", "marketTrendChart"]) {
    const el = byId(id);
    if (el) el.innerHTML = trendLoading;
  }
  loadAuctionHistory().then((history) => {
    state.auctionHistory = history;
    try {
      renderPriceTrends();
      renderMarketTrends();
    } catch (_error) {}
  });
}

function setLoadingStatus(message) {
  const el = byId("snapshotMeta");
  if (el && message) el.textContent = message;
}

async function loadAuctionRecords(snapshot) {
  if (Array.isArray(snapshot.auction_records) && snapshot.auction_records.length) {
    return snapshot.auction_records;
  }
  const file = snapshot.auction_records_file || "data/auction_records.json";
  try {
    const response = await fetch(file, { cache: "no-store" });
    if (!response.ok) return snapshot.auction_records || [];
    const doc = await response.json();
    return Array.isArray(doc) ? doc : (doc.auction_records || []);
  } catch (_error) {
    return snapshot.auction_records || [];
  }
}

async function loadAuctionHistory() {
  try {
    const response = await fetch("data/auction_history.json", { cache: "no-store" });
    if (!response.ok) return null;
    return await response.json();
  } catch (_error) {
    return null;
  }
}

async function loadLgaBoundaries() {
  try {
    const response = await fetch("data/lga_boundaries.json", { cache: "no-store" });
    if (!response.ok) return null;
    return await response.json();
  } catch (_error) {
    return null;
  }
}

async function loadSalBoundaries() {
  try {
    const response = await fetch("data/sal_boundaries.json", { cache: "no-store" });
    if (!response.ok) return null;
    return await response.json();
  } catch (_error) {
    return null;
  }
}

function hydrateFilters() {
  const snapshot = state.snapshot;
  const cities = unique([
    ...((snapshot.auctions || []).map((item) => item.city)),
    ...((snapshot.auction_records || []).map((item) => item.city)),
  ]).sort();
  fillSelect(byId("cityFilter"), [["ALL", "All cities"], ...cities.map((city) => [city, title(city)])], state.filters.city);
  state.filters.city = byId("cityFilter").value;

  const auctionMonths = unique([
    ...((snapshot.auctions || []).map((item) => item.auction_month || monthFromDate(item.week_end))),
    ...((snapshot.auction_records || []).map((item) => item.auction_month || monthFromDate(item.week_end))),
    ...((state.auctionHistory?.metrics || []).map((item) => monthFromDate(item.week_end))),
  ]).sort().reverse();
  fillSelect(
    byId("auctionMonthFilter"),
    [["ALL", "All auction months"], ...auctionMonths.map((month) => [month, formatMonth(month)])],
    state.filters.auctionMonth,
  );
  state.filters.auctionMonth = byId("auctionMonthFilter").value;
  refreshCouncilFilter();
  refreshSuburbFilter();

  const results = resultCategories(snapshot.auction_records || []).map((result) => [result, result]);
  fillSelect(byId("outcomeFilter"), [["ALL", "All results"], ...results], state.filters.outcome);
  state.filters.outcome = byId("outcomeFilter").value;

  const dwellings = unique([
    ...((snapshot.config_summary?.dwelling_types || [])),
    ...((snapshot.auction_records || []).map((item) => item.dwelling_type)),
  ]).sort();
  fillSelect(byId("dwellingFilter"), [["ALL", "All dwellings"], ...dwellings.map((item) => [item, title(item)])], state.filters.dwelling);
  state.filters.dwelling = byId("dwellingFilter").value;

  const bedroomSelect = byId("bedroomFilter");
  if (bedroomSelect) {
    bedroomSelect.value = state.filters.bedroom;
    state.filters.bedroom = bedroomSelect.value;
  }
}

function refreshCouncilFilter() {
  const records = (state.snapshot?.auction_records || []).filter((item) => {
    if (state.filters.city !== "ALL" && item.city !== state.filters.city) return false;
    return auctionMonthMatches(item);
  });
  const councils = unique(records.map(councilName)).sort();
  const hasMissingCouncil = records.some((item) => !councilName(item));
  const options = [
    ["ALL", "All councils"],
    ...councils.map((item) => [item, title(item)]),
  ];
  if (hasMissingCouncil) options.push([MISSING_COUNCIL_VALUE, "Missing council"]);
  fillSelect(byId("councilFilter"), options, state.filters.council);
  state.filters.council = byId("councilFilter").value;
}

function refreshSuburbFilter() {
  const records = (state.snapshot?.auction_records || []).filter((item) => {
    if (state.filters.city !== "ALL" && item.city !== state.filters.city) return false;
    if (!auctionMonthMatches(item)) return false;
    return councilMatches(item);
  });
  const suburbOptions = uniqueSuburbOptions(records);
  const validValues = new Set(suburbOptions.map(([value]) => value));
  state.filters.suburbs = selectedSuburbKeys().filter((value) => validValues.has(value));
  fillMultiSelect(byId("suburbFilter"), [["ALL", "All suburbs"], ...suburbOptions], state.filters.suburbs);
}

function fillSelect(select, options, preferred) {
  select.innerHTML = options.map(([value, label]) => `<option value="${escapeHtml(value)}">${escapeHtml(label)}</option>`).join("");
  select.value = options.some(([value]) => value === preferred) ? preferred : "ALL";
}

function fillMultiSelect(select, options, preferredValues) {
  const preferred = new Set((preferredValues || []).filter((value) => value !== "ALL"));
  select.innerHTML = options.map(([value, label]) => `<option value="${escapeHtml(value)}">${escapeHtml(label)}</option>`).join("");
  for (const option of select.options) {
    option.selected = preferred.size ? preferred.has(option.value) : option.value === "ALL";
  }
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

function title(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" }[char];
  });
}

function fmtMoney(value) {
  return value === null || value === undefined ? "n/a" : money.format(value);
}

function fmtNumber(value) {
  return value === null || value === undefined ? "n/a" : Number(value).toLocaleString("en-AU");
}

function monthFromDate(value) {
  const text = String(value || "");
  return /^\d{4}-\d{2}/.test(text) ? text.slice(0, 7) : "";
}

function itemAuctionMonth(item) {
  return item.auction_month || monthFromDate(item.week_end);
}

function councilName(item) {
  return String(item.council || item.lga || "").trim();
}

function councilMatches(item) {
  if (state.filters.council === "ALL") return true;
  const council = councilName(item);
  if (state.filters.council === MISSING_COUNCIL_VALUE) return !council;
  return council === state.filters.council;
}

function suburbFilterKey(item) {
  return `${item.city || ""}|${item.suburb || ""}`;
}

function splitSuburbKey(value) {
  const [city, ...suburbParts] = String(value || "").split("|");
  return { city, suburb: suburbParts.join("|") };
}

function suburbFilterLabel(value) {
  const { city, suburb } = splitSuburbKey(value);
  return state.filters.city === "ALL" ? `${title(suburb)}, ${title(city)}` : title(suburb);
}

function uniqueSuburbOptions(records) {
  const options = new Map();
  for (const item of records) {
    if (!item.suburb) continue;
    const value = suburbFilterKey(item);
    if (!options.has(value)) options.set(value, suburbFilterLabel(value));
  }
  return [...options.entries()].sort((a, b) => a[1].localeCompare(b[1]));
}

function selectedSuburbKeys() {
  return state.filters.suburbs || [];
}

function hasSuburbFilter() {
  return selectedSuburbKeys().length > 0;
}

function suburbMatches(item) {
  const selected = selectedSuburbKeys();
  return !selected.length || selected.includes(suburbFilterKey(item));
}

function selectedMultiValues(select) {
  const values = [...select.selectedOptions].map((option) => option.value);
  if (values.includes("ALL")) return [];
  return values.filter((value) => value !== "ALL");
}

function auctionMonthMatches(item) {
  return state.filters.auctionMonth === "ALL" || itemAuctionMonth(item) === state.filters.auctionMonth;
}

function bedroomMatches(item) {
  const filter = state.filters.bedroom;
  if (!filter || filter === "ALL") return true;
  const beds = Number(item.bedrooms);
  if (!Number.isFinite(beds)) return false;
  return filter === "5+" ? beds >= 5 : beds === Number(filter);
}

function render() {
  renderMeta();
  renderPresentationNotes();
  renderSummary();
  renderCouncilMap();
  renderAuctionRows();
  renderSourceComparison();
  renderPriceTrends();
  renderMarketTrends();
  renderAuctionRecordSections();
  renderSources();
}

function renderMeta() {
  const snapshot = state.snapshot;
  const generated = new Date(snapshot.generated_at);
  byId("snapshotMeta").textContent = `Last refreshed ${generated.toLocaleString()} | Snapshot ${snapshot.run_id} | Latest auction week ${latestAuctionWeekLabel()}`;
}

function renderPresentationNotes() {
  const snapshot = state.snapshot;
  const generated = new Date(snapshot.generated_at);
  const records = snapshot.auction_records || [];
  const weeks = unique(records.map((item) => item.week_end)).sort();
  const distanceCoverage = snapshot.coverage?.auction_distance || {};
  const distanceTotal = distanceCoverage.auction_records || records.length;
  const distanceResolved = distanceCoverage.distance_resolved || records.filter(hasBuyerContext).length;
  const distancePct = distanceTotal ? ((distanceResolved / distanceTotal) * 100).toFixed(1) : "0.0";
  byId("presentationSnapshot").textContent = generated.toLocaleDateString("en-AU", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  byId("presentationSnapshotDetail").textContent = `Snapshot ${snapshot.run_id}; latest auction week ${latestAuctionWeekLabel()}`;
  byId("presentationRecordCount").textContent = fmtNumber(records.length);
  byId("presentationRecordDetail").textContent = weeks.length
    ? `${shortWeekLabel(weeks[0])} to ${shortWeekLabel(weeks[weeks.length - 1])}; property-level auction rows`
    : "Property-level auction rows";
  byId("presentationDistanceCoverage").textContent = `${distancePct}%`;
  byId("sourceFreshnessNote").textContent = sourceFreshnessSummary();
}

function latestAuctionWeekLabel() {
  const weeks = unique([
    ...((state.snapshot?.auctions || []).map((item) => item.week_end)),
    ...((state.snapshot?.auction_records || []).map((item) => item.week_end)),
  ]).sort();
  return weeks.length ? weeks[weeks.length - 1] : "n/a";
}

function sourceFreshnessSummary() {
  const sources = state.snapshot.source_freshness || [];
  const auctionRecords = sources.find((item) => item.category === "auction" && String(item.path || "").includes("auction_records"));
  const auctionSummary = sources.find((item) => item.category === "auction" && String(item.path || "").includes("auction_results"));
  const recordText = auctionRecords
    ? `Saved property records: ${fmtNumber(auctionRecords.row_count)} rows${sourceModifiedLabel(auctionRecords)}.`
    : "Saved property records source is not loaded.";
  const summaryText = auctionSummary
    ? ` Domain/source summaries: ${fmtNumber(auctionSummary.row_count)} rows${sourceModifiedLabel(auctionSummary)}.`
    : "";
  return `${recordText}${summaryText}`;
}

function sourceModifiedLabel(item) {
  if (!item.modified_at) return "";
  const date = new Date(item.modified_at);
  if (Number.isNaN(date.getTime())) return "";
  return `, last file update ${date.toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" })}`;
}

function renderSummary() {
  const records = filteredAuctionRecords();
  const summaries = filteredAuctionSummaries();
  const hasDetailedRecords = (state.snapshot.auction_records || []).length > 0;
  const priced = records.map((item) => item.price).filter((price) => Number.isFinite(price));
  const metrics = hasDetailedRecords
    ? [
        ["Auction records", records.length],
        ["With distances", records.filter(hasBuyerContext).length],
        ...resultCategories(records).map((result) => [result, countResult(records, result)]),
        ["Median price", medianMoney(priced)],
      ]
    : aggregateSummaryMetrics(summaries);
  byId("summary").innerHTML = metrics
    .map(([label, value]) => `<div class="metric"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`)
    .join("");
}

function countResult(records, result) {
  return records.filter((item) => item.result === result).length;
}

function hasBuyerContext(item) {
  return [
    item.nearest_station_distance_km,
    item.nearest_shopping_centre_distance_km,
    item.nearest_grocery_distance_km,
    item.nearest_coles_distance_km,
    item.nearest_woolworths_distance_km,
    item.nearest_school_distance_km,
  ].some((value) => Number.isFinite(value));
}

function aggregateSummaryMetrics(summaries) {
  const successful = sumField(summaries, "successful_auctions");
  const failed = sumField(summaries, "failed_auctions");
  const withdrawn = sumField(summaries, "withdrawn");
  const reported = sumField(summaries, "auctions_reported");
  const outcome = state.filters.outcome;
  const counts = {
    success: successful,
    fail: failed,
    withdrawal: withdrawn,
  };
  const visibleSuccessful = outcome === "ALL" || outcome === "success" ? successful : 0;
  const visibleFailed = outcome === "ALL" || outcome === "fail" ? failed : 0;
  const visibleWithdrawn = outcome === "ALL" || outcome === "withdrawal" ? withdrawn : 0;
  const total = outcome === "ALL" ? reported : counts[outcome] || 0;
  const median = summaries.length === 1 && (outcome === "ALL" || outcome === "success")
    ? fmtMoney(summaries[0].median_auction_price)
    : "n/a";
  return [
    ["Auction records", fmtNumber(total)],
    ["Successful", fmtNumber(visibleSuccessful)],
    ["Failed", fmtNumber(visibleFailed)],
    ["Withdrawn", fmtNumber(visibleWithdrawn)],
    ["Median price", median],
  ];
}

function sumField(records, field) {
  const values = records.map((item) => item[field]).filter((value) => Number.isFinite(value));
  if (!values.length) return 0;
  return values.reduce((total, value) => total + value, 0);
}

function medianMoney(values) {
  if (!values.length) return "n/a";
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return fmtMoney(median);
}

function percentileNumber(values, fraction) {
  if (!values.length) return null;
  if (values.length === 1) return roundMoney(values[0]);
  const position = (values.length - 1) * fraction;
  const lower = Math.floor(position);
  const upper = Math.min(lower + 1, values.length - 1);
  if (lower === upper) return roundMoney(values[lower]);
  const weight = position - lower;
  return roundMoney(values[lower] + ((values[upper] - values[lower]) * weight));
}

function roundMoney(value) {
  return Number.isFinite(value) ? Math.round(value * 100) / 100 : null;
}

function roundOne(value) {
  return Number.isFinite(value) ? Math.round(value * 10) / 10 : null;
}

function latestAuctionRecords() {
  const latestByCity = new Map();
  for (const item of (state.snapshot.auctions || []).filter(auctionMonthMatches)) {
    const existing = latestByCity.get(item.city);
    if (!existing || item.week_end > existing.week_end) latestByCity.set(item.city, item);
  }
  return [...latestByCity.values()].sort((a, b) => a.city.localeCompare(b.city));
}

function hasRecordOnlyFilter() {
  return Boolean(state.filters.search.trim())
    || state.filters.council !== "ALL"
    || hasSuburbFilter()
    || state.filters.dwelling !== "ALL"
    || state.filters.bedroom !== "ALL"
    || state.filters.outcome !== "ALL"
    || hasDistanceFilters();
}

function hasDistanceFilters() {
  return [
    state.filters.stationRange,
    state.filters.shoppingRange,
    state.filters.groceryRange,
    state.filters.schoolRange,
  ].some((value) => value !== "ANY");
}

function cityAuctionSummaries() {
  return latestAuctionRecords().filter((item) => state.filters.city === "ALL" || item.city === state.filters.city);
}

function filteredAuctionSummaries() {
  if (hasRecordOnlyFilter()) return [];
  return cityAuctionSummaries();
}

function filteredAuctionRecords() {
  const { city, outcome, dwelling, search } = state.filters;
  const term = search.trim().toLowerCase();
  const baseRecords = (state.snapshot.auction_records || []).filter((item) => {
    if (city !== "ALL" && item.city !== city) return false;
    if (!auctionMonthMatches(item)) return false;
    if (!councilMatches(item)) return false;
    if (!suburbMatches(item)) return false;
    if (outcome !== "ALL" && item.result !== outcome) return false;
    if (dwelling !== "ALL" && item.dwelling_type !== dwelling) return false;
    if (!bedroomMatches(item)) return false;
    if (!withinDistanceRange(item, "station", state.filters.stationRange)) return false;
    if (!withinDistanceRange(item, "shopping_centre", state.filters.shoppingRange)) return false;
    if (!withinDistanceRange(item, "grocery", state.filters.groceryRange)) return false;
    if (!withinDistanceRange(item, "school", state.filters.schoolRange)) return false;
    return true;
  });
  if (!term) return baseRecords;
  const normalizedTerm = normalizeSearchValue(term);
  const exactSuburbExists = baseRecords.some((item) => normalizeSearchValue(item.suburb) === normalizedTerm);
  return baseRecords.filter((item) => {
    if (exactSuburbExists) return normalizeSearchValue(item.suburb) === normalizedTerm;
    const verificationSources = (item.source_verifications || []).map((verification) => verification.source).join(" ");
    const buyerContext = [
      item.nearest_station_name,
      item.nearest_shopping_centre_name,
      item.nearest_coles_name,
      item.nearest_woolworths_name,
      item.nearest_school_name,
      item.nearest_primary_school_name,
      item.nearest_secondary_school_name,
    ].join(" ");
    const haystack = [
      item.address,
      item.suburb,
      item.council,
      item.lga,
      item.auction_month,
      item.sold_month,
      item.agency,
      item.agent,
      item.result,
      item.verification_status,
      item.area_sqm,
      item.total_area_sqm,
      item.building_area_sqm,
      item.apartment_area_sqm,
      verificationSources,
      buyerContext,
    ].join(" ").toLowerCase();
    return haystack.includes(term);
  });
}

function councilMapRecords(layer = "council") {
  const { city, outcome, dwelling, search } = state.filters;
  const term = search.trim().toLowerCase();
  const baseRecords = (state.snapshot.auction_records || []).filter((item) => {
    if (city !== "ALL" && item.city !== city) return false;
    if (!auctionMonthMatches(item)) return false;
    if (layer !== "council" && !councilMatches(item)) return false;
    if (layer !== "suburb" && !suburbMatches(item)) return false;
    if (outcome !== "ALL" && item.result !== outcome) return false;
    if (dwelling !== "ALL" && item.dwelling_type !== dwelling) return false;
    if (!bedroomMatches(item)) return false;
    if (!withinDistanceRange(item, "station", state.filters.stationRange)) return false;
    if (!withinDistanceRange(item, "shopping_centre", state.filters.shoppingRange)) return false;
    if (!withinDistanceRange(item, "grocery", state.filters.groceryRange)) return false;
    if (!withinDistanceRange(item, "school", state.filters.schoolRange)) return false;
    return layer === "suburb" ? Boolean(item.suburb) : Boolean(councilName(item));
  });
  if (!term) return baseRecords;
  return baseRecords.filter((item) => {
    const haystack = [
      item.address,
      item.suburb,
      item.council,
      item.lga,
      item.agency,
      item.agent,
      item.result,
    ].join(" ").toLowerCase();
    return haystack.includes(term);
  });
}

function renderCouncilMap() {
  const target = byId("councilMap");
  if (!target) return;
  const layer = state.mapLayer === "council" ? "council" : "suburb";
  const boundaryData = boundaryDataForLayer(layer);
  if (!boundaryData?.features?.length) {
    const script = layer === "suburb" ? "scripts/build_sal_boundaries.py" : "scripts/build_lga_boundaries.py";
    target.innerHTML = `<div class="empty-state">${mapLayerTitle(layer)} boundary data is not loaded. Run python3 ${script} and rebuild the dashboard bundle.</div>`;
    return;
  }
  const metrics = councilMapMetrics(councilMapRecords(layer), layer);
  const cityFeatures = boundaryData.features
    .filter((feature) => cityMatchesBoundary(feature))
    .map((feature) => ({ feature, metric: metricForBoundary(feature, metrics) }));
  const matchedCityFeatures = cityFeatures.filter((item) => boundaryHasDashboardMatch(item.feature));
  const features = layer === "suburb"
    ? (matchedCityFeatures.length ? matchedCityFeatures : cityFeatures)
    : cityFeatures;
  const bounds = geoBounds(features.map((item) => item.feature));
  const mappedFeatures = features.filter((item) => item.metric);
  const metadata = boundaryData.metadata || {};
  const matchNote = layer === "suburb" && Number.isFinite(metadata.matched_record_pct)
    ? ` ${metadata.matched_record_pct}% of row records have a matched suburb boundary; uncolored background suburbs provide geographic context.`
    : "";
  byId("councilMapContext").textContent = `${trendFilterContext()} ${mapLayerTitle(layer).toLowerCase()}-level row-record clearance using ABS boundaries; pale areas have no matching records under the current filters.${matchNote}`;
  if (!features.length) {
    target.innerHTML = `<div class="empty-state">No mapped ${mapLayerTitle(layer).toLowerCase()} records match the current filters.</div>`;
    return;
  }
  const width = 980;
  const height = 520;
  const project = projectionForBounds(bounds, width, height);
  const viewBox = state.councilMapViewBox || { x: 0, y: 0, width, height };
  const shapes = features
    .sort((a, b) => Number(Boolean(a.metric)) - Number(Boolean(b.metric)) || (a.metric?.auction_count || 0) - (b.metric?.auction_count || 0))
    .map(({ feature, metric }) => renderCouncilShape(feature, metric, project, layer))
    .join("");
  const rows = mappedFeatures
    .sort((a, b) => b.metric.auction_count - a.metric.auction_count)
    .slice(0, layer === "suburb" ? 14 : 10)
    .map(({ feature, metric }) => renderCouncilMapRow(feature, metric, layer))
    .join("");
  target.innerHTML = `
    <div class="council-map-grid">
      <div class="council-map-canvas">
        <div class="map-layer-toggle" aria-label="Map boundary layer">
          <button type="button" class="${layer === "suburb" ? "active" : ""}" onclick="setMapLayer('suburb')">Suburb</button>
          <button type="button" class="${layer === "council" ? "active" : ""}" onclick="setMapLayer('council')">Council</button>
        </div>
        <div class="council-map-toolbar" aria-label="Council map controls">
          <button type="button" onclick="zoomCouncilMap(0.75)">+</button>
          <button type="button" onclick="zoomCouncilMap(1.25)">-</button>
          <button type="button" onclick="resetCouncilMap()">Reset</button>
        </div>
        <svg id="councilMapSvg" viewBox="${viewBox.x} ${viewBox.y} ${viewBox.width} ${viewBox.height}" data-width="${width}" data-height="${height}" role="img" aria-labelledby="councilMapTitle councilMapDesc" onwheel="handleCouncilMapWheel(event)" onpointerdown="startCouncilMapPan(event)" onpointermove="moveCouncilMapPan(event)" onpointerup="endCouncilMapPan(event)" onpointerleave="endCouncilMapPan(event)">
          <title id="councilMapTitle">${mapLayerTitle(layer)} clearance choropleth</title>
          <desc id="councilMapDesc">ABS ${layer === "suburb" ? "SAL" : "LGA"} boundaries colored by filtered auction clearance.</desc>
          <rect class="map-background" x="${-width}" y="${-height}" width="${width * 3}" height="${height * 3}"></rect>
          ${shapes}
        </svg>
      </div>
      <aside class="council-map-list">
        <div id="councilMapHover" class="council-map-hover">
          <span class="map-list-label">Hover detail</span>
          <strong>Move over a ${mapLayerTitle(layer).toLowerCase()}</strong>
          <small>Click a boundary to apply the ${mapLayerTitle(layer).toLowerCase()} filter.</small>
        </div>
        <span class="map-list-label">Largest filtered ${mapLayerTitle(layer).toLowerCase()}s</span>
        ${rows}
      </aside>
    </div>
  `;
}

let councilMapPan = null;

function zoomCouncilMap(factor, center = null) {
  const svg = byId("councilMapSvg");
  if (!svg) return;
  const baseWidth = Number(svg.dataset.width || 980);
  const baseHeight = Number(svg.dataset.height || 520);
  const current = state.councilMapViewBox || { x: 0, y: 0, width: baseWidth, height: baseHeight };
  const minWidth = baseWidth / 6;
  const maxWidth = baseWidth;
  const nextWidth = Math.max(minWidth, Math.min(maxWidth, current.width * factor));
  const nextHeight = nextWidth * (baseHeight / baseWidth);
  const cx = center?.x ?? (current.x + current.width / 2);
  const cy = center?.y ?? (current.y + current.height / 2);
  state.councilMapViewBox = constrainCouncilMapViewBox({
    x: cx - ((cx - current.x) / current.width) * nextWidth,
    y: cy - ((cy - current.y) / current.height) * nextHeight,
    width: nextWidth,
    height: nextHeight,
  }, baseWidth, baseHeight);
  applyCouncilMapViewBox();
}

function resetCouncilMap() {
  state.councilMapViewBox = null;
  applyCouncilMapViewBox();
}

function handleCouncilMapWheel(event) {
  event.preventDefault();
  const svg = event.currentTarget;
  const center = svgPointFromEvent(svg, event);
  zoomCouncilMap(event.deltaY < 0 ? 0.82 : 1.18, center);
}

function startCouncilMapPan(event) {
  if (event.button !== 0) return;
  const svg = event.currentTarget;
  svg.setPointerCapture?.(event.pointerId);
  councilMapPan = { pointerId: event.pointerId, start: svgPointFromEvent(svg, event), original: currentCouncilMapViewBox(svg) };
}

function moveCouncilMapPan(event) {
  if (!councilMapPan || councilMapPan.pointerId !== event.pointerId) return;
  const svg = event.currentTarget;
  const point = svgPointFromEvent(svg, event);
  const baseWidth = Number(svg.dataset.width || 980);
  const baseHeight = Number(svg.dataset.height || 520);
  const original = councilMapPan.original;
  state.councilMapViewBox = constrainCouncilMapViewBox({
    x: original.x + councilMapPan.start.x - point.x,
    y: original.y + councilMapPan.start.y - point.y,
    width: original.width,
    height: original.height,
  }, baseWidth, baseHeight);
  applyCouncilMapViewBox();
}

function endCouncilMapPan(event) {
  if (councilMapPan?.pointerId === event.pointerId) councilMapPan = null;
}

function currentCouncilMapViewBox(svg) {
  const baseWidth = Number(svg.dataset.width || 980);
  const baseHeight = Number(svg.dataset.height || 520);
  return state.councilMapViewBox || { x: 0, y: 0, width: baseWidth, height: baseHeight };
}

function applyCouncilMapViewBox() {
  const svg = byId("councilMapSvg");
  if (!svg) return;
  const box = currentCouncilMapViewBox(svg);
  svg.setAttribute("viewBox", `${box.x} ${box.y} ${box.width} ${box.height}`);
}

function svgPointFromEvent(svg, event) {
  const box = currentCouncilMapViewBox(svg);
  const rect = svg.getBoundingClientRect();
  return {
    x: box.x + ((event.clientX - rect.left) / rect.width) * box.width,
    y: box.y + ((event.clientY - rect.top) / rect.height) * box.height,
  };
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function constrainCouncilMapViewBox(box, baseWidth, baseHeight) {
  const limits = councilMapPanLimits(box, baseWidth, baseHeight);
  return {
    x: clamp(box.x, limits.minX, limits.maxX),
    y: clamp(box.y, limits.minY, limits.maxY),
    width: box.width,
    height: box.height,
  };
}

function councilMapPanLimits(box, baseWidth, baseHeight) {
  const slackX = box.width < baseWidth ? baseWidth * MAP_VIRTUAL_PADDING_RATIO : 0;
  const slackY = box.height < baseHeight ? baseHeight * MAP_VIRTUAL_PADDING_RATIO : 0;
  return {
    minX: -slackX,
    maxX: baseWidth - box.width + slackX,
    minY: -slackY,
    maxY: baseHeight - box.height + slackY,
  };
}

function councilMapMetrics(records, layer = "council") {
  const metrics = new Map();
  for (const item of records) {
    const stateName = cleanMapKey(item.state);
    const boundary = cleanMapKey(layer === "suburb" ? item.suburb : councilName(item));
    if (!stateName || !boundary) continue;
    const key = boundaryKey(stateName, boundary);
    if (!metrics.has(key)) {
      metrics.set(key, { state: stateName, boundary, auction_count: 0, sold_count: 0, pass_in_count: 0, withdrawn_count: 0 });
    }
    const metric = metrics.get(key);
    metric.auction_count += 1;
    if (isSoldResult(item.result)) metric.sold_count += 1;
    if (isPassInResult(item.result)) metric.pass_in_count += 1;
    if (isWithdrawnResult(item.result)) metric.withdrawn_count += 1;
  }
  for (const metric of metrics.values()) {
    const denominator = metric.sold_count + metric.pass_in_count;
    metric.clearance_rate_pct = denominator ? (metric.sold_count / denominator) * 100 : null;
    metric.market_class = councilMapClass(metric.clearance_rate_pct, metric.auction_count);
  }
  return metrics;
}

function renderCouncilShape(feature, metric, project, layer) {
  const path = geoPath(feature.geometry, project);
  const boundary = clickBoundaryForFeature(feature, metric, layer);
  const selected = boundaryIsSelected(feature, boundary, layer) ? " selected" : "";
  const label = feature.properties?.label || title(boundary);
  const hasDashboardMatch = (feature.properties?.aliases || []).length > 0;
  const mapKey = mapBoundaryDomKey(layer, feature, boundary);
  const className = metric ? metric.market_class : hasDashboardMatch ? "no-data" : "context-only";
  const titleText = metric
    ? `${label}: clearance ${fmtPct(metric.clearance_rate_pct)}, ${fmtNumber(metric.auction_count)} records, ${fmtNumber(metric.sold_count)} sold, ${fmtNumber(metric.pass_in_count)} passed in`
    : hasDashboardMatch
      ? `${label}: no matching records under the current filters`
      : `${label}: boundary context only`;
  const hover = `onmouseenter="handleMapBoundaryHover(${jsArg(label)}, ${jsArg(boundary)}, ${jsArg(layer)}, ${jsArg(JSON.stringify(metric || {}))}, ${hasDashboardMatch ? "true" : "false"}, ${jsArg(mapKey)})" onmouseleave="clearMapBoundaryHover()"`;
  const focus = `onfocus="handleMapBoundaryHover(${jsArg(label)}, ${jsArg(boundary)}, ${jsArg(layer)}, ${jsArg(JSON.stringify(metric || {}))}, ${hasDashboardMatch ? "true" : "false"}, ${jsArg(mapKey)})" onblur="clearMapBoundaryHover()"`;
  const action = hasDashboardMatch
    ? `tabindex="0" role="button" onclick="selectBoundaryFromMap(${jsArg(layer)}, ${jsArg(boundary)}, ${jsArg(feature.properties?.city || "")})" ${hover} ${focus}`
    : `${hover}`;
  return `<path class="council-map-area ${className}${selected}" data-map-key="${escapeHtml(mapKey)}" d="${path}" ${action}><title>${escapeHtml(titleText)}</title></path>`;
}

function renderCouncilMapRow(feature, metric, layer) {
  const boundary = clickBoundaryForFeature(feature, metric, layer);
  const selected = boundaryIsSelected(feature, boundary, layer) ? " selected" : "";
  const label = feature.properties?.label || title(boundary);
  const mapKey = mapBoundaryDomKey(layer, feature, boundary);
  return `<button class="council-map-row ${metric.market_class}${selected}" type="button" onclick="selectBoundaryFromMap(${jsArg(layer)}, ${jsArg(boundary)}, ${jsArg(feature.properties?.city || "")})" onmouseenter="handleMapBoundaryHover(${jsArg(label)}, ${jsArg(boundary)}, ${jsArg(layer)}, ${jsArg(JSON.stringify(metric || {}))}, true, ${jsArg(mapKey)})" onfocus="handleMapBoundaryHover(${jsArg(label)}, ${jsArg(boundary)}, ${jsArg(layer)}, ${jsArg(JSON.stringify(metric || {}))}, true, ${jsArg(mapKey)})" onmouseleave="clearMapBoundaryHover()" onblur="clearMapBoundaryHover()">
    <span>${escapeHtml(feature.properties?.label || title(boundary))}</span>
    <strong>${fmtPct(metric.clearance_rate_pct)}</strong>
    <small>${fmtNumber(metric.auction_count)} records</small>
  </button>`;
}

function metricForBoundary(feature, metrics) {
  const stateName = cleanMapKey(feature.properties?.state);
  const aliases = feature.properties?.aliases || [];
  if (!aliases.length) return null;
  for (const alias of aliases) {
    const metric = metrics.get(boundaryKey(stateName, cleanMapKey(alias)));
    if (metric) return metric;
  }
  return null;
}

function clickBoundaryForFeature(feature, metric, layer) {
  const fallback = layer === "suburb" ? feature.properties?.suburb : feature.properties?.council;
  const aliases = feature.properties?.aliases || [fallback];
  const matching = metric ? aliases.find((alias) => cleanMapKey(alias) === metric.boundary) : "";
  return matching || metric?.boundary || aliases[0] || fallback || "";
}

function boundaryIsSelected(feature, boundary, layer) {
  if (layer === "suburb") {
    return selectedSuburbKeys().includes(suburbBoundaryKey(feature.properties?.city || "", boundary));
  }
  return cleanMapKey(state.filters.council) === cleanMapKey(boundary);
}

function boundaryDataForLayer(layer) {
  return layer === "suburb" ? state.salBoundaries : state.lgaBoundaries;
}

function mapLayerTitle(layer) {
  return layer === "suburb" ? "Suburb" : "Council";
}

function suburbBoundaryKey(city, suburb) {
  return `${city || ""}|${suburb || ""}`;
}

function cityMatchesBoundary(feature) {
  if (state.filters.city === "SYDNEY") return feature.properties?.state === "NSW";
  if (state.filters.city === "MELBOURNE") return feature.properties?.state === "VIC";
  return true;
}

function boundaryHasDashboardMatch(feature) {
  return (feature.properties?.aliases || []).length > 0;
}

function mapBoundaryDomKey(layer, feature, boundary) {
  return `${layer}|${cleanMapKey(feature.properties?.state)}|${cleanMapKey(boundary)}`;
}

function geoBounds(features) {
  const coords = features.flatMap((feature) => flattenCoordinates(feature.geometry?.coordinates || []));
  const xs = coords.map((point) => point[0]);
  const ys = coords.map((point) => point[1]);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
}

function projectionForBounds(bounds, width, height) {
  const pad = 28;
  const xSpan = Math.max(0.01, bounds.maxX - bounds.minX);
  const ySpan = Math.max(0.01, bounds.maxY - bounds.minY);
  const scale = Math.min((width - pad * 2) / xSpan, (height - pad * 2) / ySpan);
  const usedWidth = xSpan * scale;
  const usedHeight = ySpan * scale;
  const offsetX = (width - usedWidth) / 2;
  const offsetY = (height - usedHeight) / 2;
  return ([x, y]) => [offsetX + (x - bounds.minX) * scale, offsetY + (bounds.maxY - y) * scale];
}

function geoPath(geometry, project) {
  if (!geometry) return "";
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  return polygons.flatMap((polygon) => polygon.map((ring) => {
    return ring.map((point, index) => {
      const [x, y] = project(point);
      return `${index ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`;
    }).join("") + "Z";
  })).join("");
}

function flattenCoordinates(value) {
  if (!Array.isArray(value)) return [];
  if (typeof value[0] === "number") return [value];
  return value.flatMap(flattenCoordinates);
}

function councilMapClass(clearanceRate, sampleSize) {
  if (sampleSize < 10 || !Number.isFinite(clearanceRate)) return "thin";
  if (clearanceRate >= 65) return "strong";
  if (clearanceRate >= 50) return "balanced";
  return "soft";
}

function isSoldResult(result) {
  return ["Sold", "Sold prior to auction", "Sold after auction"].includes(result);
}

function isPassInResult(result) {
  return ["Passed in", "Passed in max bid"].includes(result);
}

function isWithdrawnResult(result) {
  return ["Withdrawn", "Postponed", "Cancelled"].includes(result);
}

function cleanMapKey(value) {
  return String(value || "").trim().toUpperCase();
}

function boundaryKey(stateName, council) {
  return `${stateName}|${council}`;
}

function fmtPct(value) {
  return Number.isFinite(value) ? `${Math.round(value)}%` : "n/a";
}

function showCouncilMapDetail(label, boundary, layer, metricJson, hasDashboardMatch = true) {
  const target = byId("councilMapHover");
  if (!target) return;
  let metric = {};
  try {
    metric = JSON.parse(metricJson || "{}");
  } catch (_error) {}
  const hasData = Number.isFinite(metric.auction_count);
  target.innerHTML = hasData
    ? `<span class="map-list-label">Hover detail</span>
      <strong>${escapeHtml(label)}</strong>
      <small>${fmtPct(metric.clearance_rate_pct)} clearance | ${fmtNumber(metric.auction_count)} records</small>
      <small>${fmtNumber(metric.sold_count)} sold | ${fmtNumber(metric.pass_in_count)} passed in | ${fmtNumber(metric.withdrawn_count)} withdrawn</small>`
    : hasDashboardMatch
      ? `<span class="map-list-label">Hover detail</span>
      <strong>${escapeHtml(label)}</strong>
      <small>No matching records under the current filters.</small>
      <small>Click to filter to ${escapeHtml(title(boundary))}.</small>`
      : `<span class="map-list-label">Hover detail</span>
      <strong>${escapeHtml(label)}</strong>
      <small>Boundary context only.</small>
      <small>This suburb/locality is in the ABS boundary layer but is not matched to a dashboard suburb filter.</small>`;
}

function handleMapBoundaryHover(label, boundary, layer, metricJson, hasDashboardMatch, mapKey) {
  showCouncilMapDetail(label, boundary, layer, metricJson, hasDashboardMatch);
  setHoveredMapBoundary(mapKey);
}

function setHoveredMapBoundary(mapKey) {
  for (const path of document.querySelectorAll(".council-map-area.hover-linked")) {
    path.classList.remove("hover-linked");
  }
  if (!mapKey) return;
  const target = document.querySelector(`.council-map-area[data-map-key="${cssEscape(mapKey)}"]`);
  if (target) target.classList.add("hover-linked");
}

function clearMapBoundaryHover() {
  setHoveredMapBoundary("");
}

function cssEscape(value) {
  if (window.CSS?.escape) return CSS.escape(value);
  return String(value || "").replace(/["\\]/g, "\\$&");
}

function jsString(value) {
  return JSON.stringify(String(value || ""));
}

function jsArg(value) {
  return escapeHtml(jsString(value));
}

function setMapLayer(layer) {
  state.mapLayer = layer === "council" ? "council" : "suburb";
  state.councilMapViewBox = null;
  renderCouncilMap();
}

function selectBoundaryFromMap(layer, boundary, city) {
  if (layer === "suburb") {
    state.filters.council = "ALL";
    state.filters.suburbs = boundary ? [suburbBoundaryKey(city, boundary)] : [];
    const councilSelect = byId("councilFilter");
    if (councilSelect) councilSelect.value = "ALL";
    refreshSuburbFilter();
    render();
    return;
  }
  selectCouncilFromMap(boundary);
}

function selectCouncilFromMap(council) {
  state.filters.council = council || "ALL";
  state.filters.suburbs = [];
  const select = byId("councilFilter");
  if (select) select.value = state.filters.council;
  refreshSuburbFilter();
  render();
}

function withinDistanceRange(item, category, rangeValue) {
  if (!rangeValue || rangeValue === "ANY") return true;
  const distance = displayDistanceValue(item, category);
  if (!Number.isFinite(distance)) return false;
  const [min, max] = distanceRangeBounds(rangeValue);
  if (min !== null && distance < min) return false;
  if (max !== null && distance > max) return false;
  return true;
}

function distanceRangeBounds(value) {
  if (value === "0-1") return [0, 1];
  if (value === "1-2") return [1, 2];
  if (value === "2-5") return [2, 5];
  if (value === "5+") return [5, null];
  return [null, null];
}

function normalizeSearchValue(value) {
  return String(value || "").trim().toLowerCase();
}

function resultCategories(records) {
  return unique(records.map((item) => item.result)).sort((a, b) => resultRank(a) - resultRank(b) || a.localeCompare(b));
}

function resultRank(result) {
  const index = DOMAIN_RESULT_ORDER.indexOf(result);
  return index === -1 ? DOMAIN_RESULT_ORDER.length : index;
}

function resultClass(result) {
  return normalizeSearchValue(result).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "unknown";
}

function renderAuctionRows() {
  const latest = filteredAuctionSummaries();
  const emptySummary = hasRecordOnlyFilter()
    ? "City summaries do not include Domain result, suburb, or dwelling detail. Use the row-level records for those filters."
    : "No auction summary data loaded.";
  byId("auctionCards").innerHTML = latest.map(renderAuctionCard).join("");
  const rows = latest.map((item) => {
    const source = item.source_url
      ? `<a href="${escapeHtml(item.source_url)}" target="_blank" rel="noreferrer">${escapeHtml(item.source || "Source")}</a>`
      : escapeHtml(item.source || "n/a");
    return `<tr>
      <td>${title(item.city)}<span class="subtext">${source}</span></td>
      <td>${escapeHtml(item.week_start)} to ${escapeHtml(item.week_end)}<span class="subtext">Updated ${escapeHtml(item.updated_at || "n/a")}</span></td>
      <td><strong>${escapeHtml(item.clearance_rate_pct ?? "n/a")}%</strong></td>
      <td>${fmtNumber(item.successful_auctions)}</td>
      <td>${fmtNumber(item.failed_auctions)}<span class="subtext">Passed in</span></td>
      <td>${fmtNumber(item.withdrawn)}</td>
      <td>${fmtNumber(item.auctions_reported)} / ${fmtNumber(item.auctions_scheduled)}</td>
      <td>${fmtMoney(item.median_auction_price)}<span class="subtext">Total ${fmtMoney(item.total_sales)}</span></td>
    </tr>`;
  });
  byId("auctionRows").innerHTML = rows.join("") || `<tr><td colspan="8">${emptySummary}</td></tr>`;
}

function renderAuctionCard(item) {
  return `<article class="auction-card">
    <div class="auction-card-header">
      <div>
        <h3>${title(item.city)}</h3>
        <p>${escapeHtml(item.week_start)} to ${escapeHtml(item.week_end)} | ${escapeHtml(item.source || "Source")}</p>
      </div>
      <div class="auction-rate">${escapeHtml(item.clearance_rate_pct ?? "n/a")}%</div>
    </div>
    <div class="auction-stat-grid">
      <div class="auction-stat"><span>Successful</span><strong>${fmtNumber(item.successful_auctions)}</strong></div>
      <div class="auction-stat"><span>Failed</span><strong>${fmtNumber(item.failed_auctions)}</strong></div>
      <div class="auction-stat"><span>Withdrawn</span><strong>${fmtNumber(item.withdrawn)}</strong></div>
      <div class="auction-stat"><span>Reported</span><strong>${fmtNumber(item.auctions_reported)}</strong></div>
    </div>
    <p>Median auction price ${fmtMoney(item.median_auction_price)}. Scheduled ${fmtNumber(item.auctions_scheduled)}; total sales ${fmtMoney(item.total_sales)}.</p>
  </article>`;
}

function renderSourceComparison() {
  const rows = filteredSourceComparisonRows();
  byId("sourceComparisonRows").innerHTML = rows.map(renderSourceComparisonRow).join("")
    || `<tr><td colspan="7">No independent source comparison rows loaded.</td></tr>`;
}

function filteredSourceComparisonRows() {
  const rows = state.snapshot.auction_verification?.market_sources || [];
  if (hasRecordOnlyFilter()) return [];
  return rows.filter((item) => {
    if (state.filters.city !== "ALL" && item.city !== state.filters.city) return false;
    return auctionMonthMatches(item);
  });
}

function renderSourceComparisonRow(item) {
  const source = item.source_url
    ? `<a href="${escapeHtml(item.source_url)}" target="_blank" rel="noreferrer">${escapeHtml(item.source || "Source")}</a>`
    : escapeHtml(item.source || "n/a");
  const role = item.role === "primary" ? "Domain feed" : escapeHtml(item.source_scope || "independent");
  const reported = `${fmtNumber(item.auctions_reported)} / ${fmtNumber(item.auctions_scheduled)}`;
  const soldFailed = `${fmtNumber(item.successful_auctions)} / ${fmtNumber(item.failed_auctions)}`;
  return `<tr>
    <td>${source}<span class="subtext">${role}</span></td>
    <td>${title(item.city)}<span class="subtext">${escapeHtml(item.week_end)}${sourceWeekLabel(item)}</span></td>
    <td><strong>${escapeHtml(item.clearance_rate_pct ?? "n/a")}%</strong>${renderDelta(item.clearance_rate_pct_delta, "%")}</td>
    <td>${reported}${renderDelta(item.auctions_reported_delta, "")}</td>
    <td>${soldFailed}${renderDelta(item.successful_auctions_delta, "")}</td>
    <td>${fmtMoney(item.median_auction_price)}${renderDelta(item.median_auction_price_delta, "", true)}</td>
    <td>${escapeHtml(item.notes || item.comparison_status || "")}</td>
  </tr>`;
}

function sourceWeekLabel(item) {
  if (!item.source_week_end || item.source_week_end === item.week_end) return "";
  return ` | source ${escapeHtml(item.source_week_end)}`;
}

function renderDelta(delta, suffix, asMoney = false) {
  if (!Number.isFinite(delta)) return "";
  const className = delta > 0 ? "delta-pos" : delta < 0 ? "delta-neg" : "delta-neutral";
  const sign = delta > 0 ? "+" : "";
  const value = asMoney ? fmtMoney(Math.abs(delta)).replace("$", "") : Number(delta).toLocaleString("en-AU");
  return `<span class="subtext ${className}">${sign}${asMoney ? "$" : ""}${value}${escapeHtml(suffix)} vs Domain</span>`;
}

function renderPriceTrends() {
  const history = state.auctionHistory;
  const rows = filteredPriceTrendRows();
  byId("priceTrendContext").textContent = `${trendFilterContext()} weekly sold-price metrics from saved auction records.`;
  renderTrendChart();
  byId("priceTrendRows").innerHTML = rows.map(renderPriceTrendRow).join("")
    || `<tr><td colspan="6">${history ? "No price trend rows match the current market filters yet." : "No auction history file loaded yet."}</td></tr>`;
  renderSuburbMovements();
}

function renderMarketTrends() {
  byId("marketTrendContext").textContent = `${trendFilterContext()} weekly clearance rate and sold count from saved auction records.`;
  renderMarketTrendChart();
}

function marketTrendRows() {
  const groups = new Map();
  for (const fact of filteredHistoryFacts()) {
    if (!fact.week_end) continue;
    if (!groups.has(fact.week_end)) groups.set(fact.week_end, []);
    groups.get(fact.week_end).push(fact);
  }
  return [...groups.entries()]
    .map(([weekEnd, facts]) => metricRowFromFacts(weekEnd, state.filters.city, "Filtered records", facts))
    .sort((a, b) => String(a.week_end).localeCompare(String(b.week_end)));
}

function renderMarketTrendChart() {
  const target = byId("marketTrendChart");
  if (!state.auctionHistory) {
    target.innerHTML = `<div class="empty-state">Auction history will appear after the next dashboard build.</div>`;
    return;
  }
  const rows = marketTrendRows().filter((item) => Number.isFinite(item.clearance_rate_pct) || Number.isFinite(item.sold_count));
  if (!rows.length) {
    target.innerHTML = `<div class="empty-state">No clearance or sold-count values match the current market filters.</div>`;
    return;
  }

  const width = 760;
  const height = 276;
  const margin = { top: 34, right: 78, bottom: 48, left: 78 };
  const plotWidth = width - margin.left - margin.right;
  const plotHeight = height - margin.top - margin.bottom;
  const weeks = rows.map((item) => item.week_end);
  const maxSold = Math.max(...rows.map((item) => item.sold_count || 0), 1);
  const soldPadding = Math.max(Math.ceil(maxSold * 0.08), 1);
  const soldMax = maxSold + soldPadding;
  const pctMin = 50;
  const pctTicks = [100, 90, 80, 70, 60, 50];
  const soldTicks = [soldMax, soldMax / 2, 0];
  const xFor = (week) => {
    if (weeks.length === 1) return margin.left + plotWidth / 2;
    return margin.left + (weeks.indexOf(week) / (weeks.length - 1)) * plotWidth;
  };
  const yPct = (value) => {
    const clamped = Math.max(pctMin, Math.min(100, value));
    return margin.top + ((100 - clamped) / (100 - pctMin)) * plotHeight;
  };
  const ySold = (value) => margin.top + ((soldMax - value) / soldMax) * plotHeight;
  const linePath = (points, yFor) => points
    .map((point, index) => `${index ? "L" : "M"} ${xFor(point.week_end).toFixed(1)} ${yFor(point.value).toFixed(1)}`)
    .join(" ");
  const clearancePoints = rows
    .filter((item) => Number.isFinite(item.clearance_rate_pct))
    .map((item) => ({ week_end: item.week_end, value: item.clearance_rate_pct }));
  const soldPoints = rows
    .filter((item) => Number.isFinite(item.sold_count))
    .map((item) => ({ week_end: item.week_end, value: item.sold_count }));

  const grid = pctTicks.map((tick) => {
    const y = yPct(tick);
    return `<g>
      <line class="chart-grid" x1="${margin.left}" x2="${width - margin.right}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}"></line>
      <text class="chart-axis" x="${margin.left - 10}" y="${(y + 4).toFixed(1)}" text-anchor="end">${tick}%</text>
    </g>`;
  }).join("");
  const soldAxis = soldTicks.map((tick) => {
    const y = ySold(tick);
    return `<text class="chart-axis chart-axis-secondary" x="${width - margin.right + 10}" y="${(y + 4).toFixed(1)}">${escapeHtml(fmtNumber(Math.round(tick)))}</text>`;
  }).join("");
  const xLabels = thinAxisTicks(weeks, 10).map((week) => {
    const x = xFor(week);
    return `<text class="chart-axis" x="${x.toFixed(1)}" y="${height - 24}" text-anchor="middle">${escapeHtml(monthAxisLabel(week))}</text>`;
  }).join("");
  const clearancePath = clearancePoints.length > 1
    ? `<path class="chart-line" d="${linePath(clearancePoints, yPct)}" stroke="#2457a6"></path>`
    : "";
  const soldColor = "#b66a1b";
  const soldPath = soldPoints.length > 1
    ? `<path class="chart-line chart-line-dashed" d="${linePath(soldPoints, ySold)}" stroke="${soldColor}"></path>`
    : "";
  const axisNote = weeks.length === 1
    ? `<text class="chart-note" x="${width - margin.right}" y="${height - 12}" text-anchor="end">One saved auction week</text>`
    : "";

  target.innerHTML = `<svg viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="marketTrendChartTitle">
    <title id="marketTrendChartTitle">Weekly clearance rate and sold count trend</title>
    <g class="chart-legend" transform="translate(${margin.left}, 18)">
      <rect width="10" height="10" rx="2" fill="#2457a6"></rect>
      <text x="16" y="10">Clearance rate</text>
    </g>
    <g class="chart-legend" transform="translate(${margin.left + 170}, 18)">
      <rect width="10" height="10" rx="2" fill="${soldColor}"></rect>
      <text x="16" y="10">Sold count</text>
    </g>
    ${grid}
    ${soldAxis}
    <line class="chart-axis-line" x1="${margin.left}" x2="${width - margin.right}" y1="${height - margin.bottom}" y2="${height - margin.bottom}"></line>
    <line class="chart-axis-line" x1="${margin.left}" x2="${margin.left}" y1="${margin.top}" y2="${height - margin.bottom}"></line>
    <line class="chart-axis-line" x1="${width - margin.right}" x2="${width - margin.right}" y1="${margin.top}" y2="${height - margin.bottom}"></line>
    ${xLabels}
    ${clearancePath}
    ${soldPath}
    ${axisNote}
  </svg>`;
}

function filteredPriceTrendRows() {
  return historyMetricRows()
    .sort((a, b) => String(b.week_end).localeCompare(String(a.week_end)) || String(a.city).localeCompare(String(b.city)))
    .slice(0, 12);
}

function historyMetricRows() {
  const facts = filteredHistoryFacts();
  const groups = new Map();
  for (const fact of facts) {
    if (!fact.week_end) continue;
    const group = trendGroupForFact(fact);
    const key = `${fact.week_end}|${group.key}`;
    if (!groups.has(key)) {
      groups.set(key, {
        week_end: fact.week_end,
        city: fact.city || "",
        market_label: group.label,
        facts: [],
      });
    }
    groups.get(key).facts.push(fact);
  }
  return [...groups.values()].map((group) => metricRowFromFacts(group.week_end, group.city, group.market_label, group.facts));
}

function filteredHistoryFacts() {
  const facts = state.auctionHistory?.facts || [];
  const { city, outcome, dwelling, search } = state.filters;
  const term = search.trim().toLowerCase();
  const baseFacts = facts.filter((item) => {
    if (city !== "ALL" && item.city !== city) return false;
    if (!auctionMonthMatches(item)) return false;
    if (!councilMatches(item)) return false;
    if (!suburbMatches(item)) return false;
    if (outcome !== "ALL" && item.result !== outcome) return false;
    if (dwelling !== "ALL" && item.dwelling_type !== dwelling) return false;
    if (!bedroomMatches(item)) return false;
    if (!withinDistanceRange(item, "station", state.filters.stationRange)) return false;
    if (!withinDistanceRange(item, "shopping_centre", state.filters.shoppingRange)) return false;
    if (!withinDistanceRange(item, "grocery", state.filters.groceryRange)) return false;
    if (!withinDistanceRange(item, "school", state.filters.schoolRange)) return false;
    return true;
  });
  if (!term) return baseFacts;
  const normalizedTerm = normalizeSearchValue(term);
  const exactSuburbExists = baseFacts.some((item) => normalizeSearchValue(item.suburb) === normalizedTerm);
  return baseFacts.filter((item) => {
    if (exactSuburbExists) return normalizeSearchValue(item.suburb) === normalizedTerm;
    const haystack = [
      item.address,
      item.suburb,
      item.council,
      item.auction_month,
      item.sold_month,
      item.source,
      item.result,
      item.verification_status,
      item.price,
    ].join(" ").toLowerCase();
    return haystack.includes(term);
  });
}

function trendGroupForFact(fact) {
  if (hasSuburbFilter() || selectedSearchTrendSuburb()) {
    const suburb = fact.suburb || "Unknown suburb";
    return {
      key: `suburb|${fact.city || ""}|${suburb}`,
      label: `${title(suburb)}, ${title(fact.city)}`,
    };
  }
  const council = councilName(fact);
  if (state.filters.council !== "ALL") {
    const label = state.filters.council === MISSING_COUNCIL_VALUE ? "Missing council" : title(council);
    return {
      key: `council|${fact.city || ""}|${council || MISSING_COUNCIL_VALUE}`,
      label: `${label}, ${title(fact.city)}`,
    };
  }
  return {
    key: `city|${fact.city || ""}`,
    label: title(fact.city),
  };
}

function metricRowFromFacts(weekEnd, city, marketLabel, facts) {
  const successful = facts.filter((item) => item.outcome === "success");
  const failed = facts.filter((item) => item.outcome === "fail");
  const prices = successful
    .map((item) => item.price)
    .filter((value) => Number.isFinite(value))
    .sort((a, b) => a - b);
  const resultCounts = {};
  for (const fact of facts) {
    const result = fact.result || "Unknown";
    resultCounts[result] = (resultCounts[result] || 0) + 1;
  }
  const clearanceDenominator = successful.length + failed.length;
  return {
    week_end: weekEnd,
    city,
    market_label: marketLabel,
    suburb: marketLabel,
    dwelling_type: state.filters.dwelling === "ALL" ? "ALL" : state.filters.dwelling,
    bedroom_bucket: "ALL",
    auction_count: facts.length,
    sold_count: successful.length,
    priced_sold_count: prices.length,
    failed_count: failed.length,
    clearance_rate_pct: clearanceDenominator ? roundOne((successful.length / clearanceDenominator) * 100) : null,
    median_price: percentileNumber(prices, 0.5),
    p25_price: percentileNumber(prices, 0.25),
    p75_price: percentileNumber(prices, 0.75),
    result_counts: resultCounts,
  };
}

function renderTrendChart() {
  const target = byId("trendChart");
  const series = trendChartSeries();
  const points = series.flatMap((item) => item.points);
  if (!state.auctionHistory) {
    target.innerHTML = `<div class="empty-state">Auction history will appear after the next dashboard build.</div>`;
    return;
  }
  if (!points.length) {
    target.innerHTML = `<div class="empty-state">No median sold-price values match the current market filters.</div>`;
    return;
  }

  const width = 760;
  const height = 276;
  const margin = { top: 34, right: 28, bottom: 48, left: 78 };
  const plotWidth = width - margin.left - margin.right;
  const plotHeight = height - margin.top - margin.bottom;
  const weeks = unique(points.map((item) => item.week_end)).sort();
  const prices = points.map((item) => item.median_price).filter((value) => Number.isFinite(value));
  const rawMin = Math.min(...prices);
  const rawMax = Math.max(...prices);
  const padding = Math.max((rawMax - rawMin) * 0.12, rawMax * 0.05, 1);
  const yMin = rawMin === rawMax ? Math.max(0, rawMin - padding) : Math.max(0, rawMin - padding);
  const yMax = rawMin === rawMax ? rawMax + padding : rawMax + padding;
  const yTicks = [yMax, (yMin + yMax) / 2, yMin];
  const colors = ["#2457a6", "#2f7d57", "#b66a1b", "#287d89"];
  const xFor = (week) => {
    if (weeks.length === 1) return margin.left + plotWidth / 2;
    return margin.left + (weeks.indexOf(week) / (weeks.length - 1)) * plotWidth;
  };
  const yFor = (price) => margin.top + ((yMax - price) / (yMax - yMin)) * plotHeight;
  const axisNote = weeks.length === 1
    ? `<text class="chart-note" x="${width - margin.right}" y="${height - 12}" text-anchor="end">One saved auction week</text>`
    : "";

  const grid = yTicks.map((tick) => {
    const y = yFor(tick);
    return `<g>
      <line class="chart-grid" x1="${margin.left}" x2="${width - margin.right}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}"></line>
      <text class="chart-axis" x="${margin.left - 10}" y="${(y + 4).toFixed(1)}" text-anchor="end">${escapeHtml(fmtCompactMoney(tick))}</text>
    </g>`;
  }).join("");
  const xLabels = thinAxisTicks(weeks, 10).map((week) => {
    const x = xFor(week);
    return `<text class="chart-axis" x="${x.toFixed(1)}" y="${height - 24}" text-anchor="middle">${escapeHtml(monthAxisLabel(week))}</text>`;
  }).join("");
  const lines = series.map((item, index) => {
    const color = colors[index % colors.length];
    const seriesPoints = item.points
      .slice()
      .sort((a, b) => String(a.week_end).localeCompare(String(b.week_end)));
    const path = seriesPoints.length > 1
      ? `<path class="chart-line" d="${seriesPoints.map((point, pointIndex) => `${pointIndex ? "L" : "M"} ${xFor(point.week_end).toFixed(1)} ${yFor(point.median_price).toFixed(1)}`).join(" ")}" stroke="${color}"></path>`
      : "";
    return path;
  }).join("");
  const legend = series.map((item, index) => {
    const color = colors[index % colors.length];
    const x = margin.left + (index % 3) * 185;
    const y = 18 + Math.floor(index / 3) * 18;
    return `<g class="chart-legend" transform="translate(${x}, ${y})">
      <rect width="10" height="10" rx="2" fill="${color}"></rect>
      <text x="16" y="10">${escapeHtml(item.label)}</text>
    </g>`;
  }).join("");

  target.innerHTML = `<svg viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="trendChartTitle">
    <title id="trendChartTitle">Weekly median sold price trend</title>
    ${legend}
    ${grid}
    <line class="chart-axis-line" x1="${margin.left}" x2="${width - margin.right}" y1="${height - margin.bottom}" y2="${height - margin.bottom}"></line>
    <line class="chart-axis-line" x1="${margin.left}" x2="${margin.left}" y1="${margin.top}" y2="${height - margin.bottom}"></line>
    ${xLabels}
    ${lines}
    ${axisNote}
  </svg>`;
}

function trendChartSeries() {
  const rows = historyMetricRows();
  const labels = unique(rows.map((item) => item.market_label)).sort();
  return labels
    .map((label) => seriesFromRows(`${label} median`, rows.filter((item) => item.market_label === label)))
    .filter((item) => item.points.length);
}

function seriesFromRows(label, rows) {
  return {
    label,
    points: rows
      .filter((item) => Number.isFinite(item.median_price))
      .map((item) => ({
        week_end: item.week_end,
        median_price: item.median_price,
        priced_sold_count: item.priced_sold_count,
      })),
  };
}

function fmtCompactMoney(value) {
  if (!Number.isFinite(value)) return "n/a";
  if (Math.abs(value) >= 1_000_000) {
    const millions = value / 1_000_000;
    return `$${millions.toFixed(millions >= 10 ? 1 : 2).replace(/\.?0+$/, "")}m`;
  }
  if (Math.abs(value) >= 1_000) return `$${Math.round(value / 1_000).toLocaleString("en-AU")}k`;
  return fmtMoney(value);
}

function shortWeekLabel(value) {
  const text = String(value || "");
  return text.length >= 10 ? text.slice(5, 10) : text;
}

function monthAxisLabel(value) {
  const text = String(value || "");
  if (!/^\d{4}-\d{2}/.test(text)) return shortWeekLabel(text);
  const date = new Date(`${text.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return text.slice(0, 7);
  return date.toLocaleDateString("en-AU", { month: "short", year: "2-digit", timeZone: "UTC" });
}

// Thin a long week list down to a readable set of evenly-spaced axis ticks
// (keeps the first and last week), so 250 weekly points don't render 250
// overlapping x-axis labels.
function thinAxisTicks(weeks, maxTicks) {
  if (weeks.length <= maxTicks) return weeks.slice();
  const step = Math.ceil(weeks.length / maxTicks);
  const picked = [];
  for (let i = 0; i < weeks.length; i += step) picked.push(weeks[i]);
  const last = weeks[weeks.length - 1];
  if (picked[picked.length - 1] !== last) picked.push(last);
  return picked;
}

function selectedSearchTrendSuburb() {
  const term = normalizeSearchValue(state.filters.search);
  if (!term) return "";
  const records = (state.snapshot.auction_records || []).filter((item) => {
    if (state.filters.city !== "ALL" && item.city !== state.filters.city) return false;
    if (!councilMatches(item)) return false;
    if (!suburbMatches(item)) return false;
    if (state.filters.dwelling !== "ALL" && item.dwelling_type !== state.filters.dwelling) return false;
    if (!bedroomMatches(item)) return false;
    return auctionMonthMatches(item);
  });
  const match = records.find((item) => normalizeSearchValue(item.suburb) === term);
  return match ? match.suburb : "";
}

function trendFilterContext() {
  const pieces = [];
  if (state.filters.auctionMonth !== "ALL") pieces.push(formatMonth(state.filters.auctionMonth));
  pieces.push(state.filters.city === "ALL" ? "All cities" : title(state.filters.city));
  if (state.filters.council === MISSING_COUNCIL_VALUE) {
    pieces.push("Missing council");
  } else if (state.filters.council !== "ALL") {
    pieces.push(title(state.filters.council));
  }
  if (hasSuburbFilter()) pieces.push(suburbFilterSummary());
  if (state.filters.dwelling !== "ALL") pieces.push(title(state.filters.dwelling));
  if (state.filters.bedroom !== "ALL") pieces.push(`${state.filters.bedroom} bed`);
  if (state.filters.outcome !== "ALL") pieces.push(state.filters.outcome);
  if (state.filters.search.trim()) pieces.push(`Search: ${state.filters.search.trim()}`);
  return pieces.join(" | ");
}

function suburbFilterSummary() {
  const labels = selectedSuburbKeys().map(suburbFilterLabel);
  if (labels.length <= 2) return labels.join(", ");
  return `${labels.slice(0, 2).join(", ")} +${labels.length - 2} suburbs`;
}

function renderPriceTrendRow(item) {
  const market = item.market_label || (item.suburb === "ALL" ? title(item.city) : `${title(item.suburb)}, ${title(item.city)}`);
  return `<tr>
    <td>${escapeHtml(item.week_end)}</td>
    <td>${escapeHtml(market)}<span class="subtext">${escapeHtml(item.dwelling_type)} | ${escapeHtml(item.bedroom_bucket)}</span></td>
    <td><strong>${fmtMoney(item.median_price)}</strong></td>
    <td>${fmtMoney(item.p25_price)} / ${fmtMoney(item.p75_price)}</td>
    <td>${fmtNumber(item.priced_sold_count)}<span class="subtext">${fmtNumber(item.sold_count)} sold; ${fmtNumber(item.auction_count)} auctions</span></td>
    <td>${renderResultMix(item)}</td>
  </tr>`;
}

function renderResultMix(item) {
  const counts = item.result_counts || {};
  const parts = Object.entries(counts)
    .sort(([a], [b]) => resultRank(a) - resultRank(b) || a.localeCompare(b))
    .slice(0, 4)
    .map(([result, count]) => `${result}: ${fmtNumber(count)}`);
  return parts.length ? escapeHtml(parts.join("; ")) : "n/a";
}

function renderSuburbMovements() {
  const history = state.auctionHistory;
  const movements = (history?.suburb_movements || [])
    .filter((item) => {
      if (state.filters.city !== "ALL" && item.city !== state.filters.city) return false;
      if (state.filters.auctionMonth !== "ALL" && monthFromDate(item.current_week) !== state.filters.auctionMonth) return false;
      return true;
    })
    .slice(0, 5);
  if (!history) {
    byId("suburbMovement").innerHTML = `<div class="empty-state">Auction history will appear after the next dashboard build.</div>`;
    return;
  }
  if (!movements.length) {
    byId("suburbMovement").innerHTML = `<div class="empty-state">Legacy diagnostic suburb comparisons need at least two weeks with ${fmtNumber(history.min_sample_size || 5)} priced sales per suburb.</div>`;
    return;
  }
  byId("suburbMovement").innerHTML = movements.map((item) => {
    const delta = item.median_price_delta || 0;
    const className = delta >= 0 ? "delta-pos" : "delta-neg";
    const pct = Number.isFinite(item.median_price_delta_pct) ? ` (${item.median_price_delta_pct > 0 ? "+" : ""}${item.median_price_delta_pct}%)` : "";
    return `<div class="movement-item">
      <div class="movement-head">
        <span>${title(item.suburb)}, ${title(item.city)}</span>
        <strong class="${className}">${delta >= 0 ? "+" : "-"}${fmtMoney(Math.abs(delta))}${escapeHtml(pct)}</strong>
      </div>
      <span class="subtext">${escapeHtml(item.previous_week)} to ${escapeHtml(item.current_week)} | ${fmtNumber(item.current_priced_sold_count)} priced sales</span>
    </div>`;
  }).join("");
}

function renderAuctionRecordSections() {
  const allRecords = state.snapshot.auction_records || [];
  if (!allRecords.length) {
    byId("auctionRecordSections").innerHTML = `<div class="empty-state">${emptyRecordMessage()}</div>`;
    return;
  }

  const records = filteredAuctionRecords();
  if (!records.length) {
    byId("auctionRecordSections").innerHTML = `<div class="empty-state">No auction records match the current filters.</div>`;
    return;
  }

  const results = state.filters.outcome === "ALL"
    ? resultCategories(records)
    : resultCategories(records).filter((result) => result === state.filters.outcome);
  const sections = results
    .map((result) => {
      const grouped = records
        .filter((item) => item.result === result)
        .sort(compareAuctionRecords);
      return renderRecordSection(result, grouped);
    })
    .filter(Boolean);

  byId("auctionRecordSections").innerHTML = sections.join("") || `<div class="empty-state">No Domain result categories match the current filters.</div>`;
}

function emptyRecordMessage() {
  const summary = cityAuctionSummaries()
    .map((item) => `${title(item.city)} has ${fmtNumber(item.successful_auctions)} successful, ${fmtNumber(item.failed_auctions)} failed, and ${fmtNumber(item.withdrawn)} withdrawn/postponed outcomes in the summary feed.`)
    .join(" ");
  const filterContext = hasRecordOnlyFilter()
    ? "Suburb and dwelling search require row-level auction records."
    : "Add the Sydney rows to data/input/auction_records.csv to show the categorized price list.";
  return `No row-level auction records are loaded yet. ${filterContext} ${escapeHtml(summary)}`;
}

function renderRecordSection(result, records) {
  if (!records.length) return "";
  const className = resultClass(result);
  const shown = records.slice(0, RECORD_RENDER_CAP);
  const capNote = records.length > shown.length
    ? `<p class="record-cap-note">Showing the first ${shown.length.toLocaleString("en-AU")} of ${records.length.toLocaleString("en-AU")} records. Refine the filters (city, council, suburb, result) or open the inspector to see the full list.</p>`
    : "";
  return `<section class="record-category">
    <div class="record-category-header">
      <h3>${escapeHtml(result)}</h3>
      <span class="status-pill ${escapeHtml(className)}">${records.length.toLocaleString("en-AU")} records</span>
    </div>
    ${capNote}
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Address</th>
            <th>Suburb</th>
            <th>Council</th>
            <th>Type</th>
            <th>Area</th>
            <th>Price</th>
            <th>Sold month</th>
            <th>Result</th>
            <th>Buyer context</th>
            <th>Source</th>
            <th>Agency</th>
          </tr>
        </thead>
        <tbody>${shown.map(renderRecordRow).join("")}</tbody>
      </table>
    </div>
  </section>`;
}

function renderRecordRow(item) {
  const link = item.url
    ? `<a href="${escapeHtml(item.url)}" target="_blank" rel="noreferrer">${escapeHtml(item.address)}</a>`
    : escapeHtml(item.address);
  const beds = item.bedrooms ? `${item.bedrooms} bed` : "Beds n/a";
  const agent = item.agent ? `<span class="subtext">${escapeHtml(item.agent)}</span>` : "";
  const council = item.council || item.lga;
  return `<tr>
    <td>${link}</td>
    <td>${title(item.suburb)}<span class="subtext">${title(item.city)}</span></td>
    <td>${council ? title(council) : "n/a"}</td>
    <td>${title(item.dwelling_type)}<span class="subtext">${beds}</span></td>
    <td>${renderArea(item)}</td>
    <td><strong>${fmtMoney(item.price)}</strong></td>
    <td>${formatSoldMonth(item.sold_month)}</td>
    <td><span class="status-pill ${escapeHtml(resultClass(item.result))}">${escapeHtml(item.result)}</span></td>
    <td>${renderBuyerContext(item)}</td>
    <td>${renderVerificationBadge(item)}${renderVerificationSources(item)}</td>
    <td>${escapeHtml(item.agency || item.source || "n/a")}${agent}</td>
  </tr>`;
}

function renderArea(item) {
  const dwelling = normalizeSearchValue(item.dwelling_type);
  const lines = [];
  if (dwelling === "house") {
    lines.push(areaLine("Total", item.total_area_sqm || item.land_area_sqm));
    lines.push(areaLine("House", item.building_area_sqm || item.house_area_sqm));
  } else if (dwelling === "townhouse") {
    lines.push(areaLine("Total", item.total_area_sqm || item.land_area_sqm));
    lines.push(areaLine("Townhouse", item.building_area_sqm || item.house_area_sqm));
  } else if (dwelling === "unit" || dwelling === "apartment" || dwelling === "studio") {
    lines.push(areaLine("Area", item.apartment_area_sqm || item.building_area_sqm || item.area_sqm));
    lines.push(areaLine("Land", item.land_area_sqm || item.total_area_sqm));
  } else {
    lines.push(areaLine("Area", item.area_sqm || item.total_area_sqm || item.building_area_sqm || item.apartment_area_sqm));
  }
  const visible = lines.filter(Boolean);
  return visible.length ? `<div class="area-context">${visible.join("")}${renderAreaSource(item)}</div>` : `<span class="subtext">${escapeHtml(areaUnavailableText(item))}</span>`;
}

function areaUnavailableText(item) {
  if (item.area_missing_reason) return item.area_missing_reason;
  if (item.area_source_type === "manual_review_required") return "Needs paid/manual review";
  const dwelling = normalizeSearchValue(item.dwelling_type);
  if (dwelling === "unit" || dwelling === "apartment" || dwelling === "studio") return "Apartment internal area unavailable";
  if (item.area_source_type === "cadastre_parcel") return "Parcel area unavailable";
  return "No exact public source";
}

function renderAreaSource(item) {
  const provider = item.area_source_provider;
  const type = areaSourceTypeLabel(item.area_source_type || item.area_confidence);
  if (!provider && !type) return "";
  const label = [provider, type].filter(Boolean).join(" | ");
  const body = item.area_source_url
    ? `<a href="${escapeHtml(item.area_source_url)}" target="_blank" rel="noreferrer">${escapeHtml(label)}</a>`
    : escapeHtml(label);
  return `<span class="area-source">${body}</span>`;
}

function areaSourceTypeLabel(value) {
  const type = normalizeSearchValue(value);
  if (type === "cadastre_parcel" || type === "cadastre_parcel_area") return "cadastre parcel";
  if (type === "property_profile") return "property profile";
  if (type === "listing_page") return "listing page";
  if (type === "imported_area_source") return "area source";
  if (type === "public_property_page" || type === "exact_public_page") return "exact public page";
  return "";
}

function areaLine(label, value) {
  if (!Number.isFinite(value)) return "";
  return `<span><strong>${escapeHtml(label)}</strong> ${fmtArea(value)}</span>`;
}

function fmtArea(value) {
  if (!Number.isFinite(value)) return "n/a";
  const rounded = Number.isInteger(value) ? value : Number(value.toFixed(1));
  return `${rounded.toLocaleString("en-AU")} sqm`;
}

function renderBuyerContext(item) {
  const lines = [
    contextLine("Train", item.nearest_station_name, item, "station"),
    contextLine("Centre", item.nearest_shopping_centre_name, item, "shopping_centre"),
    contextLine("Groceries", item.nearest_grocery_name, item, "grocery"),
    contextLine("School", item.nearest_school_name, item, "school"),
  ].filter(Boolean);
  return lines.length ? `<div class="buyer-context">${lines.join("")}</div>` : `<span class="subtext">${distanceUnavailableText(item)}</span>`;
}

function distanceUnavailableText(item) {
  if (item.geocode_confidence === "missing" || !Number.isFinite(item.latitude) || !Number.isFinite(item.longitude)) {
    return "No geocode";
  }
  if (item.route_distance_status === "no_key") return "No route";
  return "No nearby reference";
}

function contextLine(label, name, item, category) {
  const distance = displayDistanceValue(item, category);
  if (!Number.isFinite(distance)) return "";
  const displayName = name ? ` ${name}` : "";
  const method = distanceMethodLabel(item, category);
  return `<span><strong>${escapeHtml(label)}</strong> ${fmtKm(distance)}${method}${escapeHtml(displayName)}</span>`;
}

function displayDistanceValue(item, category) {
  const fields = distanceFields(category);
  return Number.isFinite(item[fields.route]) ? item[fields.route] : item[fields.straight];
}

function distanceMethodLabel(item, category) {
  const fields = distanceFields(category);
  const method = item[fields.method] || (Number.isFinite(item[fields.route]) ? "walking_route_km" : "straight_line_km");
  if (method === "walking_route_km") return " walk";
  if (method === "walking_route_address_origin") return " walk, address";
  if (method === "straight_line_km") {
    if (item.geocode_confidence === "street_centroid") return " line, street";
    if (item.geocode_confidence === "suburb_centroid") return " line, suburb";
    return " line";
  }
  return "";
}

function distanceFields(category) {
  const fields = {
    station: ["nearest_station_distance_km", "nearest_station_route_distance_km", "nearest_station_distance_method"],
    shopping_centre: ["nearest_shopping_centre_distance_km", "nearest_shopping_centre_route_distance_km", "nearest_shopping_centre_distance_method"],
    grocery: ["nearest_grocery_distance_km", "nearest_grocery_route_distance_km", "nearest_grocery_distance_method"],
    school: ["nearest_school_distance_km", "nearest_school_route_distance_km", "nearest_school_distance_method"],
  }[category] || [];
  return { straight: fields[0], route: fields[1], method: fields[2] };
}

function fmtKm(value) {
  return Number.isFinite(value) ? `${Number(value).toFixed(value < 10 ? 1 : 0)} km` : "n/a";
}

function formatSoldMonth(value) {
  return formatMonth(value);
}

function formatMonth(value) {
  const text = String(value || "");
  if (!/^\d{4}-\d{2}$/.test(text)) return "n/a";
  const date = new Date(`${text}-01T00:00:00Z`);
  return date.toLocaleDateString("en-AU", { month: "short", year: "numeric", timeZone: "UTC" });
}

function renderVerificationBadge(item) {
  const status = item.verification_status || "Domain only";
  return `<span class="source-badge ${escapeHtml(resultClass(status))}">${escapeHtml(status)}</span>`;
}

function renderVerificationSources(item) {
  const verifications = item.source_verifications || [];
  if (!verifications.length) return `<span class="subtext">No independent match loaded</span>`;
  const summary = verifications
    .slice(0, 2)
    .map((verification) => `${verification.source}: ${verification.confidence}`)
    .join("; ");
  const more = verifications.length > 2 ? ` +${verifications.length - 2} more` : "";
  return `<span class="subtext">${escapeHtml(summary + more)}</span>`;
}

function compareAuctionRecords(a, b) {
  const direction = state.sort.direction === "asc" ? 1 : -1;
  const field = state.sort.field;
  const primary = compareSortValues(sortValue(a, field), sortValue(b, field), direction);
  if (primary) return primary;
  return a.suburb.localeCompare(b.suburb) || a.address.localeCompare(b.address);
}

function compareSortValues(a, b, direction) {
  if (typeof a === "number" || typeof b === "number") {
    const aMissing = !Number.isFinite(a);
    const bMissing = !Number.isFinite(b);
    if (aMissing && bMissing) return 0;
    if (aMissing) return 1;
    if (bMissing) return -1;
    return (a - b) * direction;
  }
  const aText = String(a || "");
  const bText = String(b || "");
  if (!aText && !bText) return 0;
  if (!aText) return 1;
  if (!bText) return -1;
  return aText.localeCompare(bText) * direction;
}

function sortValue(item, field) {
  if (field === "price") return Number.isFinite(item.price) ? item.price : NaN;
  if (field === "area") return primaryAreaValue(item);
  if (field === "bedrooms") return Number.isFinite(item.bedrooms) ? item.bedrooms : NaN;
  if (field === "buyer_fit") return buyerFitScore(item);
  if (field === "station_distance") return distanceSortValue(displayDistanceValue(item, "station"));
  if (field === "shopping_distance") return distanceSortValue(displayDistanceValue(item, "shopping_centre"));
  if (field === "grocery_distance") return distanceSortValue(displayDistanceValue(item, "grocery"));
  if (field === "school_distance") return distanceSortValue(displayDistanceValue(item, "school"));
  if (field === "council") return normalizeSearchValue(item.council || item.lga);
  if (field === "sold_month") return normalizeSearchValue(item.sold_month);
  return normalizeSearchValue(item[field]);
}

function primaryAreaValue(item) {
  const values = [
    item.area_sqm,
    item.total_area_sqm,
    item.apartment_area_sqm,
    item.building_area_sqm,
    item.land_area_sqm,
  ];
  return values.find((value) => Number.isFinite(value)) ?? NaN;
}

function distanceSortValue(value) {
  return Number.isFinite(value) ? value : NaN;
}

function buyerFitScore(item) {
  const scores = [
    distanceScore(displayDistanceValue(item, "station"), 0.8, 3.5),
    distanceScore(displayDistanceValue(item, "shopping_centre"), 1.2, 5),
    distanceScore(displayDistanceValue(item, "grocery"), 1, 4),
    distanceScore(displayDistanceValue(item, "school"), 1, 4),
  ];
  const valid = scores.filter((value) => Number.isFinite(value));
  if (!valid.length) return NaN;
  return Math.round(valid.reduce((total, value) => total + value, 0) / valid.length);
}

function distanceScore(distance, good, usable) {
  if (!Number.isFinite(distance)) return 35;
  if (distance <= good) return 100;
  if (distance >= usable) return 0;
  return Math.max(0, 100 * (1 - ((distance - good) / (usable - good))));
}

function renderSources() {
  const auctionSources = (state.snapshot.source_freshness || []).filter((item) => item.category === "auction" || item.category === "auction_verification");
  byId("sourceRows").innerHTML = auctionSources
    .map((item) => {
      const status = item.exists ? "Found" : "Missing";
      const name = String(item.path || "").split("/").slice(-3).join("/");
      return `<tr>
        <td>${escapeHtml(name)}${item.sample ? '<span class="subtext">sample</span>' : ""}</td>
        <td>${escapeHtml(item.kind || item.type || "")}</td>
        <td>${escapeHtml(item.row_count ?? "")}</td>
        <td><span class="pill">${status}</span></td>
        <td>${escapeHtml(item.modified_at || "")}</td>
      </tr>`;
    })
    .join("") || `<tr><td colspan="5">No auction sources loaded.</td></tr>`;
}

function wireEvents() {
  byId("reloadButton").addEventListener("click", () => loadSnapshot().catch(showError));
  byId("cityFilter").addEventListener("change", (event) => {
    state.filters.city = event.target.value;
    refreshCouncilFilter();
    refreshSuburbFilter();
    render();
  });
  byId("auctionMonthFilter").addEventListener("change", (event) => {
    state.filters.auctionMonth = event.target.value;
    refreshCouncilFilter();
    refreshSuburbFilter();
    render();
  });
  byId("councilFilter").addEventListener("change", (event) => {
    state.filters.council = event.target.value;
    refreshSuburbFilter();
    render();
  });
  byId("suburbFilter").addEventListener("change", (event) => {
    state.filters.suburbs = selectedMultiValues(event.target);
    render();
  });
  byId("outcomeFilter").addEventListener("change", (event) => {
    state.filters.outcome = event.target.value;
    render();
  });
  byId("dwellingFilter").addEventListener("change", (event) => {
    state.filters.dwelling = event.target.value;
    render();
  });
  byId("bedroomFilter").addEventListener("change", (event) => {
    state.filters.bedroom = event.target.value;
    render();
  });
  byId("searchFilter").addEventListener("input", (event) => {
    state.filters.search = event.target.value;
    render();
  });
  wireRangeFilter("stationRangeFilter", "stationRange");
  wireRangeFilter("shoppingRangeFilter", "shoppingRange");
  wireRangeFilter("groceryRangeFilter", "groceryRange");
  wireRangeFilter("schoolRangeFilter", "schoolRange");
  byId("sortField").addEventListener("change", (event) => {
    state.sort.field = event.target.value;
    if (isDistanceSort(state.sort.field)) {
      state.sort.direction = "asc";
      byId("sortDirection").value = "asc";
    } else if (state.sort.field === "buyer_fit") {
      state.sort.direction = "desc";
      byId("sortDirection").value = "desc";
    }
    renderAuctionRecordSections();
  });
  byId("sortDirection").addEventListener("change", (event) => {
    state.sort.direction = event.target.value;
    renderAuctionRecordSections();
  });
}

function wireRangeFilter(inputId, filterKey) {
  byId(inputId).addEventListener("change", (event) => {
    state.filters[filterKey] = event.target.value;
    render();
  });
}

function isDistanceSort(field) {
  return [
    "station_distance",
    "shopping_distance",
    "grocery_distance",
    "school_distance",
  ].includes(field);
}

function showError(error) {
  byId("snapshotMeta").textContent = error.message;
}

wireEvents();
loadSnapshot().catch(showError);
