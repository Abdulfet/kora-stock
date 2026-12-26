-- =============================================================================
-- KORA STOCK v52 — PRODUCT MEDIA PIPELINE & AFFILIATE / BROKER ENGINE
-- Target: Supabase PostgreSQL (Harmonized with KoraStock v51 Zero-Trust Schema)
-- Safety: ZERO DROP TABLE, ZERO DROP COLUMN, 100% Idempotent, Transaction-Safe.
-- =============================================================================

BEGIN;

-- 1. SUPABASE STORAGE BUCKET (`product-media`) + STRICT RLS
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'product-media',
  'product-media',
  TRUE,
  2097152,
  ARRAY['image/webp', 'image/jpeg', 'image/png']
)
ON CONFLICT (id) DO UPDATE SET
  public             = EXCLUDED.public,
  file_size_limit    = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS product_media_select_public_policy ON storage.objects;
CREATE POLICY product_media_select_public_policy
  ON storage.objects FOR SELECT
  TO anon, authenticated, service_role
  USING (bucket_id = 'product-media');

DROP POLICY IF EXISTS product_media_insert_seller_policy ON storage.objects;
CREATE POLICY product_media_insert_seller_policy
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'product-media'
    AND array_length(storage.foldername(name), 1) >= 2
    AND EXISTS (
      SELECT 1
      FROM public.staff_users su
      JOIN public.mkt_listings ml ON ml.organization_id = su.organization_id
      WHERE su.id = auth.uid()
        AND su.is_active = TRUE
        AND (su.role_key = 'owner'
             OR COALESCE((su.perms ->> 'sellPrice')::BOOLEAN, FALSE)
             OR COALESCE((su.perms ->> 'banks')::BOOLEAN, FALSE))
        AND (storage.foldername(name))[1] = su.organization_id::TEXT
        AND (storage.foldername(name))[2] = ml.id::TEXT
    )
  );

DROP POLICY IF EXISTS product_media_update_seller_policy ON storage.objects;
CREATE POLICY product_media_update_seller_policy
  ON storage.objects FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'product-media'
    AND array_length(storage.foldername(name), 1) >= 2
    AND EXISTS (
      SELECT 1 FROM public.staff_users su
      WHERE su.id = auth.uid() AND su.is_active = TRUE
        AND (su.role_key = 'owner' OR COALESCE((su.perms ->> 'sellPrice')::BOOLEAN, FALSE) OR COALESCE((su.perms ->> 'banks')::BOOLEAN, FALSE))
        AND (storage.foldername(name))[1] = su.organization_id::TEXT
    )
  )
  WITH CHECK (bucket_id = 'product-media' AND (storage.foldername(name))[1] IS NOT NULL);

DROP POLICY IF EXISTS product_media_delete_seller_policy ON storage.objects;
CREATE POLICY product_media_delete_seller_policy
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'product-media'
    AND array_length(storage.foldername(name), 1) >= 2
    AND EXISTS (
      SELECT 1 FROM public.staff_users su
      WHERE su.id = auth.uid() AND su.is_active = TRUE
        AND (su.role_key = 'owner' OR COALESCE((su.perms ->> 'sellPrice')::BOOLEAN, FALSE) OR COALESCE((su.perms ->> 'banks')::BOOLEAN, FALSE))
        AND (storage.foldername(name))[1] = su.organization_id::TEXT
    )
  );

