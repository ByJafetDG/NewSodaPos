-- ============================================================================
-- Abonos parciales a cuentas de clientes
--
-- YA APLICADA el 24/08/2026 en el proyecto ckyivkxnnarxkcxzlukm, como la
-- migración `abonos_parciales_a_cuentas`. Este archivo queda como referencia.
-- Es idempotente (IF NOT EXISTS), así que volver a correrlo no hace nada.
--
-- Sólo agrega columnas nuevas con valor por defecto: no borra ni modifica datos
-- existentes. Verificado tras aplicarla: 10 673 ventas, 0 con paidAmount NULL,
-- 0 con un valor distinto de 0, deuda total intacta en ₡1 679 225.
-- ============================================================================

-- Cuánto lleva abonado cada cuenta a crédito. 0 = nada abonado (como hasta ahora).
-- double precision para calzar con "Sale".total y "Payment".amount, que ya son
-- double precision; meter numeric acá obligaría a casts implícitos al comparar.
ALTER TABLE "Sale"
    ADD COLUMN IF NOT EXISTS "paidAmount" double precision NOT NULL DEFAULT 0;

-- A qué cuenta se aplicó cada abono.
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "saleId" text;

-- Agrupa las filas de un mismo abono repartido entre varias cuentas,
-- para mostrarlo como un solo movimiento en el historial.
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "batchId" text;

-- Caja donde entró la plata; NULL si el cajero decidió no meterlo al arqueo.
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "cashRegisterId" text;

-- Índices parciales: un pago sin abono asociado lleva NULL en estas tres, y toda
-- consulta busca un valor concreto. Excluir los NULL deja el índice más chico
-- sin cambiar el plan.
CREATE INDEX IF NOT EXISTS "Payment_saleId_idx"
    ON "Payment" ("saleId") WHERE "saleId" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "Payment_batchId_idx"
    ON "Payment" ("batchId") WHERE "batchId" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "Payment_cashRegisterId_idx"
    ON "Payment" ("cashRegisterId") WHERE "cashRegisterId" IS NOT NULL;

-- El historial de abonos siempre arranca por cliente.
CREATE INDEX IF NOT EXISTS "Payment_clientId_date_idx"
    ON "Payment" ("clientId", "date" DESC);

-- Comprobación: las cuatro filas deben aparecer.
SELECT table_name, column_name, data_type
FROM information_schema.columns
WHERE table_schema = 'public'
  AND (
    (table_name = 'Sale'    AND column_name = 'paidAmount') OR
    (table_name = 'Payment' AND column_name IN ('saleId', 'batchId', 'cashRegisterId'))
  )
ORDER BY table_name, column_name;
