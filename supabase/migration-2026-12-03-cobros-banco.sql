-- Migración 2026-12-03: cobros con seña/resto, aviso de "no cierra", entregas con
-- destino y "Aceptar movimiento" en Banco Santander.
-- Schema public, sólo ALTER aditivos sobre tablas de Ruca por nombre. NO toca z_fp.
-- Se puede correr entera de una (idempotente).

-- Reservas: diferencia aceptada entre lo cobrado y el total (descuento acordado,
-- redondeo, etc.). Positivo = se cobró de menos a propósito. Con esto el aviso
-- "cobrado X de Y" deja de saltar.
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS discount_usd NUMERIC;
-- Seña con cuenta Santander que NO hay que aceptar en el banco (ya estaba cargada
-- a mano). Soft: NULL = pendiente de aceptar.
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS deposit_bank_ignored_at TIMESTAMPTZ;

-- Ingresos: qué parte del cobro es ('sena' | 'resto' | NULL = cobro único),
-- cuándo entró realmente la plata (la fecha del ingreso sigue siendo el checkin)
-- y si el banco lo ignoró ("ya estaba").
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS part TEXT;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS paid_on DATE;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS bank_ignored_at TIMESTAMPTZ;

-- Entregas: a quién se le dio la plata. NULL = Mica (todas las históricas).
ALTER TABLE entregas ADD COLUMN IF NOT EXISTS to_holder TEXT;

-- Movimientos del banco aceptados desde un cobro o una seña: de dónde vienen.
ALTER TABLE cuenta_movimientos ADD COLUMN IF NOT EXISTS transaction_id BIGINT REFERENCES transactions(id);
ALTER TABLE cuenta_movimientos ADD COLUMN IF NOT EXISTS reservation_id BIGINT REFERENCES reservations(id);
