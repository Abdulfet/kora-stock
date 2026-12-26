-- =============================================================================
-- KORA STOCK v53 — UNIFIED COMMUNICATION AUDIT LOGS (Credit & Dispute Evidence)
-- Target: Supabase PostgreSQL (Harmonized with KoraStock Zero-Trust Schema)
-- Safety: ZERO DROP TABLE, ZERO DROP COLUMN, 100% Idempotent, Transaction-Safe.
-- =============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.comm_audit_logs (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  branch_id         UUID NULL REFERENCES public.branches(id) ON DELETE SET NULL,
  actor_id          UUID NULL REFERENCES public.staff_users(id) ON DELETE SET NULL,
  actor_name        TEXT NOT NULL DEFAULT '',
  doc_id            UUID NULL,
  doc_type          TEXT NOT NULL DEFAULT 'SALE',
  doc_no            TEXT NOT NULL DEFAULT '-',
  recipient_name    TEXT NOT NULL DEFAULT '',
  recipient_phone   TEXT NOT NULL DEFAULT '',
  recipient_email   TEXT NOT NULL DEFAULT '',
  channel           TEXT NOT NULL CHECK (channel IN ('SMS', 'TELEGRAM', 'WHATSAPP', 'EMAIL', 'DEVICE_SHARE', 'DOWNLOAD', 'COPY', 'PRINT')),
  format            TEXT NOT NULL DEFAULT 'TEXT',
  lang              TEXT NOT NULL DEFAULT 'am' CHECK (lang IN ('am', 'en', 'bi')),
  template_id       TEXT NOT NULL DEFAULT '',
  prices_hidden     BOOLEAN NOT NULL DEFAULT FALSE,
  message_preview   TEXT NOT NULL DEFAULT '',
  delivery_status   TEXT NOT NULL DEFAULT 'DISPATCHED' CHECK (delivery_status IN ('DISPATCHED', 'SENT_CLOUD', 'DELIVERED', 'FAILED')),
  metadata_json     JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_comm_audit_org_doc
  ON public.comm_audit_logs (organization_id, doc_no, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_comm_audit_org_phone
  ON public.comm_audit_logs (organization_id, recipient_phone, created_at DESC)
  WHERE recipient_phone <> '';

CREATE INDEX IF NOT EXISTS idx_comm_audit_org_type_date
  ON public.comm_audit_logs (organization_id, doc_type, created_at DESC);

-- Atomic RPC: Log Outbound Communication
CREATE OR REPLACE FUNCTION public.rpc_log_communication(
  p_token           TEXT,
  p_doc_id          UUID DEFAULT NULL,
  p_doc_type        TEXT DEFAULT 'SALE',
  p_doc_no          TEXT DEFAULT '-',
  p_recipient_name  TEXT DEFAULT '',
  p_recipient_phone TEXT DEFAULT '',
  p_recipient_email TEXT DEFAULT '',
  p_channel         TEXT DEFAULT 'WHATSAPP',
  p_format          TEXT DEFAULT 'TEXT',
  p_lang            TEXT DEFAULT 'am',
  p_template_id     TEXT DEFAULT '',
  p_prices_hidden   BOOLEAN DEFAULT FALSE,
  p_message_preview TEXT DEFAULT '',
  p_delivery_status TEXT DEFAULT 'DISPATCHED',
  p_metadata_json   JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user    public.staff_users;
  v_log_id  UUID;
  v_ch      TEXT := UPPER(COALESCE(NULLIF(trim(p_channel), ''), 'WHATSAPP'));
  v_lang    TEXT := CASE WHEN LOWER(COALESCE(p_lang, 'am')) IN ('am', 'en', 'bi') THEN LOWER(p_lang) ELSE 'am' END;
  v_stat    TEXT := CASE WHEN UPPER(COALESCE(p_delivery_status, 'DISPATCHED')) IN ('DISPATCHED', 'SENT_CLOUD', 'DELIVERED', 'FAILED') THEN UPPER(p_delivery_status) ELSE 'DISPATCHED' END;
BEGIN
  v_user := public.fn_resolve_actor(p_token);

  IF v_ch NOT IN ('SMS', 'TELEGRAM', 'WHATSAPP', 'EMAIL', 'DEVICE_SHARE', 'DOWNLOAD', 'COPY', 'PRINT') THEN
    v_ch := 'DEVICE_SHARE';
  END IF;

  INSERT INTO public.comm_audit_logs (
    organization_id, branch_id, actor_id, actor_name,
    doc_id, doc_type, doc_no,
    recipient_name, recipient_phone, recipient_email,
    channel, format, lang, template_id, prices_hidden,
    message_preview, delivery_status, metadata_json
  ) VALUES (
    v_user.organization_id, v_user.branch_id, v_user.id, COALESCE(v_user.full_name, ''),
    p_doc_id, UPPER(COALESCE(NULLIF(trim(p_doc_type), ''), 'SALE')), COALESCE(NULLIF(trim(p_doc_no), ''), '-'),
    COALESCE(trim(p_recipient_name), ''), COALESCE(trim(p_recipient_phone), ''), COALESCE(trim(p_recipient_email), ''),
    v_ch, UPPER(COALESCE(NULLIF(trim(p_format), ''), 'TEXT')), v_lang, COALESCE(trim(p_template_id), ''),
    COALESCE(p_prices_hidden, FALSE), left(COALESCE(p_message_preview, ''), 400), v_stat, COALESCE(p_metadata_json, '{}'::jsonb)
  )
  RETURNING id INTO v_log_id;

  RETURN jsonb_build_object('success', TRUE, 'log_id', v_log_id);
END;
$$;

-- Atomic RPC: Query Communication Audit History (Credit Collection & Dispute Proof)
CREATE OR REPLACE FUNCTION public.rpc_get_comm_history(
  p_token           TEXT,
  p_doc_no          TEXT DEFAULT NULL,
  p_recipient_phone TEXT DEFAULT NULL,
  p_limit           INTEGER DEFAULT 50
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user public.staff_users;
  v_rows JSONB;
  v_lim  INTEGER := GREATEST(1, LEAST(200, COALESCE(p_limit, 50)));
BEGIN
  v_user := public.fn_resolve_actor(p_token);

  SELECT COALESCE(jsonb_agg(row_to_json(t)), '[]'::jsonb)
  INTO v_rows
  FROM (
    SELECT id, doc_type, doc_no, recipient_name, recipient_phone, recipient_email,
           channel, format, lang, template_id, prices_hidden, delivery_status,
           actor_name, message_preview, created_at
    FROM public.comm_audit_logs
    WHERE organization_id = v_user.organization_id
      AND (NULLIF(trim(COALESCE(p_doc_no, '')), '') IS NULL OR doc_no = trim(p_doc_no))
      AND (NULLIF(trim(COALESCE(p_recipient_phone, '')), '') IS NULL OR recipient_phone = trim(p_recipient_phone))
    ORDER BY created_at DESC
    LIMIT v_lim
  ) t;

  RETURN jsonb_build_object('success', TRUE, 'logs', v_rows);
END;
$$;

-- Zero-Trust RLS & Grants
REVOKE ALL ON TABLE public.comm_audit_logs FROM anon, authenticated;
ALTER TABLE public.comm_audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS comm_audit_logs_all_service_role_policy ON public.comm_audit_logs;
CREATE POLICY comm_audit_logs_all_service_role_policy
  ON public.comm_audit_logs FOR ALL TO service_role
  USING (true) WITH CHECK (true);

GRANT EXECUTE ON FUNCTION public.rpc_log_communication(text, uuid, text, text, text, text, text, text, text, text, text, boolean, text, text, jsonb) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_get_comm_history(text, text, text, integer) TO anon, authenticated;

COMMIT;
