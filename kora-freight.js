// =============================================================================
// ኮራ ስቶክ (Kora Stock v46 — Phase 3) — Uber Freight Load Board & Dispatch Pro
// (kora-freight.js)
// Covers:
// • Algorithmic Rate Engine (Distance km × Weight/Vehicle Class + Base Tariff)
// • Cascading Waterfall: Own Fleet (0% fee) -> Contracted 3PL -> Open Load Board
// • Instant Book & Blind Reverse-Auction Bidding (Atomic Accept / Auto-Reject Others)
// • Auto-Bridge: ORDER_CONFIRMED -> Freight Load -> Tally Ticket -> Gate Pass -> In-Transit
// • Breakdown Relay Leg (Leg 2 Transshipment Recovery)
// • Offline-Capable Triple-Factor e-POD (Salted SHA-256 OTP + Geofence + Signature + Shortage Guard)
// =============================================================================
(function (global) {
  'use strict';

  const K = global.Kora;
  if (!K) return;

  const VEHICLE_CLASSES = [
    { code: 'PICKUP',       am: 'ፒክአፕ (1.5 ቶን)',    en: 'Pickup (1.5T)',       maxKg: 1500,  maxCbm: 6,  baseEtb: 1200, perKmEtb: 45,  perTonKm: 8 },
    { code: 'ISUZU_FSR',    am: 'አይሱዙ FSR (7 ቶን)',  en: 'Isuzu FSR (7T)',      maxKg: 7000,  maxCbm: 24, baseEtb: 2500, perKmEtb: 78,  perTonKm: 11 },
    { code: 'SINO_20T',     am: 'ሲኖትራክ (20 ቶን)',    en: 'Sinotruk (20T)',      maxKg: 20000, maxCbm: 48, baseEtb: 5200, perKmEtb: 135, perTonKm: 14 },
    { code: 'FLATBED_40FT', am: 'ፍላትቤድ 40ft (35 ቶን)', en: 'Flatbed 40ft (35T)', maxKg: 35000, maxCbm: 68, baseEtb: 8500, perKmEtb: 195, perTonKm: 16 },
    { code: 'REEFER',       am: 'ማቀዝቀዣ መኪና (15 ቶን)', en: 'Reefer Truck (15T)', maxKg: 15000, maxCbm: 40, baseEtb: 6500, perKmEtb: 165, perTonKm: 18 }
  ];

  const LOAD_STATUS_META = {
    OPEN:         { am: 'ክፍት (Load Board)', en: 'Open',          cls: 'amber' },
    ASSIGNED:     { am: 'አጓጓዥ ተመድቧል',      en: 'Assigned',      cls: 'primary' },
    LOADING:      { am: 'በመጫን ላይ',         en: 'Loading',       cls: 'teal' },
    IN_TRANSIT:   { am: 'በጉዞ ላይ',          en: 'In Transit',    cls: 'teal' },
    ARRIVED:      { am: 'ደርሷል',            en: 'Arrived',       cls: 'emerald' },
    DELIVERED:    { am: 'e-POD ተረጋግጧል',    en: 'Delivered',     cls: 'emerald' },
    RELAY_NEEDED: { am: 'መኪና ተበላሽቷል (Relay)', en: 'Relay Needed', cls: 'rose' },
    CANCELLED:    { am: 'ተሰርዟል',           en: 'Cancelled',     cls: 'rose' }
  };

  const TIER_META = {
    OWN:        { am: 'የራስ ተሽከርካሪ',  en: 'Own Fleet',   cls: 'emerald' },
    '3PL':      { am: 'ኮንትራት 3PL',    en: 'Contract 3PL', cls: 'primary' },
    OPEN_BOARD: { am: 'ክፍት ገበያ',      en: 'Open Board',  cls: 'amber' }
  };

  let boardFilter = 'ALL'; // 'ALL' | 'OPEN' | 'ASSIGNED' | 'IN_TRANSIT' | 'DELIVERED'
  let epodPhotoDraft = '';

  function ensureCarriers() {
    if (!Array.isArray(K.state.frtCarriers)) K.state.frtCarriers = [];
    if (!K.state.frtCarriers.length) {
      K.state.frtCarriers = [
        { id: 'car_3pl_1', carrierType: 'CONTRACT_3PL', vehicleClass: 'ISUZU_FSR', driverName: 'ዳዊት ትራንስፖርት (3PL)', phone: '0911405060', plateNo: 'AA 3-88210', maxWeightKg: 7000, kycVerified: true, ratingAvg: 4.9, isOnline: true, lat: 8.981, lng: 38.772 },
        { id: 'car_mkt_1', carrierType: 'MARKET_CARRIER', vehicleClass: 'SINO_20T', driverName: 'አቢሲኒያ ፍሬት (20T)', phone: '0922708090', plateNo: 'ET 3-44912', maxWeightKg: 20000, kycVerified: true, ratingAvg: 4.8, isOnline: true, lat: 8.932, lng: 38.761 }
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

  function haversineKm(lat1, lng1, lat2, lng2) {
    const R = 6371;
    const dLat = (Number(lat2) - Number(lat1)) * Math.PI / 180;
    const dLng = (Number(lng2) - Number(lng1)) * Math.PI / 180;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(Number(lat1) * Math.PI / 180) * Math.cos(Number(lat2) * Math.PI / 180) * Math.sin(dLng / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  // ---------------------------------------------------------------------------
  // 1. Algorithmic Freight Rate Engine (Distance × Weight × Vehicle Class)
  // ---------------------------------------------------------------------------
  function recommendVehicleClass(weightKg) {
    const w = Math.max(0, Number(weightKg || 0));
    if (w <= 1500) return 'PICKUP';
    if (w <= 7000) return 'ISUZU_FSR';
    if (w <= 20000) return 'SINO_20T';
    return 'FLATBED_40FT';
  }

  function calculateFreightRate({ distanceKm = 12, weightKg = 1000, vehicleClass = null }) {
    const km = Math.max(1, Number(distanceKm || 1));
    const kg = Math.max(1, Number(weightKg || 1));
    const tons = kg / 1000;
    const vCode = vehicleClass || recommendVehicleClass(kg);
    const vc = VEHICLE_CLASSES.find((v) => v.code === vCode) || VEHICLE_CLASSES[1];
    const roadKm = K.round2(km);
    const rateEtb = Math.round((vc.baseEtb + roadKm * vc.perKmEtb + roadKm * tons * vc.perTonKm) / 50) * 50;
    const etaMinutes = Math.max(15, Math.round((roadKm / 28) * 60) + 15);
    return {
      vehicleClass: vc.code,
      vehicleLabel: K.L(vc.am, vc.en),
      distanceKm: roadKm,
      weightKg: K.round2(kg),
      estimatedRateEtb: Math.max(vc.baseEtb, rateEtb),
      etaMinutes
    };
  }

  // ---------------------------------------------------------------------------
  // 2. Cascading Freight Waterfall (Own Fleet -> Contract 3PL -> Open Load Board)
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
    targetRateEtb = null, itemSummary = '', lines = [], parentLoadId = null, legSeq = 1
  }) {
    ensureCarriers();
    const loads = ensureLoads();

    // Idempotent guard per subOrderId (leg 1)
    if (subOrderId && legSeq === 1) {
      const ex = loads.find((l) => l.subOrderId === subOrderId && l.legSeq === 1);
      if (ex) return { ok: true, status: 'already_exists', load: ex };
    }

    const straightKm = haversineKm(pickupLat, pickupLng, dropLat, dropLng);
    const estKm = K.round2(Math.max(2, straightKm * 1.28));
    const calc = calculateFreightRate({ distanceKm: estKm, weightKg, vehicleClass: vehicleReq });
    const rate = targetRateEtb !== null && Number(targetRateEtb) > 0 ? K.round2(Number(targetRateEtb)) : calc.estimatedRateEtb;

    // Determine initial waterfall tier: Own Fleet available -> OWN, else 3PL, else OPEN_BOARD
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
      totalWeightKg: calc.weightKg,
      totalVolumeCbm: K.round2(Math.max(0.5, Number(volumeCbm || 4))),
      vehicleReq: calc.vehicleClass,
      dispatchTier: startTier,
      bookingMode: bookingMode === 'INSTANT' ? 'INSTANT' : 'BIDDING',
      targetRateEtb: rate,
      agreedRateEtb: null,
      assignedCarrierId: null,
      assignedDriver: '',
      assignedPlate: '',
      assignedCarrierType: '',
      itemSummary: itemSummary || (lines.map((x) => `${x.title || x.name} × ${x.qty}`).join(' · ') || K.L('የንግድ ጭነት', 'Freight Cargo')),
      lines: Array.isArray(lines) ? lines.map((l) => ({ itemId: l.itemId || '', title: l.title || l.name || '-', qty: Number(l.qty || 1), unit: l.unit || '' })) : [],
      otpCode: otp.code, // Visible to Shipper/Buyer; Carrier verifies offline against otpHash!
      otpHash: otp.hash,
      otpSalt: otp.salt,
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

  // ---------------------------------------------------------------------------
  // 3. Carrier Matching: Own Fleet, Instant Book & Blind Reverse-Auction Bidding
  // ---------------------------------------------------------------------------
  function assignCarrierInternal(load, carrierObj, agreedRateEtb, mode) {
    load.assignedCarrierId = carrierObj.id;
    load.assignedDriver = carrierObj.driverName || carrierObj.driver || '-';
    load.assignedPlate = carrierObj.plateNo || carrierObj.plate || '-';
    load.assignedCarrierType = carrierObj.carrierType || 'OWN_FLEET';
    load.agreedRateEtb = K.round2(Math.max(0, Number(agreedRateEtb ?? load.targetRateEtb ?? 0)));
    load.status = 'ASSIGNED';
    load.stateVersion = Number(load.stateVersion || 1) + 1;
    load.updatedAt = Date.now();

    // Sync linked Marketplace Sub-Order -> ASSIGNED & lock freight rate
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
    assignCarrierInternal(load, {
      id: f.id, driverName: f.driver, plateNo: f.plate, carrierType: 'OWN_FLEET'
    }, 0, 'OWN_FLEET');
    return { ok: true, load };
  }

  function instantBookLoad(loadId, carrierId, expectedVersion = null) {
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

    // Reject any open bids cleanly
    ensureBids().forEach((b) => { if (K.sameId(b.loadId, load.id) && b.status === 'OPEN') b.status = 'REJECTED'; });
    assignCarrierInternal(load, car, load.targetRateEtb, 'INSTANT');

    K.api?.enqueueCloudOp?.('rpc_instant_book_load', {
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
        loadId: load.id,
        loadNo: load.loadNo,
        carrierId: car.id,
        carrierName: car.driverName,
        plateNo: car.plateNo,
        vehicleClass: car.vehicleClass,
        ratingAvg: car.ratingAvg || 5,
        bidAmountEtb: amt,
        etaMinutes: Number(etaMinutes || 45),
        note: String(note || '').trim(),
        status: 'OPEN',
        expiresAt: Date.now() + 12 * 3600000,
        createdAt: Date.now()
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

    // Atomic accept chosen bid & reject all competing bids
    bid.status = 'ACCEPTED';
    bids.forEach((b) => {
      if (K.sameId(b.loadId, load.id) && !K.sameId(b.id, bid.id) && b.status === 'OPEN') {
        b.status = 'REJECTED';
      }
    });

    assignCarrierInternal(load, car, bid.bidAmountEtb, 'BIDDING');

    K.api?.enqueueCloudOp?.('rpc_accept_freight_bid', { p_bid_id: bid.id }, null, `ACCEPT BID: ${load.loadNo}`);
    return { ok: true, load, bid };
  }

  // ---------------------------------------------------------------------------
  // 4. Warehouse Tally -> Gate Pass -> In-Transit & Breakdown Relay Leg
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

    // 1. Issue Warehouse Gate Pass automatically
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
    load.dispatchedAt = Date.now();
    load.stateVersion = Number(load.stateVersion || 1) + 1;
    load.updatedAt = Date.now();

    // 2. Sync linked Marketplace Sub-Order -> IN_TRANSIT (deducts stock + fulfills reservation atomically!)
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

  // Hook invoked by kora-ops.js commitTally when ticket has linkedLoadId or linkedSubOrderId
  function onTallyCommitted(ticket, countedLines) {
    const loads = ensureLoads();
    const load = ticket.linkedLoadId
      ? loads.find((l) => K.sameId(l.id, ticket.linkedLoadId))
      : (ticket.linkedSubOrderId ? loads.find((l) => K.sameId(l.subOrderId, ticket.linkedSubOrderId) && ['ASSIGNED', 'LOADING'].includes(l.status)) : null);
    if (!load) return { ok: false, error: 'LOAD_NOT_FOUND' };
    return dispatchLoadInTransit(load.id, countedLines);
  }

  // Mid-Transit Truck Breakdown Recovery -> Creates Relay Leg 2 on Open Board!
  function triggerRelayBreakdown(loadId, { currentLat = null, currentLng = null, reason = 'Mechanical breakdown' } = {}) {
    const load = ensureLoads().find((l) => K.sameId(l.id, loadId));
    if (!load || load.status !== 'IN_TRANSIT') return { ok: false, error: 'LOAD_NOT_IN_TRANSIT' };

    const pings = ensureTelemetry().filter((p) => K.sameId(p.loadId, load.id));
    const lat = currentLat !== null ? Number(currentLat) : (pings[0]?.lat ?? ((load.pickupLat + load.dropLat) / 2));
    const lng = currentLng !== null ? Number(currentLng) : (pings[0]?.lng ?? ((load.pickupLng + load.dropLng) / 2));

    load.status = 'RELAY_NEEDED';
    load.breakdownReason = String(reason || 'Mechanical breakdown');
    load.stateVersion = Number(load.stateVersion || 1) + 1;
    load.updatedAt = Date.now();

    const relay = createFreightLoad({
      subOrderId: load.subOrderId,
      subOrderNo: load.subOrderNo,
      parentLoadId: load.id,
      legSeq: Number(load.legSeq || 1) + 1,
      pickupName: `${K.L('የቅብብሎሽ ቦታ', 'Relay Point')} (${load.loadNo})`,
      pickupLat: lat, pickupLng: lng,
      dropoffName: load.dropoffName,
      dropLat: load.dropLat, dropLng: load.dropLng,
      weightKg: load.totalWeightKg,
      volumeCbm: load.totalVolumeCbm,
      vehicleReq: load.vehicleReq,
      bookingMode: 'INSTANT',
      lines: load.lines
    });
    if (relay.ok) {
      relay.load.otpCode = load.otpCode;
      relay.load.otpHash = load.otpHash;
      relay.load.otpSalt = load.otpSalt;
    }
    K.logAudit('FREIGHT_RELAY', load.loadNo, `Leg ${Number(load.legSeq || 1) + 1}: ${relay.load?.loadNo || ''}`);
    K.saveState();
    return { ok: true, originalLoad: load, relayLoad: relay.load };
  }

  // ---------------------------------------------------------------------------
  // 5. GPS Telemetry & Offline-Capable Triple-Factor e-POD Verification
  // ---------------------------------------------------------------------------
  function recordTelemetryPing({ loadId, lat, lng, speedKmh = 0, heading = 0, accuracyM = 15 }) {
    const load = ensureLoads().find((l) => K.sameId(l.id, loadId));
    if (!load) return { ok: false, error: 'NOT_FOUND' };
    const ping = {
      id: 'gps_' + K.uuid(),
      loadId: load.id,
      carrierId: load.assignedCarrierId || 'OWN',
      lat: Number(lat), lng: Number(lng),
      speedKmh: K.round2(Number(speedKmh || 0)),
      heading: K.round2(Number(heading || 0)),
      accuracyM: K.round2(Number(accuracyM || 15)),
      recordedAt: new Date().toISOString()
    };
    const list = ensureTelemetry();
    list.unshift(ping);
    if (list.length > 500) list.length = 500;

    // Recompute live remaining distance & ETA
    const remKm = K.round2(haversineKm(ping.lat, ping.lng, load.dropLat, load.dropLng) * 1.25);
    load.remainingKm = remKm;
    load.etaMinutes = Math.max(3, Math.round((remKm / Math.max(15, ping.speedKmh || 28)) * 60));
    K.saveState();
    return { ok: true, ping, remainingKm: remKm, etaMinutes: load.etaMinutes };
  }

  function submitEpod({ loadId, otpCode, receiverName = '', signatureDataUrl = '', photoDataUrl = '', deliveredQtyMap = null, geoLat = null, geoLng = null, idempotencyKey = '' }) {
    const epods = ensureEpods();
    const idem = String(idempotencyKey || `epod:${loadId}`);
    const dup = epods.find((e) => e.idempotencyKey === idem);
    if (dup) return { ok: true, status: 'already_verified', epod: dup };

    const load = ensureLoads().find((l) => K.sameId(l.id, loadId));
    if (!load) return { ok: false, error: 'NOT_FOUND' };
    if (!['IN_TRANSIT', 'ARRIVED'].includes(load.status)) return { ok: false, error: 'LOAD_NOT_IN_TRANSIT' };

    // Factor 1: Offline Salted SHA-256 OTP Verification (Zero server roundtrip needed!)
    const cand = String(otpCode || '').trim();
    const computedHash = K.hashPin(cand, load.otpSalt);
    if (!cand || computedHash !== load.otpHash) {
      return { ok: false, error: 'INVALID_OTP' };
    }

    // Factor 2: Geofence Distance Verification (Flags > 500m from dropoff)
    let geoDistanceM = null;
    let geofenceFlagged = false;
    if (geoLat !== null && geoLng !== null && Number.isFinite(Number(geoLat)) && Number.isFinite(Number(geoLng))) {
      geoDistanceM = Math.round(haversineKm(Number(geoLat), Number(geoLng), load.dropLat, load.dropLng) * 1000);
      geofenceFlagged = geoDistanceM > 500;
    }

    // Factor 3: Line-level Delivered Qty Shortage Check + Signature/Photo Storage (IndexedDB)
    let hasShortage = false;
    const deliveredLines = (load.lines || []).map((l) => {
      const exp = Number(l.qty || 0);
      const del = deliveredQtyMap && deliveredQtyMap[l.itemId || l.title] !== undefined
        ? Math.max(0, Number(deliveredQtyMap[l.itemId || l.title]))
        : exp;
      if (del < exp - 0.0001) hasShortage = true;
      return { itemId: l.itemId || '', title: l.title, expectedQty: exp, deliveredQty: del };
    });

    const sigRef = signatureDataUrl ? K.storeAttachment(signatureDataUrl) : '';
    const photoRef = photoDataUrl ? K.storeAttachment(photoDataUrl) : '';

    const epod = {
      id: 'epod_' + K.uuid(),
      loadId: load.id,
      loadNo: load.loadNo,
      idempotencyKey: idem,
      otpVerified: true,
      receiverName: String(receiverName || K.L('ተረካቢ', 'Receiver')).trim(),
      sigRef,
      photoRef,
      deliveredLines,
      hasShortage,
      geoLat: geoLat !== null ? Number(geoLat) : null,
      geoLng: geoLng !== null ? Number(geoLng) : null,
      geoDistanceM,
      geofenceFlagged,
      signedAt: new Date().toISOString()
    };

    epods.unshift(epod);
    load.status = 'DELIVERED';
    load.epodId = epod.id;
    load.stateVersion = Number(load.stateVersion || 1) + 1;
    load.updatedAt = Date.now();

    // Advance linked Marketplace Sub-Order -> EPOD_VERIFIED (or DISPUTED on shortage!)
    if (load.subOrderId && K.commerce) {
      const sub = (K.state.mktSubOrders || []).find((s) => K.sameId(s.id, load.subOrderId));
      if (sub && sub.state === 'IN_TRANSIT') {
        const nextSt = hasShortage ? 'DISPUTED' : 'EPOD_VERIFIED';
        K.commerce.transitionSubOrder(sub.id, nextSt, {
          expectedVersion: sub.stateVersion,
          carrierId: load.assignedCarrierId || 'OWN_FLEET',
          note: hasShortage ? K.L('በርክክብ ጊዜ የብዛት ጉድለት ተመዝግቧል', 'Quantity shortage recorded on e-POD') : `e-POD ${epod.receiverName}`
        });
      }
    }

    K.logAudit('EPOD_VERIFIED', load.loadNo, `${epod.receiverName}${hasShortage ? ' (SHORTAGE)' : ''}${geofenceFlagged ? ` (GEO ${geoDistanceM}m)` : ''}`);
    K.saveState();

    K.events?.emit('EPOD_VERIFIED', {
      epodId: epod.id, loadId: load.id, subOrderId: load.subOrderId, hasShortage, geofenceFlagged, geoDistanceM
    }, {
      aggregateType: 'frt_epod', aggregateId: epod.id,
      cloudRpc: 'rpc_submit_epod_offline',
      cloudParams: {
        p_idempotency_key: idem, p_load_id: load.id, p_otp_hash: computedHash,
        p_receiver_name: epod.receiverName, p_has_shortage: hasShortage,
        p_geo_lat: epod.geoLat, p_geo_lng: epod.geoLng, p_geo_distance_m: geoDistanceM
      },
      label: `e-POD: ${load.loadNo}`
    });

    return { ok: true, status: 'verified', epod, load };
  }

  // ---------------------------------------------------------------------------
  // 6. Auto-Subscribe to ORDER_CONFIRMED (Zero-Coupling Event Bridge!)
  // ---------------------------------------------------------------------------
  if (K.events && typeof K.events.on === 'function') {
    K.events.on('ORDER_CONFIRMED', (ev) => {
      if (K.state.cfg?.modFreightBoard === false) return;
      const subId = ev?.payload?.subOrderId;
      if (subId) createLoadFromSubOrder(subId);
    });
  }

  // ---------------------------------------------------------------------------
  // 7. Uber Freight Load Board UI & Modals
  // ---------------------------------------------------------------------------
  function getOpenBoardCount() {
    return ensureLoads().filter((l) => !['DELIVERED', 'CANCELLED'].includes(l.status)).length;
  }

  function renderLoadBoard(root) {
    ensureCarriers();
    const loads = ensureLoads();
    const bids = ensureBids();
    const q = (document.getElementById('globalSearch')?.value || '').trim().toLowerCase();

    const filtered = loads.filter((l) => {
      if (boardFilter !== 'ALL' && l.status !== boardFilter) return false;
      if (q && !`${l.loadNo} ${l.subOrderNo} ${l.pickupName} ${l.dropoffName} ${l.itemSummary} ${l.assignedDriver}`.toLowerCase().includes(q)) return false;
      return true;
    });

    const openCnt = loads.filter((l) => l.status === 'OPEN').length;
    const transitCnt = loads.filter((l) => l.status === 'IN_TRANSIT').length;
    const openBidsCnt = bids.filter((b) => b.status === 'OPEN').length;
    const delivCnt = loads.filter((l) => l.status === 'DELIVERED').length;

    const filterChips = [
      ['ALL', K.L('ሁሉም', 'All')],
      ['OPEN', K.L('ክፍት', 'Open')],
      ['ASSIGNED', K.L('የተመደቡ', 'Assigned')],
      ['IN_TRANSIT', K.L('በጉዞ', 'In Transit')],
      ['DELIVERED', K.L('ተረክቧል', 'Delivered')]
    ];

    root.innerHTML = `
      <div class="kpi-grid">
        <div class="kpi amber"><span class="kpi-lbl">${K.esc(K.L('ክፍት ጭነቶች', 'Open Loads'))}</span><span class="kpi-val sm">${openCnt}</span></div>
        <div class="kpi primary"><span class="kpi-lbl">${K.esc(K.L('ንቁ ጨረታዎች', 'Open Bids'))}</span><span class="kpi-val sm">${openBidsCnt}</span></div>
        <div class="kpi teal"><span class="kpi-lbl">${K.esc(K.L('በጉዞ ላይ', 'In Transit'))}</span><span class="kpi-val sm">${transitCnt}</span></div>
        <div class="kpi emerald"><span class="kpi-lbl">${K.esc(K.L('e-POD ተረጋግጧል', 'e-POD Verified'))}</span><span class="kpi-val sm">${delivCnt}</span></div>
      </div>

      <div class="chip-row">
        ${filterChips.map(([k, lbl]) => `<button type="button" class="f-chip ${boardFilter === k ? 'on' : ''}" onclick="KoraFreight.setBoardFilter('${k}')">${K.esc(lbl)}</button>`).join('')}
      </div>

      <div class="card-row">
        <div style="display:flex;gap:5px;flex-wrap:wrap;">
          <button type="button" class="btn teal sm" onclick="KoraFreight.openPostLoadModal()">${K.ico('plus', 'ic-xs')}<span>${K.esc(K.L('አዲስ ጭነት አውጣ', 'Post Load'))}</span></button>
          <button type="button" class="btn muted sm" onclick="KoraFreight.openCarriersModal()">${K.ico('truck', 'ic-xs')}<span>${K.esc(K.L('አጓጓዦች', 'Carriers'))} (${ensureCarriers().length})</span></button>
        </div>
        <span class="pill">${filtered.length}</span>
      </div>

      <div class="cards-grid">
        ${filtered.map((l) => {
          const sm = LOAD_STATUS_META[l.status] || LOAD_STATUS_META.OPEN;
          const tm = TIER_META[l.dispatchTier] || TIER_META.OWN;
          const loadBids = bids.filter((b) => K.sameId(b.loadId, l.id) && b.status === 'OPEN');
          const vc = VEHICLE_CLASSES.find((v) => v.code === l.vehicleReq);
          return `
            <div class="card" style="${l.status === 'DELIVERED' ? 'opacity:0.78;' : ''}">
              <div class="card-row">
                <b class="mono" style="color:var(--teal);">${K.esc(l.loadNo)}${l.legSeq > 1 ? ` · Leg ${l.legSeq}` : ''}</b>
                <div style="display:flex;gap:4px;">
                  <span class="pill ${tm.cls}" style="font-size:10px;">${K.esc(K.L(tm.am, tm.en))}</span>
                  <span class="pill ${sm.cls}">${K.esc(K.L(sm.am, sm.en))}</span>
                </div>
              </div>
              <b>${K.esc(l.pickupName)} ➔ ${K.esc(l.dropoffName)}</b>
              <div class="muted-sm">${K.esc(l.itemSummary)} · ${K.fmtNum(l.distanceKm)} km · ${K.fmtNum(l.totalWeightKg)} kg · ${K.esc(vc ? K.L(vc.am, vc.en) : l.vehicleReq)}</div>
              <div class="card-row mono" style="font-size:12.5px;">
                <b style="color:var(--emerald-ink);">${K.esc(K.fmtMoney(l.agreedRateEtb ?? l.targetRateEtb))}</b>
                ${l.assignedDriver ? `<span class="muted-sm">${K.ico('truck', 'ic-xs')} ${K.esc(l.assignedDriver)} (${K.esc(l.assignedPlate)})</span>` : `<span class="pill primary" style="font-size:10px;">${K.esc(l.bookingMode)}</span>`}
              </div>
              ${l.status !== 'DELIVERED' && l.status !== 'CANCELLED' ? `<div class="muted-sm mono">OTP: <b>${K.esc(l.otpCode)}</b>${l.gatePassNo ? ` · GP: ${K.esc(l.gatePassNo)}` : ''}</div>` : ''}
              <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:2px;">
                ${l.status === 'OPEN' && l.dispatchTier === 'OWN' ? `<button type="button" class="btn soft-teal sm" onclick="KoraFreight.openAssignOwnModal('${K.escJs(l.id)}')">${K.esc(K.L('የራስ መኪና', 'Own Fleet'))}</button>` : ''}
                ${l.status === 'OPEN' && l.dispatchTier !== 'OPEN_BOARD' ? `<button type="button" class="btn amber sm" onclick="KoraFreight.escalateUI('${K.escJs(l.id)}')">➔ ${K.esc(l.dispatchTier === 'OWN' ? '3PL' : K.L('ክፍት ገበያ', 'Open Board'))}</button>` : ''}
                ${l.status === 'OPEN' && l.dispatchTier !== 'OWN' ? `<button type="button" class="btn soft-primary sm" onclick="KoraFreight.openBidModal('${K.escJs(l.id)}')">${K.esc(K.L('ጨረታ / ዋጋ', 'Bid'))}${loadBids.length ? ` (${loadBids.length})` : ''}</button>` : ''}
                ${l.status === 'OPEN' && l.dispatchTier !== 'OWN' ? `<button type="button" class="btn teal sm" onclick="KoraFreight.openInstantBookModal('${K.escJs(l.id)}')">${K.esc(K.L('ፈጣን መያዝ', 'Instant Book'))}</button>` : ''}
                ${(l.status === 'ASSIGNED' || l.status === 'LOADING') ? `<button type="button" class="btn soft-primary sm" onclick="KoraFreight.sendLoadToTally('${K.escJs(l.id)}')">${K.ico('tally', 'ic-xs')}<span>${K.esc(K.t('tTally'))}</span></button>` : ''}
                ${(l.status === 'ASSIGNED' || l.status === 'LOADING') ? `<button type="button" class="btn teal sm" style="flex:1;" onclick="KoraFreight.dispatchUI('${K.escJs(l.id)}')">➔ ${K.esc(K.L('ወደ ጉዞ አስወጣ', 'Dispatch'))}</button>` : ''}
                ${(l.status === 'IN_TRANSIT' || l.status === 'ARRIVED') ? `<button type="button" class="btn emerald sm" style="flex:1;" onclick="KoraFreight.openEpodModal('${K.escJs(l.id)}')">${K.ico('check', 'ic-xs')}<span>${K.esc(K.L('e-POD አረጋግጥ', 'Verify e-POD'))}</span></button>` : ''}
                ${l.status === 'IN_TRANSIT' ? `<button type="button" class="btn danger sm" onclick="KoraFreight.relayBreakdownUI('${K.escJs(l.id)}')" title="${K.esc(K.L('መኪና ብልሽት (Relay)', 'Breakdown Relay'))}">${K.ico('alert', 'ic-xs')}</button>` : ''}
              </div>
            </div>`;
        }).join('') || `<div style="grid-column:1/-1;">${global.KoraUX ? global.KoraUX.emptyHtml(K.L('ምንም የጭነት ማስታወቂያ የለም', 'No freight loads yet'), K.L('የገበያ ትዕዛዝ ሲረጋገጥ ወይም አዲስ ጭነት ሲያወጡ እዚህ ይታያል', 'Confirmed marketplace orders or posted loads appear here'), `<button type="button" class="btn teal sm" onclick="KoraFreight.openPostLoadModal()">${K.ico('plus', 'ic-xs')}<span>${K.esc(K.L('አዲስ ጭነት አውጣ', 'Post Load'))}</span></button>`) : K.esc(K.t('noData'))}</div>`}
      </div>`;
  }

  function openPostLoadModal() {
    const br0 = K.state.branches?.[0];
    K.ui?.openModal(K.L('አዲስ የጭነት ትዕዛዝ (Uber Freight)', 'Post New Freight Load'), `
      <div class="sub-card">
        <input id="flItem" class="inp sm" placeholder="${K.esc(K.L('የጭነቱ ዝርዝር (ለምሳሌ: 200 ካርቶን)', 'Cargo description'))}">
        <div class="grid-2">
          <div><label class="lbl">${K.esc(K.L('መነሻ', 'Pickup'))}</label><select id="flPick" class="sel sm">${(K.state.branches || []).map((b) => `<option value="${K.esc(b.name)}">${K.esc(b.name)}</option>`).join('')}</select></div>
          <div><label class="lbl">${K.esc(K.t('dropoff'))}</label><input id="flDrop" class="inp sm" value="${K.esc(K.L('ቦሌ', 'Bole'))}"></div>
        </div>
        <div class="grid-3">
          <div><label class="lbl">${K.esc(K.L('ርቀት (ኪ.ሜ)', 'Dist (km)'))}</label><input id="flKm" type="number" min="1" class="inp sm mono" value="18" oninput="KoraFreight.recalcPostRate()"></div>
          <div><label class="lbl">${K.esc(K.L('ክብደት (ኪ.ግ)', 'Weight (kg)'))}</label><input id="flKg" type="number" min="50" class="inp sm mono" value="3500" oninput="KoraFreight.recalcPostRate()"></div>
          <div><label class="lbl">${K.esc(K.L('መኪና', 'Vehicle'))}</label><select id="flVeh" class="sel sm" onchange="KoraFreight.recalcPostRate()">${VEHICLE_CLASSES.map((v) => `<option value="${v.code}" ${v.code === 'ISUZU_FSR' ? 'selected' : ''}>${K.esc(K.L(v.am, v.en))}</option>`).join('')}</select></div>
        </div>
        <div class="grid-2">
          <div><label class="lbl">${K.esc(K.L('ታሪፍ (ETB)', 'Target Rate (ETB)'))}</label><input id="flRate" type="number" min="0" class="inp sm mono" value="4600"></div>
          <div><label class="lbl">${K.esc(K.L('የምደባ ዘዴ', 'Booking Mode'))}</label><select id="flMode" class="sel sm"><option value="BIDDING">${K.esc(K.L('ጨረታ (Bidding)', 'Blind Bidding'))}</option><option value="INSTANT">${K.esc(K.L('ፈጣን ቋሚ ዋጋ (Instant)', 'Instant Book'))}</option></select></div>
        </div>
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraFreight.savePostLoadModal()">${K.esc(K.L('ጭነት አውጣ', 'Post Load'))}</button>`);
    recalcPostRate();
  }

  function recalcPostRate() {
    const km = Number(document.getElementById('flKm')?.value || 15);
    const kg = Number(document.getElementById('flKg')?.value || 2000);
    const veh = document.getElementById('flVeh')?.value || 'ISUZU_FSR';
    const r = calculateFreightRate({ distanceKm: km, weightKg: kg, vehicleClass: veh });
    const inp = document.getElementById('flRate');
    if (inp) inp.value = String(r.estimatedRateEtb);
  }

  function savePostLoadModal() {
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
    if (!res.ok) { K.ui?.toast(res.error, 'err'); return; }
    K.ui?.closeModal(); K.ui?.renderAll?.(); K.ui?.toast(`${res.load.loadNo} — ${K.t('savedOk')}`, 'ok');
  }

  function openAssignOwnModal(loadId) {
    const list = K.state.fleet || [];
    if (!list.length) { escalateWaterfall(loadId, '3PL'); K.ui?.renderView?.(); return; }
    K.ui?.openModal(K.L('የራስ ተሽከርካሪ መድብ (0% ኮሚሽን)', 'Assign Own Fleet (0% Fee)'), `
      <select id="aoFleet" class="sel sm">${list.map((f) => `<option value="${K.esc(f.id)}">${K.esc(f.driver)} · ${K.esc(f.plate)} (${K.esc(f.type)})</option>`).join('')}</select>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraFreight.confirmAssignOwn('${K.escJs(loadId)}')">${K.esc(K.t('confirm'))}</button>`);
  }

  function openInstantBookModal(loadId) {
    const load = ensureLoads().find((l) => K.sameId(l.id, loadId));
    if (!load) return;
    const cars = ensureCarriers().filter((c) => c.kycVerified);
    K.ui?.openModal(`${K.L('ፈጣን ጭነት መያዝ', 'Instant Book')} · ${load.loadNo}`, `
      <div class="sub-card">
        <div class="card-row"><span>${K.esc(load.pickupName)} ➔ ${K.esc(load.dropoffName)}</span><b class="mono" style="color:var(--teal);">${K.esc(K.fmtMoney(load.targetRateEtb))}</b></div>
        <label class="lbl">${K.esc(K.L('የተረጋገጠ አጓጓዥ ምረጥ', 'Select Verified Carrier'))}</label>
        <select id="ibCar" class="sel sm">${cars.map((c) => `<option value="${K.esc(c.id)}">${K.esc(c.driverName)} · ${K.esc(c.plateNo)} (★${c.ratingAvg})</option>`).join('')}</select>
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraFreight.confirmInstantBook('${K.escJs(load.id)}',${load.stateVersion})">${K.esc(K.t('confirm'))}</button>`);
  }

  function openBidModal(loadId) {
    const load = ensureLoads().find((l) => K.sameId(l.id, loadId));
    if (!load) return;
    const cars = ensureCarriers().filter((c) => c.kycVerified);
    const loadBids = ensureBids().filter((b) => K.sameId(b.loadId, load.id) && b.status === 'OPEN').sort((a, b) => a.bidAmountEtb - b.bidAmountEtb);

    K.ui?.openModal(`${K.L('የጭነት ጨረታዎች (Blind Auction)', 'Freight Bids')} · ${load.loadNo}`, `
      ${loadBids.length ? `
        <div class="sub-card">
          <b style="font-size:12px;color:var(--teal);">${K.esc(K.L('የቀረቡ ዋጋዎች (ለሻጭ ብቻ የሚታዩ)', 'Submitted Bids'))}</b>
          ${loadBids.map((b) => `
            <div class="notif-item">
              <div style="min-width:0;flex:1;">
                <b>${K.esc(b.carrierName)} (★${b.ratingAvg})</b>
                <div class="muted-sm mono">${K.esc(K.fmtMoney(b.bidAmountEtb))} · ETA ${b.etaMinutes}m</div>
              </div>
              <button type="button" class="btn emerald sm" onclick="KoraFreight.acceptBidUI('${K.escJs(b.id)}')">${K.esc(K.L('ምረጥ', 'Accept'))}</button>
            </div>`).join('')}
        </div>` : ''}
      <div class="sub-card">
        <b style="font-size:12px;">${K.esc(K.L('አዲስ ዋጋ አስገባ (Carrier Bid)', 'Place Carrier Bid'))}</b>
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
    K.ui?.openModal(`${K.L('የርክክብ ማረጋገጫ (Offline e-POD)', 'Triple-Factor e-POD')} · ${load.loadNo}`, `
      <div class="sub-card">
        <b>${K.esc(load.dropoffName)}</b>
        <div class="muted-sm">${K.esc(load.itemSummary)}</div>
        <div class="grid-2">
          <div><label class="lbl">${K.esc(K.L('ባለ 4 አሃዝ OTP', '4-Digit OTP'))}</label><input id="epOtp" type="tel" inputmode="numeric" maxlength="4" class="inp sm mono" style="text-align:center;letter-spacing:5px;" placeholder="••••"></div>
          <div><label class="lbl">${K.esc(K.t('receiverName'))}</label><input id="epRec" class="inp sm" placeholder="${K.esc(K.L('ተረካቢ ስም', 'Receiver'))}"></div>
        </div>
        ${(load.lines || []).length ? `
          <div class="sub-card" style="padding:7px;">
            <span class="lbl">${K.esc(K.L('የደረሰ ብዛት (ጉድለት ካለ ያስተካክሉ)', 'Delivered Qty (adjust if short)'))}</span>
            ${load.lines.map((l, i) => `
              <div class="card-row">
                <span style="font-size:11.5px;font-weight:700;">${K.esc(l.title)}</span>
                <input type="number" min="0" max="${l.qty}" step="any" class="inp sm mono ep-qty" data-k="${K.esc(l.itemId || l.title)}" style="width:74px;" value="${l.qty}">
              </div>`).join('')}
          </div>` : ''}
        <div class="card-row"><span class="lbl" style="margin:0;">${K.esc(K.L('የተረካቢ ፊርማ', 'Receiver Signature'))}</span><button type="button" class="btn ghost sm" style="height:24px;min-height:24px;" onclick="Kora.ui.clearSig('epSigPad')">${K.esc(K.t('clear'))}</button></div>
        <canvas id="epSigPad" class="sig-pad"></canvas>
        <label class="btn muted sm">${K.ico('camera', 'ic-xs')}<span>${K.esc(K.L('የርክክብ ፎቶ', 'Delivery Photo'))}</span><input type="file" accept="image/*" capture="environment" style="display:none;" onchange="KoraFreight.onEpodPhoto(this)"></label>
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn emerald" onclick="KoraFreight.confirmEpodModal('${K.escJs(load.id)}')">${K.esc(K.L('e-POD አረጋግጥ', 'Verify e-POD'))}</button>`);
    setTimeout(() => K.ui?.initSigPad?.('epSigPad'), 60);
  }

  function confirmEpodModal(loadId) {
    const load = ensureLoads().find((l) => K.sameId(l.id, loadId));
    if (!load) return;
    const deliveredQtyMap = {};
    document.querySelectorAll('.ep-qty').forEach((el) => {
      deliveredQtyMap[el.dataset.k] = Math.max(0, Number(el.value || 0));
    });
    const res = submitEpod({
      loadId,
      otpCode: document.getElementById('epOtp')?.value || '',
      receiverName: document.getElementById('epRec')?.value || '',
      signatureDataUrl: K.ui?.readSig?.('epSigPad') || '',
      photoDataUrl: epodPhotoDraft,
      deliveredQtyMap,
      geoLat: load.dropLat,
      geoLng: load.dropLng
    });
    if (!res.ok) {
      K.ui?.toast(res.error === 'INVALID_OTP' ? K.t('errPin') : res.error, 'err');
      return;
    }
    epodPhotoDraft = '';
    K.ui?.closeModal(); K.ui?.renderAll?.();
    K.ui?.toast(res.epod.hasShortage ? K.L('e-POD ተመዝግቧል — ጉድለት ስላለ Dispute ተከፍቷል', 'e-POD saved — Shortage dispute opened') : K.L('✓ e-POD በተሳካ ሁኔታ ተረጋግጧል', '✓ e-POD Verified'), res.epod.hasShortage ? 'warn' : 'ok');
  }

  function openCarriersModal() {
    const list = ensureCarriers();
    K.ui?.openModal(K.L('የተመዘገቡ አጓጓዦች (3PL & Market)', 'Registered Carriers (3PL & Market)'), `
      <div class="sub-card">
        ${list.map((c) => `
          <div class="notif-item">
            <div style="min-width:0;flex:1;">
              <b>${K.esc(c.driverName)}</b>
              <div class="muted-sm mono">${K.esc(c.plateNo)} · ${K.esc(c.vehicleClass)} · ${K.esc(c.carrierType)}</div>
            </div>
            <span class="pill ${c.kycVerified ? 'emerald' : 'amber'}">${c.kycVerified ? 'KYC ✓' : 'Pending'}</span>
          </div>`).join('')}
      </div>`, `
      <button type="button" class="btn muted" style="grid-column:span 2;" onclick="Kora.ui.closeModal()">${K.esc(K.t('close'))}</button>`);
  }

  const KoraFreight = {
    VEHICLE_CLASSES, LOAD_STATUS_META, TIER_META,
    recommendVehicleClass, calculateFreightRate,
    createFreightLoad, createLoadFromSubOrder, escalateWaterfall,
    assignOwnFleet, instantBookLoad, placeBid, acceptBid,
    sendLoadToTally, dispatchLoadInTransit, onTallyCommitted,
    triggerRelayBreakdown, recordTelemetryPing, submitEpod,
    getOpenBoardCount, renderLoadBoard,
    setBoardFilter(f) { boardFilter = f || 'ALL'; K.vib(10); K.ui?.renderView?.(); },
    openPostLoadModal, recalcPostRate, savePostLoadModal,
    openAssignOwnModal,
    confirmAssignOwn(loadId) {
      const r = assignOwnFleet(loadId, document.getElementById('aoFleet')?.value);
      if (!r.ok) { K.ui?.toast(r.error, 'err'); return; }
      K.ui?.closeModal(); K.ui?.renderAll?.(); K.ui?.toast(K.t('savedOk'), 'ok');
    },
    escalateUI(loadId) { escalateWaterfall(loadId); K.ui?.renderView?.(); K.ui?.toast(K.t('savedOk'), 'ok'); },
    openInstantBookModal,
    confirmInstantBook(loadId, ver) {
      const r = instantBookLoad(loadId, document.getElementById('ibCar')?.value, ver);
      if (!r.ok) { K.ui?.toast(r.error, 'err'); return; }
      K.ui?.closeModal(); K.ui?.renderAll?.(); K.ui?.toast(K.t('savedOk'), 'ok');
    },
    openBidModal,
    submitBidUI(loadId) {
      const r = placeBid({ loadId, carrierId: document.getElementById('bdCar')?.value, bidAmountEtb: document.getElementById('bdAmt')?.value, etaMinutes: document.getElementById('bdEta')?.value });
      if (!r.ok) { K.ui?.toast(r.error, 'err'); return; }
      openBidModal(loadId); K.ui?.toast(K.t('savedOk'), 'ok');
    },
    acceptBidUI(bidId) {
      const r = acceptBid(bidId);
      if (!r.ok) { K.ui?.toast(r.error, 'err'); return; }
      K.ui?.closeModal(); K.ui?.renderAll?.(); K.ui?.toast(K.t('savedOk'), 'ok');
    },
    dispatchUI(loadId) {
      const r = dispatchLoadInTransit(loadId);
      if (!r.ok) { K.ui?.toast(r.error, 'err'); return; }
      K.ui?.renderAll?.(); K.ui?.toast(`${r.load.loadNo} ➔ IN_TRANSIT (GP: ${r.gatePass.passNo})`, 'ok');
    },
    relayBreakdownUI(loadId) {
      const r = triggerRelayBreakdown(loadId, { reason: K.L('የተሽከርካሪ ብልሽት', 'Vehicle breakdown') });
      if (!r.ok) { K.ui?.toast(r.error, 'err'); return; }
      K.ui?.renderAll?.(); K.ui?.toast(`Relay ${r.relayLoad.loadNo} — Open Board`, 'warn');
    },
    openEpodModal, confirmEpodModal,
    async onEpodPhoto(inp) { const f = inp?.files?.[0]; if (inp) inp.value = ''; if (f) epodPhotoDraft = await K.compressImageFile(f); },
    openCarriersModal
  };

  K.freight = KoraFreight;
  global.KoraFreight = KoraFreight;
})(window);
