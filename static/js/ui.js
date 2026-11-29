/**
 * UI Rendering helpers for Apple-styled inspector sidebar panels (Search Results, Place Details,
 * Multi-stop Directions + Elevation + Turn-by-Turn, and Saved Places/Recents),
 * Look Around 360° modal, and elevation SVG chart.
 */

import { formatArrivalTime, formatCoords, formatDistance, formatDMS, formatDuration } from "./geo.js";

const ICON_PIN_SM = `<svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M10 17.5s5.5-4.8 5.5-9.2a5.5 5.5 0 10-11 0c0 4.4 5.5 9.2 5.5 9.2z"/><circle cx="10" cy="8.3" r="1.8"/></svg>`;
const ICON_LOC_SM = `<svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polygon points="3 9.5 17 3 10.5 17 9 11 3 9.5"/></svg>`;
const ICON_CLOSE_SM = `<svg viewBox="0 0 20 20" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><path d="M14.5 5.5l-9 9M5.5 5.5l9 9"/></svg>`;
const ICON_CLOCK_SM = `<svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="10" cy="10" r="7"/><path d="M10 6.5V10l2.5 1.5"/></svg>`;
const ICON_SEARCH_SM = `<svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="9" r="5.5"/><path d="M16 16l-3.1-3.1"/></svg>`;
const ICON_STAR_FILLED = `<svg viewBox="0 0 20 20" width="13" height="13" fill="currentColor"><path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.286 3.96a1 1 0 00.95.69h4.162c.969 0 1.371 1.24.588 1.81l-3.368 2.447a1 1 0 00-.364 1.118l1.287 3.96c.3.921-.755 1.688-1.54 1.118l-3.367-2.447a1 1 0 00-1.176 0l-3.367 2.447c-.784.57-1.838-.197-1.539-1.118l1.287-3.96a1 1 0 00-.364-1.118L2.063 9.387c-.783-.57-.38-1.81.588-1.81h4.162a1 1 0 00.95-.69l1.286-3.96z"/></svg>`;
const ICON_STAR_OUTLINE = `<svg viewBox="0 0 20 20" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M10 2.6l2.1 4.6 5 .6-3.7 3.5.9 5-4.3-2.4-4.3 2.4.9-5-3.7-3.5 5-.6L10 2.6z"/></svg>`;

