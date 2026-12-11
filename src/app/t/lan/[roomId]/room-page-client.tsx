'use client'

import { RouteLoading } from '@/layout/route-transition'
import dynamic from 'next/dynamic'
import { useRouter } from 'next/navigation'

const LanTransferTool = dynamic(() => import('../../../toolbox/lan-transfer-tool').then(mod => mod.LanTransferTool), {
	ssr: false,
	loading: RouteLoading,
})

export function LanRoomPageClient({ roomId }: { roomId: string }) {
	const router = useRouter()
	const leave = () => router.replace('/t')
	return <LanTransferTool initialRoomId={roomId} onLeaveSession={leave} onSwitchRelay={leave} />
}
