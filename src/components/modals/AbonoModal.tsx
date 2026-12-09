import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { X, Banknote, Smartphone, Landmark, Check, ArrowRight, Printer, Wallet, AlertTriangle } from 'lucide-react'
import { cn, formatCurrency } from '@/lib/utils'
import { useKeyboardInput } from '@/hooks/useKeyboardInput'
import { useKeyboardStore } from '@/store/keyboardStore'
import { planAbono, pendingOf } from '@/services/abonos'
import type { AbonoAccount, AbonoAllocation, AbonoMethod, AbonoPlan } from '@/services/abonos'

/**
 * Espacio que se lleva el teclado numérico contando desde el borde inferior:
 * 284 de alto medidos + 18 de separación al borde. (Ojo: no son los 220 que
 * asume AppLayout — ese valor se queda corto para el numpad.)
 * Con el teclado abierto el modal sube y se limita a lo que queda libre; si no,
 * el numpad le tapa los interruptores y el botón de confirmar.
 */
const KB_SPACE = 302
/** Margen del modal contra el borde superior y contra el teclado. */
const KB_GAP = 12

const METHODS: { value: AbonoMethod; label: string; icon: React.ElementType; color: string; bg: string; border: string }[] = [
    { value: 'EFECTIVO', label: 'Efectivo', icon: Banknote, color: 'text-emerald-400', bg: 'bg-emerald-500/10', border: 'border-emerald-500/30' },
    { value: 'SINPE', label: 'SINPE', icon: Smartphone, color: 'text-blue-400', bg: 'bg-blue-500/10', border: 'border-blue-500/30' },
    { value: 'TRANSFERENCIA', label: 'Transferencia', icon: Landmark, color: 'text-violet-400', bg: 'bg-violet-500/10', border: 'border-violet-500/30' },
]

const ALLOCATIONS: { value: AbonoAllocation; label: string; hint: string }[] = [
    { value: 'OLDEST_FIRST', label: 'Más viejas primero', hint: 'Salda cuentas completas empezando por la más antigua' },
    { value: 'PROPORTIONAL', label: 'Repartido parejo', hint: 'Baja el mismo porcentaje en todas las cuentas' },
]

export interface AbonoConfirm {
    plan: AbonoPlan
    method: AbonoMethod
    toRegister: boolean
    print: boolean
}

interface AbonoModalProps {
    isOpen: boolean
    onClose: () => void
    clientName: string
    /** Cuentas sobre las que se aplica: todas las pendientes, o sólo las seleccionadas. */
    accounts: AbonoAccount[]
    /** true si hay una selección activa (cambia el texto, no la lógica). */
    isSelection: boolean
    hasActiveRegister: boolean
    isPending?: boolean
    onConfirm: (result: AbonoConfirm) => void
}

