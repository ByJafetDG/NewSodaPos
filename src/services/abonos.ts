import { supabase } from '@/lib/supabase'
import type { SqlParam } from '@/types/db'

/**
 * Abonos parciales a la cuenta de un cliente.
 *
 * Hasta ahora una cuenta a crédito era todo-o-nada: `isCredit` pasaba de 1 a 0 y
 * no había forma de registrar que alguien pagó una parte. Acá cada cuenta lleva
 * `paidAmount` (cuánto abonó) y cada abono queda como fila(s) en `Payment`:
 * una por cuenta afectada, todas con el mismo `batchId` para poder mostrar
 * "abonó ₡2.500" como un solo movimiento en el historial.
 */

export type AbonoMethod = 'EFECTIVO' | 'SINPE' | 'TRANSFERENCIA' | 'ASOCIACION'

/** Cómo se reparte un abono entre varias cuentas. */
export type AbonoAllocation =
    | 'OLDEST_FIRST'   // salda cuentas completas, de la más vieja a la más nueva
    | 'PROPORTIONAL'   // baja el mismo porcentaje en todas

export interface AbonoAccount {
    id: string
    saleNumber: number
    date: Date | string
    total: number
    paidAmount?: number | null
}

export interface AbonoPlanRow {
    saleId: string
    saleNumber: number
    date: Date
    total: number
    /** Lo que ya llevaba abonado esta cuenta. */
    paidBefore: number
    /** Lo que se debía de esta cuenta antes del abono. */
    pendingBefore: number
    applied: number
    pendingAfter: number
    /** true si el abono deja la cuenta en cero y hay que cerrarla. */
    settles: boolean
}

export interface AbonoPlan {
    rows: AbonoPlanRow[]
    /** Suma efectivamente repartida (== amount salvo que sobre plata). */
    applied: number
    /** Plata que sobra porque el abono supera lo que se debe. */
    leftover: number
    totalPendingBefore: number
    totalPendingAfter: number
    settledCount: number
}

/** Redondeo a céntimos; evita que la resta de floats deje ₡0,0000001 colgando. */
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

export const pendingOf = (a: AbonoAccount) => round2(Math.max(0, a.total - (a.paidAmount ?? 0)))

/**
 * Calcula el reparto sin tocar la base. La UI lo usa para mostrar el "antes y
 * después" antes de confirmar, y `createAbono` recibe el mismo plan ya armado
 * para que lo que se guarda sea exactamente lo que el cajero vio.
 */
export function planAbono(
    accounts: AbonoAccount[],
    amount: number,
    mode: AbonoAllocation
): AbonoPlan {
    const rows: AbonoPlanRow[] = accounts
        .map(a => ({
            saleId: a.id,
            saleNumber: a.saleNumber,
            date: a.date instanceof Date ? a.date : new Date(a.date),
            total: a.total,
            paidBefore: round2(a.paidAmount ?? 0),
            pendingBefore: pendingOf(a),
            applied: 0,
            pendingAfter: pendingOf(a),
            settles: false,
        }))
        .filter(r => r.pendingBefore > 0)
        // más viejas primero; a igual fecha, por número de cuenta
        .sort((x, y) => (x.date.getTime() - y.date.getTime()) || (x.saleNumber - y.saleNumber))

    const totalPendingBefore = round2(rows.reduce((s, r) => s + r.pendingBefore, 0))
    const target = round2(Math.max(0, Math.min(amount, totalPendingBefore)))
    const leftover = round2(Math.max(0, amount - totalPendingBefore))

    if (target > 0 && rows.length > 0) {
        if (mode === 'OLDEST_FIRST' || target === totalPendingBefore) {
            let left = target
            for (const r of rows) {
                if (left <= 0) break
                r.applied = round2(Math.min(r.pendingBefore, left))
                left = round2(left - r.applied)
            }
        } else {
            const ratio = target / totalPendingBefore
            // A colones enteros: acá nadie cobra céntimos, y un saldo de ₡753,20
            // en la pantalla del cliente no se entiende.
            for (const r of rows) r.applied = Math.min(r.pendingBefore, Math.round(r.pendingBefore * ratio))
            // Redondear cada parte casi nunca suma exacto: la diferencia se carga
            // a la cuenta más grande, que es la que menos se distorsiona.
            let drift = round2(target - rows.reduce((s, r) => s + r.applied, 0))
            if (drift !== 0) {
                const order = [...rows].sort((x, y) => y.pendingBefore - x.pendingBefore)
                for (const r of order) {
                    if (drift === 0) break
                    const next = round2(Math.min(r.pendingBefore, Math.max(0, r.applied + drift)))
                    drift = round2(drift - (next - r.applied))
                    r.applied = next
                }
            }
        }
    }

    for (const r of rows) {
        r.pendingAfter = round2(r.pendingBefore - r.applied)
        r.settles = r.pendingAfter <= 0
    }

    const applied = round2(rows.reduce((s, r) => s + r.applied, 0))
    return {
        rows,
        applied,
        leftover,
        totalPendingBefore,
        totalPendingAfter: round2(totalPendingBefore - applied),
        settledCount: rows.filter(r => r.settles).length,
    }
}