export function formatRelativeTime(ts) {
  const ms = Date.now() - Number(ts || 0);
  if (!Number.isFinite(ms) || ms < 0) return "";
  const mins = Math.floor(ms / 60000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function renderElevationSvg(samples, units = "metric") {
  if (!samples || samples.length < 2) return "";
  const elevs = samples.map((s) => s.elevationM);
  const minE = Math.min(...elevs);
  const maxE = Math.max(...elevs);
  const span = Math.max(1, maxE - minE);
  const w = 320;
  const h = 76;
  const pad = 6;

  const pts = samples.map((s, i) => {
    const x = pad + (i / (samples.length - 1)) * (w - pad * 2);
    const y = h - pad - ((s.elevationM - minE) / span) * (h - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  const areaPts = `${pad},${h - pad} ${pts.join(" ")} ${w - pad},${h - pad}`;
  const fmtE = (m) =>
    units === "imperial" ? `${Math.round(m * 3.28084)} ft` : `${Math.round(m)} m`;

  return `
    <div class="elevation-box">
      <div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:6px;font-size:12px;">
        <strong style="font-weight:600;">Elevation</strong>
        <span style="color:var(--text-secondary);font-variant-numeric:tabular-nums;">Min ${fmtE(minE)} · Max ${fmtE(maxE)}</span>
      </div>
      <svg viewBox="0 0 ${w} ${h}" width="100%" height="76" aria-label="Route elevation chart">
        <defs>
          <linearGradient id="atlas-elev-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#007aff" stop-opacity="0.24" />
            <stop offset="100%" stop-color="#007aff" stop-opacity="0.02" />
          </linearGradient>
        </defs>
        <polygon points="${areaPts}" fill="url(#atlas-elev-fill)" />
        <polyline points="${pts.join(" ")}" fill="none" stroke="#007aff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
    </div>
  `;
}

export function renderSearchResultsHtml(results, query, units) {
  if (!results || results.length === 0) {
    return `<p class="place-subtitle">No results found for “<strong>${escapeHtml(query)}</strong>”. Try another place name, address, or coordinates (e.g. <code>51.5074, -0.1278</code>).</p>`;
  }

  return `
    <div class="section-label">${results.length} Result${results.length === 1 ? "" : "s"}</div>
    ${results
      .map(
        (r, idx) => `
      <div class="result-card" data-result-idx="${idx}">
        <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start;">
          <strong style="font-size:14px;">${escapeHtml(r.name)}</strong>
          <span class="badge">${escapeHtml(r.category || "Place")}</span>
        </div>
        <div class="autocomplete-item-sub">${escapeHtml(r.subtitle || formatCoords(r.lat, r.lng))}</div>
        ${
          Number.isFinite(r.distanceM)
            ? `<div class="step-meta">${formatDistance(r.distanceM, units)} away · ${escapeHtml(r.source)}</div>`
            : `<div class="step-meta">${formatCoords(r.lat, r.lng)} · ${escapeHtml(r.source)}</div>`
        }
      </div>
    `
      )
      .join("")}
  `;
}

export function renderPlaceDetailsHtml(place, weather, isSaved, units) {
  const tags = place.osmTags || {};
  const extraRows = [
    ["Coordinates", `${formatCoords(place.lat, place.lng)} · ${formatDMS(place.lat, place.lng)}`],
    ["Source", place.source || "OpenStreetMap"],
    tags.opening_hours ? ["Hours", tags.opening_hours] : null,
    tags.phone || tags["contact:phone"] ? ["Phone", tags.phone || tags["contact:phone"]] : null,
    tags.website || tags["contact:website"] ? ["Website", tags.website || tags["contact:website"]] : null,
    tags.cuisine ? ["Cuisine", tags.cuisine] : null,
    tags.wheelchair ? ["Accessibility", tags.wheelchair] : null,
  ].filter(Boolean);

  const weatherHtml = weather
    ? `<div class="badge ok" style="margin-bottom:10px;">${
        units === "imperial"
          ? `${Math.round((weather.tempC * 9) / 5 + 32)}°F`
          : `${weather.tempC}°C`
      } · ${escapeHtml(weather.condition)} · Wind ${weather.windKmh} km/h</div>`
    : "";

  return `
    <div class="section-block">
      <span class="badge" style="margin-bottom:7px;">${escapeHtml(place.category || "Marked Location")}</span>
      <h2 class="place-hero-title">${escapeHtml(place.name)}</h2>
      <p class="place-subtitle">${escapeHtml(place.subtitle || "Marked map location")}</p>
      ${weatherHtml}

      <div class="action-row">
        <button class="pill-btn primary" id="btn-place-directions">Directions</button>
        <button class="pill-btn" id="btn-place-3d">3D</button>
        <button class="pill-btn" id="btn-place-street">Look Around</button>
        <button class="pill-btn" id="btn-place-save">${isSaved ? `${ICON_STAR_FILLED} Saved` : `${ICON_STAR_OUTLINE} Save`}</button>
        <button class="pill-btn" id="btn-place-from">From Here</button>
        <button class="pill-btn" id="btn-place-nearby">Nearby</button>
        <button class="pill-btn" id="btn-place-copy">Copy</button>
        <button class="pill-btn" id="btn-place-share">Share</button>
      </div>

      <div class="action-row" style="margin-top:0;">
        <button class="pill-btn small" id="btn-set-home">Set Home</button>
        <button class="pill-btn small" id="btn-set-work">Set Work</button>
        <select id="select-save-list" class="compact-select" aria-label="Save list">
          <option value="Favorites">Favorites</option>
          <option value="Want to go">Want to Go</option>
          <option value="Starred">Starred</option>
        </select>
      </div>
    </div>

    <div class="meta-list">
      ${extraRows
        .map(
          ([k, v]) => `
        <div class="meta-row">
          <span class="meta-key">${escapeHtml(k)}</span>
          <span class="meta-val">${
            k === "Website"
              ? `<a href="${escapeHtml(v)}" target="_blank" rel="noopener noreferrer">${escapeHtml(v)}</a>`
              : escapeHtml(v)
          }</span>
        </div>
      `
        )
        .join("")}
    </div>
  `;
}

export function renderDirectionsHtml({
  waypoints,
  mode,
  options,
  routes,
  selectedRouteIndex,
  elevationSamples,
  errorMsg,
  isRouting,
  units,
  pickingWaypointIndex,
}) {
  const modes = [
    ["driving", "Drive"],
    ["walking", "Walk"],
    ["cycling", "Cycle"],
    ["transit", "Transit"],
  ];

  const wpHtml = waypoints
    .map((wp, idx) => {
      const label = idx === 0 ? "A" : idx === waypoints.length - 1 ? "B" : String(idx + 1);
      const isDest = idx === waypoints.length - 1;
      const isPicking = pickingWaypointIndex === idx;
      return `
        <div class="waypoint-row" data-wp-idx="${idx}">
          <span class="waypoint-badge ${isDest ? "dest" : "origin"}">${label}</span>
          <input
            type="text"
            class="waypoint-input"
            data-wp-input="${idx}"
            value="${escapeHtml(wp.label || "")}"
            placeholder="${idx === 0 ? "My Location or starting point" : "Destination or address"}"
          />
          <button class="icon-btn small ${isPicking ? "primary-icon" : ""}" data-wp-pick="${idx}" title="Choose on map" aria-label="Choose point on map">${ICON_PIN_SM}</button>
          ${
            idx === 0
              ? `<button class="icon-btn small" id="btn-wp-gps" title="Use My Location" aria-label="Use my location">${ICON_LOC_SM}</button>`
              : ""
          }
          ${
            waypoints.length > 2
              ? `<button class="icon-btn small" data-wp-remove="${idx}" title="Remove stop" aria-label="Remove stop">${ICON_CLOSE_SM}</button>`
              : ""
          }
        </div>
      `;
    })
    .join("");

  const activeRoute = routes?.[selectedRouteIndex];
  const effectiveDurationS = activeRoute ? activeRoute.trafficInfo?.travelTimeS || activeRoute.durationS : 0;
  const arrivalText = activeRoute ? formatArrivalTime(effectiveDurationS) : "—";
  const delayMin = activeRoute?.trafficInfo ? Math.round((activeRoute.trafficInfo.trafficDelayS || 0) / 60) : 0;

  const trafficSummaryHtml = activeRoute
    ? mode === "driving"
      ? activeRoute.trafficInfo
        ? `<div class="step-meta"><strong>Traffic:</strong> ${
            delayMin > 0
              ? `+${delayMin} min slower due to traffic (${formatDuration(activeRoute.durationS)} clear)`
              : "Clear roads · typical travel time"
          }</div>`
        : `<div class="step-meta" style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">
             <span><strong>Traffic:</strong> Typical conditions (add TomTom key in Maps for live speeds)</span>
             <button class="pill-btn small" id="btn-enable-live-traffic">Traffic</button>
           </div>`
      : `<div class="step-meta"><strong>Mode:</strong> ${escapeHtml(mode)} route via verified OSM network</div>`
    : "";

  const routesHtml = isRouting
    ? `<p class="place-subtitle">Calculating route…</p>`
    : errorMsg
    ? `<div class="badge err" style="display:block;padding:10px;border-radius:10px;">${escapeHtml(errorMsg)}</div>`
    : routes && routes.length > 0
    ? `
      ${
        activeRoute
          ? `
        <div class="trip-summary-card" id="trip-summary-card">
          <div class="trip-kpi-grid">
            <div>
              <div class="trip-kpi-label">Travel Time</div>
              <div class="trip-kpi-value" id="trip-kpi-time">${formatDuration(effectiveDurationS)}</div>
            </div>
            <div>
              <div class="trip-kpi-label">Distance</div>
              <div class="trip-kpi-value" id="trip-kpi-distance">${formatDistance(activeRoute.distanceM, units)}</div>
            </div>
            <div>
              <div class="trip-kpi-label">Arrive</div>
              <div class="trip-kpi-value" id="trip-kpi-eta">${escapeHtml(arrivalText)}</div>
            </div>
          </div>
          ${trafficSummaryHtml}
        </div>
      `
          : ""
      }
      <div class="section-label">Routes (${routes.length})</div>
      ${routes
        .map((r, i) => {
          const warnCount = r.validation?.warnings?.length || 0;
          const rDur = r.trafficInfo?.travelTimeS || r.durationS;
          const rEta = formatArrivalTime(rDur);
          const trafficBadge = r.trafficInfo
            ? `<span class="badge ${r.trafficInfo.trafficDelayS > 120 ? "warn" : "ok"}">${
                r.trafficInfo.trafficDelayS > 60
                  ? `+${Math.round(r.trafficInfo.trafficDelayS / 60)} min delay`
                  : "Traffic Clear"
              }</span>`
            : "";
          return `
            <div class="route-alt-card ${i === selectedRouteIndex ? "active" : ""}" data-route-idx="${i}">
              <div class="route-alt-head">
                <span>${formatDuration(rDur)} <small style="font-weight:500;color:var(--text-secondary);">· ${escapeHtml(rEta)} arrival</small></span>
                <span>${formatDistance(r.distanceM, units)}</span>
              </div>
              <div class="route-alt-sub">
                <span>${escapeHtml(r.summary)}</span>
                <span class="badge ${warnCount ? "warn" : "ok"}">${escapeHtml(r.engine)}${warnCount ? ` (${warnCount})` : " ✓"}</span>
                ${trafficBadge}
              </div>
            </div>
          `;
        })
        .join("")}
      ${
        activeRoute?.validation?.warnings?.length
          ? activeRoute.validation.warnings
              .map(
                (w) =>
                  `<div class="badge warn" style="display:block;padding:8px 10px;border-radius:10px;margin-bottom:6px;">${escapeHtml(w)}</div>`
              )
              .join("")
          : ""
      }
      ${
        activeRoute
          ? `
        <div class="action-row">
          <button class="pill-btn go" id="btn-start-nav">Start Navigation</button>
          <button class="pill-btn small" id="btn-focus-dest-3d">3D Destination</button>
          <button class="pill-btn small" id="btn-export-gpx">GPX</button>
          <button class="pill-btn small" id="btn-export-geojson">GeoJSON</button>
          <button class="pill-btn small" id="btn-print-route">Print</button>
        </div>
        ${renderElevationSvg(elevationSamples, units)}
        ${
          activeRoute.transitStops
            ? `
          <div class="section-block" style="margin-top:12px;">
            <div class="section-label">Nearby Transit Stations</div>
            <div class="step-meta">Origin: ${
              activeRoute.transitStops.origin.map((s) => escapeHtml(s.name)).join(", ") || "None within 1.2 km"
            }</div>
            <div class="step-meta" style="margin-top:4px;">Destination: ${
              activeRoute.transitStops.destination.map((s) => escapeHtml(s.name)).join(", ") || "None within 1.2 km"
            }</div>
          </div>
        `
            : ""
        }
        <div class="section-label" style="margin-top:14px;">Steps (${activeRoute.steps.length})</div>
        <div class="step-list">
          ${activeRoute.steps
            .map(
              (st, idx) => `
            <div class="step-item" data-step-idx="${idx}">
              <span class="step-icon">${escapeHtml(st.icon || "•")}</span>
              <div class="step-body">
                <div>${escapeHtml(st.instruction)}</div>
                <div class="step-meta">${formatDistance(st.distanceM, units)} · ${formatDuration(st.durationS)}</div>
              </div>
            </div>
          `
            )
            .join("")}
        </div>
      `
          : ""
      }
    `
    : `<p class="place-subtitle">Enter an origin and destination, or click a pin button to select directly on the map.</p>`;

  return `
    <div class="mode-tabs" role="tablist">
      ${modes
        .map(
          ([mKey, mLabel]) => `
        <button class="mode-tab ${mode === mKey ? "active" : ""}" data-route-mode="${mKey}">${mLabel}</button>
      `
        )
        .join("")}
    </div>

    <div class="waypoint-list">${wpHtml}</div>
    <div id="wp-autocomplete" class="wp-autocomplete hidden" role="listbox"></div>

    <div class="action-row" style="margin-top:0;">
      <button class="pill-btn small" id="btn-add-stop">+ Add Stop</button>
      <button class="pill-btn small" id="btn-swap-wp">⇅ Swap</button>
      <button class="pill-btn primary small" id="btn-calc-route">Route</button>
    </div>

    <div class="route-options-grid">
      <label><input type="checkbox" id="opt-avoid-highways" ${options.avoidHighways ? "checked" : ""} /> Avoid Highways</label>
      <label><input type="checkbox" id="opt-avoid-tolls" ${options.avoidTolls ? "checked" : ""} /> Avoid Tolls</label>
      <label><input type="checkbox" id="opt-avoid-ferries" ${options.avoidFerries ? "checked" : ""} /> Avoid Ferries</label>
    </div>

    ${routesHtml}
  `;
}

export function renderSavedHtml(store) {
  const saved = store.savedPlaces || [];
  const recents = store.recentSearches || [];
  return `
    <div class="section-block">
      <div class="section-label">Shortcuts</div>
      <div class="result-card" data-shortcut="home">
        <strong>Home</strong>
        <div class="autocomplete-item-sub">${
          store.home ? escapeHtml(store.home.name) : "Select any place and choose Set Home"
        }</div>
      </div>
      <div class="result-card" data-shortcut="work">
        <strong>Work</strong>
        <div class="autocomplete-item-sub">${
          store.work ? escapeHtml(store.work.name) : "Select any place and choose Set Work"
        }</div>
      </div>
    </div>

    <div class="section-block">
      <div class="section-label">Saved Places (${saved.length})</div>
      <div class="action-row" style="margin-top:0;">
        <button class="pill-btn small" id="btn-export-saved-geojson">Export GeoJSON</button>
        <label class="pill-btn small" style="cursor:pointer;">
          Import GeoJSON
          <input type="file" id="input-import-geojson" accept=".geojson,.json" class="hidden" />
        </label>
      </div>
      ${
        saved.length === 0
          ? `<p class="place-subtitle">No saved places yet.</p>`
          : saved
              .map(
                (p, i) => `
          <div class="result-card" data-saved-idx="${i}">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <strong>${escapeHtml(p.name)}</strong>
              <span class="badge">${escapeHtml(p.list || "Favorites")}</span>
            </div>
            <div class="autocomplete-item-sub">${escapeHtml(p.subtitle || formatCoords(p.lat, p.lng))}</div>
          </div>
        `
              )
              .join("")
      }
    </div>

    <div class="section-block">
      <div class="history-section-head">
        <div class="section-label" style="margin-bottom:0;">Recents (${recents.length})</div>
        ${
          recents.length > 0
            ? `<button type="button" class="text-link-btn" id="btn-clear-recent-history">Clear</button>`
            : ""
        }
      </div>
      ${
        recents.length === 0
          ? `<p class="place-subtitle">Recent searches appear here.</p>`
          : recents
              .map(
                (r, i) => `
          <div class="result-card history-card-row" data-recent-idx="${i}">
            <div class="history-card-main">
              <div style="display:flex;align-items:center;gap:8px;">
                <span class="ac-icon-badge ${Number.isFinite(r.lat) ? "recent" : ""}" style="width:22px;height:22px;">${Number.isFinite(r.lat) ? ICON_CLOCK_SM : ICON_SEARCH_SM}</span>
                <strong>${escapeHtml(r.name)}</strong>
              </div>
              <div class="autocomplete-item-sub" style="padding-left:30px;">${escapeHtml(
                r.subtitle || (Number.isFinite(r.lat) ? formatCoords(r.lat, r.lng) : "Search query")
              )}${r.timestamp ? ` · ${escapeHtml(formatRelativeTime(r.timestamp))}` : ""}</div>
            </div>
            <button type="button" class="icon-btn small history-remove-btn" data-remove-recent="${i}" title="Remove from Recents" aria-label="Remove ${escapeHtml(r.name)} from history">${ICON_CLOSE_SM}</button>
          </div>
        `
              )
              .join("")
      }
    </div>
  `;
}
