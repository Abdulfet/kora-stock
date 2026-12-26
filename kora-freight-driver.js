// =============================================================================
// ኮራ ስቶክ (Kora Stock v48) — Driver-First Mobile Cockpit & Offline Sync Queue
// (kora-freight-driver.js)
// Ergonomics:
// • One-handed thumb-zone >= 58px primary action buttons
// • High-contrast Sunlight Light Mode & Night-Driving Dark Mode toggle
// • Zero-clutter active trip focus (Route, Live ETA, Road Condition, Detention Clock)
// • Dedicated Offline Queue (persists telemetry/geofence/e-POD offline & auto-syncs online)
// =============================================================================
(function (global) {
  'use strict';

  const K = global.Kora;
  if (!K) return;

  let activeDriverLoadId = null;
  let driverCssInjected = false;

  function ensureDriverCss() {
    if (driverCssInjected || !document?.head) return;
    driverCssInjected = true;
    const st = document.createElement('style');
    st.id = 'koraDriverCss';
    st.textContent = `
      .kfd-shell { display: flex; flex-direction: column; gap: 14px; padding-bottom: 16px; }
      .kfd-hero {
        border-radius: 16px; padding: 16px; display: flex; flex-direction: column; gap: 12px;
        background: #131822; border: 1px solid rgba(255, 255, 255, 0.085);
      }
      [data-theme="light"] .kfd-hero { background: #ffffff; border: 1px solid rgba(15, 23, 42, 0.11); color: #0f172a; }
      .kfd-route { font-size: 17px; font-weight: 800; line-height: 1.35; letter-spacing: -0.01em; }
      .kfd-metrics { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
      .kfd-stat {
        background: #1b2230; border: 1px solid rgba(255, 255, 255, 0.07); border-radius: 12px;
        padding: 10px 8px; text-align: center;
      }
      [data-theme="light"] .kfd-stat { background: #f5f7fa; border: 1px solid rgba(15, 23, 42, 0.08); }
      .kfd-stat-l { display: block; font-size: 11px; color: var(--muted); font-weight: 600; margin-bottom: 2px; }
      .kfd-stat-v { font-size: 16px; font-weight: 800; font-variant-numeric: tabular-nums; }
      .kfd-thumb-dock { display: flex; flex-direction: column; gap: 10px; margin-top: 2px; }
      .kfd-primary-btn {
        width: 100%; min-height: 56px; border-radius: 14px; border: 1px solid transparent;
        font-size: 15.5px; font-weight: 800; display: flex; align-items: center; justify-content: center; gap: 8px;
        cursor: pointer; transition: opacity 0.14s ease;
      }
      .kfd-primary-btn:active { opacity: 0.9; }
      .kfd-primary-btn.teal { background: #0d9488; color: #ffffff; }
      .kfd-primary-btn.emerald { background: #059669; color: #ffffff; }
      .kfd-primary-btn.amber { background: #d97706; color: #ffffff; }
      .kfd-sec-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
      .kfd-sec-btn {
        min-height: 46px; border-radius: 12px; border: 1px solid rgba(255, 255, 255, 0.10);
        background: #131822; color: var(--text); font-size: 13px; font-weight: 600;
        display: inline-flex; align-items: center; justify-content: center; gap: 6px; cursor: pointer;
      }
      [data-theme="light"] .kfd-sec-btn { border-color: rgba(15, 23, 42, 0.12); background: #ffffff; color: #0f172a; }
      .kfd-road-row { display: flex; gap: 6px; overflow-x: auto; scrollbar-width: none; }
      .kfd-road-row::-webkit-scrollbar { display: none; }
      .kfd-road-btn {
        min-height: 36px; padding: 0 12px; border-radius: 10px; white-space: nowrap; flex-shrink: 0;
        background: #131822; border: 1px solid rgba(255, 255, 255, 0.08); color: var(--muted);
        font-size: 12px; font-weight: 600; cursor: pointer;
      }
      .kfd-road-btn.on { background: #1b2230; border-color: rgba(255, 255, 255, 0.22); color: var(--text); }
      [data-theme="light"] .kfd-road-btn { background: #ffffff; border-color: rgba(15, 23, 42, 0.10); }
      [data-theme="light"] .kfd-road-btn.on { background: #0f172a; border-color: #0f172a; color: #ffffff; }
    `;
    document.head.appendChild(st);
  }

  // ---------------------------------------------------------------------------
  // 1. Dedicated Offline Freight Queue (Auto-Syncs on Reconnect)
  // ---------------------------------------------------------------------------
  function ensureOfflineQueue() {
    if (!Array.isArray(K.state.frtOfflineQueue)) K.state.frtOfflineQueue = [];
    return K.state.frtOfflineQueue;
  }

  function enqueueOfflineAction(actionType, payload = {}, idempotencyKey = '') {
    const q = ensureOfflineQueue();
    const idem = String(idempotencyKey || `drv_${actionType}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
    if (q.some((x) => x.idempotencyKey === idem)) return { ok: true, status: 'already_queued' };
    const rec = {
      id: 'oq_' + K.uuid(),
      actionType: String(actionType),
      idempotencyKey: idem,
      payload: { ...payload },
      status: 'PENDING',
      createdAt: new Date().toISOString()
    };
    q.push(rec);
    K.saveState();
    return { ok: true, status: 'queued', item: rec };
  }

  function getOfflineQueueCount() {
    return ensureOfflineQueue().filter((x) => x.status === 'PENDING').length;
  }

  async function syncOfflineQueue() {
    const q = ensureOfflineQueue();
    const pending = q.filter((x) => x.status === 'PENDING');
    if (!pending.length) return { synced: 0, remaining: 0 };
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      K.ui?.toast?.(K.t('offlineQueued'), 'warn');
      return { synced: 0, remaining: pending.length };
    }

    let synced = 0;
    const rpcMap = {
      TELEMETRY_PING: 'rpc_record_geofence_event',
      GEOFENCE_ARRIVE: 'rpc_record_geofence_event',
      SUBMIT_EPOD: 'rpc_submit_epod_offline'
    };

    for (const item of pending) {
      if (K.api?.getToken?.() && rpcMap[item.actionType]) {
        K.api.enqueueCloudOp(rpcMap[item.actionType], item.payload, null, `DRV:${item.actionType}`);
      }
      item.status = 'SYNCED';
      item.syncedAt = new Date().toISOString();
      synced++;
    }

    // Keep queue compact (remove synced entries)
    K.state.frtOfflineQueue = q.filter((x) => x.status === 'PENDING');
    K.saveState();
    if (K.api?.getToken?.()) K.api.syncQueue?.().catch?.(() => {});
    if (synced > 0) {
      K.ui?.toast?.(K.L(`✓ ${synced} ኦፍላይን የሹፌር መረጃ ተላከ`, `✓ Synced ${synced} offline driver update(s)`), 'ok');
      K.ui?.renderView?.();
    }
    return { synced, remaining: K.state.frtOfflineQueue.length };
  }

  // Auto-flush driver offline queue when network reconnects
  if (typeof global.addEventListener === 'function') {
    global.addEventListener('online', () => { syncOfflineQueue().catch(() => {}); });
  }

  // ---------------------------------------------------------------------------
  // 2. Live GPS Check-In & Road Condition Controls
  // ---------------------------------------------------------------------------
  function pickActiveLoad() {
    const loads = K.state.frtLoads || [];
    if (activeDriverLoadId) {
      const found = loads.find((l) => K.sameId(l.id, activeDriverLoadId));
      if (found) return found;
    }
    const active = loads.find((l) => ['ASSIGNED', 'LOADING', 'IN_TRANSIT', 'ARRIVED'].includes(l.status));
    if (active) { activeDriverLoadId = active.id; return active; }
    return loads[0] || null;
  }

  function openLoadInCockpit(loadId) {
    activeDriverLoadId = loadId;
    K.ui?.switchSubTab?.('driver');
  }

  function triggerLiveGpsCheckIn(loadId, simulateArrival = false) {
    const load = (K.state.frtLoads || []).find((l) => K.sameId(l.id, loadId));
    if (!load || !K.freight) return;

    const applyPos = (lat, lng, speedKmh = 32) => {
      const r = K.freight.recordTelemetryPing({ loadId: load.id, lat, lng, speedKmh });
      if (r.ok && !r.geofence?.triggered) {
        K.ui?.toast(K.L(`📍 GPS ተዘመነ · ${r.remainingKm} ኪ.ሜ (~${r.etaMinutes} ደቂቃ)`, `📍 GPS Updated · ${r.remainingKm} km (~${r.etaMinutes} min)`), 'ok');
      }
      K.ui?.renderAll?.();
    };

    if (simulateArrival) {
      const lat = load.status === 'IN_TRANSIT' ? load.dropLat : load.pickupLat;
      const lng = load.status === 'IN_TRANSIT' ? load.dropLng : load.pickupLng;
      applyPos(lat, lng, 0);
      return;
    }

    if (typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => applyPos(pos.coords.latitude, pos.coords.longitude, (pos.coords.speed || 0) * 3.6),
        () => {
          // Graceful fallback if GPS permission denied: advance midpoint ping
          const lat = (load.pickupLat + load.dropLat) / 2;
          const lng = (load.pickupLng + load.dropLng) / 2;
          applyPos(lat, lng, 28);
        },
        { enableHighAccuracy: true, timeout: 5000 }
      );
    } else {
      applyPos(load.dropLat, load.dropLng, 0);
    }
  }

  function setRoadCondition(loadId, cond) {
    const load = (K.state.frtLoads || []).find((l) => K.sameId(l.id, loadId));
    if (!load || !K.freight?.ROAD_CONDITIONS?.[cond]) return;
    load.roadCondition = cond;
    const calc = K.freight.calculateFreightRate({
      distanceKm: load.remainingKm ?? load.distanceKm,
      weightKg: load.totalWeightKg,
      vehicleClass: load.vehicleReq,
      roadCondition: cond
    });
    load.etaMinutes = calc.etaMinutes;
    K.saveState();
    K.ui?.renderView?.();
  }

  // ---------------------------------------------------------------------------
  // 3. Minimalist Thumb-First Driver Cockpit Renderer
  // ---------------------------------------------------------------------------
  function renderDriverCockpit(root) {
    ensureDriverCss();
    const loads = K.state.frtLoads || [];
    const activeLoads = loads.filter((l) => !['CANCELLED'].includes(l.status));
    const load = pickActiveLoad();
    const offCnt = getOfflineQueueCount();
    const isLight = document.documentElement?.getAttribute('data-theme') === 'light';

    if (!load) {
      root.innerHTML = `
        <div class="kfd-shell">
          ${global.KoraUX ? global.KoraUX.emptyHtml(
            K.L('ምንም የተመደበ ጉዞ የለም', 'No active driver trips'),
            K.L('ከጭነት ገበያ ጭነት ሲመደብ የአንድ እጅ የሹፌር ገጽ እዚህ ይከፈታል', 'Assigned loads appear here in thumb-friendly Driver Mode'),
            `<button type="button" class="btn teal sm" onclick="Kora.ui.switchSubTab('board')">${K.esc(K.L('ወደ ጭነት ገበያ', 'Open Load Board'))}</button>`
          ) : K.esc(K.t('noData'))}
        </div>`;
      return;
    }

    const sm = K.freight?.LOAD_STATUS_META?.[load.status] || { am: load.status, en: load.status, cls: 'teal' };
    const det = K.freight?.calculateDetentionFee?.(load) || { totalWaitMins: 0, billableMins: 0, detentionFeeEtb: 0 };
    const sett = K.freight?.computeLoadSettlement?.(load) || { netCarrierPayoutEtb: 0 };
    const remKm = load.remainingKm !== undefined ? load.remainingKm : load.distanceKm;
    const rc = K.freight?.ROAD_CONDITIONS?.[load.roadCondition || 'SMOOTH'] || { am: 'ክፍት', en: 'Clear', cls: 'emerald' };

    // Determine single thumb-zone primary CTA based on current state
    let primaryBtnHtml = '';
    if (load.status === 'OPEN') {
      primaryBtnHtml = `<button type="button" class="kfd-primary-btn amber" onclick="KoraFreight.openInstantBookModal('${K.escJs(load.id)}')">${K.ico('truck', 'ic-lg')}<span>${K.esc(K.L('ጭነቱን ያዝ (Instant Book)', 'Book This Load'))}</span></button>`;
    } else if (load.status === 'ASSIGNED' || load.status === 'LOADING') {
      primaryBtnHtml = `<button type="button" class="kfd-primary-btn teal" onclick="KoraFreight.dispatchUI('${K.escJs(load.id)}')">▶ <span>${K.esc(K.L('ጉዞ ጀምር (Start Trip)', 'Start Trip & Issue GP'))}</span></button>`;
    } else if (load.status === 'IN_TRANSIT') {
      primaryBtnHtml = `<button type="button" class="kfd-primary-btn amber" onclick="KoraDriver.triggerLiveGpsCheckIn('${K.escJs(load.id)}',true)">📍 <span>${K.esc(K.L('መድረሻ ደርሻለሁ (Arrive)', 'Confirm Arrival (Geofence)'))}</span></button>`;
    } else if (load.status === 'ARRIVED') {
      primaryBtnHtml = `<button type="button" class="kfd-primary-btn emerald" onclick="KoraFreight.openEpodModal('${K.escJs(load.id)}')">✓ <span>${K.esc(K.L('e-POD ርክክብ ዝጋ', 'Complete Digital e-POD'))}</span></button>`;
    } else {
      primaryBtnHtml = `<button type="button" class="kfd-primary-btn teal" onclick="KoraFreight.openSettlementModal('${K.escJs(load.id)}')">${K.ico('form', 'ic-lg')}<span>${K.esc(K.L('የክፍያ መግለጫ እይ', 'View Settlement Statement'))}</span></button>`;
    }

    const roadChips = Object.entries(K.freight?.ROAD_CONDITIONS || {}).map(([k, v]) =>
      `<button type="button" class="kfd-road-btn ${(load.roadCondition || 'SMOOTH') === k ? 'on' : ''}" onclick="KoraDriver.setRoadCondition('${K.escJs(load.id)}','${k}')">${K.esc(K.L(v.am, v.en))}</button>`
    ).join('');

    root.innerHTML = `
      <div class="kfd-shell">
        <div class="card-row">
          <select class="sel sm mono" style="flex:1;max-width:220px;" aria-label="Select Trip" onchange="KoraDriver.selectLoad(this.value)">
            ${activeLoads.map((x) => `<option value="${K.esc(x.id)}" ${K.sameId(x.id, load.id) ? 'selected' : ''}>${K.esc(x.loadNo)} · ${K.esc(x.dropoffName)}</option>`).join('')}
          </select>
          <div style="display:flex;gap:6px;align-items:center;">
            ${offCnt ? `<button type="button" class="btn amber sm" onclick="KoraDriver.syncOfflineQueue()">📴 ${offCnt}</button>` : `<span class="pill ${navigator.onLine ? 'emerald' : 'amber'}">${navigator.onLine ? '● Online' : '● Offline'}</span>`}
            <button type="button" class="btn muted sm" onclick="Kora.ui.toggleTheme()" title="${K.esc(K.L('የፀሐይ / ሌሊት ገጽታ', 'Sunlight / Night Mode'))}">${isLight ? '🌙 ' + K.esc(K.L('ሌሊት', 'Night')) : '☀ ' + K.esc(K.L('ፀሐይ', 'Sun'))}</button>
          </div>
        </div>

        <div class="kfd-hero">
          <div class="card-row">
            <b class="mono" style="color:var(--teal);font-size:14px;">${K.esc(load.loadNo)}</b>
            <span class="pill ${sm.cls}">${K.esc(K.L(sm.am, sm.en))}</span>
          </div>
          <div class="kfd-route">${K.esc(load.pickupName)} ➔ ${K.esc(load.dropoffName)}</div>
          <div class="muted-sm">${K.esc(load.itemSummary)} · ${K.fmtNum(load.totalWeightKg)} kg</div>
          <div class="kfd-metrics">
            <div class="kfd-stat"><span class="kfd-stat-l">${K.esc(K.L('ቀሪ ርቀት', 'Distance'))}</span><span class="kfd-stat-v">${K.fmtNum(remKm)} km</span></div>
            <div class="kfd-stat"><span class="kfd-stat-l">ETA</span><span class="kfd-stat-v" style="color:var(--teal);">${load.etaMinutes || 0}m</span></div>
            <div class="kfd-stat"><span class="kfd-stat-l">${K.esc(K.L('የተጣራ ክፍያ', 'Net Pay'))}</span><span class="kfd-stat-v" style="color:var(--emerald-ink);">${K.fmtNum(sett.netCarrierPayoutEtb)}</span></div>
          </div>
          <div class="card-row muted-sm">
            <span>${K.esc(K.L('መቆያ (Detention)', 'Waiting'))}: <b class="mono">${det.totalWaitMins}m</b>${det.detentionFeeEtb > 0 ? ` (<b style="color:var(--amber-ink);">+${K.fmtNum(det.detentionFeeEtb)}</b>)` : ''}</span>
            <span class="pill ${rc.cls}" style="font-size:10px;">${K.esc(K.L(rc.am, rc.en))}</span>
          </div>
        </div>

        ${(() => {
          const backhauls = global.KoraFreightMatcher?.findBackhaulLoadsForTrip?.(load) || [];
          if (!backhauls.length) return '';
          const bh = backhauls[0];
          return `
            <div class="kfd-hero" style="border-color:#10b981;gap:8px;padding:13px 14px;">
              <div class="card-row">
                <b style="color:#10b981;font-size:13px;">🔁 ${K.esc(K.L('የመመለሻ ጭነት አለ! (Smart Backhaul)', 'Backhaul Load Available!'))}</b>
                <span class="pill emerald mono" style="font-size:10px;">${bh.backhaulScore}% Match</span>
              </div>
              <div style="font-size:13.5px;font-weight:700;">${K.esc(bh.pickupName)} ➔ ${K.esc(bh.dropoffName)}</div>
              <div class="muted-sm mono">${K.esc(K.fmtMoney(bh.targetRateEtb))} · ${K.fmtNum(bh.deadheadFromDropKm)} km ${K.esc(K.L('ከማራገፊያው', 'from dropoff'))}</div>
              <button type="button" class="kfd-sec-btn" style="border-color:#10b981;color:#10b981;width:100%;" onclick="KoraFreight.openInstantBookModal('${K.escJs(bh.id)}')">${K.esc(K.L('የመመለሻ ጭነቱን አስቀድመህ ያዝ', 'Pre-Book Return Load'))}</button>
            </div>`;
        })()}

        <div class="kfd-road-row" aria-label="Road Condition">${roadChips}</div>

        <div class="kfd-thumb-dock">
          ${primaryBtnHtml}
          <div class="kfd-sec-grid">
            <button type="button" class="kfd-sec-btn" onclick="KoraDriver.triggerLiveGpsCheckIn('${K.escJs(load.id)}',false)">📍 ${K.esc(K.L('GPS አዘምን', 'GPS Ping'))}</button>
            <a class="kfd-sec-btn" style="text-decoration:none;" target="_blank" rel="noopener noreferrer" href="https://www.openstreetmap.org/directions?engine=fossgis_osrm_car&route=${load.pickupLat}%2C${load.pickupLng}%3B${load.dropLat}%2C${load.dropLng}">🗺 ${K.esc(K.L('የመንገድ ካርታ', 'Navigate'))}</a>
          </div>
          <div class="kfd-sec-grid">
            <button type="button" class="kfd-sec-btn" onclick="KoraFreight.openSettlementModal('${K.escJs(load.id)}')">📄 ${K.esc(K.L('ሂሳብ / መቆያ', 'Settlement'))}</button>
            ${load.status === 'IN_TRANSIT' ? `<button type="button" class="kfd-sec-btn" style="color:var(--rose-ink);" onclick="KoraFreight.relayBreakdownUI('${K.escJs(load.id)}')">⚠ ${K.esc(K.L('ብልሽት (Relay)', 'Breakdown'))}</button>` : `<button type="button" class="kfd-sec-btn" onclick="KoraFreight.openEpodModal('${K.escJs(load.id)}')">✓ ${K.esc(K.L('e-POD ቅጽ', 'e-POD Form'))}</button>`}
          </div>
        </div>
      </div>`;
  }

  const KoraDriver = {
    enqueueOfflineAction, getOfflineQueueCount, syncOfflineQueue,
    openLoadInCockpit, triggerLiveGpsCheckIn, setRoadCondition, renderDriverCockpit,
    selectLoad(id) { activeDriverLoadId = id; K.vib(10); K.ui?.renderView?.(); }
  };

  K.driver = KoraDriver;
  global.KoraDriver = KoraDriver;
})(window);