export interface CreateAbonoInput {
    clientId: string
    method: AbonoMethod
    plan: AbonoPlan
    /** Caja donde entra la plata, o null si el cajero decide no meterlo al arqueo. */
    cashRegisterId: string | null
    reference?: string | null
    notes?: string | null
}

export async function createAbono(input: CreateAbonoInput): Promise<{ batchId: string; applied: number }> {
    const rows = input.plan.rows.filter(r => r.applied > 0)
    if (rows.length === 0) throw new Error('El abono no aplica a ninguna cuenta')

    const batchId = crypto.randomUUID()
    const now = new Date().toISOString()

    if (window.electronAPI) {
        const ops: { sql: string; params: SqlParam[] }[] = []
        for (const r of rows) {
            ops.push({
                sql: `INSERT INTO Payment (id, clientId, amount, method, reference, notes, saleId, batchId, cashRegisterId, date, syncStatus)
                      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING')`,
                params: [
                    crypto.randomUUID(), input.clientId, r.applied, input.method,
                    input.reference ?? null, input.notes ?? null,
                    r.saleId, batchId, input.cashRegisterId ?? null, now,
                ],
            })
            ops.push(
                r.settles
                    ? {
                        sql: `UPDATE Sale SET paidAmount = COALESCE(paidAmount, 0) + ?, isCredit = 0, paidAt = ?,
                              syncStatus = 'PENDING', updatedAt = ? WHERE id = ?`,
                        params: [r.applied, now, now, r.saleId],
                    }
                    : {
                        sql: `UPDATE Sale SET paidAmount = COALESCE(paidAmount, 0) + ?,
                              syncStatus = 'PENDING', updatedAt = ? WHERE id = ?`,
                        params: [r.applied, now, r.saleId],
                    }
            )
        }
        await window.electronAPI.dbTransaction(ops)
        window.electronAPI.triggerSyncPush?.().catch(() => { })
        return { batchId, applied: input.plan.applied }
    }

    const { error: payErr } = await supabase.from('Payment').insert(
        rows.map(r => ({
            id: crypto.randomUUID(),
            clientId: input.clientId,
            amount: r.applied,
            method: input.method,
            reference: input.reference ?? null,
            notes: input.notes ?? null,
            saleId: r.saleId,
            batchId,
            cashRegisterId: input.cashRegisterId ?? null,
            date: now,
            syncStatus: 'SYNCED',
        }))
    )
    if (payErr) throw payErr

    for (const r of rows) {
        // En la nube no existe `col = col + ?`, así que se manda el acumulado ya
        // calculado a partir del mismo plan que la UI mostró.
        const patch: Record<string, unknown> = {
            paidAmount: round2(r.paidBefore + r.applied),
            updatedAt: now,
            syncStatus: 'SYNCED',
        }
        if (r.settles) { patch.isCredit = false; patch.paidAt = now }
        const { error } = await supabase.from('Sale').update(patch).eq('id', r.saleId)
        if (error) throw error
    }

    return { batchId, applied: input.plan.applied }
}

export interface AbonoBatch {
    batchId: string
    date: string
    method: string
    amount: number
    accounts: number
    cashRegisterId: string | null
    notes: string | null
}

/** Historial de abonos del cliente, agrupado por `batchId`. */
export async function getAbonosByClient(clientId: string): Promise<AbonoBatch[]> {
    const sql = `
        SELECT COALESCE(batchId, id) as batchId, MIN(date) as date, method,
               SUM(amount) as amount, COUNT(*) as accounts,
               MAX(cashRegisterId) as cashRegisterId, MAX(notes) as notes
        FROM Payment
        WHERE clientId = ?
        GROUP BY COALESCE(batchId, id), method
        ORDER BY date DESC
    `
    if (window.electronAPI) {
        const rows = await window.electronAPI.dbQuery(sql, [clientId])
        return (rows ?? []) as AbonoBatch[]
    }

    const { data, error } = await supabase
        .from('Payment')
        .select('id, batchId, date, method, amount, cashRegisterId, notes')
        .eq('clientId', clientId)
        .order('date', { ascending: false })
    if (error) throw error

    const map = new Map<string, AbonoBatch>()
    for (const p of data ?? []) {
        const key = (p.batchId as string) ?? (p.id as string)
        const prev = map.get(key)
        if (prev) {
            prev.amount = round2(prev.amount + (p.amount as number))
            prev.accounts += 1
        } else {
            map.set(key, {
                batchId: key,
                date: p.date as string,
                method: p.method as string,
                amount: p.amount as number,
                accounts: 1,
                cashRegisterId: (p.cashRegisterId as string) ?? null,
                notes: (p.notes as string) ?? null,
            })
        }
    }
    return [...map.values()]
}
