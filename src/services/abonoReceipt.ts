import type { AbonoMethod, AbonoPlan } from '@/services/abonos'

/**
 * Comprobante de abono. Reusa el mismo canal de impresión del ticket de venta:
 * cada cuenta abonada va como una línea (igual que un producto) y el saldo
 * anterior/nuevo baja como líneas extra debajo del total.
 */

const METHOD_LABEL: Record<AbonoMethod, string> = {
    EFECTIVO: 'EFECTIVO',
    SINPE: 'SINPE',
    TRANSFERENCIA: 'TRANSFERENCIA',
    ASOCIACION: 'ASOCIACION',
}

export interface PrintAbonoInput {
    config: any
    clientName: string
    method: AbonoMethod
    plan: AbonoPlan
}

export async function printAbonoReceipt(
    { config, clientName, method, plan }: PrintAbonoInput
): Promise<{ success: boolean; error?: string }> {
    if (!window.electronAPI?.printReceipt) {
        return { success: false, error: 'La impresión sólo está disponible en la app de escritorio' }
    }

    const printerPort = config?.printerPort || config?.printerModel || localStorage.getItem('pos_printer_port')
    if (!printerPort) {
        return { success: false, error: 'No hay impresora configurada (Ajustes → Impresora)' }
    }

    const tOpts = (() => {
        try { return JSON.parse(localStorage.getItem('pos_ticket_options') ?? '{}') } catch { return {} }
    })()

    const rows = plan.rows.filter(r => r.applied > 0)

    const res = await window.electronAPI.printReceipt(printerPort, {
        businessName: config?.name || 'Soda El Pelón',
        address: config?.address,
        phone: config?.phone,
        header: config?.ticketHeader || null,
        docLabel: 'COMPROBANTE DE ABONO',
        date: new Date().toISOString(),
        clientName,
        items: rows.map(r => ({
            name: `Cuenta #${r.saleNumber} · ${r.date.toLocaleDateString('es-CR', { day: '2-digit', month: 'short' })}${r.settles ? ' (saldada)' : ''}`,
            quantity: 1,
            subtotal: r.applied,
        })),
        total: plan.applied,
        extraTotals: [
            { label: 'Deuda antes', amount: plan.totalPendingBefore },
            { label: 'Abonado', amount: plan.applied },
            { label: 'Saldo pendiente', amount: plan.totalPendingAfter },
        ],
        paymentMethod: METHOD_LABEL[method],
        footer: config?.ticketFooter || '¡Gracias por su pago!',
        showCashier: false,
        showChange: false,
        showHeader: tOpts.showHeader ?? true,
        showUnitPrice: false,
        showDecimals: tOpts.showDecimals ?? true,
        ticketLogoUrl: config?.ticketLogoUrl || null,
        currencySymbol: tOpts.currencySymbol ?? '₡',
        cutType: tOpts.cutType ?? 'partial',
    })

    return res ?? { success: false, error: 'La impresora no respondió' }
}