export function AbonoModal({
    isOpen, onClose, clientName, accounts, isSelection,
    hasActiveRegister, isPending, onConfirm,
}: AbonoModalProps) {
    const [raw, setRaw] = useState('')
    const [method, setMethod] = useState<AbonoMethod>('EFECTIVO')
    const [allocation, setAllocation] = useState<AbonoAllocation>('OLDEST_FIRST')
    const [toRegister, setToRegister] = useState(true)
    const [print, setPrint] = useState(false)

    const openAccounts = useMemo(() => accounts.filter(a => pendingOf(a) > 0), [accounts])
    const totalPending = useMemo(() => openAccounts.reduce((s, a) => s + pendingOf(a), 0), [openAccounts])
    const amount = Math.max(0, parseFloat(raw.replace(',', '.')) || 0)
    const multi = openAccounts.length > 1

    const plan = useMemo(
        () => planAbono(openAccounts, amount, allocation),
        [openAccounts, amount, allocation]
    )

    const kbOpen = useKeyboardStore(s => s.isOpen)

    const tooMuch = amount > totalPending
    const canConfirm = plan.applied > 0 && !isPending

    // Declaración (no const): el hook del teclado de abajo la referencia antes.
    function handleConfirm() {
        if (!canConfirm) return
        useKeyboardStore.getState().close()
        onConfirm({ plan, method, toRegister: toRegister && hasActiveRegister, print })
    }

    function handleClose() {
        useKeyboardStore.getState().close()
        onClose()
    }

    // Solo dígitos y separador decimal, venga del teclado físico o del de pantalla.
    function setAmount(v: string) {
        setRaw(v.replace(/[^\d.,]/g, ''))
    }

    // El teclado guarda el `onEnter` que recibió al abrirse. Si le pasáramos
    // `handleConfirm` directo, quedaría congelado con el plan de ese momento
    // (monto 0) y la tecla Enter no haría nada. El ref siempre apunta al actual.
    const confirmRef = useRef(handleConfirm)
    confirmRef.current = handleConfirm

    const kb = useKeyboardInput(raw, setAmount, {
        mode: 'numeric',
        onEnter: () => confirmRef.current(),
    })

    function fillAll() {
        const v = String(totalPending)
        setRaw(v)
        // Si el teclado está abierto tiene su propia copia del valor: hay que
        // moverla también, o el siguiente dígito escribiría sobre lo viejo.
        const store = useKeyboardStore.getState()
        if (store.isOpen) store.syncValue(v)
    }

    useEffect(() => {
        if (!isOpen) return
        setRaw('')
        setMethod('EFECTIVO')
        setAllocation('OLDEST_FIRST')
        setToRegister(hasActiveRegister)
        setPrint(false)
        // El teclado se abre a mano, no vía `autoFocus`: enfocar por código sólo
        // dispara onFocus si la ventana tiene el foco, así que apoyarse en el
        // evento lo dejaba sin abrir. Tocar el campo lo reabre igual.
        const t = setTimeout(() => {
            kb.ref.current?.focus()
            useKeyboardStore.getState().open({
                mode: 'numeric',
                value: '',
                onChange: setAmount,
                onEnter: () => confirmRef.current(),
                inputRef: kb.ref,
            })
        }, 60)
        // Al cerrarse el modal por cualquier vía —incluido desmontarse al navegar—
        // el teclado se va con él; si no, quedaría abierto atado a un campo muerto.
        return () => {
            clearTimeout(t)
            useKeyboardStore.getState().close()
        }
        // Sólo `isOpen`: si `hasActiveRegister` cambiara por un refetch mientras
        // el cajero escribe, este efecto reiniciaría el monto a cero.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen])

    return (
        <AnimatePresence>
            {isOpen && (
                <>
                    <motion.div
                        key="backdrop"
                        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                        transition={{ duration: 0.18 }}
                        className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm"
                        onClick={handleClose}
                    />
                    <motion.div
                        key="panel"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: 0.2, ease: [0.25, 0.46, 0.45, 0.94] }}
                        className="fixed inset-0 z-50 flex justify-center px-4 pointer-events-none"
                        style={{
                            alignItems: kbOpen ? 'flex-start' : 'center',
                            paddingTop: kbOpen ? KB_GAP : 0,
                        }}
                    >
                    <motion.div
                        initial={{ scale: 0.96, y: 8 }}
                        animate={{ scale: 1, y: 0 }}
                        exit={{ scale: 0.96, y: 8 }}
                        transition={{ duration: 0.2, ease: [0.25, 0.46, 0.45, 0.94] }}
                        className="w-full max-w-md pointer-events-auto"
                    >
                        <div
                            className="bg-[#0F1523] border border-[#1E2A40] rounded-2xl shadow-2xl overflow-hidden flex flex-col"
                            style={{ maxHeight: kbOpen ? `calc(100vh - ${KB_SPACE + KB_GAP * 2}px)` : '88vh' }}
                        >
                            {/* Encabezado */}
                            <div className="flex items-start justify-between px-5 pt-5 pb-3 shrink-0">
                                <div>
                                    <h2 className="text-[15px] font-semibold text-[#E4ECF7]">Abonar a la cuenta</h2>
                                    <p className="text-[11px] text-[#3D506A] mt-0.5">
                                        {clientName} · {isSelection
                                            ? `${openAccounts.length} cuenta${openAccounts.length !== 1 ? 's' : ''} seleccionada${openAccounts.length !== 1 ? 's' : ''}`
                                            : `${openAccounts.length} cuenta${openAccounts.length !== 1 ? 's' : ''} pendiente${openAccounts.length !== 1 ? 's' : ''}`}
                                    </p>
                                </div>
                                <button
                                    onClick={handleClose}
                                    className="w-8 h-8 rounded-lg text-[#3D506A] hover:text-[#E4ECF7] hover:bg-white/5 flex items-center justify-center transition-all cursor-pointer shrink-0"
                                >
                                    <X size={16} />
                                </button>
                            </div>

                            <div className="px-5 pb-5 space-y-3.5 overflow-y-auto flex-1 min-h-0">
                                {/* Monto */}
                                <div className="rounded-xl bg-[#101520] border border-[#192030] px-4 py-3">
                                    <div className="flex items-baseline justify-between mb-2">
                                        <span className="text-[11px] text-[#3D506A] uppercase tracking-wider">Monto a abonar</span>
                                        <span className="text-[11px] text-[#3D506A]">
                                            debe <span className="text-red-400 font-semibold tabular-nums">{formatCurrency(totalPending)}</span>
                                        </span>
                                    </div>
                                    <div className="flex items-center gap-2">
                                        <div className="flex-1 flex items-center gap-1.5 h-11 px-3 rounded-lg bg-[#0B0F19] border border-[#1E2A40] focus-within:border-emerald-500/40 transition-colors">
                                            <span className="text-[18px] text-[#3D506A] font-mono">₡</span>
                                            <input
                                                {...kb}
                                                type="text"
                                                inputMode="decimal"
                                                onKeyDown={e => { if (e.key === 'Enter') handleConfirm() }}
                                                placeholder="0"
                                                className="flex-1 w-full bg-transparent outline-none text-[20px] font-bold text-[#E4ECF7] font-mono tabular-nums placeholder:text-[#2A3548]"
                                            />
                                        </div>
                                        <button
                                            onClick={fillAll}
                                            className="h-11 px-3 rounded-lg bg-[#161D2E] border border-[#1E2A40] text-[12px] font-semibold text-[#7A8FAA] hover:text-emerald-400 hover:border-emerald-500/25 transition-all cursor-pointer shrink-0"
                                        >
                                            Todo
                                        </button>
                                    </div>
                                    {tooMuch && (
                                        <div className="flex items-start gap-1.5 mt-2 text-[11px] text-amber-400/90">
                                            <AlertTriangle size={12} className="mt-px shrink-0" />
                                            <span>Se abonará {formatCurrency(plan.applied)}; sobran {formatCurrency(plan.leftover)} porque no se debe más.</span>
                                        </div>
                                    )}
                                </div>

                                {/* Método */}
                                <div>
                                    <p className="text-[11px] text-[#3D506A] uppercase tracking-wider font-semibold mb-2">Método</p>
                                    <div className="grid grid-cols-3 gap-2">
                                        {METHODS.map(m => {
                                            const Icon = m.icon
                                            const active = method === m.value
                                            return (
                                                <button
                                                    key={m.value}
                                                    onClick={() => setMethod(m.value)}
                                                    className={cn(
                                                        'flex flex-col items-center gap-1.5 px-2 py-2.5 rounded-xl border transition-all cursor-pointer',
                                                        active ? `${m.bg} ${m.border}` : 'bg-[#101520] border-[#192030] hover:bg-[#161D2E]'
                                                    )}
                                                >
                                                    <Icon size={15} className={active ? m.color : 'text-[#3D506A]'} />
                                                    <span className={cn('text-[11px] font-semibold', active ? m.color : 'text-[#7A8FAA]')}>{m.label}</span>
                                                </button>
                                            )
                                        })}
                                    </div>
                                </div>

                                {/* Reparto — sólo tiene sentido con más de una cuenta */}
                                {multi && (
                                    <div>
                                        <p className="text-[11px] text-[#3D506A] uppercase tracking-wider font-semibold mb-2">Cómo se reparte</p>
                                        <div className="grid grid-cols-2 gap-2">
                                            {ALLOCATIONS.map(a => {
                                                const active = allocation === a.value
                                                return (
                                                    <button
                                                        key={a.value}
                                                        onClick={() => setAllocation(a.value)}
                                                        title={a.hint}
                                                        className={cn(
                                                            'px-3 py-2.5 rounded-xl border text-left transition-all cursor-pointer',
                                                            active
                                                                ? 'bg-violet-500/10 border-violet-500/30'
                                                                : 'bg-[#101520] border-[#192030] hover:bg-[#161D2E]'
                                                        )}
                                                    >
                                                        <span className={cn('block text-[12px] font-semibold', active ? 'text-violet-300' : 'text-[#7A8FAA]')}>
                                                            {a.label}
                                                        </span>
                                                        <span className="block text-[10px] text-[#3D506A] leading-tight mt-0.5">{a.hint}</span>
                                                    </button>
                                                )
                                            })}
                                        </div>
                                    </div>
                                )}

                                {/* Vista previa del reparto */}
                                {plan.applied > 0 && (
                                    <div className="rounded-xl bg-[#101520] border border-[#192030] overflow-hidden">
                                        <div className="px-3 py-2 border-b border-[#192030] flex items-center justify-between">
                                            <span className="text-[11px] text-[#3D506A] uppercase tracking-wider font-semibold">Cómo quedan las cuentas</span>
                                            {plan.settledCount > 0 && (
                                                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 font-semibold">
                                                    {plan.settledCount} se salda{plan.settledCount !== 1 ? 'n' : ''}
                                                </span>
                                            )}
                                        </div>
                                        <div className="max-h-44 overflow-y-auto divide-y divide-[#151C2B]">
                                            {plan.rows.map(r => (
                                                <div key={r.saleId} className="flex items-center gap-2 px-3 py-2 text-[12px]">
                                                    <span className="text-[#3D506A] tabular-nums w-11 shrink-0">#{r.saleNumber}</span>
                                                    <span className="text-[#3D506A] text-[10px] w-14 shrink-0">
                                                        {r.date.toLocaleDateString('es-CR', { day: '2-digit', month: 'short' })}
                                                    </span>
                                                    <span className="text-[#7A8FAA] tabular-nums flex-1 text-right">{formatCurrency(r.pendingBefore)}</span>
                                                    <ArrowRight size={11} className="text-[#2A3548] shrink-0" />
                                                    <span className={cn(
                                                        'tabular-nums font-semibold w-20 text-right',
                                                        r.settles ? 'text-emerald-400' : r.applied > 0 ? 'text-[#E4ECF7]' : 'text-[#3D506A]'
                                                    )}>
                                                        {r.settles ? 'Saldada' : formatCurrency(r.pendingAfter)}
                                                    </span>
                                                </div>
                                            ))}
                                        </div>
                                        <div className="px-3 py-2 border-t border-[#192030] flex items-center justify-between">
                                            <span className="text-[11px] text-[#3D506A]">Deuda después del abono</span>
                                            <span className={cn(
                                                'text-[13px] font-bold tabular-nums',
                                                plan.totalPendingAfter > 0 ? 'text-red-400' : 'text-emerald-400'
                                            )}>
                                                {plan.totalPendingAfter > 0 ? formatCurrency(plan.totalPendingAfter) : 'Al día'}
                                            </span>
                                        </div>
                                    </div>
                                )}

                                {/* Caja e impresión */}
                                <div className="space-y-2">
                                    <Toggle
                                        checked={toRegister && hasActiveRegister}
                                        disabled={!hasActiveRegister}
                                        onChange={setToRegister}
                                        icon={<Wallet size={14} />}
                                        label="Entra a la caja del día"
                                        hint={hasActiveRegister
                                            ? 'Suma al arqueo como ingreso del método elegido'
                                            : 'No hay caja abierta: el abono queda sólo en la cuenta'}
                                    />
                                    <Toggle
                                        checked={print}
                                        onChange={setPrint}
                                        icon={<Printer size={14} />}
                                        label="Imprimir comprobante"
                                        hint="Ticket con lo abonado y el saldo que queda"
                                    />
                                </div>
                            </div>

                            {/* Pie fijo: con el teclado abierto el cuerpo se encoge y
                                scrollea, y el botón tiene que seguir a la vista. */}
                            <div className="px-5 py-4 border-t border-[#192030] shrink-0">
                                <button
                                    onClick={handleConfirm}
                                    disabled={!canConfirm}
                                    className="w-full h-12 rounded-xl bg-emerald-500 text-white text-[14px] font-bold hover:bg-emerald-600 disabled:opacity-40 disabled:pointer-events-none transition-all cursor-pointer flex items-center justify-center gap-2"
                                >
                                    {isPending
                                        ? 'Guardando...'
                                        : plan.applied > 0
                                            ? `Abonar ${formatCurrency(plan.applied)}`
                                            : 'Abonar'}
                                    {!isPending && <Check size={16} />}
                                </button>
                            </div>
                        </div>
                    </motion.div>
                    </motion.div>
                </>
            )}
        </AnimatePresence>
    )
}

