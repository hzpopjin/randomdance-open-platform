// Intentionally no HTTP, SDK, device token, credentials or injectable live adapter.
// A simulated success is never a provider acceptance or device delivery receipt.
export class PushTestAdapter {
  run(scenario: 'accepted' | 'rejected') {
    return scenario === 'accepted'
      ? {status: 'simulated_success' as const, code:'DRY_RUN_ACCEPTED'}
      : {status: 'simulated_failure' as const, code:'DRY_RUN_REJECTED'};
  }
}
