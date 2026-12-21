import type { SummaryDiagnostic, SummaryReason, SummaryStage } from '../core/log.ts'
import { Failure } from '../core/validation.ts'
import { UnsupportedFormat } from './format.ts'
import { SpaceFailure } from './personal.ts'
import { ProviderFailure } from './remote.ts'

// Only fixed labels and bounded numbers cross the logging/response boundary.
export class SummaryTrace {
  stage: SummaryStage = 'session'
  calls = 0
  private failed?: SummaryStage
  private active = new Set<SummaryStage>()
  reason?: SummaryReason

  // Parallel reads can finish out of order. Remember the first failure.
  async at<T>(stage: SummaryStage, run: () => Promise<T>) {
    this.stage = stage
    this.active.add(stage)
    try {
      return await run()
    } catch (error) {
      this.failed ??= stage
      throw error
    } finally {
      this.active.delete(stage)
    }
  }
  retry() {
    this.failed = undefined
    this.reason = undefined
  }
  diagnostic(error: unknown): SummaryDiagnostic {
    let status = error instanceof Failure ? error.status : 503
    let reason: SummaryReason =
      this.reason ?? (error instanceof Failure ? 'invalid' : 'unavailable')
    if (error instanceof ProviderFailure) {
      status = error.providerStatus ?? status
      reason =
        error.reason === 'authorization'
          ? 'authorization'
          : error.reason === 'rate'
            ? 'rate'
            : error.reason === 'quota'
              ? 'quota'
              : 'provider'
    } else if (error instanceof UnsupportedFormat) reason = 'format'
    else if (error instanceof SpaceFailure) {
      reason =
        error.reason === 'reset_in_progress'
          ? 'reset'
          : error.reason === 'recovery_key_mismatch'
            ? 'changed'
            : 'missing'
    } else if (status === 403) reason = 'authorization'
    return {
      event: 'summary_failed',
      stage: this.failed ?? this.active.values().next().value ?? this.stage,
      reason,
      status: Number.isInteger(status) && status >= 400 && status <= 599 ? status : 503,
      calls: this.calls,
    }
  }
}
