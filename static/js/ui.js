/**
 * UI Rendering helpers for side drawer panels (Search Results, Place Details,
 * Multi-stop Directions + Elevation + Turn-by-Turn, and Saved Places/History),
 * street-level photo modal, and elevation SVG chart.
 */

import { formatArrivalTime, formatCoords, formatDistance, formatDMS, formatDuration } from "./geo.js";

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
      <div class="meta-row" style="margin-bottom:4px;font-size:12px;">
        <strong>Elevation Profile</strong>
        <span>Min ${fmtE(minE)} · Max ${fmtE(maxE)}</span>
      </div>
      <svg viewBox="0 0 ${w} ${h}" width="100%" height="76" aria-label="Route elevation chart">
        <polygon points="${areaPts}" fill="rgba(26,115,232,0.16)" />
        <polyline points="${pts.join(" ")}" fill="none" stroke="#1a73e8" stroke-width="2" />
      </svg>
    </div>
  `;
}

export function renderSearchResultsHtml(results, query, units) {
  if (!results || results.length === 0) {
    return `<p class="place-subtitle">No matching places found for "<strong>${escapeHtml(query)}</strong>". Try a more specific address, landmark, or exact coordinates (e.g. <code>28.6139, 77.2090</code>).</p>`;
  }

  return `
    <div class="section-label">${results.length} matching place${results.length === 1 ? "" : "s"}</div>
    ${results
      .map(
        (r, idx) => `
      <div class="result-card" data-result-idx="${idx}">
        <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start;">
          <strong style="font-size:14px;">${escapeHtml(r.name)}</strong>
          <span class="badge">${escapeHtml(r.category || "place")}</span>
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
    ["Coordinates", `${formatCoords(place.lat, place.lng)} (${formatDMS(place.lat, place.lng)})`],
    ["Source", place.source || "OpenStreetMap"],
    tags.opening_hours ? ["Hours", tags.opening_hours] : null,
    tags.phone || tags["contact:phone"] ? ["Phone", tags.phone || tags["contact:phone"]] : null,
    tags.website || tags["contact:website"] ? ["Website", tags.website || tags["contact:website"]] : null,
    tags.cuisine ? ["Cuisine", tags.cuisine] : null,
    tags.wheelchair ? ["Wheelchair", tags.wheelchair] : null,
  ].filter(Boolean);

  const weatherHtml = weather
    ? `<div class="badge ok" style="margin-bottom:10px;">Live Weather: ${
        units === "imperial"
          ? `${Math.round((weather.tempC * 9) / 5 + 32)}°F`
          : `${weather.tempC}°C`
      } · ${escapeHtml(weather.condition)} · Wind ${weather.windKmh} km/h</div>`
    : "";

  return `
    <div class="section-block">
      <span class="badge" style="margin-bottom:6px;">${escapeHtml(place.category || "Location")}</span>
      <h2 class="place-hero-title">${escapeHtml(place.name)}</h2>
      <p class="place-subtitle">${escapeHtml(place.subtitle || "Pinned map location")}</p>
      ${weatherHtml}

      <div class="action-row">
        <button class="pill-btn primary" id="btn-place-directions">Directions</button>
        <button class="pill-btn" id="btn-place-3d">3D View</button>
        <button class="pill-btn" id="btn-place-from">From here</button>
        <button class="pill-btn" id="btn-place-save">${isSaved ? "Saved ★" : "Save ☆"}</button>
        <button class="pill-btn" id="btn-place-street">360° View</button>
        <button class="pill-btn" id="btn-place-nearby">Nearby</button>
        <button class="pill-btn" id="btn-place-copy">Copy Coords</button>
        <button class="pill-btn" id="btn-place-share">Share</button>
      </div>

      <div class="action-row" style="margin-top:0;">
        <button class="pill-btn small" id="btn-set-home">Set as Home</button>
        <button class="pill-btn small" id="btn-set-work">Set as Work</button>
        <select id="select-save-list" class="compact-select" aria-label="Save list">
          <option value="Favorites">Favorites</option>
          <option value="Want to go">Want to go</option>
          <option value="Starred">Starred places</option>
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
          <span class="waypoint-badge ${isDest ? "dest" : ""}">${label}</span>
          <input
            type="text"
            class="waypoint-input"
            data-wp-input="${idx}"
            value="${escapeHtml(wp.label || "")}"
            placeholder="${idx === 0 ? "Choose starting point or click map" : "Choose destination or click map"}"
          />
          <button class="icon-btn small ${isPicking ? "primary-icon" : ""}" data-wp-pick="${idx}" title="Pick on map">📍</button>
          ${
            idx === 0
              ? `<button class="icon-btn small" id="btn-wp-gps" title="Use my location">◎</button>`
              : ""
          }
          ${
            waypoints.length > 2
              ? `<button class="icon-btn small" data-wp-remove="${idx}" title="Remove stop">✕</button>`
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
        ? `<div class="step-meta"><strong>Live Traffic:</strong> ${
            delayMin > 0
              ? `+${delayMin} min delay vs free-flow (${formatDuration(activeRoute.durationS)})`
              : "Traffic clear — matches free-flow speed"
          }</div>`
        : `<div class="step-meta" style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">
             <span><strong>Traffic:</strong> Free-flow road estimate (add TomTom key in Layers for live speeds)</span>
             <button class="pill-btn small" id="btn-enable-live-traffic">Traffic Layer</button>
           </div>`
      : `<div class="step-meta"><strong>Mode:</strong> ${escapeHtml(mode)} route via verified OSM network</div>`
    : "";

  const routesHtml = isRouting
    ? `<p class="place-subtitle">Calculating verified road-network route…</p>`
    : errorMsg
    ? `<div class="badge err" style="display:block;padding:10px;border-radius:8px;">${escapeHtml(errorMsg)}</div>`
    : routes && routes.length > 0
    ? `
      ${
        activeRoute
          ? `
        <div class="trip-summary-card" id="trip-summary-card">
          <div class="trip-kpi-grid">
            <div>
              <div class="trip-kpi-label">Est. Time</div>
              <div class="trip-kpi-value" id="trip-kpi-time">${formatDuration(effectiveDurationS)}</div>
            </div>
            <div>
              <div class="trip-kpi-label">Distance</div>
              <div class="trip-kpi-value" id="trip-kpi-distance">${formatDistance(activeRoute.distanceM, units)}</div>
            </div>
            <div>
              <div class="trip-kpi-label">Arrive By</div>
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
                  ? `+${Math.round(r.trafficInfo.trafficDelayS / 60)} min traffic`
                  : "Live traffic clear"
              }</span>`
            : "";
          return `
            <div class="route-alt-card ${i === selectedRouteIndex ? "active" : ""}" data-route-idx="${i}">
              <div class="route-alt-head">
                <span>${formatDuration(rDur)} <small style="font-weight:500;color:var(--text-muted);">· ETA ${escapeHtml(rEta)}</small></span>
                <span>${formatDistance(r.distanceM, units)}</span>
              </div>
              <div class="route-alt-sub">
                ${escapeHtml(r.summary)} · <span class="badge ${warnCount ? "warn" : "ok"}">${escapeHtml(r.engine)}${warnCount ? ` (${warnCount} notice)` : " ✓"}</span> ${trafficBadge}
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
                  `<div class="badge warn" style="display:block;padding:8px;border-radius:8px;margin-bottom:6px;">${escapeHtml(w)}</div>`
              )
              .join("")
          : ""
      }
      ${
        activeRoute
          ? `
        <div class="action-row">
          <button class="pill-btn primary" id="btn-start-nav">Start Navigation</button>
          <button class="pill-btn small" id="btn-focus-dest-3d">3D Destination</button>
          <button class="pill-btn small" id="btn-export-gpx">GPX</button>
          <button class="pill-btn small" id="btn-export-geojson">GeoJSON</button>
          <button class="pill-btn small" id="btn-print-route">Print</button>
        </div>
        ${renderElevationSvg(elevationSamples, units)}
        ${
          activeRoute.transitStops
            ? `
          <div class="section-block" style="margin-top:10px;">
            <div class="section-label">Nearby Transit Stations</div>
            <div class="step-meta">Origin stops: ${
              activeRoute.transitStops.origin.map((s) => escapeHtml(s.name)).join(", ") || "None within 1.2 km"
            }</div>
            <div class="step-meta" style="margin-top:4px;">Destination stops: ${
              activeRoute.transitStops.destination.map((s) => escapeHtml(s.name)).join(", ") || "None within 1.2 km"
            }</div>
          </div>
        `
            : ""
        }
        <div class="section-label" style="margin-top:12px;">Turn-by-Turn Steps (${activeRoute.steps.length})</div>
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
    : `<p class="place-subtitle">Enter origin &amp; destination or click <strong>📍</strong> to pick points on the map.</p>`;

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
      <button class="pill-btn small" id="btn-add-stop">+ Add stop</button>
      <button class="pill-btn small" id="btn-swap-wp">⇅ Swap</button>
      <button class="pill-btn primary small" id="btn-calc-route">Get Route</button>
    </div>

    <div class="route-options-grid">
      <label><input type="checkbox" id="opt-avoid-highways" ${options.avoidHighways ? "checked" : ""} /> Avoid highways</label>
      <label><input type="checkbox" id="opt-avoid-tolls" ${options.avoidTolls ? "checked" : ""} /> Avoid tolls</label>
      <label><input type="checkbox" id="opt-avoid-ferries" ${options.avoidFerries ? "checked" : ""} /> Avoid ferries</label>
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
          store.home ? escapeHtml(store.home.name) : "Not set — select a place and click Set as Home"
        }</div>
      </div>
      <div class="result-card" data-shortcut="work">
        <strong>Work</strong>
        <div class="autocomplete-item-sub">${
          store.work ? escapeHtml(store.work.name) : "Not set — select a place and click Set as Work"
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
              <span class="badge">${escapeHtml(p.list || "Saved")}</span>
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
        <div class="section-label" style="margin-bottom:0;">Search History (${recents.length})</div>
        ${
          recents.length > 0
            ? `<button type="button" class="text-link-btn" id="btn-clear-recent-history">Clear History</button>`
            : ""
        }
      </div>
      ${
        recents.length === 0
          ? `<p class="place-subtitle">Your recent searches appear here.</p>`
          : recents
              .map(
                (r, i) => `
          <div class="result-card history-card-row" data-recent-idx="${i}">
            <div class="history-card-main">
              <div style="display:flex;align-items:center;gap:6px;">
                <span>${Number.isFinite(r.lat) ? "🕒" : "🔎"}</span>
                <strong>${escapeHtml(r.name)}</strong>
              </div>
              <div class="autocomplete-item-sub">${escapeHtml(
                r.subtitle || (Number.isFinite(r.lat) ? formatCoords(r.lat, r.lng) : "Search query")
              )}${r.timestamp ? ` · ${escapeHtml(formatRelativeTime(r.timestamp))}` : ""}</div>
            </div>
            <button type="button" class="icon-btn small history-remove-btn" data-remove-recent="${i}" title="Remove from history" aria-label="Remove ${escapeHtml(r.name)} from history">✕</button>
          </div>
        `
              )
              .join("")
      }
    </div>
  `;
}
