import { type ActivityReportMessage, deliverActivityReport } from "./commands/activity"
import { deliverManualSummary, type ManualSummaryDeps, type ManualSummaryMessage } from "./summary"

export type QueuedJob = ManualSummaryMessage | ActivityReportMessage

interface JobBatch {
  messages: readonly { body: QueuedJob; ack(): void; retry(): void }[]
}

export async function handleQueueBatch(batch: JobBatch, deps: ManualSummaryDeps) {
  for (const message of batch.messages) {
    try {
      if (message.body.kind === "activity") {
        await deliverActivityReport(deps, message.body)
      } else {
        await deliverManualSummary(deps, message.body)
      }
      message.ack()
    } catch (error) {
      console.error(`Queue delivery failed for channel ${message.body.channelId}`, error)
      message.retry()
    }
  }
}
