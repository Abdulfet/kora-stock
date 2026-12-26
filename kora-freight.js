// =============================================================================
// ኮራ ስቶክ (Kora Stock v48) — World-Class Freight Platform Engine (kora-freight.js)
// Uber Freight / Convoy Grade Capabilities:
// • Smart Load Board & Carrier Matching (Pickup, FSR, Eurotracker, Trailer, Reefer)
// • Capacity (Weight kg / CBM) + Distance Smart Match Scoring (0–100)
// • Transparent Itemized Pricing (Base + Distance + Weight + Fuel Surcharge)
// • Live Route, OSRM ETA, Road Condition & Automatic Arrival Geofencing (<=500m)
// • Detention / Waiting Fee Calculator (15-min increments after free waiting window)
// • Zero-Bypass Digital e-POD Trust Gate (OTP/QR + Receiver Signature + Photo)
// • Printable Driver/Carrier & Organization Settlement Statement
// =============================================================================
(function (global) {
  'use strict';

  const K = global.Kora;
  if (!K) return;

  // Canonical vehicle classes supporting Pickup, FSR, Eurotracker, Trailer (+ legacy code aliases)
  const VEHICLE_CLASSES = [
    { code: 'PICKUP',       alias: 'PICKUP',      am: 'ፒክአፕ (1.5 ቶን)',        en: 'Pickup (1.5T)',       maxKg: 1500,  maxCbm: 6,  baseEtb: 1200, perKmEtb: 45,  perTonKm: 8,  detentionHrEtb: 250, freeWaitMin: 45 },
    { code: 'ISUZU_FSR',    alias: 'FSR',         am: 'አይሱዙ FSR (7 ቶን)',      en: 'Isuzu FSR (7T)',      maxKg: 7000,  maxCbm: 24, baseEtb: 2500, perKmEtb: 78,  perTonKm: 11, detentionHrEtb: 350, freeWaitMin: 60 },
    { code: 'SINO_20T',     alias: 'EUROTRACKER', am: 'ዩሮትራከር / 20T',         en: 'Eurotracker (20T)',   maxKg: 20000, maxCbm: 48, baseEtb: 5200, perKmEtb: 135, perTonKm: 14, detentionHrEtb: 500, freeWaitMin: 60 },
    { code: 'FLATBED_40FT', alias: 'TRAILER',     am: 'ትሬለር / Trailer (35T)',  en: 'Trailer 40ft (35T)',  maxKg: 35000, maxCbm: 68, baseEtb: 8500, perKmEtb: 195, perTonKm: 16, detentionHrEtb: 650, freeWaitMin: 90 },
    { code: 'REEFER',       alias: 'REEFER',      am: 'ማቀዝቀዣ (15 ቶን)',        en: 'Reefer (15T)',        maxKg: 15000, maxCbm: 40, baseEtb: 6500, perKmEtb: 165, perTonKm: 18, detentionHrEtb: 600, freeWaitMin: 60 }
  ];

  const ROAD_CONDITIONS = {
    SMOOTH:   { am: 'ክፍት መንገድ',    en: 'Clear Road',    cls: 'emerald', speedFactor: 1.0 },
    MODERATE: { am: 'መካከለኛ ትራፊክ', en: 'Moderate Traffic', cls: 'amber',   speedFactor: 0.78 },
    HEAVY:    { am: 'ከባድ ጭንቅንቅ',   en: 'Heavy Traffic', cls: 'rose',    speedFactor: 0.55 },
    WEATHER:  { am: 'ዝናብ / አደጋ',   en: 'Weather Alert', cls: 'primary', speedFactor: 0.68 }
  };

  const LOAD_STATUS_META = {
    OPEN:         { am: 'ክፍት (Load Board)', en: 'Open',          cls: 'amber' },
    ASSIGNED:     { am: 'አጓጓዥ ተመድቧል',      en: 'Assigned',      cls: 'primary' },
    LOADING:      { am: 'በመጫን ላይ',         en: 'Loading',       cls: 'teal' },
    IN_TRANSIT:   { am: 'በጉዞ ላይ',          en: 'In Transit',    cls: 'teal' },
    ARRIVED:      { am: 'ደርሷል (Geofence)', en: 'Arrived',       cls: 'emerald' },
    DELIVERED:    { am: 'e-POD ተረጋግጧል',    en: 'Delivered',     cls: 'emerald' },
    RELAY_NEEDED: { am: 'መኪና ብልሽት (Relay)', en: 'Relay Needed', cls: 'rose' },
    CANCELLED:    { am: 'ተሰርዟል',           en: 'Cancelled',     cls: 'rose' }
  };

  const TIER_META = {
    OWN:        { am: 'የራስ መኪና',   en: 'Own Fleet',   cls: 'emerald' },
    '3PL':      { am: '3PL ኮንትራት', en: 'Contract 3PL', cls: 'primary' },
    OPEN_BOARD: { am: 'ክፍት ገበያ',   en: 'Open Board',  cls: 'amber' }
  };

  const GEOFENCE_RADIUS_M = 500;
  let boardFilter = 'ALL';
  let vehicleFilter = 'ALL';
  let tierFilter = 'ALL';
  let dispatchMode = 'SHIPPER'; // 'SHIPPER' | 'DRIVER'
  let filterSheetOpen = false;
  let detailLoadId = null;
  let freightCssInjected = false;
  let emptyEst = { pickup: '', dropoff: '', km: 18, kg: 3500, veh: 'ISUZU_FSR' };
  let epodPhotoDraft = '';

  function normalizeVehicleClass(code) {
    const up = String(code || '').trim().toUpperCase();
    if (up === 'FSR') return 'ISUZU_FSR';
    if (up === 'EUROTRACKER' || up === 'SINO') return 'SINO_20T';
    if (up === 'TRAILER' || up === 'FLATBED') return 'FLATBED_40FT';
    const found = VEHICLE_CLASSES.find((v) => v.code === up || v.alias === up);
    return found ? found.code : 'ISUZU_FSR';
  }

  function getVehicleDef(code) {
    const norm = normalizeVehicleClass(code);
    return VEHICLE_CLASSES.find((v) => v.code === norm) || VEHICLE_CLASSES[1];
  }

  function ensureCarriers() {
    if (!Array.isArray(K.state.frtCarriers)) K.state.frtCarriers = [];
    if (!K.state.frtCarriers.length) {
      K.state.frtCarriers = [
        { id: 'car_3pl_1', carrierType: 'CONTRACT_3PL', vehicleClass: 'ISUZU_FSR', driverName: 'ዳዊት ትራንስፖርት (FSR)', phone: '0911405060', plateNo: 'AA 3-88210', maxWeightKg: 7000, maxVolumeCbm: 24, kycVerified: true, ratingAvg: 4.9, isOnline: true, lat: 8.981, lng: 38.772 },
        { id: 'car_mkt_1', carrierType: 'MARKET_CARRIER', vehicleClass: 'SINO_20T', driverName: 'አቢሲኒያ ዩሮትራከር (20T)', phone: '0922708090', plateNo: 'ET 3-44912', maxWeightKg: 20000, maxVolumeCbm: 48, kycVerified: true, ratingAvg: 4.8, isOnline: true, lat: 8.932, lng: 38.761 },
        { id: 'car_trl_1', carrierType: 'MARKET_CARRIER', vehicleClass: 'FLATBED_40FT', driverName: 'ናይል ትሬለር (40ft)', phone: '0933506070', plateNo: 'ET 3-91024', maxWeightKg: 35000, maxVolumeCbm: 68, kycVerified: true, ratingAvg: 4.9, isOnline: true, lat: 8.904, lng: 38.779 }
      ];
    }
    return K.state.frtCarriers;
  }

  function ensureLoads() {
    if (!Array.isArray(K.state.frtLoads)) K.state.frtLoads = [];
    return K.state.frtLoads;
  }

  function ensureBids() {
    if (!Array.isArray(K.state.frtBids)) K.state.frtBids = [];
    return K.state.frtBids;
  }

  function ensureTelemetry() {
    if (!Array.isArray(K.state.frtTelemetry)) K.state.frtTelemetry = [];
    return K.state.frtTelemetry;
  }

  function ensureEpods() {
    if (!Array.isArray(K.state.frtEpodRecords)) K.state.frtEpodRecords = [];
    return K.state.frtEpodRecords;
  }

  function ensureGeofenceLog() {
    if (!Array.isArray(K.state.frtGeofenceEvents)) K.state.frtGeofenceEvents = [];
    return K.state.frtGeofenceEvents;
  }

  function haversineKm(lat1, lng1, lat2, lng2) {
    const R = 6371;
    const dLat = (Number(lat2) - Number(lat1)) * Math.PI / 180;
    const dLng = (Number(lng2) - Number(lng1)) * Math.PI / 180;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(Number(lat1) * Math.PI / 180) * Math.cos(Number(lat2) * Math.PI / 180) * Math.sin(dLng / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  // ---------------------------------------------------------------------------
  // 1. Transparent Pricing Engine & Capacity-Aware Smart Matching
  // ---------------------------------------------------------------------------
  function recommendVehicleClass(weightKg, volumeCbm = 0) {
    const w = Math.max(0, Number(weightKg || 0));
    const v = Math.max(0, Number(volumeCbm || 0));
    if (w <= 1500 && v <= 6) return 'PICKUP';
    if (w <= 7000 && v <= 24) return 'ISUZU_FSR';
    if (w <= 20000 && v <= 48) return 'SINO_20T';
    return 'FLATBED_40FT';
  }

  function calculateFreightRate({ distanceKm = 12, weightKg = 1000, volumeCbm = 4, vehicleClass = null, roadCondition = 'SMOOTH' }) {
    const km = Math.max(1, Number(distanceKm || 1));
    const kg = Math.max(1, Number(weightKg || 1));
    const tons = kg / 1000;
    const vCode = vehicleClass ? normalizeVehicleClass(vehicleClass) : recommendVehicleClass(kg, volumeCbm);
    const vc = getVehicleDef(vCode);
    const road = ROAD_CONDITIONS[roadCondition] || ROAD_CONDITIONS.SMOOTH;

    const baseChargeEtb = vc.baseEtb;
    const distanceChargeEtb = K.round2(km * vc.perKmEtb);
    const weightChargeEtb = K.round2(km * tons * vc.perTonKm);
    const subtotal = baseChargeEtb + distanceChargeEtb + weightChargeEtb;
    const fuelSurchargeEtb = K.round2(subtotal * 0.06);
    const estimatedRateEtb = Math.max(vc.baseEtb, Math.round((subtotal + fuelSurchargeEtb) / 50) * 50);
    const avgSpeedKmh = Math.max(12, 28 * road.speedFactor);
    const etaMinutes = Math.max(12, Math.round((km / avgSpeedKmh) * 60) + 12);

    return {
      vehicleClass: vc.code,
      vehicleAlias: vc.alias,
      vehicleLabel: K.L(vc.am, vc.en),
      distanceKm: K.round2(km),
      weightKg: K.round2(kg),
      volumeCbm: K.round2(Math.max(0.5, Number(volumeCbm || 4))),
      breakdown: {
        baseChargeEtb,
        distanceChargeEtb,
        weightChargeEtb,
        fuelSurchargeEtb
      },
      detentionRatePerHrEtb: vc.detentionHrEtb,
      freeWaitingMins: vc.freeWaitMin,
      estimatedRateEtb,
      etaMinutes
    };
  }

  // Smart Carrier Matcher: scores online carriers by capacity fit, deadhead distance, class match & rating
  function rankCarriersForLoad(load) {
    if (!load) return [];
    if (global.KoraFreightMatcher?.rankCarriersSmart) {
      return global.KoraFreightMatcher.rankCarriersSmart(load, ensureCarriers());
    }
    const reqKg = Number(load.totalWeightKg || 0);
    const reqCbm = Number(load.totalVolumeCbm || 0);
    const reqClass = normalizeVehicleClass(load.vehicleReq);

    const pool = ensureCarriers().map((c) => ({
      ...c,
      normClass: normalizeVehicleClass(c.vehicleClass),
      maxKg: Number(c.maxWeightKg || getVehicleDef(c.vehicleClass).maxKg),
      maxCbm: Number(c.maxVolumeCbm || getVehicleDef(c.vehicleClass).maxCbm)
    }));

    return pool
      .filter((c) => c.isOnline !== false && c.kycVerified && c.maxKg >= reqKg && c.maxCbm >= reqCbm)
      .map((c) => {
        const deadheadKm = (c.lat && c.lng && load.pickupLat && load.pickupLng)
          ? K.round2(haversineKm(c.lat, c.lng, load.pickupLat, load.pickupLng))
          : 10;
        const distScore = Math.max(0, 40 - deadheadKm * 1.4);
        const classScore = c.normClass === reqClass ? 28 : 16;
        const capUtil = Math.min(1, reqKg / Math.max(1, c.maxKg));
        const capScore = Math.round(capUtil * 16);
        const ratingScore = Math.round((Number(c.ratingAvg || 4.5) / 5) * 16);
        const matchScore = Math.max(1, Math.min(100, Math.round(distScore + classScore + capScore + ratingScore)));
        return { ...c, deadheadKm, matchScore };
      })
      .sort((a, b) => b.matchScore - a.matchScore);
  }

  // ---------------------------------------------------------------------------
  // 2. Detention / Waiting Fee & Transparent Trip Settlement Engine
  // ---------------------------------------------------------------------------
  function calculateDetentionFee(load, nowMs = Date.now()) {
    if (!load) return { totalWaitMins: 0, freeWaitMins: 60, billableMins: 0, ratePerHrEtb: 350, detentionFeeEtb: 0 };
    const vc = getVehicleDef(load.vehicleReq);
    const freePerStop = Number(load.freeWaitingMins ?? vc.freeWaitMin ?? 60);
    const ratePerHr = Number(load.detentionRatePerHrEtb ?? vc.detentionHrEtb ?? 350);

    let pickupWaitMins = 0;
    if (load.arrivedPickupAt) {
      const endPick = load.departedPickupAt || load.dispatchedAt || (load.status === 'LOADING' ? nowMs : load.arrivedPickupAt);
      pickupWaitMins = Math.max(0, Math.round((Number(endPick) - Number(load.arrivedPickupAt)) / 60000));
    }

    let dropWaitMins = 0;
    if (load.arrivedDropoffAt) {
      const endDrop = load.deliveredAt || (load.status === 'ARRIVED' ? nowMs : load.arrivedDropoffAt);
      dropWaitMins = Math.max(0, Math.round((Number(endDrop) - Number(load.arrivedDropoffAt)) / 60000));
    }

    const manualExtraMins = Math.max(0, Number(load.manualWaitingMins || 0));
    const billPickup = Math.max(0, pickupWaitMins - freePerStop);
    const billDrop = Math.max(0, dropWaitMins - freePerStop);
    const totalWaitMins = pickupWaitMins + dropWaitMins + manualExtraMins;
    const billableMins = billPickup + billDrop + manualExtraMins;

    // Industry standard: bill in 15-minute increments once free window is exceeded
    const billableQuarters = billableMins > 0 ? Math.ceil(billableMins / 15) : 0;
    const detentionFeeEtb = K.round2((billableQuarters * 0.25) * ratePerHr);

    return {
      pickupWaitMins,
      dropWaitMins,
      totalWaitMins,
      freeWaitMins: freePerStop,
      billableMins,
      ratePerHrEtb: ratePerHr,
      detentionFeeEtb
    };
  }

  function logWaitingCheckpoint(loadId, { zone = 'DROPOFF', extraBillableMins = 0 } = {}) {
    const load = ensureLoads().find((l) => K.sameId(l.id, loadId));
    if (!load) return { ok: false, error: 'NOT_FOUND' };
    const now = Date.now();
    if (extraBillableMins > 0) {
      load.manualWaitingMins = Math.max(0, Number(load.manualWaitingMins || 0) + Number(extraBillableMins));
    } else if (zone === 'PICKUP' && !load.arrivedPickupAt) {
      load.arrivedPickupAt = now;
    } else if (zone === 'DROPOFF' && !load.arrivedDropoffAt) {
      load.arrivedDropoffAt = now;
    }
    const det = calculateDetentionFee(load, now);
    load.detentionFeeEtb = det.detentionFeeEtb;
    load.updatedAt = now;
    K.saveState();
    return { ok: true, detention: det, load };
  }

  function computeLoadSettlement(load) {
    if (!load) return null;
    const det = calculateDetentionFee(load);
    const baseFreightEtb = K.round2(Number(load.agreedRateEtb ?? load.targetRateEtb ?? 0));
    const detentionFeeEtb = K.round2(Math.max(Number(load.detentionFeeEtb || 0), det.detentionFeeEtb));
    const grossFreightEtb = K.round2(baseFreightEtb + detentionFeeEtb);
    const isOwn = load.assignedCarrierType === 'OWN_FLEET' || load.dispatchTier === 'OWN';
    const platformPct = isOwn ? 0 : Number(K.state.cfg?.freightCommissionPct ?? 5);
    const platformFeeEtb = K.round2(grossFreightEtb * (platformPct / 100));
    const tripExpensesEtb = K.round2(Number(load.tripExpensesEtb || 0));
    const netCarrierPayoutEtb = K.round2(Math.max(0, grossFreightEtb - platformFeeEtb));
    const orgNetCostEtb = K.round2(isOwn ? tripExpensesEtb : grossFreightEtb);

    return {
      loadNo: load.loadNo,
      carrierName: load.assignedDriver || '-',
      plateNo: load.assignedPlate || '-',
      carrierType: load.assignedCarrierType || load.dispatchTier,
      baseFreightEtb,
      detentionFeeEtb,
      detentionBillableMins: det.billableMins,
      grossFreightEtb,
      platformPct,
      platformFeeEtb,
      tripExpensesEtb,
      netCarrierPayoutEtb,
      orgNetCostEtb
    };
  }

  // ---------------------------------------------------------------------------
  // 3. Cascading Freight Waterfall & Load Lifecycle
  // ---------------------------------------------------------------------------
  function generateOfflineOtp() {
    const code = String(1000 + Math.floor(Math.random() * 9000));
    const salt = 'otp_' + K.uuid().slice(0, 10);
    const hash = K.hashPin(code, salt);
    return { code, salt, hash };
  }

  function createFreightLoad({
    subOrderId = null, subOrderNo = '', pickupName = '', dropoffName = '',
    pickupLat = 8.9125, pickupLng = 38.7652, dropLat = 8.9974, dropLng = 38.7892,
    weightKg = 1000, volumeCbm = 4, vehicleReq = null, bookingMode = 'BIDDING',
    targetRateEtb = null, itemSummary = '', lines = [], parentLoadId = null, legSeq = 1,
    roadCondition = 'SMOOTH'
  }) {
    ensureCarriers();
    const loads = ensureLoads();

    if (subOrderId && legSeq === 1) {
      const ex = loads.find((l) => l.subOrderId === subOrderId && l.legSeq === 1);
      if (ex) return { ok: true, status: 'already_exists', load: ex };
    }

    const straightKm = haversineKm(pickupLat, pickupLng, dropLat, dropLng);
    const estKm = K.round2(Math.max(2, straightKm * 1.28));
    const calc = calculateFreightRate({ distanceKm: estKm, weightKg, volumeCbm, vehicleClass: vehicleReq, roadCondition });
    const rate = targetRateEtb !== null && Number(targetRateEtb) > 0 ? K.round2(Number(targetRateEtb)) : calc.estimatedRateEtb;

    const hasOnlineOwn = (K.state.fleet || []).some((f) => f.online !== false);
    const hasOnline3pl = ensureCarriers().some((c) => c.carrierType === 'CONTRACT_3PL' && c.isOnline);
    const startTier = parentLoadId ? 'OPEN_BOARD' : (hasOnlineOwn ? 'OWN' : (hasOnline3pl ? '3PL' : 'OPEN_BOARD'));

    const otp = generateOfflineOtp();
    const loadNo = K.nextDocSeq('LD');
    const br0 = K.state.branches?.[0];

    const load = {
      id: 'ld_' + K.uuid(),
      loadNo,
      subOrderId: subOrderId || null,
      subOrderNo: subOrderNo || '',
      parentLoadId: parentLoadId || null,
      legSeq: Number(legSeq || 1),
      pickupName: pickupName || br0?.name || K.L('ዋና መጋዘን', 'Main Warehouse'),
      pickupLat: Number(pickupLat || br0?.lat || 8.9125),
      pickupLng: Number(pickupLng || br0?.lng || 38.7652),
      dropoffName: dropoffName || K.L('ቦሌ', 'Bole'),
      dropLat: Number(dropLat || 8.9974),
      dropLng: Number(dropLng || 38.7892),
      distanceKm: calc.distanceKm,
      etaMinutes: calc.etaMinutes,
      roadCondition: ROAD_CONDITIONS[roadCondition] ? roadCondition : 'SMOOTH',
      totalWeightKg: calc.weightKg,
      totalVolumeCbm: calc.volumeCbm,
      vehicleReq: calc.vehicleClass,
      dispatchTier: startTier,
      bookingMode: bookingMode === 'INSTANT' ? 'INSTANT' : 'BIDDING',
      rateBreakdown: calc.breakdown,
      freeWaitingMins: calc.freeWaitingMins,
      detentionRatePerHrEtb: calc.detentionRatePerHrEtb,
      detentionFeeEtb: 0,
      tripExpensesEtb: 0,
      targetRateEtb: rate,
      agreedRateEtb: null,
      assignedCarrierId: null,
      assignedDriver: '',
      assignedPlate: '',
      assignedCarrierType: '',
      itemSummary: itemSummary || (lines.map((x) => `${x.title || x.name} × ${x.qty}`).join(' · ') || K.L('የንግድ ጭነት', 'Freight Cargo')),
      lines: Array.isArray(lines) ? lines.map((l) => ({ itemId: l.itemId || '', title: l.title || l.name || '-', qty: Number(l.qty || 1), unit: l.unit || '' })) : [],
      otpCode: otp.code,
      otpHash: otp.hash,
      otpSalt: otp.salt,
      qrToken: `KORA-EPOD:${loadNo}:${otp.code}`,
      status: 'OPEN',
      stateVersion: 1,
      date: K.todayEatIso(),
      createdAt: Date.now(),
      updatedAt: Date.now()
    };

    loads.unshift(load);
    K.logAudit('FREIGHT_LOAD_CREATED', loadNo, `${load.pickupName} ➔ ${load.dropoffName} (${startTier})`);
    K.saveState();

    K.events?.emit('FREIGHT_LOAD_CREATED', {
      loadId: load.id, loadNo, subOrderId, dispatchTier: startTier, targetRateEtb: rate
    }, { aggregateType: 'frt_load', aggregateId: load.id, label: `LOAD: ${loadNo}` });

    return { ok: true, status: 'created', load };
  }

  function createLoadFromSubOrder(subOrderId) {
    const sub = (K.state.mktSubOrders || []).find((s) => K.sameId(s.id, subOrderId));
    if (!sub) return { ok: false, error: 'SUB_ORDER_NOT_FOUND' };
    const brObj = (K.state.branches || []).find((b) => b.name === sub.branch) || K.state.branches?.[0];
    let totalKg = 0;
    (sub.lines || []).forEach((l) => {
      const it = (K.state.inventory || []).find((x) => K.sameId(x.id, l.itemId));
      const unitW = Number(it?.unitWeightKg || 0);
      totalKg += unitW > 0 ? (unitW * Number(l.qty || 1)) : (Number(l.qty || 1) * 15);
    });
    return createFreightLoad({
      subOrderId: sub.id,
      subOrderNo: sub.subOrderNo,
      pickupName: sub.branch || brObj?.name || '',
      pickupLat: brObj?.lat || 8.9125,
      pickupLng: brObj?.lng || 38.7652,
      dropoffName: sub.deliveryAddress || sub.buyerName || K.L('ቦሌ', 'Bole'),
      dropLat: (brObj?.lat || 8.9125) + 0.065,
      dropLng: (brObj?.lng || 38.7652) + 0.025,
      weightKg: Math.max(100, totalKg),
      targetRateEtb: Number(sub.freightEtb || 0) > 0 ? Number(sub.freightEtb) : null,
      bookingMode: 'BIDDING',
      lines: sub.lines || []
    });
  }

  function escalateWaterfall(loadId, targetTier = null) {
    const load = ensureLoads().find((l) => K.sameId(l.id, loadId));
    if (!load || load.status !== 'OPEN') return { ok: false, error: 'LOAD_NOT_OPEN' };
    const order = ['OWN', '3PL', 'OPEN_BOARD'];
    const next = targetTier && order.includes(targetTier)
      ? targetTier
      : order[Math.min(order.length - 1, order.indexOf(load.dispatchTier) + 1)];
    if (next === load.dispatchTier) return { ok: true, load };
    load.dispatchTier = next;
    load.stateVersion = Number(load.stateVersion || 1) + 1;
    load.updatedAt = Date.now();
    K.logAudit('FREIGHT_WATERFALL', load.loadNo, `Tier ➔ ${next}`);
    K.saveState();
    K.events?.emit('LOAD_ESCALATED', { loadId: load.id, loadNo: load.loadNo, tier: next }, { aggregateType: 'frt_load', aggregateId: load.id });
    return { ok: true, load };
  }

  function assignCarrierInternal(load, carrierObj, agreedRateEtb, mode) {
    load.assignedCarrierId = carrierObj.id;
    load.assignedDriver = carrierObj.driverName || carrierObj.driver || '-';
    load.assignedPlate = carrierObj.plateNo || carrierObj.plate || '-';
    load.assignedCarrierType = carrierObj.carrierType || 'OWN_FLEET';
    load.agreedRateEtb = K.round2(Math.max(0, Number(agreedRateEtb ?? load.targetRateEtb ?? 0)));
    load.status = 'ASSIGNED';
    load.stateVersion = Number(load.stateVersion || 1) + 1;
    load.updatedAt = Date.now();

    if (load.subOrderId && K.commerce) {
      const sub = (K.state.mktSubOrders || []).find((s) => K.sameId(s.id, load.subOrderId));
      if (sub) {
        if (load.agreedRateEtb > 0 && sub.freightEtb === 0) sub.freightEtb = load.agreedRateEtb;
        if (sub.state === 'CONFIRMED_ESCROW') {
          K.commerce.transitionSubOrder(sub.id, 'ASSIGNED', {
            expectedVersion: sub.stateVersion,
            carrierId: carrierObj.id,
            note: `${load.loadNo} · ${load.assignedDriver}`
          });
        }
      }
    }

    K.logAudit('FREIGHT_ASSIGNED', load.loadNo, `${load.assignedDriver} (${mode}) · ${K.fmtMoney(load.agreedRateEtb)}`);
    K.saveState();
    K.events?.emit('LOAD_ASSIGNED', {
      loadId: load.id, loadNo: load.loadNo, carrierId: carrierObj.id, agreedRateEtb: load.agreedRateEtb, mode
    }, { aggregateType: 'frt_load', aggregateId: load.id, label: `ASSIGN: ${load.loadNo}` });
  }

  function assignOwnFleet(loadId, fleetId) {
    const load = ensureLoads().find((l) => K.sameId(l.id, loadId));
    if (!load || load.status !== 'OPEN') return { ok: false, error: 'LOAD_NOT_OPEN' };
    const f = (K.state.fleet || []).find((x) => K.sameId(x.id, fleetId));
    if (!f) return { ok: false, error: 'VEHICLE_NOT_FOUND' };
    assignCarrierInternal(load, { id: f.id, driverName: f.driver, plateNo: f.plate, carrierType: 'OWN_FLEET' }, 0, 'OWN_FLEET');
    return { ok: true, load };
  }

  function instantBookLoad(loadId, carrierId, expectedVersion = null, opts = {}) {
    const load = ensureLoads().find((l) => K.sameId(l.id, loadId));
    if (!load) return { ok: false, error: 'NOT_FOUND' };
    if (load.status !== 'OPEN') return { ok: false, error: 'LOAD_ALREADY_TAKEN' };
    if (expectedVersion !== null && Number(load.stateVersion) !== Number(expectedVersion)) {
      return { ok: false, error: 'CONCURRENT_MODIFICATION' };
    }
    const car = ensureCarriers().find((c) => K.sameId(c.id, carrierId));
    if (!car) return { ok: false, error: 'CARRIER_NOT_FOUND' };
    if (car.carrierType === 'MARKET_CARRIER' && !car.kycVerified) {
      return { ok: false, error: 'CARRIER_KYC_REQUIRED' };
    }

    ensureBids().forEach((b) => { if (K.sameId(b.loadId, load.id) && b.status === 'OPEN') b.status = 'REJECTED'; });
    assignCarrierInternal(load, car, load.targetRateEtb, 'INSTANT');

    if (!opts?.skipCloudQueue && K.isUuid(load.id) && K.isUuid(car.id)) K.api?.enqueueCloudOp?.('rpc_instant_book_load', {
      p_load_id: load.id, p_carrier_id: car.id, p_expected_version: load.stateVersion - 1
    }, null, `BOOK: ${load.loadNo}`);
    return { ok: true, load };
  }

  function placeBid({ loadId, carrierId, bidAmountEtb, etaMinutes = 45, note = '' }) {
    const load = ensureLoads().find((l) => K.sameId(l.id, loadId));
    if (!load || load.status !== 'OPEN') return { ok: false, error: 'LOAD_NOT_OPEN' };
    const car = ensureCarriers().find((c) => K.sameId(c.id, carrierId));
    if (!car) return { ok: false, error: 'CARRIER_NOT_FOUND' };
    if (car.carrierType === 'MARKET_CARRIER' && !car.kycVerified) {
      return { ok: false, error: 'CARRIER_KYC_REQUIRED' };
    }
    const amt = K.round2(Math.max(0, Number(bidAmountEtb || 0)));
    if (amt <= 0) return { ok: false, error: 'INVALID_BID_AMOUNT' };

    const bids = ensureBids();
    let bid = bids.find((b) => K.sameId(b.loadId, load.id) && K.sameId(b.carrierId, car.id) && b.status === 'OPEN');
    if (bid) {
      bid.bidAmountEtb = amt;
      bid.etaMinutes = Number(etaMinutes || 45);
      bid.note = String(note || '').trim();
      bid.updatedAt = Date.now();
    } else {
      bid = {
        id: 'bid_' + K.uuid(),
        loadId: load.id, loadNo: load.loadNo, carrierId: car.id,
        carrierName: car.driverName, plateNo: car.plateNo, vehicleClass: car.vehicleClass,
        ratingAvg: car.ratingAvg || 5, bidAmountEtb: amt, etaMinutes: Number(etaMinutes || 45),
        note: String(note || '').trim(), status: 'OPEN', expiresAt: Date.now() + 12 * 3600000, createdAt: Date.now()
      };
      bids.unshift(bid);
    }

    K.logAudit('FREIGHT_BID', load.loadNo, `${car.driverName} · ${K.fmtMoney(amt)}`);
    K.saveState();
    K.events?.emit('BID_PLACED', { bidId: bid.id, loadId: load.id, carrierId: car.id, bidAmountEtb: amt }, { aggregateType: 'frt_bid', aggregateId: bid.id });
    return { ok: true, bid };
  }

  function acceptBid(bidId) {
    const bids = ensureBids();
    const bid = bids.find((b) => K.sameId(b.id, bidId));
    if (!bid || bid.status !== 'OPEN') return { ok: false, error: 'BID_NOT_OPEN' };
    const load = ensureLoads().find((l) => K.sameId(l.id, bid.loadId));
    if (!load || load.status !== 'OPEN') return { ok: false, error: 'LOAD_NOT_OPEN' };
    const car = ensureCarriers().find((c) => K.sameId(c.id, bid.carrierId));
    if (!car) return { ok: false, error: 'CARRIER_NOT_FOUND' };

    bid.status = 'ACCEPTED';
    bids.forEach((b) => {
      if (K.sameId(b.loadId, load.id) && !K.sameId(b.id, bid.id) && b.status === 'OPEN') b.status = 'REJECTED';
    });

    assignCarrierInternal(load, car, bid.bidAmountEtb, 'BIDDING');
    if (K.isUuid(bid.id)) K.api?.enqueueCloudOp?.('rpc_accept_freight_bid', { p_bid_id: bid.id }, null, `ACCEPT BID: ${load.loadNo}`);
    return { ok: true, load, bid };
  }

  // ---------------------------------------------------------------------------
  // 4. Tally/Gate Pass Dispatch, Breakdown Relay & Automatic Arrival Geofencing
  // ---------------------------------------------------------------------------
  function sendLoadToTally(loadId) {
    const load = ensureLoads().find((l) => K.sameId(l.id, loadId));
    if (!load) return { ok: false, error: 'NOT_FOUND' };
    const items = (load.lines || []).filter((l) => l.itemId).map((l, idx) => ({
      lineKey: `ld_${idx}_${l.itemId}`, itemId: l.itemId, name: l.title,
      unit: l.unit || '', loc: 'A-01', target: Number(l.qty || 0), strokes: []
    }));
    if (!items.length) {
      K.ui?.toast(K.L('ለዚህ ጭነት የተገናኘ የመጋዘን ዕቃ የለም', 'No warehouse inventory lines linked to this load'), 'warn');
      return { ok: false, error: 'NO_INVENTORY_LINES' };
    }
    const tkId = 'tk_' + K.uuid();
    K.state.tally.tickets.push({
      id: tkId, dir: 'OUT', docNo: load.loadNo, party: load.dropoffName, branch: load.pickupName,
      linkedLoadId: load.id, linkedSubOrderId: load.subOrderId || '',
      activeItemKey: items[0].lineKey, activeItemId: items[0].itemId, items
    });
    load.status = load.status === 'ASSIGNED' ? 'LOADING' : load.status;
    if (!load.arrivedPickupAt) load.arrivedPickupAt = Date.now();
    K.state.tally.activeTicketId = tkId;
    K.state.activeSubTab.tally = 'tickets';
    K.saveState();
    K.ui?.switchMainTab?.('tally');
    return { ok: true, ticketId: tkId };
  }

  function dispatchLoadInTransit(loadId, countedLines = null) {
    const load = ensureLoads().find((l) => K.sameId(l.id, loadId));
    if (!load) return { ok: false, error: 'NOT_FOUND' };
    if (!['ASSIGNED', 'LOADING'].includes(load.status)) return { ok: false, error: 'LOAD_NOT_ASSIGNED' };

    const gpNo = K.nextDocSeq('GP');
    const gpCode = String(1000 + Math.floor(Math.random() * 9000));
    const gpItems = (countedLines && countedLines.length ? countedLines : load.lines).map((x) => ({
      name: x.title || x.name || '-', qty: Number(x.qty || 1), unit: x.unit || ''
    }));
    const gp = {
      id: 'gp_' + K.uuid(), passNo: gpNo, passCode: gpCode, docNo: load.loadNo,
      party: load.dropoffName, branch: load.pickupName,
      driver: load.assignedDriver || '-', plate: load.assignedPlate || '-',
      items: gpItems, status: 'ISSUED', date: K.todayEatIso()
    };
    K.state.gatePasses.unshift(gp);
    load.gatePassNo = gpNo;
    load.status = 'IN_TRANSIT';
    load.departedPickupAt = Date.now();
    load.dispatchedAt = load.departedPickupAt;
    load.detentionFeeEtb = calculateDetentionFee(load, load.departedPickupAt).detentionFeeEtb;
    load.stateVersion = Number(load.stateVersion || 1) + 1;
    load.updatedAt = Date.now();

    if (load.subOrderId && K.commerce) {
      const sub = (K.state.mktSubOrders || []).find((s) => K.sameId(s.id, load.subOrderId));
      if (sub && sub.state === 'ASSIGNED') {
        K.commerce.transitionSubOrder(sub.id, 'IN_TRANSIT', {
          expectedVersion: sub.stateVersion, carrierId: load.assignedCarrierId || 'OWN_FLEET',
          note: `GatePass ${gpNo}`
        });
      }
    }

    K.logAudit('FREIGHT_DISPATCHED', load.loadNo, `GP:${gpNo} · ${load.assignedDriver}`);
    K.saveState();
    K.events?.emit('LOAD_IN_TRANSIT', { loadId: load.id, loadNo: load.loadNo, gatePassNo: gpNo }, { aggregateType: 'frt_load', aggregateId: load.id });
    return { ok: true, load, gatePass: gp };
  }

  function onTallyCommitted(ticket, countedLines) {
    const loads = ensureLoads();
    const load = ticket.linkedLoadId
      ? loads.find((l) => K.sameId(l.id, ticket.linkedLoadId))
      : (ticket.linkedSubOrderId ? loads.find((l) => K.sameId(l.subOrderId, ticket.linkedSubOrderId) && ['ASSIGNED', 'LOADING'].includes(l.status)) : null);
    if (!load) return { ok: false, error: 'LOAD_NOT_FOUND' };
    return dispatchLoadInTransit(load.id, countedLines);
  }

  function triggerRelayBreakdown(loadId, { currentLat = null, currentLng = null, reason = 'Mechanical breakdown' } = {}) {
    const load = ensureLoads().find((l) => K.sameId(l.id, loadId));
    if (!load || !['IN_TRANSIT', 'ARRIVED'].includes(load.status)) return { ok: false, error: 'LOAD_NOT_IN_TRANSIT' };

    const pings = ensureTelemetry().filter((p) => K.sameId(p.loadId, load.id));
    const lat = currentLat !== null ? Number(currentLat) : (pings[0]?.lat ?? ((load.pickupLat + load.dropLat) / 2));
    const lng = currentLng !== null ? Number(currentLng) : (pings[0]?.lng ?? ((load.pickupLng + load.dropLng) / 2));

    load.status = 'RELAY_NEEDED';
    load.breakdownReason = String(reason || 'Mechanical breakdown');
    load.stateVersion = Number(load.stateVersion || 1) + 1;
    load.updatedAt = Date.now();

    const relay = createFreightLoad({
      subOrderId: load.subOrderId, subOrderNo: load.subOrderNo, parentLoadId: load.id,
      legSeq: Number(load.legSeq || 1) + 1,
      pickupName: `${K.L('የቅብብሎሽ ቦታ', 'Relay Point')} (${load.loadNo})`,
      pickupLat: lat, pickupLng: lng,
      dropoffName: load.dropoffName, dropLat: load.dropLat, dropLng: load.dropLng,
      weightKg: load.totalWeightKg, volumeCbm: load.totalVolumeCbm,
      vehicleReq: load.vehicleReq, bookingMode: 'INSTANT', lines: load.lines
    });
    if (relay.ok) {
      relay.load.otpCode = load.otpCode;
      relay.load.otpHash = load.otpHash;
      relay.load.otpSalt = load.otpSalt;
      relay.load.qrToken = `KORA-EPOD:${relay.load.loadNo}:${load.otpCode}`;
    }
    K.logAudit('FREIGHT_RELAY', load.loadNo, `Leg ${Number(load.legSeq || 1) + 1}: ${relay.load?.loadNo || ''}`);
    K.saveState();
    return { ok: true, originalLoad: load, relayLoad: relay.load };
  }

  // Automatic Geofence Evaluator: Fires arrival alert & starts detention clock when <= 500m!
  function evaluateGeofence(load, lat, lng) {
    if (!load) return null;
    const now = Date.now();
    const pickDistM = Math.round(haversineKm(lat, lng, load.pickupLat, load.pickupLng) * 1000);
    const dropDistM = Math.round(haversineKm(lat, lng, load.dropLat, load.dropLng) * 1000);
    let triggered = null;

    if ((load.status === 'ASSIGNED' || load.status === 'LOADING') && pickDistM <= GEOFENCE_RADIUS_M && !load.arrivedPickupAt) {
      load.arrivedPickupAt = now;
      load.status = 'LOADING';
      triggered = { zone: 'PICKUP', event: 'ARRIVED', distanceM: pickDistM };
    } else if (load.status === 'IN_TRANSIT' && dropDistM <= GEOFENCE_RADIUS_M) {
      if (!load.arrivedDropoffAt) load.arrivedDropoffAt = now;
      load.status = 'ARRIVED';
      load.remainingKm = 0;
      load.etaMinutes = 0;
      load.stateVersion = Number(load.stateVersion || 1) + 1;
      triggered = { zone: 'DROPOFF', event: 'ARRIVED', distanceM: dropDistM };
    }

    if (triggered) {
      const geoRec = {
        id: 'geo_' + K.uuid(),
        idempotencyKey: `geo:${load.id}:${triggered.zone}:${triggered.event}`,
        loadId: load.id, loadNo: load.loadNo, zone: triggered.zone, event: triggered.event,
        lat: Number(lat), lng: Number(lng), distanceM: triggered.distanceM, recordedAt: new Date(now).toISOString()
      };
      ensureGeofenceLog().unshift(geoRec);
      K.logAudit(`GEOFENCE_${triggered.zone}`, load.loadNo, `${triggered.distanceM}m`);
      K.events?.emit(`GEOFENCE_${triggered.zone}_${triggered.event}`, {
        loadId: load.id, loadNo: load.loadNo, zone: triggered.zone, distanceM: triggered.distanceM,
        dropoffName: load.dropoffName, pickupName: load.pickupName
      }, {
        aggregateType: 'frt_load', aggregateId: load.id,
        cloudRpc: K.isUuid(load.id) ? 'rpc_record_geofence_event' : null,
        cloudParams: {
          p_idempotency_key: geoRec.idempotencyKey, p_load_id: load.id,
          p_zone_type: triggered.zone, p_event_type: triggered.event,
          p_lat: Number(lat), p_lng: Number(lng), p_distance_m: triggered.distanceM
        },
        label: `ARRIVED: ${load.loadNo}`
      });
      K.vib?.([60, 40, 80]);
      K.ui?.toast?.(
        triggered.zone === 'DROPOFF'
          ? K.L(`📍 ሹፌሩ መድረሻ ደርሷል (${load.dropoffName}) — e-POD ዝግጁ ነው`, `📍 Driver arrived at ${load.dropoffName} — Ready for e-POD`)
          : K.L(`📍 ሹፌሩ መነሻ መጋዘን ደርሷል (${load.pickupName})`, `📍 Driver arrived at pickup (${load.pickupName})`),
        'ok'
      );
    }

    return { pickDistM, dropDistM, triggered };
  }

  function recordTelemetryPing({ loadId, lat, lng, speedKmh = 0, heading = 0, accuracyM = 15, roadCondition = null }) {
    const load = ensureLoads().find((l) => K.sameId(l.id, loadId));
    if (!load) return { ok: false, error: 'NOT_FOUND' };
    if (roadCondition && ROAD_CONDITIONS[roadCondition]) load.roadCondition = roadCondition;

    const ping = {
      id: 'gps_' + K.uuid(),
      loadId: load.id, carrierId: load.assignedCarrierId || 'OWN',
      lat: Number(lat), lng: Number(lng),
      speedKmh: K.round2(Number(speedKmh || 0)), heading: K.round2(Number(heading || 0)),
      accuracyM: K.round2(Number(accuracyM || 15)), recordedAt: new Date().toISOString()
    };
    const list = ensureTelemetry();
    list.unshift(ping);
    if (list.length > 500) list.length = 500;

    const road = ROAD_CONDITIONS[load.roadCondition] || ROAD_CONDITIONS.SMOOTH;
    const remKm = K.round2(haversineKm(ping.lat, ping.lng, load.dropLat, load.dropLng) * 1.25);
    load.remainingKm = remKm;
    const effSpeed = Math.max(12, (ping.speedKmh || 28) * road.speedFactor);
    load.etaMinutes = remKm <= 0.4 ? 0 : Math.max(3, Math.round((remKm / effSpeed) * 60));

    const geofence = evaluateGeofence(load, ping.lat, ping.lng);
    load.updatedAt = Date.now();
    K.saveState();

    // Queue offline if network unavailable
    if (typeof navigator !== 'undefined' && !navigator.onLine && K.driver?.enqueueOfflineAction) {
      K.driver.enqueueOfflineAction('TELEMETRY_PING', { loadId: load.id, lat: ping.lat, lng: ping.lng, speedKmh: ping.speedKmh }, `gps:${load.id}:${Date.now()}`);
    }

    return { ok: true, ping, remainingKm: load.remainingKm, etaMinutes: load.etaMinutes, geofence };
  }

  // ---------------------------------------------------------------------------
  // 5. Strict Zero-Bypass Digital e-POD Trust Gate (OTP / QR / Signature / Photo)
  // ---------------------------------------------------------------------------
  function parseQrOtp(qrRaw, loadNo) {
    const s = String(qrRaw || '').trim();
    if (!s) return '';
    if (/^\d{4,6}$/.test(s)) return s;
    const parts = s.split(':');
    if (parts[0] === 'KORA-EPOD' && parts.length >= 3) {
      if (!loadNo || parts[1] === loadNo) return parts[2];
    }
    return '';
  }

  function submitEpod({
    loadId, otpCode = '', qrPayload = '', receiverName = '',
    signatureDataUrl = '', photoDataUrl = '', deliveredQtyMap = null,
    geoLat = null, geoLng = null, idempotencyKey = '', allowAltProof = false
  }) {
    const epods = ensureEpods();
    const idem = String(idempotencyKey || `epod:${loadId}`);
    const dup = epods.find((e) => e.idempotencyKey === idem);
    if (dup) return { ok: true, status: 'already_verified', epod: dup };

    const load = ensureLoads().find((l) => K.sameId(l.id, loadId));
    if (!load) return { ok: false, error: 'NOT_FOUND' };
    if (!['IN_TRANSIT', 'ARRIVED'].includes(load.status)) return { ok: false, error: 'LOAD_NOT_IN_TRANSIT' };

    // Extract OTP from manual input or scanned QR token
    const qrOtp = parseQrOtp(qrPayload, load.loadNo);
    const cand = String(otpCode || qrOtp || '').trim();
    const computedHash = cand ? K.hashPin(cand, load.otpSalt) : '';
    const otpValid = Boolean(cand && computedHash === load.otpHash);

    const safeSig = signatureDataUrl ? K.getSafeImgSrc(signatureDataUrl) : '';
    const safePhoto = photoDataUrl ? K.getSafeImgSrc(photoDataUrl) : '';

    // Strict Trust Gate Rules:
    // 1. If an OTP/QR was supplied, it MUST match (prevents forged OTP bypass!).
    if (cand && !otpValid) return { ok: false, error: 'INVALID_OTP' };
    // 2. If alt proof is NOT explicitly enabled, OTP/QR is strictly mandatory (backward compatible with v46/v47).
    if (!allowAltProof && !otpValid) return { ok: false, error: 'INVALID_OTP' };
    // 3. Even with alt proof enabled, trip CANNOT close without at least one verified trust artifact (OTP/QR, Signature, or Photo)!
    const proofMethods = [];
    if (otpValid) proofMethods.push(qrOtp ? 'QR' : 'OTP');
    if (safeSig) proofMethods.push('SIGNATURE');
    if (safePhoto) proofMethods.push('PHOTO');
    if (!proofMethods.length) return { ok: false, error: 'EPOD_PROOF_REQUIRED' };

    let geoDistanceM = null;
    let geofenceFlagged = false;
    if (geoLat !== null && geoLng !== null && Number.isFinite(Number(geoLat)) && Number.isFinite(Number(geoLng))) {
      geoDistanceM = Math.round(haversineKm(Number(geoLat), Number(geoLng), load.dropLat, load.dropLng) * 1000);
      geofenceFlagged = geoDistanceM > GEOFENCE_RADIUS_M;
    }

    let hasShortage = false;
    const deliveredLines = (load.lines || []).map((l) => {
      const exp = Number(l.qty || 0);
      const del = deliveredQtyMap && deliveredQtyMap[l.itemId || l.title] !== undefined
        ? Math.max(0, Number(deliveredQtyMap[l.itemId || l.title]))
        : exp;
      if (del < exp - 0.0001) hasShortage = true;
      return { itemId: l.itemId || '', title: l.title, expectedQty: exp, deliveredQty: del };
    });

    const sigRef = safeSig ? K.storeAttachment(safeSig) : '';
    const photoRef = safePhoto ? K.storeAttachment(safePhoto) : '';

    const now = Date.now();
    const epod = {
      id: 'epod_' + K.uuid(),
      loadId: load.id, loadNo: load.loadNo, idempotencyKey: idem,
      otpVerified: otpValid, qrVerified: Boolean(qrOtp && otpValid),
      proofMethods,
      receiverName: String(receiverName || K.L('ተረካቢ', 'Receiver')).trim(),
      sigRef, photoRef, deliveredLines, hasShortage,
      geoLat: geoLat !== null ? Number(geoLat) : null,
      geoLng: geoLng !== null ? Number(geoLng) : null,
      geoDistanceM, geofenceFlagged, signedAt: new Date(now).toISOString()
    };

    epods.unshift(epod);
    load.status = 'DELIVERED';
    load.deliveredAt = now;
    load.epodId = epod.id;
    load.detentionFeeEtb = calculateDetentionFee(load, now).detentionFeeEtb;
    load.stateVersion = Number(load.stateVersion || 1) + 1;
    load.updatedAt = now;

    if (load.subOrderId && K.commerce) {
      const sub = (K.state.mktSubOrders || []).find((s) => K.sameId(s.id, load.subOrderId));
      if (sub && sub.state === 'IN_TRANSIT') {
        const nextSt = hasShortage ? 'DISPUTED' : 'EPOD_VERIFIED';
        K.commerce.transitionSubOrder(sub.id, nextSt, {
          expectedVersion: sub.stateVersion,
          carrierId: load.assignedCarrierId || 'OWN_FLEET',
          note: hasShortage ? K.L('በርክክብ ጊዜ የብዛት ጉድለት ተመዝግቧል', 'Quantity shortage recorded on e-POD') : `e-POD (${proofMethods.join('+')}) ${epod.receiverName}`
        });
      }
    }

    K.logAudit('EPOD_VERIFIED', load.loadNo, `${proofMethods.join('+')} · ${epod.receiverName}${hasShortage ? ' (SHORTAGE)' : ''}`);
    K.saveState();

    // Persist in Offline Driver Queue if network is down
    if (typeof navigator !== 'undefined' && !navigator.onLine && K.driver?.enqueueOfflineAction) {
      K.driver.enqueueOfflineAction('SUBMIT_EPOD', {
        p_idempotency_key: idem, p_load_id: load.id, p_otp_hash: computedHash,
        p_receiver_name: epod.receiverName, p_has_shortage: hasShortage,
        p_geo_lat: epod.geoLat, p_geo_lng: epod.geoLng, p_geo_distance_m: geoDistanceM
      }, idem);
    }

    K.events?.emit('EPOD_VERIFIED', {
      epodId: epod.id, loadId: load.id, subOrderId: load.subOrderId, proofMethods, hasShortage, geofenceFlagged, geoDistanceM
    }, {
      aggregateType: 'frt_epod', aggregateId: epod.id,
      cloudRpc: K.isUuid(load.id) ? 'rpc_submit_epod_offline' : null,
      cloudParams: {
        p_idempotency_key: idem, p_load_id: load.id, p_otp_hash: computedHash,
        p_receiver_name: epod.receiverName, p_has_shortage: hasShortage,
        p_geo_lat: epod.geoLat, p_geo_lng: epod.geoLng, p_geo_distance_m: geoDistanceM
      },
      label: `e-POD: ${load.loadNo}`
    });

    return { ok: true, status: 'verified', epod, load };
  }

  // Auto-create Freight Load whenever a Marketplace Order is confirmed
  if (K.events && typeof K.events.on === 'function') {
    K.events.on('ORDER_CONFIRMED', (ev) => {
      if (K.state.cfg?.modFreightBoard === false) return;
      const subId = ev?.payload?.subOrderId;
      if (subId) createLoadFromSubOrder(subId);
    });
  }

  // ---------------------------------------------------------------------------
  // 6. Minimalist Uber Freight Load Board UI & Settlement Statement Modal
  // ---------------------------------------------------------------------------
  function getOpenBoardCount() {
    return ensureLoads().filter((l) => !['DELIVERED', 'CANCELLED'].includes(l.status)).length;
  }

  // Role-Scoped OTP Visibility Guard (NEVER expose Buyer OTP to Driver/Carrier!)
  function canViewSecretOtp() {
    const me = K.curUser?.();
    const portal = K.platform?.getActivePortal?.() || 'AUTO';
    if (!me) return false;
    if (me.roleKey === 'driver' || portal === 'CARRIER') return false;
    return K.isOwner() || K.hasPerm('sellPrice') || portal === 'BUYER' || portal === 'SELLER';
  }

  // Real Device GPS Capture (Zero hardcoded dropLat spoofing!)
  function captureRealGps(timeoutMs = 5000) {
    return new Promise((resolve) => {
      if (typeof navigator === 'undefined' || !navigator.geolocation) {
        resolve({ lat: null, lng: null, accuracyM: null, verified: false });
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => resolve({
          lat: Number(pos.coords.latitude),
          lng: Number(pos.coords.longitude),
          accuracyM: Math.round(Number(pos.coords.accuracy || 0)),
          verified: true
        }),
        () => resolve({ lat: null, lng: null, accuracyM: null, verified: false }),
        { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 15000 }
      );
    });
  }

  // Real Camera QR Reader via BarcodeDetector (Live camera QR scanner — zero demo bypass)
  async function scanEpodQrCamera() {
    if (!('BarcodeDetector' in global) || !navigator.mediaDevices?.getUserMedia) {
      K.ui?.toast(K.L('የገዢውን ባለ 4 አሃዝ OTP በእጅ ያስገቡ', 'Enter buyer 4-digit OTP manually'), 'warn');
      document.getElementById('epOtp')?.focus();
      return;
    }
    let stream = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      const video = document.createElement('video');
      video.srcObject = stream;
      video.setAttribute('playsinline', 'true');
      await video.play();
      const detector = new BarcodeDetector({ formats: ['qr_code'] });
      const deadline = Date.now() + 12000;
      while (Date.now() < deadline) {
        const codes = await detector.detect(video);
        if (codes.length && codes[0].rawValue) {
          const inp = document.getElementById('epOtp');
          if (inp) inp.value = String(codes[0].rawValue).trim();
          K.vib(24);
          K.ui?.toast(K.L('QR ኮድ ተነቧል ✓', 'QR Code scanned ✓'), 'ok');
          break;
        }
        await new Promise((r) => setTimeout(r, 250));
      }
    } catch {
      K.ui?.toast(K.L('ካሜራ መክፈት አልተቻለም — OTP በእጅ ያስገቡ', 'Camera unavailable — enter OTP manually'), 'warn');
    } finally {
      if (stream) stream.getTracks().forEach((t) => t.stop());
    }
  }

  // ---------------------------------------------------------------------------
  // 8. Uber Freight & Linear-Grade Dispatch UI Design System (Zero Neon Glow)
  // ---------------------------------------------------------------------------
  function ensureFreightCss() {
    if (freightCssInjected || !document?.head) return;
    freightCssInjected = true;
    const st = document.createElement('style');
    st.id = 'koraFreightUiCss';
    st.textContent = `
      :root {
        --kf-canvas: #0b0e14;
        --kf-card: #131822;
        --kf-elev: #1b2230;
        --kf-border: rgba(255, 255, 255, 0.085);
        --kf-border-strong: rgba(255, 255, 255, 0.16);
        --kf-text: #f3f6fb;
        --kf-muted: #8b9ab2;
        --kf-accent: #10b981;
        --kf-cta-bg: #f3f6fb;
        --kf-cta-fg: #0b0e14;
        --kf-cta-hover: #dce3ee;
        --kf-fab-bg: #f3f6fb;
        --kf-fab-fg: #0b0e14;
        --kf-map-bg: #0f141e;
        --kf-map-road: rgba(148, 163, 184, 0.11);
        --kf-map-route: #10b981;
        --kf-font: system-ui, -apple-system, 'Segoe UI', 'Noto Sans Ethiopic', 'Abyssinica SIL', sans-serif;
      }
      [data-theme="light"] {
        --kf-canvas: #f5f7fa;
        --kf-card: #ffffff;
        --kf-elev: #eef2f6;
        --kf-border: rgba(15, 23, 42, 0.09);
        --kf-border-strong: rgba(15, 23, 42, 0.18);
        --kf-text: #0f172a;
        --kf-muted: #5b6b82;
        --kf-accent: #059669;
        --kf-cta-bg: #0f172a;
        --kf-cta-fg: #ffffff;
        --kf-cta-hover: #1e293b;
        --kf-fab-bg: #0f172a;
        --kf-fab-fg: #ffffff;
        --kf-map-bg: #edf1f7;
        --kf-map-road: rgba(15, 23, 42, 0.08);
        --kf-map-route: #059669;
      }

      /* ===== 2-Row Logistics Header ===== */
      .kf-shell {
        display: flex; flex-direction: column; gap: 14px;
        font-family: var(--kf-font); line-height: 1.45;
        padding-bottom: 76px;
      }
      .kf-header {
        position: sticky; top: 0; z-index: 30;
        background: var(--bg);
        padding: 4px 0 0; margin: -6px -2px 0;
      }
      .kf-row1 {
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
        min-height: 44px;
      }
      .kf-brand-col {
        display: flex; align-items: center; gap: 6px; min-width: 0; flex: 1;
      }
      .kf-h1 {
        font-size: 16px; font-weight: 800; color: var(--kf-text); letter-spacing: -0.01em;
        white-space: nowrap;
      }
      .kf-br-sel {
        max-width: 122px; height: 32px; padding: 0 8px; border-radius: 8px;
        background: var(--kf-card); border: 1px solid var(--kf-border);
        color: var(--kf-muted); font-family: var(--kf-font); font-size: 11.5px; font-weight: 600;
        outline: none; cursor: pointer; text-overflow: ellipsis;
      }
      .kf-mode-seg {
        display: inline-flex; align-items: center; padding: 3px; border-radius: 10px;
        background: var(--kf-card); border: 1px solid var(--kf-border); flex-shrink: 0;
      }
      .kf-mode-btn {
        min-height: 36px; padding: 0 11px; border: none; border-radius: 7px;
        background: transparent; color: var(--kf-muted);
        font-family: var(--kf-font); font-size: 12px; font-weight: 700;
        cursor: pointer; white-space: nowrap; transition: background 0.14s ease, color 0.14s ease;
      }
      .kf-mode-btn.on {
        background: var(--kf-elev); color: var(--kf-text);
      }
      [data-theme="light"] .kf-mode-btn.on {
        background: #0f172a; color: #ffffff;
      }
      .kf-funnel-btn {
        position: relative; width: 44px; height: 44px; border-radius: 11px; flex-shrink: 0;
        background: var(--kf-card); border: 1px solid var(--kf-border);
        color: var(--kf-text); display: inline-flex; align-items: center; justify-content: center;
        cursor: pointer; transition: border-color 0.14s ease;
      }
      .kf-funnel-btn:hover { border-color: var(--kf-border-strong); }
      .kf-funnel-btn.active { border-color: var(--kf-accent); color: var(--kf-accent); }
      .kf-dot-badge {
        position: absolute; top: 6px; right: 6px; min-width: 16px; height: 16px; padding: 0 4px;
        border-radius: 999px; background: var(--kf-accent); color: #ffffff;
        font-size: 10px; font-weight: 800; font-variant-numeric: tabular-nums;
        display: inline-flex; align-items: center; justify-content: center;
      }

      /* Row 2: Clean Underline Tabs */
      .kf-row2 {
        display: flex; align-items: center; gap: 2px;
        margin-top: 4px; border-bottom: 1px solid var(--kf-border);
        overflow-x: auto; scrollbar-width: none;
      }
      .kf-row2::-webkit-scrollbar { display: none; }
      .kf-tab {
        position: relative; min-height: 44px; padding: 0 12px;
        background: transparent; border: none; color: var(--kf-muted);
        font-family: var(--kf-font); font-size: 13px; font-weight: 600;
        white-space: nowrap; cursor: pointer; flex-shrink: 0;
        display: inline-flex; align-items: center; gap: 6px;
        transition: color 0.14s ease;
      }
      .kf-tab:hover { color: var(--kf-text); }
      .kf-tab.active { color: var(--kf-text); font-weight: 700; }
      .kf-tab.active::after {
        content: ''; position: absolute; left: 10px; right: 10px; bottom: 0;
        height: 2px; border-radius: 2px 2px 0 0; background: var(--kf-accent);
      }
      .kf-tab-cnt {
        font-size: 11px; font-weight: 700; font-variant-numeric: tabular-nums; color: var(--kf-muted);
      }
      .kf-tab.active .kf-tab-cnt { color: var(--kf-accent); }

      /* ===== Uber Freight-Grade Load Card Anatomy ===== */
      .kf-grid {
        display: grid; grid-template-columns: 1fr; gap: 12px;
      }
      @media (min-width: 680px) { .kf-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }

      .kf-card {
        background: var(--kf-card);
        border: 1px solid var(--kf-border);
        border-radius: 16px;
        padding: 16px;
        display: flex; flex-direction: column; gap: 14px;
        transition: border-color 0.15s ease;
      }
      .kf-card:hover { border-color: var(--kf-border-strong); }
      .kf-card.done { opacity: 0.78; }

      /* Top Strip: Bold Payout + Rate/km + Truck Type Badge */
      .kf-card-top {
        display: flex; align-items: flex-start; justify-content: space-between; gap: 10px;
      }
      .kf-payout-wrap { display: flex; flex-direction: column; gap: 2px; }
      .kf-payout {
        font-size: 19px; font-weight: 800; color: var(--kf-text);
        font-variant-numeric: tabular-nums; letter-spacing: -0.02em; line-height: 1.2;
      }
      .kf-rate-sub {
        font-size: 12px; font-weight: 600; color: var(--kf-muted);
        font-variant-numeric: tabular-nums;
      }
      .kf-truck-badge {
        display: inline-flex; align-items: center; gap: 5px;
        padding: 5px 10px; border-radius: 8px;
        background: var(--kf-elev); border: 1px solid var(--kf-border);
        color: var(--kf-text); font-size: 11.5px; font-weight: 700;
        white-space: nowrap; flex-shrink: 0;
      }

      /* Visual Route Rail (Left Vertical Timeline) */
      .kf-rail {
        position: relative; display: flex; flex-direction: column; gap: 0;
        cursor: pointer; padding: 2px 0;
      }
      .kf-stop {
        display: grid; grid-template-columns: 18px minmax(0, 1fr); gap: 10px; align-items: start;
      }
      .kf-node-col {
        display: flex; flex-direction: column; align-items: center; padding-top: 4px;
      }
      .kf-dot-pick {
        width: 10px; height: 10px; border-radius: 999px;
        background: #10b981; border: 2px solid var(--kf-card);
        outline: 1.5px solid rgba(16, 185, 129, 0.45);
      }
      .kf-pin-drop {
        width: 10px; height: 10px; border-radius: 2px;
        background: var(--kf-text);
      }
      .kf-rail-mid {
        display: grid; grid-template-columns: 18px minmax(0, 1fr); gap: 10px; align-items: center;
        min-height: 28px;
      }
      .kf-dashed-line {
        width: 0; height: 100%; min-height: 26px; margin: 0 auto;
        border-left: 1.5px dashed var(--kf-border-strong);
      }
      .kf-leg-meta {
        font-size: 11.5px; font-weight: 600; color: var(--kf-muted);
        font-variant-numeric: tabular-nums; display: inline-flex; align-items: center; gap: 6px;
      }
      .kf-stop-title {
        font-size: 14px; font-weight: 700; color: var(--kf-text); line-height: 1.35;
      }
      .kf-stop-sub {
        font-size: 12px; color: var(--kf-muted); line-height: 1.35; margin-top: 1px;
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      }

      /* Card Footer: Verified Ref + Single High-Contrast Thumb CTA */
      .kf-card-foot {
        display: flex; align-items: center; justify-content: space-between; gap: 10px;
        padding-top: 12px; border-top: 1px solid var(--kf-border);
      }
      .kf-foot-meta {
        min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 2px;
      }
      .kf-ref-line {
        display: flex; align-items: center; gap: 5px; font-size: 12px; font-weight: 700;
        color: var(--kf-text); font-variant-numeric: tabular-nums;
      }
      .kf-ref-sub {
        font-size: 11.5px; color: var(--kf-muted);
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      }
      .kf-status-dot { width: 7px; height: 7px; border-radius: 999px; display: inline-block; flex-shrink: 0; }
      .kf-status-dot.amber { background: #f59e0b; }
      .kf-status-dot.primary { background: #38bdf8; }
      .kf-status-dot.teal { background: #10b981; }
      .kf-status-dot.emerald { background: #10b981; }
      .kf-status-dot.rose { background: #f43f5e; }

      .kf-cta-group { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }
      .kf-more-btn {
        width: 44px; height: 44px; border-radius: 11px;
        background: var(--kf-elev); border: 1px solid var(--kf-border);
        color: var(--kf-text); display: inline-flex; align-items: center; justify-content: center;
        cursor: pointer;
      }
      .kf-cta-btn {
        min-height: 44px; padding: 0 16px; border-radius: 11px;
        background: var(--kf-cta-bg); color: var(--kf-cta-fg);
        border: 1px solid transparent;
        font-family: var(--kf-font); font-size: 13px; font-weight: 800;
        cursor: pointer; white-space: nowrap;
        display: inline-flex; align-items: center; justify-content: center; gap: 6px;
        transition: background 0.14s ease;
      }
      .kf-cta-btn:hover { background: var(--kf-cta-hover); }

      /* ===== Single Floating Action Button (Populated State ONLY — Zero Duplicates) ===== */
      .kf-fab {
        position: fixed; right: 16px; bottom: calc(74px + env(safe-area-inset-bottom)); z-index: 45;
        min-height: 48px; padding: 0 18px; border-radius: 14px;
        background: var(--kf-fab-bg); color: var(--kf-fab-fg);
        border: 1px solid var(--kf-border-strong);
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28);
        font-family: var(--kf-font); font-size: 13.5px; font-weight: 800;
        display: inline-flex; align-items: center; gap: 7px; cursor: pointer;
      }

      /* ===== Actionable Map-First Empty State ===== */
      .kf-empty-hero {
        border-radius: 18px; overflow: hidden;
        background: var(--kf-card); border: 1px solid var(--kf-border);
      }
      .kf-minimap {
        position: relative; height: 168px; background: var(--kf-map-bg);
        border-bottom: 1px solid var(--kf-border); overflow: hidden;
      }
      .kf-minimap svg { width: 100%; height: 100%; display: block; }
      .kf-map-badge {
        position: absolute; left: 12px; top: 12px;
        padding: 5px 10px; border-radius: 8px;
        background: var(--kf-card); border: 1px solid var(--kf-border);
        font-size: 11.5px; font-weight: 700; color: var(--kf-text);
        display: inline-flex; align-items: center; gap: 6px;
      }
      .kf-map-eta {
        position: absolute; right: 12px; bottom: 12px;
        padding: 6px 10px; border-radius: 8px;
        background: var(--kf-card); border: 1px solid var(--kf-border);
        font-size: 12px; font-weight: 700; color: var(--kf-text);
        font-variant-numeric: tabular-nums;
      }
      .kf-est-body {
        padding: 16px; display: flex; flex-direction: column; gap: 12px;
      }
      .kf-est-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
      .kf-est-title { font-size: 16px; font-weight: 800; color: var(--kf-text); }
      .kf-est-price {
        font-size: 18px; font-weight: 800; color: var(--kf-accent);
        font-variant-numeric: tabular-nums;
      }
      .kf-veh-row { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; }
      .kf-veh-btn {
        min-height: 44px; padding: 6px 4px; border-radius: 10px;
        background: var(--kf-elev); border: 1px solid var(--kf-border);
        color: var(--kf-muted); font-family: var(--kf-font); font-size: 11.5px; font-weight: 700;
        cursor: pointer; text-align: center; display: flex; flex-direction: column; align-items: center; justify-content: center;
      }
      .kf-veh-btn.on {
        background: var(--kf-cta-bg); color: var(--kf-cta-fg); border-color: transparent;
      }
      .kf-est-cta {
        width: 100%; min-height: 48px; border-radius: 12px;
        background: var(--kf-cta-bg); color: var(--kf-cta-fg); border: none;
        font-family: var(--kf-font); font-size: 14px; font-weight: 800;
        cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 8px;
      }

      /* ===== Slide-Up Filter & Load Detail Sheets ===== */
      .kf-sheet-bg {
        position: fixed; inset: 0; z-index: 755;
        background: rgba(4, 7, 14, 0.58);
        backdrop-filter: blur(4px); -webkit-backdrop-filter: blur(4px);
        display: none; align-items: flex-end; justify-content: center;
      }
      .kf-sheet-bg.open { display: flex; }
      .kf-sheet {
        width: 100%; max-width: 540px; max-height: 86vh;
        background: var(--kf-card); border: 1px solid var(--kf-border); border-bottom: none;
        border-radius: 22px 22px 0 0; display: flex; flex-direction: column; overflow: hidden;
        animation: ksSheetIn 0.2s cubic-bezier(0.22, 1, 0.36, 1);
      }
      .kf-sheet-handle {
        width: 36px; height: 4px; border-radius: 999px;
        background: var(--kf-border-strong); margin: 10px auto 2px; flex-shrink: 0;
      }
      .kf-sheet-head {
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
        padding: 10px 16px 12px; border-bottom: 1px solid var(--kf-border); flex-shrink: 0;
      }
      .kf-sheet-body {
        flex: 1; min-height: 0; overflow-y: auto; -webkit-overflow-scrolling: touch;
        padding: 16px; display: flex; flex-direction: column; gap: 16px;
      }
      .kf-sec-lbl {
        display: block; font-size: 12px; font-weight: 700; color: var(--kf-muted); margin-bottom: 8px;
      }
      .kf-chip-wrap { display: flex; flex-wrap: wrap; gap: 7px; }
      .kf-f-btn {
        min-height: 40px; padding: 0 13px; border-radius: 10px;
        background: var(--kf-elev); border: 1px solid var(--kf-border);
        color: var(--kf-text); font-family: var(--kf-font); font-size: 12.5px; font-weight: 600;
        cursor: pointer;
      }
      .kf-f-btn.on {
        background: var(--kf-cta-bg); color: var(--kf-cta-fg); border-color: transparent; font-weight: 700;
      }
      .kf-sheet-foot {
        display: flex; align-items: center; gap: 10px;
        padding: 12px 16px max(14px, env(safe-area-inset-bottom));
        border-top: 1px solid var(--kf-border); flex-shrink: 0;
      }
      .kf-ghost-btn {
        min-height: 44px; padding: 0 14px; border-radius: 11px;
        background: transparent; border: 1px solid var(--kf-border);
        color: var(--kf-text); font-family: var(--kf-font); font-size: 13px; font-weight: 600;
        cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 6px;
      }
      .kf-action-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
      @media (min-width: 640px) {
        .kf-sheet-bg { align-items: center; padding: 16px; }
        .kf-sheet { border-radius: 20px; border-bottom: 1px solid var(--kf-border); }
      }
    `;
    document.head.appendChild(st);
  }

  function formatDuration(mins) {
    const m = Math.max(1, Math.round(Number(mins || 30)));
    if (m < 60) return `${m}m`;
    const h = Math.floor(m / 60);
    const rem = m % 60;
    return rem ? `${h}h ${rem}m` : `${h}h`;
  }

  function getActiveFilterCount() {
    let n = 0;
    if (boardFilter !== 'ALL') n++;
    if (vehicleFilter !== 'ALL') n++;
    if (tierFilter !== 'ALL') n++;
    return n;
  }

  function getFilteredLoads(onlyActiveTrips = false) {
    const loads = ensureLoads();
    const q = (document.getElementById('globalSearch')?.value || '').trim().toLowerCase();
    const br = K.state.branchScope || 'all';
    return loads.filter((l) => {
      if (onlyActiveTrips && !['ASSIGNED', 'LOADING', 'IN_TRANSIT', 'ARRIVED', 'RELAY_NEEDED'].includes(l.status)) return false;
      if (!onlyActiveTrips && boardFilter !== 'ALL') {
        if (boardFilter === 'IN_TRANSIT' && !['IN_TRANSIT', 'ARRIVED'].includes(l.status)) return false;
        else if (boardFilter !== 'IN_TRANSIT' && l.status !== boardFilter) return false;
      }
      if (vehicleFilter !== 'ALL' && normalizeVehicleClass(l.vehicleReq) !== vehicleFilter) return false;
      if (tierFilter !== 'ALL' && l.dispatchTier !== tierFilter) return false;
      if (br !== 'all' && l.pickupName && l.pickupName !== br && !`${l.pickupName}`.includes(br)) {
        // Keep matching branch or show if branch matches pickup
        if (K.state.branches?.some((b) => b.name === br)) return false;
      }
      if (q && !`${l.loadNo} ${l.subOrderNo} ${l.pickupName} ${l.dropoffName} ${l.itemSummary} ${l.assignedDriver}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }

  function formatTruckBadge(vehicleReq, weightKg) {
    const vc = getVehicleDef(vehicleReq);
    const shortMap = { PICKUP: 'Pickup', ISUZU_FSR: 'FSR', SINO_20T: 'Eurotracker', FLATBED_40FT: 'Trailer', REEFER: 'Reefer' };
    const name = shortMap[vc.code] || vc.alias || 'FSR';
    const tons = weightKg >= 1000 ? `${K.round2(weightKg / 1000)}T` : `${Math.round(weightKg)}kg`;
    return `${name} · ${tons}`;
  }

  function buildLoadCardHtml(l, bids) {
    const sm = LOAD_STATUS_META[l.status] || LOAD_STATUS_META.OPEN;
    const rate = Number(l.agreedRateEtb ?? l.targetRateEtb ?? 0);
    const km = Math.max(1, Number(l.distanceKm || 1));
    const ratePerKm = Math.round(rate / km);
    const det = calculateDetentionFee(l);
    const loadBids = bids.filter((b) => K.sameId(b.loadId, l.id) && b.status === 'OPEN');
    const safeId = K.escJs(l.id);
    const truckBadge = formatTruckBadge(l.vehicleReq, Number(l.totalWeightKg || 1000));
    const createdDate = l.date ? K.fmtDateDisplay(l.date) : K.L('ዛሬ', 'Today');

    // Single primary high-contrast thumb-zone CTA per load state
    let ctaHtml = '';
    if (l.status === 'OPEN') {
      if (dispatchMode === 'DRIVER') {
        if (l.bookingMode === 'INSTANT') {
          ctaHtml = `<button type="button" class="kf-cta-btn" onclick="KoraFreight.openInstantBookModal('${safeId}')">${K.esc(K.L('ጭነቱን ያዝ', 'Book Load'))}</button>`;
        } else {
          ctaHtml = `<button type="button" class="kf-cta-btn" onclick="KoraFreight.openBidModal('${safeId}')">${K.esc(K.L('ጨረታ አስገባ', 'Place Bid'))}${loadBids.length ? ` (${loadBids.length})` : ''}</button>`;
        }
      } else if (l.dispatchTier === 'OWN') {
        ctaHtml = `<button type="button" class="kf-cta-btn" onclick="KoraFreight.openAssignOwnModal('${safeId}')">${K.esc(K.L('መኪና መድብ', 'Assign Fleet'))}</button>`;
      } else if (l.bookingMode === 'INSTANT') {
        ctaHtml = `<button type="button" class="kf-cta-btn" onclick="KoraFreight.openInstantBookModal('${safeId}')">${K.esc(K.L('ጭነቱን ያዝ', 'Book Load'))}</button>`;
      } else {
        ctaHtml = `<button type="button" class="kf-cta-btn" onclick="KoraFreight.openBidModal('${safeId}')">${K.esc(K.L('ጨረታ', 'Place Bid'))}${loadBids.length ? ` (${loadBids.length})` : ''}</button>`;
      }
    } else if (l.status === 'ASSIGNED' || l.status === 'LOADING') {
      ctaHtml = `<button type="button" class="kf-cta-btn" onclick="KoraFreight.dispatchUI('${safeId}',this)">${K.esc(K.L('ጉዞ ጀምር', 'Start Trip'))}</button>`;
    } else if (l.status === 'IN_TRANSIT' || l.status === 'ARRIVED') {
      ctaHtml = `<button type="button" class="kf-cta-btn" onclick="KoraFreight.openEpodModal('${safeId}')">${K.esc(K.L('e-POD ዝጋ', 'Complete e-POD'))}</button>`;
    } else {
      ctaHtml = `<button type="button" class="kf-cta-btn" onclick="KoraFreight.openSettlementModal('${safeId}')">${K.esc(K.L('የሂሳብ መግለጫ', 'Settlement'))}</button>`;
    }

    const refSub = l.assignedDriver
      ? `${l.assignedDriver} · ${l.assignedPlate}`
      : `${K.L('የተረጋገጠ ላኪ', 'Verified Shipper')} · ${K.L(sm.am, sm.en)}`;

    return `
      <article class="kf-card ${l.status === 'DELIVERED' ? 'done' : ''}">
        <div class="kf-card-top">
          <div class="kf-payout-wrap">
            <span class="kf-payout">${K.esc(K.fmtMoney(rate))}</span>
            <span class="kf-rate-sub">${K.fmtNum(ratePerKm)} ${K.esc(K.L('ብር/ኪ.ሜ', 'ETB/km'))}${det.detentionFeeEtb > 0 ? ` · +${K.fmtNum(det.detentionFeeEtb)} ${K.esc(K.L('መቆያ', 'Det.'))}` : ''}</span>
          </div>
          <span class="kf-truck-badge">${K.ico('truck', 'ic-xs')}<span>${K.esc(truckBadge)}</span></span>
        </div>

        <div class="kf-rail" role="button" tabindex="0" onclick="KoraFreight.openLoadDetailSheet('${safeId}')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();KoraFreight.openLoadDetailSheet('${safeId}');}">
          <div class="kf-stop">
            <div class="kf-node-col"><span class="kf-dot-pick"></span></div>
            <div>
              <div class="kf-stop-title">${K.esc(l.pickupName)}</div>
              <div class="kf-stop-sub">${K.esc(createdDate)} · ${K.esc(K.L('መነሻ', 'Pickup'))}</div>
            </div>
          </div>

          <div class="kf-rail-mid">
            <div class="kf-dashed-line"></div>
            <div class="kf-leg-meta">
              <span>${K.fmtNum(l.distanceKm)} km · ${K.esc(formatDuration(l.etaMinutes || 35))}</span>
            </div>
          </div>

          <div class="kf-stop">
            <div class="kf-node-col"><span class="kf-pin-drop"></span></div>
            <div>
              <div class="kf-stop-title">${K.esc(l.dropoffName)}</div>
              <div class="kf-stop-sub">${K.esc(l.itemSummary)}</div>
            </div>
          </div>
        </div>

        <div class="kf-card-foot">
          <div class="kf-foot-meta" style="cursor:pointer;" onclick="KoraFreight.openLoadDetailSheet('${safeId}')">
            <div class="kf-ref-line">
              <span class="kf-status-dot ${sm.cls}"></span>
              <span>${K.esc(l.loadNo)}${l.legSeq > 1 ? ` · L${l.legSeq}` : ''}</span>
              ${l.subOrderNo ? `<span style="color:var(--kf-muted);font-weight:600;">· ${K.esc(l.subOrderNo)}</span>` : ''}
            </div>
            <div class="kf-ref-sub">${K.esc(refSub)}</div>
          </div>
          <div class="kf-cta-group">
            <button type="button" class="kf-more-btn" aria-label="${K.esc(K.L('ተጨማሪ', 'Details'))}" onclick="KoraFreight.openLoadDetailSheet('${safeId}')">${K.ico('more', 'ic-sm')}</button>
            ${ctaHtml}
          </div>
        </div>
      </article>`;
  }

  function buildMapFirstEmptyStateHtml() {
    const branches = K.state.branches || [];
    if (!emptyEst.pickup) emptyEst.pickup = branches[0]?.name || K.L('ዋና መጋዘን', 'Main Warehouse');
    if (!emptyEst.dropoff) emptyEst.dropoff = K.L('ቦሌ', 'Bole');
    const calc = calculateFreightRate({ distanceKm: emptyEst.km, weightKg: emptyEst.kg, vehicleClass: emptyEst.veh });
    const perKm = Math.round(calc.estimatedRateEtb / Math.max(1, calc.distanceKm));
    const quickVehs = [
      ['PICKUP', 'Pickup', '1.5T'],
      ['ISUZU_FSR', 'FSR', '7T'],
      ['SINO_20T', 'Euro', '20T'],
      ['FLATBED_40FT', 'Trailer', '35T']
    ];

    return `
      <section class="kf-empty-hero">
        <div class="kf-minimap">
          <svg viewBox="0 0 420 170" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
            <g stroke="var(--kf-map-road)" stroke-width="1.2" fill="none">
              <path d="M0 32 H420 M0 78 H420 M0 126 H420 M64 0 V170 M155 0 V170 M260 0 V170 M355 0 V170"/>
              <path d="M-10 155 Q120 112 220 82 T430 22" stroke-width="2.2"/>
              <path d="M40 0 Q130 90 280 140 T430 165" stroke-width="1.5"/>
            </g>
            <path d="M88 118 C150 112, 185 56, 326 54" fill="none" stroke="var(--kf-map-route)" stroke-width="3" stroke-dasharray="6 5" stroke-linecap="round"/>
            <circle cx="88" cy="118" r="11" fill="rgba(16, 185, 129, 0.18)"/>
            <circle cx="88" cy="118" r="5" fill="#10b981"/>
            <rect x="320" y="48" width="12" height="12" rx="3" fill="var(--kf-text)"/>
          </svg>
          <span class="kf-map-badge"><span class="kf-status-dot emerald"></span><span id="kfEstCorridor">${K.esc(emptyEst.pickup)} ➔ ${K.esc(emptyEst.dropoff)}</span></span>
          <span id="kfEstEtaBadge" class="kf-map-eta">${K.fmtNum(calc.distanceKm)} km · ~${K.esc(formatDuration(calc.etaMinutes))}</span>
        </div>

        <div class="kf-est-body">
          <div class="kf-est-head">
            <div>
              <div class="kf-est-title">${K.esc(K.L('መንገድ አስላ እና ጭነት አውጣ', 'Estimate Route & Post Load'))}</div>
              <div id="kfEstSub" class="muted-sm mono">${K.fmtNum(perKm)} ${K.esc(K.L('ብር/ኪ.ሜ', 'ETB/km'))} · ${K.esc(formatTruckBadge(emptyEst.veh, emptyEst.kg))}</div>
            </div>
            <span id="kfEstRateVal" class="kf-est-price">${K.esc(K.fmtMoney(calc.estimatedRateEtb))}</span>
          </div>

          <div class="grid-2">
            <div>
              <label class="lbl">${K.esc(K.L('መነሻ', 'Pickup'))}</label>
              <select id="kfEmPick" class="sel sm" onchange="KoraFreight.updateEmptyEst('pickup',this.value)">
                ${branches.map((b) => `<option value="${K.esc(b.name)}" ${b.name === emptyEst.pickup ? 'selected' : ''}>${K.esc(b.name)}</option>`).join('')}
              </select>
            </div>
            <div>
              <label class="lbl">${K.esc(K.L('መድረሻ', 'Dropoff'))}</label>
              <input id="kfEmDrop" class="inp sm" value="${K.esc(emptyEst.dropoff)}" oninput="KoraFreight.updateEmptyEst('dropoff',this.value)" placeholder="${K.esc(K.L('ለምሳሌ: ቦሌ / አዳማ', 'e.g. Bole / Adama'))}">
            </div>
          </div>

          <div class="grid-2">
            <div>
              <label class="lbl">${K.esc(K.L('ርቀት (km)', 'Distance (km)'))}</label>
              <input id="kfEmKm" type="number" min="1" class="inp sm mono" value="${emptyEst.km}" oninput="KoraFreight.updateEmptyEst('km',this.value)">
            </div>
            <div>
              <label class="lbl">${K.esc(K.L('ክብደት (kg)', 'Weight (kg)'))}</label>
              <input id="kfEmKg" type="number" min="50" class="inp sm mono" value="${emptyEst.kg}" oninput="KoraFreight.updateEmptyEst('kg',this.value)">
            </div>
          </div>

          <div class="kf-veh-row" role="radiogroup" aria-label="${K.esc(K.L('የመኪና ዓይነት', 'Truck Class'))}">
            ${quickVehs.map(([code, lbl, cap]) => `
              <button type="button" class="kf-veh-btn ${emptyEst.veh === code ? 'on' : ''}" onclick="KoraFreight.updateEmptyEst('veh','${code}')">
                <span>${lbl}</span><span style="font-size:10px;opacity:0.75;">${cap}</span>
              </button>`).join('')}
          </div>

          <button type="button" class="kf-est-cta" onclick="KoraFreight.openPostLoadFromEmpty()">
            ${K.ico('plus', 'ic-sm')}<span>${K.esc(K.L('መንገድ አስላ እና ጭነት አውጣ', 'Estimate Route & Post Load'))}</span>
          </button>
        </div>
      </section>`;
  }

  // ---------------------------------------------------------------------------
  // 9. Slide-Up Filter Sheet & Load Detail Sheet
  // ---------------------------------------------------------------------------
  function ensureOverlayEl(id, label, onCloseFn) {
    let el = document.getElementById(id);
    if (!el && document?.body) {
      el = document.createElement('div');
      el.id = id;
      el.className = 'kf-sheet-bg';
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-modal', 'true');
      el.setAttribute('aria-label', label);
      el.onclick = (e) => { if (e.target === el) onCloseFn(); };
      document.body.appendChild(el);
    }
    return el;
  }

  function openFilterSheet() {
    ensureFreightCss();
    filterSheetOpen = true;
    renderFilterSheet();
    K.ui?.ensureBackGuard?.();
  }

  function closeFilterSheet() {
    filterSheetOpen = false;
    const el = document.getElementById('koraFreightFilterOverlay');
    if (el) { el.classList.remove('open'); el.innerHTML = ''; }
  }

  function renderFilterSheet() {
    const el = ensureOverlayEl('koraFreightFilterOverlay', K.L('የጭነት ማጣሪያ', 'Dispatch Filters'), closeFilterSheet);
    if (!el || !filterSheetOpen) return;

    const previewCnt = getFilteredLoads(false).length;
    const statusOpts = [
      ['ALL', K.L('ሁሉም', 'All')],
      ['OPEN', K.L('ክፍት', 'Open')],
      ['ASSIGNED', K.L('የተመደቡ', 'Assigned')],
      ['IN_TRANSIT', K.L('በጉዞ / ደርሷል', 'In Transit')],
      ['DELIVERED', K.L('ተረክቧል', 'Delivered')]
    ];
    const truckOpts = [
      ['ALL', K.L('ሁሉም መኪና', 'All Trucks')],
      ['PICKUP', 'Pickup (1.5T)'],
      ['ISUZU_FSR', 'FSR (7T)'],
      ['SINO_20T', 'Eurotracker (20T)'],
      ['FLATBED_40FT', 'Trailer (35T)'],
      ['REEFER', 'Reefer (15T)']
    ];
    const tierOpts = [
      ['ALL', K.L('ሁሉም ደረጃ', 'All Tiers')],
      ['OWN', K.L('የራስ መኪና', 'Own Fleet')],
      ['3PL', 'Contract 3PL'],
      ['OPEN_BOARD', K.L('ክፍት ገበያ', 'Open Board')]
    ];

    el.innerHTML = `
      <div class="kf-sheet">
        <div class="kf-sheet-handle"></div>
        <div class="kf-sheet-head">
          <b>${K.esc(K.L('የጭነት ማጣሪያዎች', 'Dispatch Filters'))}</b>
          <button type="button" class="icon-btn sm" aria-label="${K.esc(K.t('close'))}" onclick="KoraFreight.closeFilterSheet()">${K.ico('close', 'ic-sm')}</button>
        </div>

        <div class="kf-sheet-body">
          <div>
            <span class="kf-sec-lbl">${K.esc(K.L('የጭነት ሁኔታ (Status)', 'Load Status'))}</span>
            <div class="kf-chip-wrap">
              ${statusOpts.map(([k, l]) => `<button type="button" class="kf-f-btn ${boardFilter === k ? 'on' : ''}" onclick="KoraFreight.setBoardFilter('${k}',true)">${K.esc(l)}</button>`).join('')}
            </div>
          </div>

          <div>
            <span class="kf-sec-lbl">${K.esc(K.L('የተሽከርካሪ ዓይነት (Truck Type)', 'Truck Type'))}</span>
            <div class="kf-chip-wrap">
              ${truckOpts.map(([k, l]) => `<button type="button" class="kf-f-btn ${vehicleFilter === k ? 'on' : ''}" onclick="KoraFreight.setVehicleFilter('${k}',true)">${K.esc(l)}</button>`).join('')}
            </div>
          </div>

          <div>
            <span class="kf-sec-lbl">${K.esc(K.L('የምደባ ደረጃ', 'Dispatch Tier'))}</span>
            <div class="kf-chip-wrap">
              ${tierOpts.map(([k, l]) => `<button type="button" class="kf-f-btn ${tierFilter === k ? 'on' : ''}" onclick="KoraFreight.setTierFilter('${k}',true)">${K.esc(l)}</button>`).join('')}
            </div>
          </div>

          <div style="display:flex;gap:8px;padding-top:6px;border-top:1px solid var(--kf-border);">
            <button type="button" class="kf-ghost-btn" style="flex:1;" onclick="KoraFreight.closeFilterSheet();KoraFreight.openCarriersModal()">${K.ico('truck', 'ic-xs')}<span>${K.esc(K.L('አጓጓዦች', 'Carriers'))} (${ensureCarriers().length})</span></button>
            <button type="button" class="kf-ghost-btn" style="flex:1;" onclick="KoraFreight.closeFilterSheet();Kora.ui.switchSubTab('fleet')">${K.esc(K.L('የራስ መኪኖች', 'Own Fleet'))} (${(K.state.fleet || []).length})</button>
          </div>
        </div>

        <div class="kf-sheet-foot">
          <button type="button" class="kf-ghost-btn" onclick="KoraFreight.resetFilters(true)">${K.esc(K.L('አጽዳ', 'Reset'))}</button>
          <button type="button" class="kf-cta-btn" style="flex:1;" onclick="KoraFreight.closeFilterSheet()">${K.esc(K.L(`${previewCnt} ጭነቶችን አሳይ`, `Show ${previewCnt} Loads`))}</button>
        </div>
      </div>`;
    el.classList.add('open');
  }

  function openLoadDetailSheet(loadId) {
    ensureFreightCss();
    detailLoadId = loadId;
    renderLoadDetailSheet();
    K.ui?.ensureBackGuard?.();
  }

  function closeLoadDetailSheet() {
    detailLoadId = null;
    const el = document.getElementById('koraLoadDetailOverlay');
    if (el) { el.classList.remove('open'); el.innerHTML = ''; }
  }

  function renderLoadDetailSheet() {
    const el = ensureOverlayEl('koraLoadDetailOverlay', K.L('የጭነት ዝርዝር', 'Load Details'), closeLoadDetailSheet);
    if (!el || !detailLoadId) return;
    const l = ensureLoads().find((x) => K.sameId(x.id, detailLoadId));
    if (!l) { closeLoadDetailSheet(); return; }

    const sm = LOAD_STATUS_META[l.status] || LOAD_STATUS_META.OPEN;
    const tm = TIER_META[l.dispatchTier] || TIER_META.OWN;
    const det = calculateDetentionFee(l);
    const rate = Number(l.agreedRateEtb ?? l.targetRateEtb ?? 0);
    const topMatch = l.status === 'OPEN' ? rankCarriersForLoad(l)[0] : null;
    const loadBids = ensureBids().filter((b) => K.sameId(b.loadId, l.id) && b.status === 'OPEN');
    const safeId = K.escJs(l.id);

    el.innerHTML = `
      <div class="kf-sheet">
        <div class="kf-sheet-handle"></div>
        <div class="kf-sheet-head">
          <div>
            <b class="mono" style="font-size:15px;">${K.esc(l.loadNo)}${l.legSeq > 1 ? ` · Leg ${l.legSeq}` : ''}</b>
            <div class="muted-sm">${K.esc(K.L(tm.am, tm.en))} · ${K.esc(K.L(sm.am, sm.en))}</div>
          </div>
          <button type="button" class="icon-btn sm" aria-label="${K.esc(K.t('close'))}" onclick="KoraFreight.closeLoadDetailSheet()">${K.ico('close', 'ic-sm')}</button>
        </div>

        <div class="kf-sheet-body">
          <div style="display:flex;justify-content:space-between;align-items:baseline;">
            <span class="kf-payout">${K.esc(K.fmtMoney(rate))}</span>
            <span class="kf-truck-badge">${K.esc(formatTruckBadge(l.vehicleReq, l.totalWeightKg))}</span>
          </div>

          <div class="kf-rail" style="cursor:default;">
            <div class="kf-stop"><div class="kf-node-col"><span class="kf-dot-pick"></span></div><div><div class="kf-stop-title">${K.esc(l.pickupName)}</div><div class="kf-stop-sub">${K.esc(K.fmtDateDisplay(l.date))}</div></div></div>
            <div class="kf-rail-mid"><div class="kf-dashed-line"></div><div class="kf-leg-meta">${K.fmtNum(l.distanceKm)} km · ${K.esc(formatDuration(l.etaMinutes || 35))}</div></div>
            <div class="kf-stop"><div class="kf-node-col"><span class="kf-pin-drop"></span></div><div><div class="kf-stop-title">${K.esc(l.dropoffName)}</div><div class="kf-stop-sub">${K.esc(l.itemSummary)} · ${K.fmtNum(l.totalWeightKg)} kg</div></div></div>
          </div>

          ${l.assignedDriver ? `<div class="muted-sm">${K.ico('truck', 'ic-xs')} <b>${K.esc(l.assignedDriver)}</b> (${K.esc(l.assignedPlate)})</div>` : (topMatch ? `<div class="muted-sm">★ ${K.esc(K.L('ምርጥ ተዛማጅ', 'Top Match'))}: <b>${K.esc(topMatch.driverName)}</b> (${topMatch.matchScore}% · ${topMatch.deadheadKm}km)</div>` : '')}
          ${l.status !== 'DELIVERED' && l.status !== 'CANCELLED' ? `<div class="muted-sm mono">${canViewSecretOtp() ? `OTP: <b>${K.esc(l.otpCode)}</b>` : `🔒 ${K.esc(K.L('የገዢ OTP ያስፈልጋል', 'Buyer OTP Required'))}`}${l.gatePassNo ? ` · GP: ${K.esc(l.gatePassNo)}` : ''}${det.detentionFeeEtb > 0 ? ` · ${K.esc(K.L('መቆያ', 'Det.'))}: +${K.fmtNum(det.detentionFeeEtb)}` : ''}</div>` : ''}

          <div class="kf-action-grid">
            ${l.status === 'OPEN' && l.dispatchTier === 'OWN' ? `<button type="button" class="kf-ghost-btn" onclick="KoraFreight.closeLoadDetailSheet();KoraFreight.openAssignOwnModal('${safeId}')">${K.esc(K.L('የራስ መኪና', 'Own Fleet'))}</button>` : ''}
            ${l.status === 'OPEN' && l.dispatchTier !== 'OPEN_BOARD' ? `<button type="button" class="kf-ghost-btn" onclick="KoraFreight.escalateUI('${safeId}');KoraFreight.renderLoadDetailSheet()">➔ ${K.esc(l.dispatchTier === 'OWN' ? '3PL' : K.L('ክፍት ገበያ', 'Open Board'))}</button>` : ''}
            ${l.status === 'OPEN' && l.dispatchTier !== 'OWN' ? `<button type="button" class="kf-ghost-btn" onclick="KoraFreight.closeLoadDetailSheet();KoraFreight.openBidModal('${safeId}')">${K.esc(K.L('ጨረታ', 'Bids'))}${loadBids.length ? ` (${loadBids.length})` : ''}</button>` : ''}
            ${l.status === 'OPEN' ? `<button type="button" class="kf-ghost-btn" onclick="KoraFreight.dispatchWaveUI('${safeId}')">${K.ico('zap', 'ic-xs')}<span>${K.esc(K.L('Wave Dispatch (Top 5)', 'Wave Top-5'))}</span></button>` : ''}
            ${l.status === 'OPEN' && l.dispatchTier !== 'OWN' ? `<button type="button" class="kf-ghost-btn" onclick="KoraFreight.closeLoadDetailSheet();KoraFreight.openInstantBookModal('${safeId}')">${K.esc(K.L('ፈጣን መያዝ', 'Instant Book'))}</button>` : ''}
            ${(l.status === 'ASSIGNED' || l.status === 'LOADING') ? `<button type="button" class="kf-ghost-btn" onclick="KoraFreight.closeLoadDetailSheet();KoraFreight.sendLoadToTally('${safeId}')">${K.ico('tally', 'ic-xs')}<span>${K.esc(K.t('sendToTally'))}</span></button>` : ''}
            ${['ASSIGNED', 'LOADING', 'IN_TRANSIT', 'ARRIVED'].includes(l.status) ? `<button type="button" class="kf-ghost-btn" onclick="KoraFreight.closeLoadDetailSheet();KoraDriver.openLoadInCockpit('${safeId}')">${K.ico('truck', 'ic-xs')}<span>${K.esc(K.L('የሹፌር ገጽ', 'Driver Mode'))}</span></button>` : ''}
            <button type="button" class="kf-ghost-btn" onclick="KoraFreight.printWaybill('${safeId}')">${K.ico('printer', 'ic-xs')}<span>Waybill / BOL</span></button>
            <button type="button" class="kf-ghost-btn" onclick="KoraFreight.closeLoadDetailSheet();KoraComm?.openFreightShare?.('${safeId}')">${K.ico('share', 'ic-xs')}<span>${K.esc(K.L('አጋራ / ላክ', 'Share / Export'))}</span></button>
            <button type="button" class="kf-ghost-btn" onclick="KoraFreight.closeLoadDetailSheet();KoraFreight.openSettlementModal('${safeId}')">${K.ico('form', 'ic-xs')}<span>${K.esc(K.L('የሂሳብ መግለጫ', 'Settlement'))}</span></button>
            ${l.status === 'IN_TRANSIT' ? `<button type="button" class="kf-ghost-btn" style="color:var(--rose);grid-column:1/-1;" onclick="KoraFreight.closeLoadDetailSheet();KoraFreight.relayBreakdownUI('${safeId}')">${K.ico('alert', 'ic-xs')}<span>${K.esc(K.L('ብልሽት / Relay ጭነት', 'Breakdown Relay'))}</span></button>` : ''}
          </div>
        </div>
      </div>`;
    el.classList.add('open');
  }

  // ---------------------------------------------------------------------------
  // 10. Unified 2-Row Dispatch Hub Renderer (Shipper | Driver, 4 Clean Tabs)
  // ---------------------------------------------------------------------------
  function renderDispatchHub(sub, root) {
    ensureFreightCss();
    ensureCarriers();

    // Sync mode & active tab cleanly without breaking legacy routes
    let activeTab = sub || 'board';
    if (activeTab === 'driver') {
      dispatchMode = 'DRIVER';
    } else if (activeTab === 'driver-loads') {
      dispatchMode = 'DRIVER';
    } else if (activeTab === 'orders') {
      activeTab = 'active';
      dispatchMode = 'SHIPPER';
    } else if (activeTab === 'board' || activeTab === 'active') {
      dispatchMode = 'SHIPPER';
    }

    const loads = ensureLoads();
    const bids = ensureBids();
    const activeTripsCnt = loads.filter((l) => ['ASSIGNED', 'LOADING', 'IN_TRANSIT', 'ARRIVED', 'RELAY_NEEDED'].includes(l.status)).length;
    const openCnt = loads.filter((l) => l.status === 'OPEN').length;
    const gpCnt = (K.state.gatePasses || []).filter((g) => g.status === 'ISSUED').length;
    const offQ = K.driver?.getOfflineQueueCount?.() || 0;
    const filterCnt = getActiveFilterCount();
    const branches = K.state.branches || [];
    const curBr = K.state.branchScope || 'all';

    const row2Tabs = dispatchMode === 'DRIVER'
      ? [
          { k: 'driver', lbl: K.L('ንቁ ጉዞ', 'Active Trip'), cnt: offQ },
          { k: 'driver-loads', lbl: K.L('ክፍት ጭነቶች', 'Available Loads'), cnt: openCnt },
          { k: 'map', lbl: K.L('ካርታ', 'Map'), cnt: 0 }
        ]
      : [
          { k: 'board', lbl: K.L('ጭነቶች', 'Loads'), cnt: loads.length },
          { k: 'active', lbl: K.L('ንቁ ጉዞዎች', 'Active Trips'), cnt: activeTripsCnt },
          { k: 'gatepass', lbl: K.L('መውጫ ፈቃድ', 'Gate Pass'), cnt: gpCnt },
          { k: 'map', lbl: K.L('ካርታ', 'Map'), cnt: 0 }
        ];

    const showLoadsBody = (activeTab === 'board' || activeTab === 'active' || activeTab === 'driver-loads');
    const filtered = showLoadsBody
      ? (activeTab === 'driver-loads'
        ? getFilteredLoads(false).filter((l) => l.status === 'OPEN')
        : getFilteredLoads(activeTab === 'active'))
      : [];

    // Strict Zero Duplicate CTA rule:
    // Show single FAB ONLY in Shipper populated state (never when Actionable Empty State is visible!)
    const showEmptyEstimator = (dispatchMode === 'SHIPPER' && activeTab === 'board' && loads.length === 0);
    const showSingleFab = (dispatchMode === 'SHIPPER' && !showEmptyEstimator && (activeTab === 'board' || activeTab === 'active'));

    root.innerHTML = `
      <div class="kf-shell">
        <header class="kf-header">
          <div class="kf-row1">
            <div class="kf-brand-col">
              <span class="kf-h1">${K.esc(K.t('tDispatch'))}</span>
              ${branches.length > 0 ? `
                <select class="kf-br-sel" aria-label="${K.esc(K.L('ቅርንጫፍ', 'Branch'))}" onchange="Kora.ui.changeBranchScope(this.value)">
                  <option value="all" ${curBr === 'all' ? 'selected' : ''}>${K.esc(K.L('ሁሉም', 'All'))}</option>
                  ${branches.map((b) => `<option value="${K.esc(b.name)}" ${curBr === b.name ? 'selected' : ''}>${K.esc(b.name)}</option>`).join('')}
                </select>` : ''}
            </div>

            <div class="kf-mode-seg" role="tablist" aria-label="${K.esc(K.L('ሁነታ', 'Mode'))}">
              <button type="button" role="tab" aria-selected="${dispatchMode === 'SHIPPER'}" class="kf-mode-btn ${dispatchMode === 'SHIPPER' ? 'on' : ''}" onclick="KoraFreight.setDispatchMode('SHIPPER')">${K.esc(K.L('ላኪ', 'Shipper'))}</button>
              <button type="button" role="tab" aria-selected="${dispatchMode === 'DRIVER'}" class="kf-mode-btn ${dispatchMode === 'DRIVER' ? 'on' : ''}" onclick="KoraFreight.setDispatchMode('DRIVER')">${K.esc(K.L('ሹፌር', 'Driver'))}</button>
            </div>

            <button type="button" class="kf-funnel-btn ${filterCnt ? 'active' : ''}" aria-label="${K.esc(K.L('ማጣሪያ', 'Filters'))}" onclick="KoraFreight.openFilterSheet()">
              <svg class="ic-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/></svg>
              ${filterCnt ? `<span class="kf-dot-badge">${filterCnt}</span>` : ''}
            </button>
          </div>

          <nav class="kf-row2" role="tablist" aria-label="${K.esc(K.L('የመላኪያ ክፍሎች', 'Dispatch Sections'))}">
            ${row2Tabs.map((t) => `
              <button type="button" role="tab" aria-selected="${activeTab === t.k}" class="kf-tab ${activeTab === t.k ? 'active' : ''}" onclick="Kora.ui.switchSubTab('${t.k}')">
                <span>${K.esc(t.lbl)}</span>
                ${t.cnt > 0 ? `<span class="kf-tab-cnt">${t.cnt}</span>` : ''}
              </button>`).join('')}
          </nav>
        </header>

        <div id="kfContentSlot"></div>
        ${showSingleFab ? `<button type="button" class="kf-fab" onclick="KoraFreight.openPostLoadModal()">${K.ico('plus', 'ic-sm')}<span>${K.esc(K.L('ጭነት አውጣ', 'Post Load'))}</span></button>` : ''}
      </div>`;

    const slot = document.getElementById('kfContentSlot');
    if (!slot) return;

    if (activeTab === 'driver') {
      if (global.KoraDriver) global.KoraDriver.renderDriverCockpit(slot);
      else slot.innerHTML = `<div class="muted-sm" style="text-align:center;padding:24px;">${K.esc(K.t('noData'))}</div>`;
      return;
    }
    if (activeTab === 'gatepass' || activeTab === 'map' || activeTab === 'fleet') {
      global.KoraOps?.renderDispatch?.(activeTab, slot);
      return;
    }

    if (showEmptyEstimator) {
      slot.innerHTML = buildMapFirstEmptyStateHtml();
      return;
    }

    if (!filtered.length) {
      slot.innerHTML = `
        <div class="kf-card" style="align-items:center;text-align:center;padding:28px 18px;">
          <b style="font-size:15px;">${K.esc(activeTab === 'active' ? K.L('ምንም ንቁ ጉዞ የለም', 'No active trips right now') : K.L('ምንም ተዛማጅ ጭነት አልተገኘም', 'No matching loads'))}</b>
          <span class="muted-sm">${K.esc(filterCnt ? K.L('ማጣሪያውን በማጽዳት ሁሉንም ጭነቶች ይመልከቱ', 'Clear active filters to see all loads') : K.L('ጭነት ሲመደብና ጉዞ ሲጀምር እዚህ ይታያል', 'Assigned and in-transit loads will appear here'))}</span>
          ${filterCnt ? `<button type="button" class="kf-cta-btn" style="margin-top:4px;" onclick="KoraFreight.resetFilters()">${K.esc(K.L('ማጣሪያ አጽዳ', 'Clear Filters'))}</button>` : ''}
        </div>`;
      return;
    }

    slot.innerHTML = `<div class="kf-grid">${filtered.map((l) => buildLoadCardHtml(l, bids)).join('')}</div>`;
  }

  function renderLoadBoard(root) {
    renderDispatchHub('board', root);
  }

  function openPostLoadModal(prefill = null) {
    const pPick = prefill?.pickup || K.state.branches?.[0]?.name || '';
    const pDrop = prefill?.dropoff || K.L('ቦሌ', 'Bole');
    const pKm = Math.max(1, Number(prefill?.km || 18));
    const pKg = Math.max(50, Number(prefill?.kg || 3500));
    const pVeh = prefill?.veh || 'ISUZU_FSR';

    K.ui?.openModal(K.L('አዲስ ጭነት (Smart Pricing)', 'Post Freight Load'), `
      <div class="sub-card">
        <input id="flItem" class="inp sm" placeholder="${K.esc(K.L('የጭነት ዝርዝር (ለምሳሌ: 300 ፍሬ ፌሮ)', 'Cargo description'))}">
        <div class="grid-2">
          <div><label class="lbl">${K.esc(K.L('መነሻ', 'Pickup'))}</label><select id="flPick" class="sel sm">${(K.state.branches || []).map((b) => `<option value="${K.esc(b.name)}" ${b.name === pPick ? 'selected' : ''}>${K.esc(b.name)}</option>`).join('')}</select></div>
          <div><label class="lbl">${K.esc(K.t('dropoff'))}</label><input id="flDrop" class="inp sm" value="${K.esc(pDrop)}"></div>
        </div>
        <div class="grid-3">
          <div><label class="lbl">${K.esc(K.L('ርቀት (km)', 'Dist (km)'))}</label><input id="flKm" type="number" min="1" class="inp sm mono" value="${pKm}" oninput="KoraFreight.recalcPostRate()"></div>
          <div><label class="lbl">${K.esc(K.L('ክብደት (kg)', 'Weight (kg)'))}</label><input id="flKg" type="number" min="50" class="inp sm mono" value="${pKg}" oninput="KoraFreight.recalcPostRate()"></div>
          <div><label class="lbl">${K.esc(K.L('መኪና', 'Vehicle'))}</label><select id="flVeh" class="sel sm" onchange="KoraFreight.recalcPostRate()">${VEHICLE_CLASSES.map((v) => `<option value="${v.code}" ${v.code === pVeh ? 'selected' : ''}>${K.esc(K.L(v.am, v.en))}</option>`).join('')}</select></div>
        </div>
        <div id="flPriceBreak" class="muted-sm mono" style="padding:4px 0;"></div>
        <div class="grid-2">
          <div><label class="lbl">${K.esc(K.L('ታሪፍ (ETB)', 'Target Rate (ETB)'))}</label><input id="flRate" type="number" min="0" class="inp sm mono" value="4600"></div>
          <div><label class="lbl">${K.esc(K.L('የምደባ ዘዴ', 'Booking Mode'))}</label><select id="flMode" class="sel sm"><option value="BIDDING">${K.esc(K.L('ጨረታ (Bidding)', 'Carrier Bidding'))}</option><option value="INSTANT">${K.esc(K.L('ፈጣን ቋሚ ዋጋ (Instant)', 'Instant Book'))}</option></select></div>
        </div>
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraFreight.savePostLoadModal(this)">${K.esc(K.L('ጭነት አውጣ', 'Post Load'))}</button>`);
    recalcPostRate();
  }

  function recalcPostRate() {
    const km = Number(document.getElementById('flKm')?.value || 15);
    const kg = Number(document.getElementById('flKg')?.value || 2000);
    const veh = document.getElementById('flVeh')?.value || 'ISUZU_FSR';
    const r = global.KoraFreightMatcher?.estimateDynamicFairRate
      ? global.KoraFreightMatcher.estimateDynamicFairRate({ distanceKm: km, weightKg: kg, vehicleClass: veh })
      : calculateFreightRate({ distanceKm: km, weightKg: kg, vehicleClass: veh });
    const fairVal = r.suggestedRateEtb ?? r.estimatedRateEtb;
    const inp = document.getElementById('flRate');
    if (inp) inp.value = String(fairVal);
    const brEl = document.getElementById('flPriceBreak');
    if (brEl) {
      const b = r.breakdown;
      const fairSpan = r.minFairEtb ? ` · ${K.L('ተመጣጣኝ ክልል', 'Fair Range')}: ${K.fmtNum(r.minFairEtb)}–${K.fmtNum(r.maxFairEtb)} ETB (${r.demandMultiplier}×)` : '';
      brEl.textContent = `${K.L('መነሻ', 'Base')}:${b.baseChargeEtb} + ${K.L('ርቀት', 'Km')}:${b.distanceChargeEtb} + ${K.L('ክብደት', 'Wt')}:${b.weightChargeEtb} + Fuel:${b.fuelSurchargeEtb}${fairSpan}`;
    }
  }

  function savePostLoadModal(btn = null) {
    K.ui?.withBusy(btn, async () => {
      const pick = document.getElementById('flPick')?.value || K.state.branches?.[0]?.name || '';
      const brObj = (K.state.branches || []).find((b) => b.name === pick) || K.state.branches?.[0];
      const km = Number(document.getElementById('flKm')?.value || 15);
      const res = createFreightLoad({
        pickupName: pick, pickupLat: brObj?.lat || 8.9125, pickupLng: brObj?.lng || 38.7652,
        dropoffName: (document.getElementById('flDrop')?.value || '').trim() || K.L('ቦሌ', 'Bole'),
        dropLat: (brObj?.lat || 8.9125) + (km / 140), dropLng: (brObj?.lng || 38.7652) + 0.02,
        weightKg: Number(document.getElementById('flKg')?.value || 2000),
        vehicleReq: document.getElementById('flVeh')?.value || 'ISUZU_FSR',
        targetRateEtb: Number(document.getElementById('flRate')?.value || 0),
        bookingMode: document.getElementById('flMode')?.value || 'BIDDING',
        itemSummary: (document.getElementById('flItem')?.value || '').trim() || K.L('የንግድ ጭነት', 'Commercial Cargo')
      });
      if (!res.ok) { K.ui?.toast(K.formatError(res.error, res), 'err'); return; }
      K.ui?.closeModal(); K.ui?.renderAll?.(); K.ui?.toast(`${res.load.loadNo} — ${K.t('savedOk')}`, 'ok');
    });
  }

  function openAssignOwnModal(loadId) {
    const list = K.state.fleet || [];
    if (!list.length) { escalateWaterfall(loadId, '3PL'); K.ui?.renderView?.(); return; }
    K.ui?.openModal(K.L('የራስ ተሽከርካሪ መድብ (0% ኮሚሽን)', 'Assign Own Fleet (0% Fee)'), `
      <select id="aoFleet" class="sel sm">${list.map((f) => `<option value="${K.esc(f.id)}">${K.esc(f.driver)} · ${K.esc(f.plate)} (${K.esc(f.type)})</option>`).join('')}</select>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraFreight.confirmAssignOwn('${K.escJs(loadId)}',this)">${K.esc(K.t('confirm'))}</button>`);
  }

  function openInstantBookModal(loadId) {
    const load = ensureLoads().find((l) => K.sameId(l.id, loadId));
    if (!load) return;
    const ranked = rankCarriersForLoad(load);
    const cars = ranked.length ? ranked : ensureCarriers().filter((c) => c.kycVerified);
    K.ui?.openModal(`${K.L('ፈጣን ጭነት መያዝ', 'Instant Book')} · ${load.loadNo}`, `
      <div class="sub-card">
        <div class="card-row"><span>${K.esc(load.pickupName)} ➔ ${K.esc(load.dropoffName)}</span><b class="mono" style="color:var(--teal);">${K.esc(K.fmtMoney(load.targetRateEtb))}</b></div>
        <label class="lbl">${K.esc(K.L('በአቅምና ርቀት የተመረጡ አጓጓዦች', 'Smart-Matched Carriers'))}</label>
        <select id="ibCar" class="sel sm">${cars.map((c) => `<option value="${K.esc(c.id)}">${c.matchScore ? `[${c.matchScore}%] ` : ''}${K.esc(c.driverName)} · ${K.esc(c.plateNo)}${c.deadheadKm !== undefined ? ` (${c.deadheadKm}km)` : ''}</option>`).join('')}</select>
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraFreight.confirmInstantBook('${K.escJs(load.id)}',${load.stateVersion},this)">${K.esc(K.t('confirm'))}</button>`);
  }

  function openBidModal(loadId) {
    const load = ensureLoads().find((l) => K.sameId(l.id, loadId));
    if (!load) return;
    const cars = ensureCarriers().filter((c) => c.kycVerified);
    const loadBids = ensureBids().filter((b) => K.sameId(b.loadId, load.id) && b.status === 'OPEN').sort((a, b) => a.bidAmountEtb - b.bidAmountEtb);

    K.ui?.openModal(`${K.L('የጭነት ጨረታዎች (Blind Bidding)', 'Carrier Bids')} · ${load.loadNo}`, `
      ${loadBids.length ? `
        <div class="sub-card">
          <b style="font-size:12px;color:var(--teal);">${K.esc(K.L('የቀረቡ ዋጋዎች', 'Submitted Bids'))}</b>
          ${loadBids.map((b) => `
            <div class="notif-item">
              <div style="min-width:0;flex:1;">
                <b>${K.esc(b.carrierName)} (★${b.ratingAvg})</b>
                <div class="muted-sm mono">${K.esc(K.fmtMoney(b.bidAmountEtb))} · ETA ${b.etaMinutes}m</div>
              </div>
              <button type="button" class="btn emerald sm" onclick="KoraFreight.acceptBidUI('${K.escJs(b.id)}',this)">${K.esc(K.L('ምረጥ', 'Accept'))}</button>
            </div>`).join('')}
        </div>` : ''}
      <div class="sub-card">
        <b style="font-size:12px;">${K.esc(K.L('አዲስ ዋጋ አስገባ', 'Place Carrier Bid'))}</b>
        <select id="bdCar" class="sel sm">${cars.map((c) => `<option value="${K.esc(c.id)}">${K.esc(c.driverName)} · ${K.esc(c.plateNo)}</option>`).join('')}</select>
        <div class="grid-2">
          <div><label class="lbl">${K.esc(K.L('ዋጋ (ETB)', 'Bid (ETB)'))}</label><input id="bdAmt" type="number" min="1" class="inp sm mono" value="${Math.round(load.targetRateEtb * 0.95)}"></div>
          <div><label class="lbl">ETA (min)</label><input id="bdEta" type="number" min="5" class="inp sm mono" value="35"></div>
        </div>
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('close'))}</button>
      <button type="button" class="btn primary" onclick="KoraFreight.submitBidUI('${K.escJs(load.id)}')">${K.esc(K.L('ጨረታ አስገባ', 'Submit Bid'))}</button>`);
  }

  function openEpodModal(loadId) {
    const load = ensureLoads().find((l) => K.sameId(l.id, loadId));
    if (!load) return;
    epodPhotoDraft = '';
    K.ui?.openModal(`${K.L('ዲጂታል ርክክብ (Trust-Gate e-POD)', 'Digital e-POD Verification')} · ${load.loadNo}`, `
      <div class="sub-card">
        <div class="card-row">
          <b>${K.esc(load.dropoffName)}</b>
          <span class="pill teal">${K.esc(K.L('OTP/QR · ፊርማ · ፎቶ', 'OTP/QR · Sig · Photo'))}</span>
        </div>
        <div class="muted-sm">${K.esc(load.itemSummary)}</div>
        <div class="grid-2">
          <div><label class="lbl">${K.esc(K.L('ባለ 4 አሃዝ OTP / QR', '4-Digit OTP / QR'))}</label><input id="epOtp" type="text" inputmode="numeric" maxlength="40" class="inp sm mono" style="text-align:center;letter-spacing:3px;" placeholder="••••"></div>
          <div><label class="lbl">${K.esc(K.t('receiverName'))}</label><input id="epRec" class="inp sm" placeholder="${K.esc(K.L('ተረካቢ ስም', 'Receiver'))}"></div>
        </div>
        ${(load.lines || []).length ? `
          <div class="sub-card" style="padding:7px;">
            <span class="lbl">${K.esc(K.L('የደረሰ ብዛት (ጉድለት ካለ ያስተካክሉ)', 'Delivered Qty (adjust if short)'))}</span>
            ${load.lines.map((l) => `
              <div class="card-row">
                <span style="font-size:11.5px;font-weight:700;">${K.esc(l.title)}</span>
                <input type="number" min="0" max="${l.qty}" step="any" class="inp sm mono ep-qty" data-k="${K.esc(l.itemId || l.title)}" style="width:74px;" value="${l.qty}">
              </div>`).join('')}
          </div>` : ''}
        <div class="card-row"><span class="lbl" style="margin:0;">${K.esc(K.L('የተረካቢ ፊርማ', 'Receiver Signature'))}</span><button type="button" class="btn ghost sm" style="height:24px;min-height:24px;" onclick="Kora.ui.clearSig('epSigPad')">${K.esc(K.t('clear'))}</button></div>
        <canvas id="epSigPad" class="sig-pad"></canvas>
        <div class="grid-2">
          <label class="btn muted sm">${K.ico('camera', 'ic-xs')}<span>${K.esc(K.L('የርክክብ ፎቶ', 'Photo Proof'))}</span><input type="file" accept="image/*" capture="environment" style="display:none;" onchange="KoraFreight.onEpodPhoto(this)"></label>
          <button type="button" class="btn soft-primary sm" onclick="KoraFreight.scanEpodQrCamera()">${K.ico('qr', 'ic-xs')}<span>${K.esc(K.L('QR አንብብ', 'Scan QR'))}</span></button>
        </div>
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn emerald" onclick="KoraFreight.confirmEpodModal('${K.escJs(load.id)}',this)">${K.esc(K.L('ርክክብ ዝጋ (e-POD)', 'Close Trip'))}</button>`);
    setTimeout(() => K.ui?.initSigPad?.('epSigPad'), 60);
  }

  async function confirmEpodModal(loadId, btn = null) {
    const load = ensureLoads().find((l) => K.sameId(l.id, loadId));
    if (!load) return;

    await K.ui?.withBusy(btn, async () => {
      const deliveredQtyMap = {};
      document.querySelectorAll('.ep-qty').forEach((el) => {
        deliveredQtyMap[el.dataset.k] = Math.max(0, Number(el.value || 0));
      });
      const rawOtp = (document.getElementById('epOtp')?.value || '').trim();
      const isQr = rawOtp.startsWith('KORA-EPOD:');
      const sigData = K.ui?.readSig?.('epSigPad') || '';
      const receiverName = (document.getElementById('epRec')?.value || '').trim();
      const gps = await captureRealGps(5000);

      const executeClose = (overrideApproved) => {
        const res = submitEpod({
          loadId,
          otpCode: isQr ? '' : rawOtp,
          qrPayload: isQr ? rawOtp : '',
          receiverName,
          signatureDataUrl: sigData,
          photoDataUrl: epodPhotoDraft,
          deliveredQtyMap,
          geoLat: gps.lat,
          geoLng: gps.lng,
          allowAltProof: overrideApproved
        });
        if (!res.ok) {
          K.ui?.toast(K.formatError(res.error, res), 'err');
          return;
        }
        epodPhotoDraft = '';
        K.ui?.closeModal(); K.ui?.renderAll?.();
        const geoWarn = !gps.verified
          ? K.L(' (GPS አልተገኘም — ለኦዲት ተመዝግቧል)', ' (No GPS — flagged for audit)')
          : (res.epod.geofenceFlagged ? ` (⚠ GPS ${res.epod.geoDistanceM}m)` : '');
        K.ui?.toast(
          res.epod.hasShortage
            ? K.L('e-POD ተመዝግቧል — ጉድለት ስላለ Dispute ተከፍቷል', 'e-POD saved — Shortage dispute opened')
            : `${K.L(`✓ ጉዞው በ${res.epod.proofMethods.join('+')} ተዘግቷል`, `✓ Trip closed via ${res.epod.proofMethods.join('+')}`)}${geoWarn}`,
          (res.epod.hasShortage || res.epod.geofenceFlagged) ? 'warn' : 'ok'
        );
      };

      // Anti-Fraud Gate: No Buyer OTP/QR -> require Signature + Photo + Owner PIN Override!
      if (!rawOtp) {
        if (!sigData || !epodPhotoDraft) {
          K.ui?.toast(K.L('የገዢውን OTP/QR ያስገቡ (ወይም ለልዩ ሁኔታ ፊርማ + ፎቶ + የባለቤት PIN ያስፈልጋል)', 'Buyer OTP/QR required (or Signature + Photo + Owner PIN override)'), 'err');
          return;
        }
        K.ui?.verifyPin(true, () => executeClose(true));
        return;
      }
      executeClose(false);
    });
  }

  function buildWaybillHtml(load) {
    const epod = load.epodId ? ensureEpods().find((e) => K.sameId(e.id, load.epodId)) : null;
    const sigImg = epod?.sigRef ? K.getSafeImgSrc(K.getAttachment(epod.sigRef)) : '';
    const vc = getVehicleDef(load.vehicleReq);
    return `
      <div style="background:#fff;color:#0f172a;padding:22px;font-family:system-ui,Arial,sans-serif;max-width:740px;margin:0 auto;">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2.5px solid #0f172a;padding-bottom:10px;margin-bottom:14px;">
          <div>
            <div style="font-size:18px;font-weight:900;">${K.esc(K.getOrgName())}</div>
            <div style="font-size:11px;font-weight:700;color:#0d9488;text-transform:uppercase;letter-spacing:0.6px;">${K.esc(K.L('ሕጋዊ የጭነት ሰነድ (WAYBILL / BILL OF LADING)', 'OFFICIAL FREIGHT WAYBILL / BILL OF LADING'))}</div>
          </div>
          <div style="text-align:right;font-family:monospace;font-size:12px;">
            <div><b>BOL #: ${K.esc(load.loadNo)}</b>${load.legSeq > 1 ? ` (Leg ${load.legSeq})` : ''}</div>
            <div>${K.esc(K.fmtDateDisplay(load.date))} · ${K.esc(load.gatePassNo ? `GP: ${load.gatePassNo}` : load.status)}</div>
          </div>
        </div>
        <table style="width:100%;border-collapse:collapse;margin-bottom:14px;font-size:12px;">
          <tr>
            <td style="width:50%;border:1px solid #cbd5e1;padding:8px;vertical-align:top;">
              <div style="font-size:10px;color:#64748b;font-weight:800;">${K.esc(K.L('ላኪ / መነሻ (SHIPPER)', 'SHIPPER / ORIGIN'))}</div>
              <b>${K.esc(load.pickupName)}</b><br>
              <span style="color:#475569;">${K.esc(load.subOrderNo ? `Order: ${load.subOrderNo}` : 'Direct Dispatch')}</span>
            </td>
            <td style="width:50%;border:1px solid #cbd5e1;padding:8px;vertical-align:top;">
              <div style="font-size:10px;color:#64748b;font-weight:800;">${K.esc(K.L('ተቀባይ / መድረሻ (CONSIGNEE)', 'CONSIGNEE / DESTINATION'))}</div>
              <b>${K.esc(load.dropoffName)}</b><br>
              <span style="color:#475569;">${K.fmtNum(load.distanceKm)} km · ${K.esc(K.L(vc.am, vc.en))}</span>
            </td>
          </tr>
          <tr>
            <td colspan="2" style="border:1px solid #cbd5e1;padding:8px;background:#f8fafc;">
              <b>${K.esc(K.L('አጓጓዥ (CARRIER)', 'CARRIER'))}:</b> ${K.esc(load.assignedDriver || '-')} &nbsp;|&nbsp;
              <b>${K.esc(K.L('ታርጋ ቁ.', 'PLATE'))}:</b> <span style="font-family:monospace;">${K.esc(load.assignedPlate || '-')}</span> &nbsp;|&nbsp;
              <b>${K.esc(K.L('ክብደት', 'WEIGHT'))}:</b> ${K.fmtNum(load.totalWeightKg)} kg (${K.fmtNum(load.totalVolumeCbm)} CBM)
            </td>
          </tr>
        </table>
        <table style="width:100%;border-collapse:collapse;font-size:12px;margin-bottom:14px;">
          <thead>
            <tr style="background:#0f172a;color:#fff;">
              <th style="padding:7px;text-align:left;">#</th>
              <th style="padding:7px;text-align:left;">${K.esc(K.L('የጭነት ዝርዝር', 'Cargo Description'))}</th>
              <th style="padding:7px;text-align:right;">${K.esc(K.L('የተጫነ', 'Dispatched'))}</th>
              <th style="padding:7px;text-align:right;">${K.esc(K.L('የደረሰ', 'Delivered'))}</th>
            </tr>
          </thead>
          <tbody>
            ${(load.lines?.length ? load.lines : [{ title: load.itemSummary, qty: 1, unit: 'Lot' }]).map((l, i) => {
              const dl = epod?.deliveredLines?.[i];
              return `<tr>
                <td style="border:1px solid #cbd5e1;padding:6px;">${i + 1}</td>
                <td style="border:1px solid #cbd5e1;padding:6px;"><b>${K.esc(l.title)}</b></td>
                <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;font-family:monospace;">${K.fmtNum(l.qty)} ${K.esc(l.unit || '')}</td>
                <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;font-family:monospace;">${dl ? `${K.fmtNum(dl.deliveredQty)} ${K.esc(l.unit || '')}` : '-'}</td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
        <div style="border:1.5px solid ${epod ? '#059669' : '#cbd5e1'};border-radius:10px;padding:10px;background:${epod ? '#ecfdf5' : '#f8fafc'};font-size:11.5px;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <b>${epod ? `✓ ${K.esc(K.L('ዲጂታል e-POD የተረጋገጠ ርክክብ', 'VERIFIED DIGITAL PROOF OF DELIVERY (e-POD)'))}` : K.esc(K.L('በመጠባበቅ ላይ ያለ ርክክብ', 'PENDING DELIVERY CONFIRMATION'))}</b>
            <span style="font-family:monospace;">${epod ? K.esc(epod.proofMethods.join(' + ')) : ''}</span>
          </div>
          ${epod ? `
            <div style="margin-top:6px;">
              ${K.esc(K.t('receiverName'))}: <b>${K.esc(epod.receiverName)}</b> · ${K.esc(epod.signedAt.slice(0, 16).replace('T', ' '))} UTC
              ${epod.geoDistanceM !== null ? ` · GPS Δ ${epod.geoDistanceM}m` : ''}
            </div>
            ${sigImg ? `<img src="${K.esc(sigImg)}" style="height:56px;margin-top:6px;border:1px solid #cbd5e1;background:#fff;border-radius:6px;">` : ''}` : ''}
        </div>
      </div>`;
  }

  function printWaybill(loadId) {
    const load = ensureLoads().find((l) => K.sameId(l.id, loadId));
    if (!load) return;
    K.ui?.printHtml?.(buildWaybillHtml(load), `Waybill_${load.loadNo}`);
  }

  function buildSettlementHtml(load) {
    const s = computeLoadSettlement(load);
    const b = load.rateBreakdown || { baseChargeEtb: s.baseFreightEtb, distanceChargeEtb: 0, weightChargeEtb: 0, fuelSurchargeEtb: 0 };
    return `
      <div style="background:#fff;color:#0f172a;padding:18px;border-radius:12px;font-family:system-ui,Arial,sans-serif;">
        <div style="display:flex;justify-content:space-between;align-items:center;border-bottom:2px solid #0d9488;padding-bottom:8px;margin-bottom:12px;">
          <div>
            <b style="font-size:16px;">${K.esc(K.getOrgName())}</b>
            <div style="font-size:11px;color:#475569;">${K.esc(K.L('የጭነት እና ሹፌር የሂሳብ መግለጫ', 'Freight & Carrier Settlement Statement'))}</div>
          </div>
          <div style="text-align:right;font-family:monospace;">
            <b>${K.esc(load.loadNo)}</b><br><span style="font-size:11px;">${K.esc(K.fmtDateDisplay(load.date))}</span>
          </div>
        </div>
        <div style="font-size:12px;margin-bottom:10px;">
          <b>${K.esc(load.pickupName)} ➔ ${K.esc(load.dropoffName)}</b> (${K.fmtNum(load.distanceKm)} km · ${K.fmtNum(load.totalWeightKg)} kg)<br>
          ${K.esc(K.L('አጓጓዥ / ሹፌር', 'Carrier / Driver'))}: <b>${K.esc(s.carrierName)}</b> (${K.esc(s.plateNo)}) · ${K.esc(s.carrierType)}
        </div>
        <table style="width:100%;border-collapse:collapse;font-size:12.5px;">
          <tbody>
            <tr><td style="padding:6px 0;border-bottom:1px solid #e2e8f0;">${K.esc(K.L('የተስማማ የጭነት ታሪፍ (Base + Km + Wt)', 'Agreed Base Freight'))}</td><td style="text-align:right;font-family:monospace;border-bottom:1px solid #e2e8f0;">${K.esc(K.fmtMoney(s.baseFreightEtb))}</td></tr>
            <tr><td style="padding:6px 0;border-bottom:1px solid #e2e8f0;">${K.esc(K.L(`የመቆያ ክፍያ (Detention: ${s.detentionBillableMins} ደቂቃ)`, `Detention / Waiting (${s.detentionBillableMins}m)`))}</td><td style="text-align:right;font-family:monospace;border-bottom:1px solid #e2e8f0;">+${K.esc(K.fmtMoney(s.detentionFeeEtb))}</td></tr>
            <tr><td style="padding:6px 0;border-bottom:1px solid #e2e8f0;"><b>${K.esc(K.L('ጠቅላላ የጭነት ገቢ (Gross)', 'Gross Freight'))}</b></td><td style="text-align:right;font-family:monospace;border-bottom:1px solid #e2e8f0;"><b>${K.esc(K.fmtMoney(s.grossFreightEtb))}</b></td></tr>
            <tr><td style="padding:6px 0;border-bottom:1px solid #e2e8f0;color:#b91c1c;">${K.esc(K.L(`የፕላትፎርም አገልግሎት (${s.platformPct}%)`, `Platform Service Fee (${s.platformPct}%)`))}</td><td style="text-align:right;font-family:monospace;border-bottom:1px solid #e2e8f0;color:#b91c1c;">-${K.esc(K.fmtMoney(s.platformFeeEtb))}</td></tr>
            ${s.tripExpensesEtb > 0 ? `<tr><td style="padding:6px 0;border-bottom:1px solid #e2e8f0;">${K.esc(K.L('የነዳጅ እና የመንገድ ወጪ', 'Recorded Fuel & Toll Expenses'))}</td><td style="text-align:right;font-family:monospace;border-bottom:1px solid #e2e8f0;">${K.esc(K.fmtMoney(s.tripExpensesEtb))}</td></tr>` : ''}
            <tr style="background:#f0fdfa;"><td style="padding:9px 6px;font-weight:800;">${K.esc(K.L('የተጣራ የአጓጓዥ / ሹፌር ክፍያ', 'Net Carrier / Driver Payout'))}</td><td style="padding:9px 6px;text-align:right;font-family:monospace;font-weight:800;font-size:15px;color:#0f766e;">${K.esc(K.fmtMoney(s.netCarrierPayoutEtb))}</td></tr>
          </tbody>
        </table>
      </div>`;
  }

  function openSettlementModal(loadId) {
    const load = ensureLoads().find((l) => K.sameId(l.id, loadId));
    if (!load) return;
    K.ui?.openModal(`${K.L('የሂሳብ መግለጫ', 'Trip Settlement')} · ${load.loadNo}`, `
      ${buildSettlementHtml(load)}
      <div class="sub-card">
        <div class="grid-2">
          <div><label class="lbl">${K.esc(K.L('ተጨማሪ መቆያ (ደቂቃ)', 'Add Waiting (min)'))}</label><input id="stWait" type="number" min="0" class="inp sm mono" value="0"></div>
          <div><label class="lbl">${K.esc(K.L('የነዳጅ/መንገድ ወጪ (ETB)', 'Fuel/Toll Cost'))}</label><input id="stExp" type="number" min="0" class="inp sm mono" value="${Number(load.tripExpensesEtb || 0)}"></div>
        </div>
        <button type="button" class="btn soft-primary sm" onclick="KoraFreight.updateSettlementInputs('${K.escJs(load.id)}')">${K.esc(K.L('መቆያና ወጪ አዘምን', 'Recalculate Statement'))}</button>
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('close'))}</button>
      <button type="button" class="btn teal" onclick="KoraFreight.printSettlement('${K.escJs(load.id)}')">${K.ico('printer', 'ic-xs')}<span>${K.esc(K.t('print'))}</span></button>`);
  }

  function openCarriersModal() {
    const list = ensureCarriers();
    K.ui?.openModal(K.L('የተመዘገቡ አጓጓዦች (Pickup · FSR · Eurotracker · Trailer)', 'Registered Carriers'), `
      <div class="sub-card">
        ${list.map((c) => {
          const vc = getVehicleDef(c.vehicleClass);
          return `
          <div class="notif-item">
            <div style="min-width:0;flex:1;">
              <b>${K.esc(c.driverName)}</b>
              <div class="muted-sm mono">${K.esc(c.plateNo)} · ${K.esc(K.L(vc.am, vc.en))} · ${K.fmtNum(c.maxWeightKg || vc.maxKg)}kg</div>
            </div>
            <span class="pill ${c.kycVerified ? 'emerald' : 'amber'}">${c.kycVerified ? 'KYC ✓' : 'Pending'}</span>
          </div>`;
        }).join('')}
      </div>`, `
      <button type="button" class="btn muted" style="grid-column:span 2;" onclick="Kora.ui.closeModal()">${K.esc(K.t('close'))}</button>`);
  }

  const KoraFreight = {
    VEHICLE_CLASSES, ROAD_CONDITIONS, LOAD_STATUS_META, TIER_META, GEOFENCE_RADIUS_M,
    normalizeVehicleClass, getVehicleDef, recommendVehicleClass, calculateFreightRate, rankCarriersForLoad,
    calculateDetentionFee, logWaitingCheckpoint, computeLoadSettlement,
    createFreightLoad, createLoadFromSubOrder, escalateWaterfall,
    assignOwnFleet, instantBookLoad, placeBid, acceptBid,
    sendLoadToTally, dispatchLoadInTransit, onTallyCommitted,
    triggerRelayBreakdown, evaluateGeofence, recordTelemetryPing, parseQrOtp, submitEpod,
    getOpenBoardCount, renderDispatchHub, renderLoadBoard, formatDuration, buildLoadCardHtml, buildMapFirstEmptyStateHtml,
    isFilterOpen() { return Boolean(filterSheetOpen); },
    isDetailOpen() { return Boolean(detailLoadId); },
    openFilterSheet, closeFilterSheet, renderFilterSheet,
    openLoadDetailSheet, closeLoadDetailSheet, renderLoadDetailSheet,
    setDispatchMode(mode) {
      dispatchMode = mode === 'DRIVER' ? 'DRIVER' : 'SHIPPER';
      K.vib(10);
      K.ui?.switchSubTab?.(dispatchMode === 'DRIVER' ? 'driver' : 'board');
    },
    setBoardFilter(f, fromSheet = false) { boardFilter = f || 'ALL'; K.vib(10); if (fromSheet) renderFilterSheet(); K.ui?.renderView?.(); },
    setVehicleFilter(v, fromSheet = false) { vehicleFilter = v || 'ALL'; K.vib(10); if (fromSheet) renderFilterSheet(); K.ui?.renderView?.(); },
    setTierFilter(t, fromSheet = false) { tierFilter = t || 'ALL'; K.vib(10); if (fromSheet) renderFilterSheet(); K.ui?.renderView?.(); },
    resetFilters(fromSheet = false) {
      boardFilter = 'ALL'; vehicleFilter = 'ALL'; tierFilter = 'ALL';
      if (fromSheet) renderFilterSheet();
      K.ui?.renderView?.();
    },
    updateEmptyEst(key, val) {
      if (key === 'km') emptyEst.km = Math.max(1, Number(val || 1));
      else if (key === 'kg') emptyEst.kg = Math.max(50, Number(val || 50));
      else emptyEst[key] = String(val || '');
      const calc = calculateFreightRate({ distanceKm: emptyEst.km, weightKg: emptyEst.kg, vehicleClass: emptyEst.veh });
      const perKm = Math.round(calc.estimatedRateEtb / Math.max(1, calc.distanceKm));
      const rateEl = document.getElementById('kfEstRateVal');
      const subEl = document.getElementById('kfEstSub');
      const etaEl = document.getElementById('kfEstEtaBadge');
      const corEl = document.getElementById('kfEstCorridor');
      if (rateEl) rateEl.textContent = K.fmtMoney(calc.estimatedRateEtb);
      if (subEl) subEl.textContent = `${K.fmtNum(perKm)} ${K.L('ብር/ኪ.ሜ', 'ETB/km')} · ${formatTruckBadge(emptyEst.veh, emptyEst.kg)}`;
      if (etaEl) etaEl.textContent = `${K.fmtNum(calc.distanceKm)} km · ~${formatDuration(calc.etaMinutes)}`;
      if (corEl) corEl.textContent = `${emptyEst.pickup} ➔ ${emptyEst.dropoff || K.L('መድረሻ', 'Dropoff')}`;
      if (key === 'veh') K.ui?.renderView?.();
    },
    openPostLoadFromEmpty() { openPostLoadModal({ ...emptyEst }); },
    openPostLoadModal, recalcPostRate, savePostLoadModal,
    openAssignOwnModal,
    canViewSecretOtp, captureRealGps, scanEpodQrCamera, buildWaybillHtml, printWaybill,
    confirmAssignOwn(loadId, btn = null) {
      K.ui?.withBusy(btn, async () => {
        const r = assignOwnFleet(loadId, document.getElementById('aoFleet')?.value);
        if (!r.ok) { K.ui?.toast(K.formatError(r.error, r), 'err'); return; }
        K.ui?.closeModal(); K.ui?.renderAll?.(); K.ui?.toast(K.t('savedOk'), 'ok');
      });
    },
    escalateUI(loadId) { escalateWaterfall(loadId); K.ui?.renderView?.(); K.ui?.toast(K.t('savedOk'), 'ok'); },
    dispatchWaveUI(loadId) {
      const res = global.KoraFreightMatcher?.dispatchLoadWave?.(loadId, 1);
      if (!res?.ok) { K.ui?.toast(K.formatError(res?.error || 'WAVE_FAILED'), 'err'); return; }
      K.ui?.toast(K.L(`Wave #${res.waveNo} ለ${res.notifiedCount} ምርጥ ሹፌሮች ተልኳል ✓`, `Wave #${res.waveNo} sent to top ${res.notifiedCount} drivers ✓`), 'ok');
      renderLoadDetailSheet();
    },
    openInstantBookModal,
    confirmInstantBook(loadId, ver, btn = null) {
      K.ui?.withBusy(btn, async () => {
        const cid = document.getElementById('ibCar')?.value;
        const r = global.KoraFreightMatcher?.claimLoadAtomic
          ? global.KoraFreightMatcher.claimLoadAtomic(loadId, cid, ver)
          : instantBookLoad(loadId, cid, ver);
        if (!r.ok) { K.ui?.toast(K.formatError(r.error, r), 'err'); return; }
        K.ui?.closeModal(); K.ui?.renderAll?.(); K.ui?.toast(K.t('savedOk'), 'ok');
      });
    },
    openBidModal,
    submitBidUI(loadId) {
      const r = placeBid({ loadId, carrierId: document.getElementById('bdCar')?.value, bidAmountEtb: document.getElementById('bdAmt')?.value, etaMinutes: document.getElementById('bdEta')?.value });
      if (!r.ok) { K.ui?.toast(K.formatError(r.error, r), 'err'); return; }
      openBidModal(loadId); K.ui?.toast(K.t('savedOk'), 'ok');
    },
    acceptBidUI(bidId, btn = null) {
      K.ui?.withBusy(btn, async () => {
        const r = acceptBid(bidId);
        if (!r.ok) { K.ui?.toast(K.formatError(r.error, r), 'err'); return; }
        K.ui?.closeModal(); K.ui?.renderAll?.(); K.ui?.toast(K.t('savedOk'), 'ok');
      });
    },
    dispatchUI(loadId, btn = null) {
      K.ui?.withBusy(btn, async () => {
        const r = dispatchLoadInTransit(loadId);
        if (!r.ok) { K.ui?.toast(K.formatError(r.error, r), 'err'); return; }
        K.ui?.renderAll?.(); K.ui?.toast(`${r.load.loadNo} ➔ IN_TRANSIT (GP: ${r.gatePass.passNo})`, 'ok');
      });
    },
    relayBreakdownUI(loadId) {
      const r = triggerRelayBreakdown(loadId, { reason: K.L('የተሽከርካሪ ብልሽት', 'Vehicle breakdown') });
      if (!r.ok) { K.ui?.toast(K.formatError(r.error, r), 'err'); return; }
      K.ui?.renderAll?.(); K.ui?.toast(`Relay ${r.relayLoad.loadNo} — Open Board`, 'warn');
    },
    openEpodModal, confirmEpodModal,
    async onEpodPhoto(inp) { const f = inp?.files?.[0]; if (inp) inp.value = ''; if (f) { epodPhotoDraft = await K.compressImageFile(f); K.ui?.toast(K.L('ፎቶ ተያይዟል ✓', 'Photo attached ✓'), 'ok'); } },
    openSettlementModal,
    updateSettlementInputs(loadId) {
      const load = ensureLoads().find((l) => K.sameId(l.id, loadId));
      if (!load) return;
      const wAdd = Math.max(0, Number(document.getElementById('stWait')?.value || 0));
      const exp = Math.max(0, Number(document.getElementById('stExp')?.value || 0));
      load.tripExpensesEtb = K.round2(exp);
      if (wAdd > 0) logWaitingCheckpoint(load.id, { extraBillableMins: wAdd });
      K.saveState();
      openSettlementModal(load.id);
      K.ui?.toast(K.t('savedOk'), 'ok');
    },
    printSettlement(loadId) {
      const load = ensureLoads().find((l) => K.sameId(l.id, loadId));
      if (!load) return;
      K.ui?.printHtml?.(buildSettlementHtml(load), `Settlement_${load.loadNo}`);
    },
    ensureCarriers,
    openCarriersModal
  };

  ensureCarriers();
  K.freight = KoraFreight;
  global.KoraFreight = KoraFreight;
})(window);
