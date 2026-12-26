// =============================================================================
// ኮራ ስቶክ (Kora Stock v55) — Smart Load-to-Carrier Matching, Backhaul,
// Dynamic Fair Pricing & Concurrency-Safe Wave Dispatch (kora-freight-matcher.js)
// • 0–100% Carrier-Load Match Score (35% Proximity + 25% Fit + 20% Backhaul + 20% Reliability)
// • Smart Backhaul Detection ("የመመለሻ ጭነት አለ!") for drivers en route
// • Dynamic Fair Price Estimator (Distance + Truck + Weight + Road + Corridor Demand)
// • Concurrency-Safe Wave Dispatch (Top-5 Priority) + Atomic Lock (`FOR UPDATE SKIP LOCKED`)
// =============================================================================
(function (global) {
  'use strict';

  const K = global.Kora || null;
  const WEIGHTS = {
    wProximity: 0.35,
    wCapacityFit: 0.25,
    wBackhaul: 0.20,
    wReliability: 0.20,
    maxDeadheadKm: 80,
    backhaulRadiusKm: 35,
    waveSize: 5,
    waveTtlMs: 5 * 60 * 1000
  };

  // In-memory atomic lock set to mirror PostgreSQL `FOR UPDATE SKIP LOCKED` locally
  const claimedLocks = new Set();

  function haversineKm(lat1, lng1, lat2, lng2) {
    if (lat1 == null || lng1 == null || lat2 == null || lng2 == null) return 15;
    const R = 6371;
    const toRad = (d) => (Number(d) * Math.PI) / 180;
    const dLat = toRad(Number(lat2) - Number(lat1));
    const dLng = toRad(Number(lng2) - Number(lng1));
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
    return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a))) * 100) / 100;
  }

  function ensureWaves() {
    if (!K?.state) return [];
    if (!Array.isArray(K.state.frtDispatchWaves)) K.state.frtDispatchWaves = [];
    return K.state.frtDispatchWaves;
  }

  function getActiveTripForCarrier(carrierId, excludeLoadId = null) {
    const loads = K?.state?.frtLoads || [];
    return loads.find((l) =>
      K?.sameId?.(l.assignedCarrierId, carrierId) &&
      ['ASSIGNED', 'LOADING', 'IN_TRANSIT', 'ARRIVED'].includes(l.status) &&
      (!excludeLoadId || !K?.sameId?.(l.id, excludeLoadId))
    ) || null;
  }

  function computeCarrierReliability(carrier) {
    const loads = (K?.state?.frtLoads || []).filter((l) => K?.sameId?.(l.assignedCarrierId, carrier.id));
    const epods = K?.state?.frtEpodRecords || [];
    const breakdowns = loads.filter((l) => l.status === 'RELAY_NEEDED').length;
    const onTimePct = loads.length > 0
      ? Math.max(0, Math.min(100, ((loads.length - breakdowns) / loads.length) * 100))
      : Number(carrier.onTimePct ?? 96);

    // Measure average minutes from arrival/geofence to e-POD closure
    const epodMins = [];
    loads.forEach((l) => {
      if (l.status === 'DELIVERED' && l.arrivedDropoffAt) {
        const ep = epods.find((e) => K?.sameId?.(e.id, l.epodId));
        if (ep?.signedAt && ep.signedAt >= l.arrivedDropoffAt) {
          epodMins.push((ep.signedAt - l.arrivedDropoffAt) / 60000);
        }
      }
    });
    const avgEpodMins = epodMins.length
      ? epodMins.reduce((a, b) => a + b, 0) / epodMins.length
      : Number(carrier.avgEpodMins ?? 14);
    const ratingAvg = Math.max(0, Math.min(5, Number(carrier.ratingAvg ?? 4.8)));

    const epodSpeedNorm = Math.max(0, Math.min(1, 1 - Math.max(0, avgEpodMins - 5) / 45));
    const score01 = Math.min(1, (onTimePct / 100) * 0.55 + epodSpeedNorm * 0.25 + (ratingAvg / 5) * 0.20);
    return { onTimePct: Math.round(onTimePct), avgEpodMins: Math.round(avgEpodMins), ratingAvg, score01 };
  }

  // ===========================================================================
  // 1. CARRIER-LOAD MATCH SCORE (0–100% — Proximity + Fit + Backhaul + Reliability)
  // ===========================================================================
  function scoreCarrierForLoad(carrier, load, opts = {}) {
    const F = global.KoraFreight;
    const reqKg = Number(load.totalWeightKg || 0);
    const reqCbm = Number(load.totalVolumeCbm || 0);
    const reqClass = F?.normalizeVehicleClass ? F.normalizeVehicleClass(load.vehicleReq) : String(load.vehicleReq || 'ISUZU_FSR');
    const cClass = F?.normalizeVehicleClass ? F.normalizeVehicleClass(carrier.vehicleClass) : String(carrier.vehicleClass || 'ISUZU_FSR');
    const maxKg = Number(carrier.maxWeightKg || F?.getVehicleDef?.(cClass)?.maxKg || 7000);
    const maxCbm = Number(carrier.maxVolumeCbm || F?.getVehicleDef?.(cClass)?.maxCbm || 24);

    if (carrier.isOnline === false || !carrier.kycVerified || maxKg < reqKg || maxCbm < reqCbm) {
      return null;
    }

    const activeTrip = opts.activeTrip !== undefined ? opts.activeTrip : getActiveTripForCarrier(carrier.id, load.id);
    const effLat = activeTrip ? activeTrip.dropLat : carrier.lat;
    const effLng = activeTrip ? activeTrip.dropLng : carrier.lng;
    const deadheadKm = haversineKm(effLat, effLng, load.pickupLat, load.pickupLng);

    // 1. Proximity Score (35%) — Deadhead minimization
    const sProximity = Math.max(0, Math.min(1, 1 - deadheadKm / WEIGHTS.maxDeadheadKm));

    // 2. Capacity & Truck Fit Score (25%) — Exact truck class + optimal payload utilization
    const utilRatio = Math.min(1, reqKg / Math.max(1, maxKg));
    const sCapacity = Math.min(1, (cClass === reqClass ? 0.60 : 0.30) + 0.40 * Math.min(1, utilRatio * 1.15));

    // 3. Smart Backhaul Detection (20%)
    let isBackhaul = false;
    let sBackhaul = activeTrip ? 0.10 : 0.35;
    let returnGapKm = null;
    const originLat = activeTrip ? activeTrip.pickupLat : carrier.homeLat;
    const originLng = activeTrip ? activeTrip.pickupLng : carrier.homeLng;

    if (originLat != null && originLng != null && effLat != null && effLng != null) {
      const emptyReturnKm = haversineKm(effLat, effLng, originLat, originLng);
      returnGapKm = haversineKm(load.dropLat, load.dropLng, originLat, originLng);
      if (activeTrip && deadheadKm <= WEIGHTS.backhaulRadiusKm && emptyReturnKm >= 15 && returnGapKm <= emptyReturnKm * 0.65) {
        isBackhaul = true;
        sBackhaul = Math.max(0.50, Math.min(1, 1 - returnGapKm / Math.max(1, emptyReturnKm)));
      }
    }

    // 4. Reliability & Speed Score (20%)
    const rel = computeCarrierReliability(carrier);
    const sReliability = rel.score01;

    const matchScore = Math.max(1, Math.min(100, Math.round((
      sProximity * WEIGHTS.wProximity +
      sCapacity * WEIGHTS.wCapacityFit +
      sBackhaul * WEIGHTS.wBackhaul +
      sReliability * WEIGHTS.wReliability
    ) * 100)));

    return {
      ...carrier,
      normClass: cClass,
      maxKg,
      maxCbm,
      deadheadKm,
      isBackhaul,
      returnGapKm,
      activeDropName: activeTrip?.dropoffName || '',
      onTimePct: rel.onTimePct,
      avgEpodMins: rel.avgEpodMins,
      matchScore,
      breakdown: {
        proximity: Math.round(sProximity * 100),
        capacityFit: Math.round(sCapacity * 100),
        backhaul: Math.round(sBackhaul * 100),
        reliability: Math.round(sReliability * 100)
      }
    };
  }

  function rankCarriersSmart(load, carriersOverride = null) {
    if (!load) return [];
    const pool = Array.isArray(carriersOverride) ? carriersOverride : (global.KoraFreight?.ensureCarriers?.() || K?.state?.frtCarriers || []);
    return pool
      .map((c) => scoreCarrierForLoad(c, load))
      .filter(Boolean)
      .sort((a, b) => (b.matchScore - a.matchScore) || (a.deadheadKm - b.deadheadKm));
  }

  // ===========================================================================
  // 2. SMART BACKHAUL DETECTOR FOR ACTIVE DRIVERS ("የመመለሻ ጭነት አለ!")
  // ===========================================================================
  function findBackhaulLoadsForTrip(activeLoad, { radiusKm = WEIGHTS.backhaulRadiusKm } = {}) {
    if (!activeLoad || !['ASSIGNED', 'LOADING', 'IN_TRANSIT', 'ARRIVED'].includes(activeLoad.status)) return [];
    const loads = K?.state?.frtLoads || [];
    const carrier = (K?.state?.frtCarriers || []).find((c) => K?.sameId?.(c.id, activeLoad.assignedCarrierId)) || null;
    const legKm = Math.max(10, haversineKm(activeLoad.pickupLat, activeLoad.pickupLng, activeLoad.dropLat, activeLoad.dropLng));

    return loads
      .filter((l) => {
        if (l.status !== 'OPEN' || K?.sameId?.(l.id, activeLoad.id)) return false;
        if (carrier && (Number(l.totalWeightKg || 0) > Number(carrier.maxWeightKg || 99999) || Number(l.totalVolumeCbm || 0) > Number(carrier.maxVolumeCbm || 999))) return false;
        const dh = haversineKm(activeLoad.dropLat, activeLoad.dropLng, l.pickupLat, l.pickupLng);
        const homeGap = haversineKm(l.dropLat, l.dropLng, activeLoad.pickupLat, activeLoad.pickupLng);
        return dh <= radiusKm && homeGap <= legKm * 0.65;
      })
      .map((l) => {
        const deadheadFromDropKm = haversineKm(activeLoad.dropLat, activeLoad.dropLng, l.pickupLat, l.pickupLng);
        const homeGapKm = haversineKm(l.dropLat, l.dropLng, activeLoad.pickupLat, activeLoad.pickupLng);
        const backhaulScore = Math.max(1, Math.min(100, Math.round(
          (1 - deadheadFromDropKm / Math.max(1, radiusKm)) * 50 +
          (1 - Math.min(1, homeGapKm / legKm)) * 50
        )));
        return { ...l, deadheadFromDropKm, homeGapKm, backhaulScore };
      })
      .sort((a, b) => (b.backhaulScore - a.backhaulScore) || (Number(b.targetRateEtb || 0) - Number(a.targetRateEtb || 0)))
      .slice(0, 5);
  }

  // ===========================================================================
  // 3. DYNAMIC FAIR PRICE ESTIMATOR (Distance + Truck + Weight + Road + Demand)
  // ===========================================================================
  function estimateDynamicFairRate({
    distanceKm = 15, weightKg = 1000, volumeCbm = 4,
    vehicleClass = null, roadCondition = 'SMOOTH',
    pickupLat = null, pickupLng = null
  } = {}) {
    const F = global.KoraFreight;
    const baseCalc = F?.calculateFreightRate
      ? F.calculateFreightRate({ distanceKm, weightKg, volumeCbm, vehicleClass, roadCondition })
      : { vehicleClass: vehicleClass || 'ISUZU_FSR', distanceKm, weightKg, estimatedRateEtb: 2500, etaMinutes: 35, breakdown: { baseChargeEtb: 2500, distanceChargeEtb: 0, weightChargeEtb: 0, fuelSurchargeEtb: 0 } };

    const vCode = baseCalc.vehicleClass;
    const openLoads = (K?.state?.frtLoads || []).filter((l) => {
      if (l.status !== 'OPEN') return false;
      if (F?.normalizeVehicleClass && F.normalizeVehicleClass(l.vehicleReq) !== vCode) return false;
      if (pickupLat != null && pickupLng != null) {
        return haversineKm(pickupLat, pickupLng, l.pickupLat, l.pickupLng) <= 50;
      }
      return true;
    }).length;

    const availCarriers = Math.max(1, (K?.state?.frtCarriers || []).filter((c) => {
      if (c.isOnline === false || !c.kycVerified) return false;
      if (Number(c.maxWeightKg || 0) < Number(weightKg || 0)) return false;
      if (pickupLat != null && pickupLng != null && c.lat != null && c.lng != null) {
        return haversineKm(pickupLat, pickupLng, c.lat, c.lng) <= 60;
      }
      return true;
    }).length);

    const supplyDemandRatio = openLoads / availCarriers;
    const demandMultiplier = +Math.max(0.92, Math.min(1.38, 1.0 + (supplyDemandRatio - 0.8) * 0.15)).toFixed(3);
    const roadMultMap = { SMOOTH: 1.0, MODERATE: 1.06, HEAVY: 1.15, WEATHER: 1.12 };
    const roadMultiplier = roadMultMap[String(roadCondition || 'SMOOTH').toUpperCase()] || 1.0;

    const baseTotal = Number(baseCalc.estimatedRateEtb || 1200);
    const suggestedRateEtb = Math.max(
      Number(baseCalc.breakdown?.baseChargeEtb || 1200),
      Math.round((baseTotal * demandMultiplier * roadMultiplier) / 50) * 50
    );
    const minFairEtb = Math.max(Number(baseCalc.breakdown?.baseChargeEtb || 1200), Math.round((suggestedRateEtb * 0.90) / 50) * 50);
    const maxFairEtb = Math.round((suggestedRateEtb * 1.14) / 50) * 50;
    const demandLevel = demandMultiplier >= 1.18 ? 'HIGH' : (demandMultiplier <= 0.96 ? 'LOW' : 'BALANCED');

    return {
      ...baseCalc,
      suggestedRateEtb,
      minFairEtb,
      maxFairEtb,
      ratePerKmEtb: Math.round(suggestedRateEtb / Math.max(1, Number(distanceKm || 1))),
      demandMultiplier,
      roadMultiplier,
      demandLevel,
      openLoadsNearby: openLoads,
      availableCarriersNearby: availCarriers,
      demandAdjustmentEtb: Math.round(suggestedRateEtb - baseTotal)
    };
  }

  // ===========================================================================
  // 4. CONCURRENCY-SAFE TOP-5 WAVE DISPATCH & ATOMIC CLAIM
  // ===========================================================================
  function dispatchLoadWave(loadId, waveNo = 1) {
    const F = global.KoraFreight;
    const load = (K?.state?.frtLoads || []).find((l) => K?.sameId?.(l.id, loadId));
    if (!load || load.status !== 'OPEN') return { ok: false, error: 'LOAD_LOCKED_OR_NOT_OPEN' };

    const waves = ensureWaves();
    const now = Date.now();
    // Expire outdated offers
    waves.forEach((w) => {
      if (K?.sameId?.(w.loadId, load.id) && w.status === 'OFFERED' && now >= Number(w.expiresAt || 0)) {
        w.status = 'EXPIRED';
      }
    });

    const alreadyNotified = new Set(waves.filter((w) => K?.sameId?.(w.loadId, load.id)).map((w) => String(w.carrierId)));
    const ranked = rankCarriersSmart(load).filter((c) => !alreadyNotified.has(String(c.id)));
    const topFive = ranked.slice(0, WEIGHTS.waveSize);
    const expiresAt = now + WEIGHTS.waveTtlMs;

    const createdOffers = topFive.map((c, idx) => {
      const offer = {
        id: 'wv_' + (K?.uuid?.() || `${now}_${idx}`),
        loadId: load.id,
        loadNo: load.loadNo,
        carrierId: c.id,
        driverName: c.driverName,
        waveNo: Number(waveNo || 1),
        rankPos: idx + 1,
        matchScore: c.matchScore,
        deadheadKm: c.deadheadKm,
        isBackhaul: Boolean(c.isBackhaul),
        offeredRateEtb: Number(load.targetRateEtb || 0),
        status: 'OFFERED',
        breakdown: c.breakdown,
        expiresAt,
        createdAt: now
      };
      waves.unshift(offer);
      return offer;
    });

    K?.logAudit?.('FREIGHT_WAVE_DISPATCH', load.loadNo, `Wave #${waveNo} -> ${createdOffers.length} carrier(s)`);
    K?.saveState?.();

    if (K?.isUuid?.(load.id)) {
      K?.api?.enqueueCloudOp?.('rpc_dispatch_load_wave', {
        p_load_id: load.id, p_wave_no: Number(waveNo || 1)
      }, null, `WAVE #${waveNo}: ${load.loadNo}`);
    }

    return { ok: true, loadId: load.id, waveNo: Number(waveNo || 1), notifiedCount: createdOffers.length, expiresAt, offers: createdOffers };
  }

  function getActiveWaveOffersForLoad(loadId) {
    const now = Date.now();
    return ensureWaves().filter((w) => K?.sameId?.(w.loadId, loadId) && w.status === 'OFFERED' && now < Number(w.expiresAt || 0));
  }

  // Concurrency-safe atomic claim (Local lock guard + Cloud `rpc_claim_load_atomic` with FOR UPDATE SKIP LOCKED)
  function claimLoadAtomic(loadId, carrierId, expectedVersion = null) {
    const lockKey = String(loadId);
    if (claimedLocks.has(lockKey)) {
      return { ok: false, error: 'LOAD_LOCKED_OR_TAKEN' };
    }
    claimedLocks.add(lockKey);
    try {
      const F = global.KoraFreight;
      if (!F?.instantBookLoad) return { ok: false, error: 'FREIGHT_MODULE_MISSING' };
      const res = F.instantBookLoad(loadId, carrierId, expectedVersion, { skipCloudQueue: true });
      if (!res.ok) return { ok: false, error: res.error === 'LOAD_ALREADY_TAKEN' ? 'LOAD_LOCKED_OR_TAKEN' : res.error };

      // Mark winning wave offer ACCEPTED and supersede competing offers
      ensureWaves().forEach((w) => {
        if (K?.sameId?.(w.loadId, loadId) && w.status === 'OFFERED') {
          w.status = K?.sameId?.(w.carrierId, carrierId) ? 'ACCEPTED' : 'SUPERSEDED';
          w.respondedAt = Date.now();
        }
      });
      K?.saveState?.();

      if (K?.isUuid?.(loadId) && K?.isUuid?.(carrierId)) {
        K?.api?.enqueueCloudOp?.('rpc_claim_load_atomic', {
          p_load_id: loadId,
          p_carrier_id: carrierId,
          p_expected_version: expectedVersion
        }, null, `CLAIM: ${res.load?.loadNo || loadId}`);
      }
      return res;
    } finally {
      claimedLocks.delete(lockKey);
    }
  }

  const KoraFreightMatcher = {
    WEIGHTS,
    haversineKm,
    scoreCarrierForLoad,
    rankCarriersSmart,
    findBackhaulLoadsForTrip,
    estimateDynamicFairRate,
    dispatchLoadWave,
    getActiveWaveOffersForLoad,
    claimLoadAtomic
  };

  if (K) K.freightMatcher = KoraFreightMatcher;
  global.KoraFreightMatcher = KoraFreightMatcher;
})(typeof window !== 'undefined' ? window : globalThis);