-- 2. SCHEMA EXTENSIONS (NON-DESTRUCTIVE)
ALTER TABLE public.mkt_listings
  ADD COLUMN IF NOT EXISTS images_json      JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS allow_brokers    BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS commission_type  TEXT NOT NULL DEFAULT 'PERCENT',
  ADD COLUMN IF NOT EXISTS commission_value NUMERIC(14, 4) NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_mkt_listings_commission_type') THEN
    ALTER TABLE public.mkt_listings ADD CONSTRAINT chk_mkt_listings_commission_type CHECK (commission_type IN ('PERCENT', 'FIXED_UNIT'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_mkt_listings_commission_value') THEN
    ALTER TABLE public.mkt_listings ADD CONSTRAINT chk_mkt_listings_commission_value CHECK (commission_value >= 0 AND (commission_type <> 'PERCENT' OR commission_value <= 50));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.mkt_listing_images (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  listing_id      UUID NOT NULL REFERENCES public.mkt_listings(id) ON DELETE CASCADE,
  storage_path    TEXT NOT NULL UNIQUE,
  public_url      TEXT NOT NULL,
  mime_type       TEXT NOT NULL CHECK (mime_type IN ('image/webp', 'image/jpeg', 'image/png')),
  size_bytes      INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 2097152),
  is_cover        BOOLEAN NOT NULL DEFAULT FALSE,
  sort_order      SMALLINT NOT NULL DEFAULT 0 CHECK (sort_order BETWEEN 0 AND 4),
  uploaded_by     UUID NULL REFERENCES public.staff_users(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_mkt_listing_images_cover ON public.mkt_listing_images (listing_id) WHERE is_cover = TRUE;
CREATE INDEX IF NOT EXISTS idx_mkt_listing_images_listing_sort ON public.mkt_listing_images (listing_id, is_cover DESC, sort_order ASC, created_at ASC);

CREATE TABLE IF NOT EXISTS public.mkt_broker_profiles (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                 UUID NOT NULL UNIQUE REFERENCES public.staff_users(id) ON DELETE CASCADE,
  organization_id         UUID NULL REFERENCES public.organizations(id) ON DELETE SET NULL,
  branch_id               UUID NULL REFERENCES public.branches(id) ON DELETE SET NULL,
  broker_code             TEXT NOT NULL UNIQUE,
  display_name            TEXT NOT NULL DEFAULT '',
  status                  TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SUSPENDED')),
  currency                TEXT NOT NULL REFERENCES public.currencies_fx_rates(currency_code) DEFAULT 'ETB',
  pending_balance_minor   BIGINT NOT NULL DEFAULT 0 CHECK (pending_balance_minor >= 0),
  available_balance_minor BIGINT NOT NULL DEFAULT 0 CHECK (available_balance_minor >= 0),
  lifetime_earned_minor   BIGINT NOT NULL DEFAULT 0 CHECK (lifetime_earned_minor >= 0),
  payout_method           TEXT NOT NULL DEFAULT 'TELEBIRR' CHECK (payout_method IN ('TELEBIRR', 'CBE_BANK', 'CHAPA_TRANSFER', 'MANUAL')),
  payout_account          TEXT NOT NULL DEFAULT '',
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.mkt_broker_links (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  broker_user_id     UUID NOT NULL REFERENCES public.staff_users(id) ON DELETE CASCADE,
  broker_profile_id  UUID NOT NULL REFERENCES public.mkt_broker_profiles(id) ON DELETE CASCADE,
  listing_id         UUID NOT NULL REFERENCES public.mkt_listings(id) ON DELETE CASCADE,
  ref_code           TEXT NOT NULL UNIQUE,
  clicks_count       INTEGER NOT NULL DEFAULT 0 CHECK (clicks_count >= 0),
  conversions_count  INTEGER NOT NULL DEFAULT 0 CHECK (conversions_count >= 0),
  total_earned_minor BIGINT NOT NULL DEFAULT 0 CHECK (total_earned_minor >= 0),
  is_active          BOOLEAN NOT NULL DEFAULT TRUE,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (broker_user_id, listing_id)
);

CREATE INDEX IF NOT EXISTS idx_mkt_broker_links_broker  ON public.mkt_broker_links (broker_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mkt_broker_links_listing ON public.mkt_broker_links (listing_id);

ALTER TABLE public.mkt_sub_orders
  ADD COLUMN IF NOT EXISTS broker_user_id          UUID NULL REFERENCES public.staff_users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS broker_ref_code         TEXT NULL,
  ADD COLUMN IF NOT EXISTS broker_commission_minor BIGINT NOT NULL DEFAULT 0 CHECK (broker_commission_minor >= 0);

CREATE TABLE IF NOT EXISTS public.mkt_commission_ledger (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sub_order_id           UUID NOT NULL UNIQUE REFERENCES public.mkt_sub_orders(id) ON DELETE RESTRICT,
  listing_id             UUID NULL REFERENCES public.mkt_listings(id) ON DELETE SET NULL,
  broker_profile_id      UUID NOT NULL REFERENCES public.mkt_broker_profiles(id) ON DELETE RESTRICT,
  broker_user_id         UUID NOT NULL REFERENCES public.staff_users(id) ON DELETE RESTRICT,
  buyer_user_id          UUID NOT NULL REFERENCES public.staff_users(id) ON DELETE RESTRICT,
  seller_organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  ref_code               TEXT NOT NULL,
  commission_type        TEXT NOT NULL CHECK (commission_type IN ('PERCENT', 'FIXED_UNIT')),
  commission_rate        NUMERIC(14, 4) NOT NULL CHECK (commission_rate >= 0),
  basis_qty              NUMERIC(14, 4) NOT NULL DEFAULT 1 CHECK (basis_qty > 0),
  basis_amount_minor     BIGINT NOT NULL CHECK (basis_amount_minor >= 0),
  commission_minor       BIGINT NOT NULL CHECK (commission_minor > 0),
  currency               TEXT NOT NULL REFERENCES public.currencies_fx_rates(currency_code) DEFAULT 'ETB',
  status                 TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'AVAILABLE', 'PAID', 'VOIDED')),
  escrow_entry_id        UUID NULL REFERENCES public.fin_ledger_entries(id) ON DELETE SET NULL,
  payout_entry_id        UUID NULL REFERENCES public.fin_ledger_entries(id) ON DELETE SET NULL,
  void_reason            TEXT NULL,
  settled_at             TIMESTAMPTZ NULL,
  paid_at                TIMESTAMPTZ NULL,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_commission_no_self_referral CHECK (broker_user_id <> buyer_user_id)
);

-- Extend fin_ledger_accounts & fin_payout_items for BROKER_PAYABLE
DO $$
DECLARE v_con RECORD;
BEGIN
  FOR v_con IN SELECT conname FROM pg_constraint WHERE conrelid = 'public.fin_ledger_accounts'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ILIKE '%owner_type%' LOOP
    EXECUTE format('ALTER TABLE public.fin_ledger_accounts DROP CONSTRAINT %I;', v_con.conname);
  END LOOP;
  ALTER TABLE public.fin_ledger_accounts ADD CONSTRAINT chk_fin_ledger_accounts_owner_type CHECK (owner_type IN ('BUYER_CLEARING', 'PLATFORM_ESCROW', 'PLATFORM_FEE', 'SELLER_PAYABLE', 'CARRIER_PAYABLE', 'BROKER_PAYABLE', 'TAX_HOLD', 'PAYOUT_CLEARING'));

  FOR v_con IN SELECT conname FROM pg_constraint WHERE conrelid = 'public.fin_payout_items'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ILIKE '%recipient_type%' LOOP
    EXECUTE format('ALTER TABLE public.fin_payout_items DROP CONSTRAINT %I;', v_con.conname);
  END LOOP;
  ALTER TABLE public.fin_payout_items ADD CONSTRAINT chk_fin_payout_items_recipient_type CHECK (recipient_type IN ('SELLER_PAYABLE', 'CARRIER_PAYABLE', 'BROKER_PAYABLE'));
END $$;

-- 3. TRIGGERS (MAX 5 IMAGES, GALLERY SYNC, ANTI-FRAUD, AUTO-VOID ON CANCEL)
CREATE OR REPLACE FUNCTION public.fn_guard_listing_max_images() RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public AS $$
DECLARE v_cnt INT;
BEGIN
  PERFORM 1 FROM public.mkt_listings WHERE id = NEW.listing_id FOR UPDATE;
  SELECT COUNT(*) INTO v_cnt FROM public.mkt_listing_images WHERE listing_id = NEW.listing_id;
  IF v_cnt >= 5 THEN RAISE EXCEPTION 'MAX_LISTING_IMAGES_EXCEEDED'; END IF;
  IF v_cnt = 0 THEN NEW.is_cover := TRUE; NEW.sort_order := 0; END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_guard_listing_max_images ON public.mkt_listing_images;
CREATE TRIGGER trg_guard_listing_max_images BEFORE INSERT ON public.mkt_listing_images FOR EACH ROW EXECUTE FUNCTION public.fn_guard_listing_max_images();

CREATE OR REPLACE FUNCTION public.fn_sync_listing_images_cache() RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_listing_id UUID := COALESCE(NEW.listing_id, OLD.listing_id); v_cover_url TEXT; v_gallery JSONB;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.mkt_listing_images WHERE listing_id = v_listing_id AND is_cover = TRUE) THEN
    UPDATE public.mkt_listing_images SET is_cover = TRUE, updated_at = now()
    WHERE id = (SELECT id FROM public.mkt_listing_images WHERE listing_id = v_listing_id ORDER BY sort_order ASC, created_at ASC LIMIT 1);
  END IF;
  SELECT
    (SELECT public_url FROM public.mkt_listing_images WHERE listing_id = v_listing_id ORDER BY is_cover DESC, sort_order ASC, created_at ASC LIMIT 1),
    COALESCE((SELECT jsonb_agg(jsonb_build_object('id', id, 'storage_path', storage_path, 'public_url', public_url, 'mime_type', mime_type, 'size_bytes', size_bytes, 'is_cover', is_cover, 'sort_order', sort_order) ORDER BY is_cover DESC, sort_order ASC, created_at ASC) FROM public.mkt_listing_images WHERE listing_id = v_listing_id), '[]'::jsonb)
  INTO v_cover_url, v_gallery;
  UPDATE public.mkt_listings SET photo_path = v_cover_url, images_json = v_gallery, updated_at = now() WHERE id = v_listing_id;
  RETURN COALESCE(NEW, OLD);
END;
$$;
DROP TRIGGER IF EXISTS trg_sync_listing_images_cache ON public.mkt_listing_images;
CREATE TRIGGER trg_sync_listing_images_cache AFTER INSERT OR UPDATE OR DELETE ON public.mkt_listing_images FOR EACH ROW EXECUTE FUNCTION public.fn_sync_listing_images_cache();

CREATE OR REPLACE FUNCTION public.fn_guard_commission_antifraud() RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public AS $$
DECLARE v_broker public.staff_users; v_buyer public.staff_users;
BEGIN
  IF NEW.broker_user_id = NEW.buyer_user_id THEN RAISE EXCEPTION 'ANTI_FRAUD_SELF_REFERRAL'; END IF;
  SELECT * INTO v_broker FROM public.staff_users WHERE id = NEW.broker_user_id;
  SELECT * INTO v_buyer  FROM public.staff_users WHERE id = NEW.buyer_user_id;
  IF v_broker.organization_id IS NOT NULL AND v_buyer.organization_id IS NOT NULL AND v_broker.organization_id = v_buyer.organization_id AND (v_broker.branch_id IS NULL OR v_buyer.branch_id IS NULL OR v_broker.branch_id = v_buyer.branch_id) THEN
    RAISE EXCEPTION 'ANTI_FRAUD_SAME_BRANCH_COLLUSION';
  END IF;
  IF v_broker.organization_id IS NOT NULL AND v_broker.organization_id = NEW.seller_organization_id THEN
    RAISE EXCEPTION 'ANTI_FRAUD_SELLER_SELF_COMMISSION';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_guard_commission_antifraud ON public.mkt_commission_ledger;
CREATE TRIGGER trg_guard_commission_antifraud BEFORE INSERT ON public.mkt_commission_ledger FOR EACH ROW EXECUTE FUNCTION public.fn_guard_commission_antifraud();

CREATE OR REPLACE FUNCTION public.fn_auto_void_commission_on_cancel() RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_comm public.mkt_commission_ledger;
BEGIN
  IF NEW.state = 'CANCELLED' AND OLD.state <> 'CANCELLED' THEN
    SELECT * INTO v_comm FROM public.mkt_commission_ledger WHERE sub_order_id = NEW.id AND status = 'PENDING' FOR UPDATE;
    IF FOUND THEN
      UPDATE public.mkt_commission_ledger SET status = 'VOIDED', void_reason = 'ORDER_CANCELLED', updated_at = now() WHERE id = v_comm.id;
      UPDATE public.mkt_broker_profiles SET pending_balance_minor = GREATEST(0, pending_balance_minor - v_comm.commission_minor), updated_at = now() WHERE id = v_comm.broker_profile_id;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_auto_void_commission_on_cancel ON public.mkt_sub_orders;
CREATE TRIGGER trg_auto_void_commission_on_cancel AFTER UPDATE OF state ON public.mkt_sub_orders FOR EACH ROW EXECUTE FUNCTION public.fn_auto_void_commission_on_cancel();

-- 4. ATOMIC RPCs
CREATE OR REPLACE FUNCTION public.rpc_add_listing_image(p_token TEXT, p_listing_id UUID, p_storage_path TEXT, p_public_url TEXT, p_mime_type TEXT, p_size_bytes INTEGER, p_is_cover BOOLEAN DEFAULT FALSE)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_user public.staff_users; v_listing public.mkt_listings; v_cnt INT; v_img_id UUID;
BEGIN
  v_user := public.fn_resolve_actor(p_token);
  IF NOT public.fn_has_perm(v_user, 'sellPrice') AND NOT public.fn_has_perm(v_user, 'banks') THEN RETURN jsonb_build_object('success', FALSE, 'error', 'FORBIDDEN'); END IF;
  SELECT * INTO v_listing FROM public.mkt_listings WHERE id = p_listing_id FOR UPDATE;
  IF NOT FOUND OR v_listing.organization_id <> v_user.organization_id THEN RETURN jsonb_build_object('success', FALSE, 'error', 'LISTING_NOT_FOUND'); END IF;
  IF p_mime_type NOT IN ('image/webp', 'image/jpeg', 'image/png') THEN RETURN jsonb_build_object('success', FALSE, 'error', 'INVALID_MIME_TYPE'); END IF;
  IF p_size_bytes IS NULL OR p_size_bytes <= 0 OR p_size_bytes > 2097152 THEN RETURN jsonb_build_object('success', FALSE, 'error', 'FILE_TOO_LARGE'); END IF;
  SELECT COUNT(*) INTO v_cnt FROM public.mkt_listing_images WHERE listing_id = p_listing_id;
  IF v_cnt >= 5 THEN RETURN jsonb_build_object('success', FALSE, 'error', 'MAX_5_IMAGES_REACHED'); END IF;
  IF COALESCE(p_is_cover, FALSE) THEN UPDATE public.mkt_listing_images SET is_cover = FALSE WHERE listing_id = p_listing_id AND is_cover = TRUE; END IF;
  INSERT INTO public.mkt_listing_images (organization_id, listing_id, storage_path, public_url, mime_type, size_bytes, is_cover, sort_order, uploaded_by)
  VALUES (v_user.organization_id, p_listing_id, trim(p_storage_path), trim(p_public_url), p_mime_type, p_size_bytes, (COALESCE(p_is_cover, FALSE) OR v_cnt = 0), v_cnt, v_user.id)
  RETURNING id INTO v_img_id;
  RETURN jsonb_build_object('success', TRUE, 'image_id', v_img_id, 'sort_order', v_cnt);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_delete_listing_image(p_token TEXT, p_image_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_user public.staff_users; v_img public.mkt_listing_images;
BEGIN
  v_user := public.fn_resolve_actor(p_token);
  IF NOT public.fn_has_perm(v_user, 'sellPrice') AND NOT public.fn_has_perm(v_user, 'banks') THEN RETURN jsonb_build_object('success', FALSE, 'error', 'FORBIDDEN'); END IF;
  SELECT * INTO v_img FROM public.mkt_listing_images WHERE id = p_image_id FOR UPDATE;
  IF NOT FOUND OR v_img.organization_id <> v_user.organization_id THEN RETURN jsonb_build_object('success', FALSE, 'error', 'IMAGE_NOT_FOUND'); END IF;
  DELETE FROM public.mkt_listing_images WHERE id = p_image_id;
  RETURN jsonb_build_object('success', TRUE, 'deleted_storage_path', v_img.storage_path, 'listing_id', v_img.listing_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_reorder_listing_images(p_token TEXT, p_listing_id UUID, p_ordered_ids UUID[], p_cover_image_id UUID DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_user public.staff_users; v_idx INT := 0; v_id UUID;
BEGIN
  v_user := public.fn_resolve_actor(p_token);
  IF NOT public.fn_has_perm(v_user, 'sellPrice') AND NOT public.fn_has_perm(v_user, 'banks') THEN RETURN jsonb_build_object('success', FALSE, 'error', 'FORBIDDEN'); END IF;
  PERFORM 1 FROM public.mkt_listings WHERE id = p_listing_id AND organization_id = v_user.organization_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', FALSE, 'error', 'LISTING_NOT_FOUND'); END IF;
  IF p_cover_image_id IS NOT NULL THEN
    UPDATE public.mkt_listing_images SET is_cover = FALSE WHERE listing_id = p_listing_id AND is_cover = TRUE;
    UPDATE public.mkt_listing_images SET is_cover = TRUE WHERE id = p_cover_image_id AND listing_id = p_listing_id;
  END IF;
  IF p_ordered_ids IS NOT NULL THEN
    FOREACH v_id IN ARRAY p_ordered_ids LOOP
      UPDATE public.mkt_listing_images SET sort_order = LEAST(4, v_idx) WHERE id = v_id AND listing_id = p_listing_id;
      v_idx := v_idx + 1;
    END LOOP;
  END IF;
  RETURN jsonb_build_object('success', TRUE);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_get_or_create_broker_link(p_token TEXT, p_listing_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_user public.staff_users; v_listing public.mkt_listings; v_prof public.mkt_broker_profiles; v_link public.mkt_broker_links; v_bcode TEXT; v_rcode TEXT;
BEGIN
  v_user := public.fn_resolve_actor(p_token);
  SELECT * INTO v_listing FROM public.mkt_listings WHERE id = p_listing_id AND is_active = TRUE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', FALSE, 'error', 'LISTING_NOT_FOUND'); END IF;
  IF NOT v_listing.allow_brokers OR v_listing.commission_value <= 0 THEN RETURN jsonb_build_object('success', FALSE, 'error', 'BROKERS_NOT_ENABLED'); END IF;
  IF v_user.organization_id = v_listing.organization_id THEN RETURN jsonb_build_object('success', FALSE, 'error', 'ANTI_FRAUD_OWN_LISTING'); END IF;
  SELECT * INTO v_prof FROM public.mkt_broker_profiles WHERE user_id = v_user.id;
  IF NOT FOUND THEN
    v_bcode := 'BRK-' || upper(substr(replace(gen_random_uuid()::TEXT, '-', ''), 1, 6));
    INSERT INTO public.mkt_broker_profiles (user_id, organization_id, branch_id, broker_code, display_name)
    VALUES (v_user.id, v_user.organization_id, v_user.branch_id, v_bcode, v_user.full_name) RETURNING * INTO v_prof;
  END IF;
  SELECT * INTO v_link FROM public.mkt_broker_links WHERE broker_user_id = v_user.id AND listing_id = p_listing_id;
  IF NOT FOUND THEN
    v_rcode := v_prof.broker_code || '-' || upper(substr(replace(p_listing_id::TEXT, '-', ''), 1, 4));
    INSERT INTO public.mkt_broker_links (broker_user_id, broker_profile_id, listing_id, ref_code)
    VALUES (v_user.id, v_prof.id, p_listing_id, v_rcode) RETURNING * INTO v_link;
  END IF;
  RETURN jsonb_build_object('success', TRUE, 'broker_code', v_prof.broker_code, 'ref_code', v_link.ref_code, 'query_param', '?ref=' || v_link.ref_code || '&item=' || p_listing_id::TEXT, 'commission_type', v_listing.commission_type, 'commission_value', v_listing.commission_value, 'clicks', v_link.clicks_count, 'conversions', v_link.conversions_count);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_track_broker_click(p_ref_code TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.mkt_broker_links SET clicks_count = clicks_count + 1, updated_at = now()
  WHERE upper(ref_code) = upper(trim(COALESCE(p_ref_code, ''))) AND is_active = TRUE;
  RETURN jsonb_build_object('success', TRUE);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_get_broker_wallet(p_token TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_user public.staff_users; v_prof public.mkt_broker_profiles; v_links JSONB; v_rows JSONB; v_code TEXT;
BEGIN
  v_user := public.fn_resolve_actor(p_token);
  SELECT * INTO v_prof FROM public.mkt_broker_profiles WHERE user_id = v_user.id;
  IF NOT FOUND THEN
    v_code := 'BRK-' || upper(substr(replace(gen_random_uuid()::TEXT, '-', ''), 1, 6));
    INSERT INTO public.mkt_broker_profiles (user_id, organization_id, branch_id, broker_code, display_name)
    VALUES (v_user.id, v_user.organization_id, v_user.branch_id, v_code, v_user.full_name) RETURNING * INTO v_prof;
  END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', bl.id, 'listing_id', bl.listing_id, 'title_am', ml.title_am, 'title_en', ml.title_en, 'ref_code', bl.ref_code, 'clicks', bl.clicks_count, 'conversions', bl.conversions_count, 'total_earned_minor', bl.total_earned_minor, 'commission_type', ml.commission_type, 'commission_value', ml.commission_value) ORDER BY bl.created_at DESC), '[]'::jsonb)
  INTO v_links FROM public.mkt_broker_links bl JOIN public.mkt_listings ml ON ml.id = bl.listing_id WHERE bl.broker_user_id = v_user.id;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', cl.id, 'sub_order_id', cl.sub_order_id, 'ref_code', cl.ref_code, 'commission_minor', cl.commission_minor, 'currency', cl.currency, 'status', cl.status, 'void_reason', cl.void_reason, 'settled_at', cl.settled_at, 'created_at', cl.created_at) ORDER BY cl.created_at DESC), '[]'::jsonb)
  INTO v_rows FROM public.mkt_commission_ledger cl WHERE cl.broker_user_id = v_user.id LIMIT 50;
  RETURN jsonb_build_object('success', TRUE, 'profile', jsonb_build_object('broker_code', v_prof.broker_code, 'status', v_prof.status, 'currency', v_prof.currency, 'pending_balance_minor', v_prof.pending_balance_minor, 'available_balance_minor', v_prof.available_balance_minor, 'lifetime_earned_minor', v_prof.lifetime_earned_minor, 'payout_method', v_prof.payout_method, 'payout_account', v_prof.payout_account), 'links', v_links, 'commissions', v_rows);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_request_broker_payout(p_token TEXT, p_amount_minor BIGINT, p_gateway TEXT DEFAULT 'TELEBIRR', p_payout_account TEXT DEFAULT '', p_idempotency_key TEXT DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_user public.staff_users; v_prof public.mkt_broker_profiles; v_idem TEXT := COALESCE(NULLIF(trim(p_idempotency_key), ''), 'brk_pay:' || gen_random_uuid()::TEXT); v_tx UUID := gen_random_uuid(); v_entry_id UUID;
BEGIN
  v_user := public.fn_resolve_actor(p_token);
  IF p_amount_minor IS NULL OR p_amount_minor <= 0 THEN RETURN jsonb_build_object('success', FALSE, 'error', 'INVALID_AMOUNT'); END IF;
  SELECT * INTO v_prof FROM public.mkt_broker_profiles WHERE user_id = v_user.id FOR UPDATE;
  IF NOT FOUND OR v_prof.status <> 'ACTIVE' THEN RETURN jsonb_build_object('success', FALSE, 'error', 'BROKER_NOT_ACTIVE'); END IF;
  IF v_prof.available_balance_minor < p_amount_minor THEN RETURN jsonb_build_object('success', FALSE, 'error', 'INSUFFICIENT_WALLET_BALANCE', 'available_minor', v_prof.available_balance_minor); END IF;
  v_entry_id := public.fn_post_double_entry(v_tx, 'BROKER_PAYABLE', v_user.id::TEXT, 'PAYOUT_CLEARING', COALESCE(NULLIF(p_gateway, ''), 'TELEBIRR'), p_amount_minor, v_prof.currency, 'BROKER_PAYOUT', v_prof.id::TEXT, v_idem, 'Broker payout');
  UPDATE public.mkt_broker_profiles SET available_balance_minor = available_balance_minor - p_amount_minor, payout_method = COALESCE(NULLIF(p_gateway, ''), payout_method), payout_account = COALESCE(NULLIF(trim(p_payout_account), ''), payout_account), updated_at = now() WHERE id = v_prof.id;
  RETURN jsonb_build_object('success', TRUE, 'ledger_entry_id', v_entry_id, 'remaining_available_minor', v_prof.available_balance_minor - p_amount_minor);
END;
$$;

-- 5. ZERO-TRUST RLS & GRANTS
REVOKE ALL ON TABLE public.mkt_listing_images, public.mkt_broker_profiles, public.mkt_broker_links, public.mkt_commission_ledger FROM anon, authenticated;
ALTER TABLE public.mkt_listing_images    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mkt_broker_profiles   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mkt_broker_links      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mkt_commission_ledger ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS mkt_listing_images_all_service_role_policy    ON public.mkt_listing_images;
CREATE POLICY mkt_listing_images_all_service_role_policy    ON public.mkt_listing_images    FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS mkt_broker_profiles_all_service_role_policy   ON public.mkt_broker_profiles;
CREATE POLICY mkt_broker_profiles_all_service_role_policy   ON public.mkt_broker_profiles   FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS mkt_broker_links_all_service_role_policy      ON public.mkt_broker_links;
CREATE POLICY mkt_broker_links_all_service_role_policy      ON public.mkt_broker_links      FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS mkt_commission_ledger_all_service_role_policy ON public.mkt_commission_ledger;
CREATE POLICY mkt_commission_ledger_all_service_role_policy ON public.mkt_commission_ledger FOR ALL TO service_role USING (true) WITH CHECK (true);

GRANT EXECUTE ON FUNCTION public.rpc_add_listing_image(text, uuid, text, text, text, integer, boolean) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_delete_listing_image(text, uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_reorder_listing_images(text, uuid, uuid[], uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_get_or_create_broker_link(text, uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_track_broker_click(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_get_broker_wallet(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_request_broker_payout(text, bigint, text, text, text) TO anon, authenticated;

COMMIT;
