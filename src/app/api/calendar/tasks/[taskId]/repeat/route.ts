import { NextResponse } from 'next/server'
import { errorResponse, jsonBody, uuidParam } from '@/lib/http'
import { taskRepeatBody } from '@/lib/schemas'
import { setTaskRepeat } from '@/server/services/task-repeat'

export async function PUT(request: Request, { params }: { params: Promise<{ taskId: string }> }) {
  try {
    const { taskId } = await params
    const { repeat } = await jsonBody(request, taskRepeatBody)
    return NextResponse.json(await setTaskRepeat(uuidParam(taskId, 'задачи'), repeat))
  } catch (error) {
    return errorResponse(error)
  }
}
