import { APP_CONFIG } from '../config/tabs.config.js';

const DEMO_STOCK = [
  { id: '11111111-1111-4111-8111-111111111101', sku: 'RB-12', name: 'ብረት 12mm (Rebar)', category: 'ብረታ ብረት', unit: 'በርጋ', quantity: 140, market_price: 980, availability_badge: 'in_stock' },
  { id: '11111111-1111-4111-8111-111111111102', sku: 'RB-10', name: 'ብረት 10mm (Rebar)', category: 'ብረታ ብረት', unit: 'በርጋ', quantity: 85, market_price: 710, availability_badge: 'in_stock' },
  { id: '11111111-1111-4111-8111-111111111103', sku: 'RB-08', name: 'ብረት 8mm (Rebar)', category: 'ብረታ ብረት', unit: 'በርጋ', quantity: 18, market_price: 495, availability_badge: 'limited' },
  { id: '11111111-1111-4111-8111-111111111104', sku: 'SH-28', name: 'ቆርቆሮ 28G', category: 'ቆርቆሮ', unit: 'ፍሬ', quantity: 310, market_price: 860, availability_badge: 'in_stock' },
  { id: '11111111-1111-4111-8111-111111111105', sku: 'SH-30', name: 'ቆርቆሮ 30G', category: 'ቆርቆሮ', unit: 'ፍሬ', quantity: 12, market_price: 740, availability_badge: 'limited' },
  { id: '11111111-1111-4111-8111-111111111106', sku: 'LT-40', name: 'ኤል ቲ ዜድ 40x40', category: 'ፕሮፋይል', unit: 'በርጋ', quantity: 64, market_price: 1350, availability_badge: 'in_stock' },
];

const DEMO_STOCK_KEY = 'demo_warehouse_stock_v1';

export class DataAdapter {
  constructor() {
    this.isLive = Boolean(APP_CONFIG.SUPABASE_URL && APP_CONFIG.SUPABASE_ANON_KEY);
  }

  getHeaders(accessToken = null) {
    const headers = {
      'Content-Type': 'application/json',
      apikey: APP_CONFIG.SUPABASE_ANON_KEY,
    };
    if (accessToken || APP_CONFIG.SUPABASE_ANON_KEY) {
      headers.Authorization = `Bearer ${accessToken || APP_CONFIG.SUPABASE_ANON_KEY}`;
    }
    return headers;
  }

  async fetchWarehouseStock(warehouseId) {
    if (!this.isLive) {
      const saved = localStorage.getItem(DEMO_STOCK_KEY);
      if (saved) return JSON.parse(saved);
      localStorage.setItem(DEMO_STOCK_KEY, JSON.stringify(DEMO_STOCK));
      return structuredClone(DEMO_STOCK);
    }

    const url = `${APP_CONFIG.SUPABASE_URL}/rest/v1/stock_balances?warehouse_id=eq.${warehouseId}&select=quantity,catalog_items(id,sku,name,category,unit)`;
    const res = await fetch(url, { headers: this.getHeaders() });
    if (!res.ok) throw new Error('WAREHOUSE_FETCH_FAILED');
    const rows = await res.json();
    return rows.map((r) => ({
      id: r.catalog_items.id,
      sku: r.catalog_items.sku,
      name: r.catalog_items.name,
      category: r.catalog_items.category,
      unit: r.catalog_items.unit,
      quantity: Number(r.quantity ?? 0),
    }));
  }

  async fetchMarketListings({ category = '', search = '', limit = 30, offset = 0 } = {}) {
    if (!this.isLive) {
      const stock = await this.fetchWarehouseStock(APP_CONFIG.DEFAULT_WAREHOUSE_ID);
      return stock
        .map((item) => ({
          item_id: item.id,
          sku: item.sku,
          name: item.name,
          category: item.category,
          unit: item.unit,
          market_price: item.market_price,
          availability_badge:
            item.quantity > 25 ? 'in_stock' : item.quantity > 0 ? 'limited' : 'out_of_stock',
        }))
        .filter((it) => (!category || it.category === category))
        .filter((it) => (!search || it.name.toLowerCase().includes(search.toLowerCase())));
    }

    const params = new URLSearchParams({
      select: 'item_id,sku,name,category,unit,market_price,thumbnail_url,availability_badge,updated_at',
      order: 'updated_at.desc',
      limit: String(limit),
      offset: String(offset),
    });
    if (category) params.set('category', `eq.${category}`);
    if (search) params.set('name', `ilike.*${search}*`);

    const url = `${APP_CONFIG.SUPABASE_URL}/rest/v1/v_market_listings?${params.toString()}`;
    const res = await fetch(url, { headers: this.getHeaders() });
    if (!res.ok) throw new Error('MARKET_SERVICE_UNAVAILABLE');
    return res.json();
  }

  async commitTallySession(payload) {
    if (!this.isLive) {
      const current = await this.fetchWarehouseStock(payload.p_warehouse_id);
      const countMap = new Map(payload.p_items.map((x) => [x.item_id, x.counted_qty]));
      let totalVariance = 0;

      const updated = current.map((item) => {
        if (!countMap.has(item.id)) return item;
        const counted = countMap.get(item.id);
        totalVariance += counted - item.quantity;
        return { ...item, quantity: counted };
      });

      localStorage.setItem(DEMO_STOCK_KEY, JSON.stringify(updated));
      return {
        status: 'committed',
        session_id: payload.p_session_id,
        items_counted: payload.p_items.length,
        total_variance: totalVariance,
      };
    }

    const url = `${APP_CONFIG.SUPABASE_URL}/rest/v1/rpc/rpc_commit_tally_session`;
    const res = await fetch(url, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(errText || 'TALLY_COMMIT_FAILED');
    }
    return res.json();
  }
}
