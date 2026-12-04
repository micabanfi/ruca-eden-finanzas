-- Migración 2026-12-03: cancelar egresos (soft-delete, regla de Mimi: nunca borrar).
-- Schema public, sólo objetos de Ruca por nombre. NO toca z_fp. Idempotente.

-- 1) Egresos cancelados: NULL = activo. Se ocultan de todo cálculo y se ven en
--    "Egresos cancelados" (Ingresos/Egresos), con Restaurar.
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ;

-- 2) Las vistas que suman transactions ignoran los cancelados.
--    Mismas columnas que antes (CREATE OR REPLACE lo exige) + security_invoker.
CREATE OR REPLACE VIEW public.v_monthly_summary WITH (security_invoker = on) AS
WITH tx AS (
  SELECT CASE WHEN t.kind = 'ingreso' AND r.checkin IS NOT NULL
              THEN to_char(r.checkin::timestamptz, 'YYYY-MM')
              ELSE to_char(t.date::timestamptz, 'YYYY-MM') END AS mes,
         t.kind, t.amount_usd
  FROM public.transactions t
  LEFT JOIN public.reservations r ON r.id = t.reservation_id
  WHERE t.cancelled_at IS NULL
)
SELECT mes,
       round(sum(CASE WHEN kind = 'ingreso' THEN amount_usd END), 2) AS ingresos_usd,
       round(sum(CASE WHEN kind = 'egreso' THEN amount_usd END), 2) AS egresos_usd,
       round(COALESCE(sum(CASE WHEN kind = 'ingreso' THEN amount_usd END), 0)
           - COALESCE(sum(CASE WHEN kind = 'egreso' THEN amount_usd END), 0), 2) AS balance_usd
FROM tx
GROUP BY mes
ORDER BY mes;

CREATE OR REPLACE VIEW public.v_pagos_fijos WITH (security_invoker = on) AS
SELECT to_char(date::timestamptz, 'YYYY-MM') AS mes,
       category,
       round(sum(amount_ars), 2) AS ars,
       round(sum(amount_usd), 2) AS usd,
       count(*) AS n_tx
FROM public.transactions
WHERE kind = 'egreso' AND cancelled_at IS NULL
GROUP BY 1, category
ORDER BY 1, category;

CREATE OR REPLACE VIEW public.v_pagos_fijos_sheet WITH (security_invoker = on) AS
SELECT COALESCE(ao.mes, to_char(GREATEST(
         (t.date - ((CASE WHEN t.description ~* 'anual' THEN 0
                          ELSE COALESCE(cm.month_shift, 0) END || ' months')::interval))::date,
         CASE WHEN t.source_sheet = '2022 Gastos totales' THEN DATE '0001-01-01'
              ELSE DATE '2023-01-01' END)::timestamptz, 'YYYY-MM')) AS mes,
       t.category,
       round(sum(t.amount_ars), 2) AS ars,
       round(sum(t.amount_usd), 2) AS usd,
       count(*) AS n_tx
FROM public.transactions t
LEFT JOIN public.category_map cm ON cm.canonical = t.category
LEFT JOIN public.attribution_overrides ao
       ON ao.source_sheet = t.source_sheet AND ao.source_row = t.source_row
WHERE t.kind = 'egreso' AND t.cancelled_at IS NULL
GROUP BY 1, t.category
ORDER BY 1, t.category;

-- 3) Dato puntual (Mimi 2026-12-03): "pizzuti exterior" 03/11 $34.891,35 era un
--    duplicado de "luz abajo materiales" (el banco tiene un solo débito ese día).
UPDATE public.transactions
SET cancelled_at = now(),
    notes = COALESCE(notes || ' · ', '') || 'cancelado: duplicado de luz abajo materiales (banco 03/11 tiene uno solo)'
WHERE id = 1644 AND description = 'pizzuti exterior' AND cancelled_at IS NULL;
