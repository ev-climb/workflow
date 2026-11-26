import { NextResponse } from 'next/server'
import { errorResponse, jsonBody, uuidParam } from '@/lib/http'
import { eventRepeatBody } from '@/lib/schemas'
import { setEventRepeat } from '@/server/services/google-events'

export async function PUT(request: Request, { params }: { params: Promise<{ eventId: string }> }) {
  try {
    const { eventId } = await params
    const { repeat } = await jsonBody(request, eventRepeatBody)
    return NextResponse.json(await setEventRepeat(uuidParam(eventId, 'события'), repeat))
  } catch (error) {
    return errorResponse(error)
  }
}