function Toggle({ checked, onChange, label, hint, icon, disabled }: {
    checked: boolean
    onChange: (v: boolean) => void
    label: string
    hint: string
    icon: React.ReactNode
    disabled?: boolean
}) {
    return (
        <button
            onClick={() => !disabled && onChange(!checked)}
            disabled={disabled}
            className={cn(
                'w-full flex items-center gap-3 px-3 py-2.5 rounded-xl border transition-all text-left',
                disabled
                    ? 'bg-[#0D1219] border-[#151C2B] cursor-not-allowed opacity-60'
                    : 'bg-[#101520] border-[#192030] hover:bg-[#161D2E] cursor-pointer'
            )}
        >
            <span className={checked ? 'text-emerald-400' : 'text-[#3D506A]'}>{icon}</span>
            <span className="flex-1 min-w-0">
                <span className={cn('block text-[12px] font-semibold', checked ? 'text-[#E4ECF7]' : 'text-[#7A8FAA]')}>{label}</span>
                <span className="block text-[10px] text-[#3D506A] leading-tight truncate">{hint}</span>
            </span>
            <span className={cn(
                'w-9 h-5 rounded-full p-0.5 transition-colors shrink-0',
                checked ? 'bg-emerald-500' : 'bg-[#232D42]'
            )}>
                <span className={cn(
                    'block w-4 h-4 rounded-full bg-white transition-transform',
                    checked && 'translate-x-4'
                )} />
            </span>
        </button>
    )
}
