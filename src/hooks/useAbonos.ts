import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createAbono, getAbonosByClient } from '@/services/abonos'
import type { CreateAbonoInput } from '@/services/abonos'

export function useCreateAbono() {
    const qc = useQueryClient()
    return useMutation({
        mutationFn: (input: CreateAbonoInput) => createAbono(input),
        onSuccess: () => {
            qc.invalidateQueries({ queryKey: ['credit-sales'] })
            qc.invalidateQueries({ queryKey: ['sales'] })
            qc.invalidateQueries({ queryKey: ['clients'] })
            qc.invalidateQueries({ queryKey: ['abonos'] })
            // El abono puede haber entrado a la caja del día.
            qc.invalidateQueries({ queryKey: ['active-register'] })
        },
    })
}

export function useAbonosByClient(clientId?: string) {
    return useQuery({
        queryKey: ['abonos', clientId],
        queryFn: () => getAbonosByClient(clientId!),
        enabled: !!clientId,
    })
}
