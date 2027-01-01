import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertExecutionAdmitted,
  createInMemoryExecutionApprovalStore,
  ExecutionApprovalError,
  getExecutionStatus,
  listExecutionAuditEvents,
  reconcileExecutionStop,
  reEnableExecution,
  suspendExecution,
} from '../../packages/db/src/execution-approval.ts';
import {
  createInMemoryProvisioningStore,
  createOrganizationProvisioningHandler,
} from '../../apps/api/src/routes/control-plane/organizations.ts';
import {
  createInstallationOperatorExecutionStopHandler,
  createManagedOperatorExecutionStopHandler,
} from '../../apps/api/src/routes/installation/execution-stop.ts';

test('control-plane org provisioning rejects self_hosted mode and non-control-plane tokens', async () => {
  const store = createInMemoryProvisioningStore();
  let mode: string | null = 'self_hosted';

  const handler = createOrganizationProvisioningHandler({
    enabled: true,
    store,
    audience: 'https://core.internal/control-plane',
    expectedSender: { subject: 'sa-provisioner', email: 'provisioner@managed.example' },
    getInstallationMode: async () => mode,
    verifyWorkloadIdentity: async ({ idToken }) => {
      if (idToken === 'valid-provisioner') {
        return {
          subject: 'sa-provisioner',
          email: 'provisioner@managed.example',
          emailVerified: true,
          purpose: 'provisioning',
        };
      }
      if (idToken === 'email-only') {
        return { subject: 'wrong-subject', email: 'provisioner@managed.example', emailVerified: true };
      }
      return null;
    },
  });

  const baseBody = {
    organizationId: 'org_1',
    slug: 'acme',
    name: 'Acme Corp',
    authorityEpoch: 1,
    operationVersion: 1,
    idempotencyKey: 'idem_1',
  };

  // Denied in self_hosted mode
  const selfHostedRes = await handler({
    method: 'POST',
    headers: {
      'x-request-id': 'req_1',
      'x-headways-contract-version': '1.0.0',
      authorization: 'Bearer valid-provisioner',
    },
    body: baseBody,
  });
  assert.equal(selfHostedRes.status, 403);
  assert.equal((selfHostedRes.body.error as { code: string }).code, 'INSTALLATION_MODE_FORBIDDEN');

  // Switch to managed_shared; email-only token must still be rejected
  mode = 'managed_shared';
  const emailOnlyRes = await handler({
    method: 'POST',
    headers: {
      'x-request-id': 'req_2',
      'x-headways-contract-version': '1.0.0',
      authorization: 'Bearer email-only',
    },
    body: baseBody,
  });
  assert.equal(emailOnlyRes.status, 401);

  // Content fields forbidden (zero customer-content access)
  const contentRes = await handler({
    method: 'POST',
    headers: {
      'x-request-id': 'req_3',
      'x-headways-contract-version': '1.0.0',
      authorization: 'Bearer valid-provisioner',
    },
    body: { ...baseBody, files: ['secret.txt'] },
  });
  assert.equal(contentRes.status, 403);
  assert.equal((contentRes.body.error as { code: string }).code, 'CONTENT_ACCESS_FORBIDDEN');

  // Valid provisioning succeeds
  const okRes = await handler({
    method: 'POST',
    headers: {
      'x-request-id': 'req_4',
      'x-headways-contract-version': '1.0.0',
      authorization: 'Bearer valid-provisioner',
    },
    body: baseBody,
  });
  assert.equal(okRes.status, 201);
  assert.equal(okRes.body.idempotent, false);

  // Idempotent replay returns 200 with idempotent: true
  const replayRes = await handler({
    method: 'POST',
    headers: {
      'x-request-id': 'req_5',
      'x-headways-contract-version': '1.0.0',
      authorization: 'Bearer valid-provisioner',
    },
    body: baseBody,
  });
  assert.equal(replayRes.status, 200);
  assert.equal(replayRes.body.idempotent, true);

  // Conflicting idempotencyKey returns 409
  const conflictRes = await handler({
    method: 'POST',
    headers: {
      'x-request-id': 'req_6',
      'x-headways-contract-version': '1.0.0',
      authorization: 'Bearer valid-provisioner',
    },
    body: { ...baseBody, name: 'Different Name' },
  });
  assert.equal(conflictRes.status, 409);
  assert.equal((conflictRes.body.error as { code: string }).code, 'IDEMPOTENCY_CONFLICT');
});

test('control-plane org provisioning enforces authorityEpoch and monotonic operationVersion fencing', async () => {
  const store = createInMemoryProvisioningStore();
  const handler = createOrganizationProvisioningHandler({
    enabled: true,
    store,
    audience: 'https://core.internal/control-plane',
    expectedSender: { subject: 'sa-provisioner' },
    getInstallationMode: async () => 'managed_shared',
    verifyWorkloadIdentity: async ({ idToken }) =>
      idToken === 'valid' ? { subject: 'sa-provisioner', purpose: 'provisioning' } : null,
  });

  const headers = {
    'x-request-id': 'req_fence',
    'x-headways-contract-version': '1.0.0',
    authorization: 'Bearer valid',
  };

  // Epoch 2, version 5
  const first = await handler({
    method: 'POST',
    headers,
    body: {
      organizationId: 'org_a',
      slug: 'org-a',
      name: 'Org A',
      authorityEpoch: 2,
      operationVersion: 5,
      idempotencyKey: 'idem_a',
    },
  });
  assert.equal(first.status, 201);

  // Stale epoch rejected
  const staleEpoch = await handler({
    method: 'POST',
    headers,
    body: {
      organizationId: 'org_b',
      slug: 'org-b',
      name: 'Org B',
      authorityEpoch: 1,
      operationVersion: 99,
      idempotencyKey: 'idem_b',
    },
  });
  assert.equal(staleEpoch.status, 409);
  assert.equal((staleEpoch.body.error as { code: string }).code, 'STALE_AUTHORITY_EPOCH');

  // Same epoch, stale/equal version rejected
  const staleVersion = await handler({
    method: 'POST',
    headers,
    body: {
      organizationId: 'org_c',
      slug: 'org-c',
      name: 'Org C',
      authorityEpoch: 2,
      operationVersion: 5,
      idempotencyKey: 'idem_c',
    },
  });
  assert.equal(staleVersion.status, 409);
  assert.equal((staleVersion.body.error as { code: string }).code, 'STALE_OPERATION_VERSION');

  // Higher epoch advances fence cleanly
  const higherEpoch = await handler({
    method: 'POST',
    headers,
    body: {
      organizationId: 'org_d',
      slug: 'org-d',
      name: 'Org D',
      authorityEpoch: 3,
      operationVersion: 1,
      idempotencyKey: 'idem_d',
    },
  });
  assert.equal(higherEpoch.status, 201);
});

test('execution-approval enforces live revocation, isolation, verified retirement, and redacted audit', async () => {
  const store = createInMemoryExecutionApprovalStore();
  store.seedRun({
    id: 'run_target_1',
    organizationId: 'org_target',
    status: 'running',
    openInputRequestIds: ['inp_1'],
    podName: 'runner-target-0',
    podUid: 'uid-original-1',
  });
  store.seedRun({
    id: 'run_other_1',
    organizationId: 'org_other',
    status: 'running',
    podName: 'runner-other-0',
    podUid: 'uid-other-1',
  });

  const stop = await suspendExecution(store, {
    organizationId: 'org_target',
    reason: 'security emergency',
    requestKey: 'stop_key_1',
    operatorIdentity: 'op-stop-1',
    actorScope: 'managed_operator',
    deadlineMs: 1000,
  });

  assert.equal(stop.state, 'suspended');
  assert.equal(stop.generation, 2);
  assert.equal(stop.confirmationState, 'pending');
  assert.equal(stop.cancelledRunCount, 1);
  assert.equal(stop.idempotent, false);

  // Target run cancelled, assignment revoked, input superseded, pod draining
  const targetRun = store.getRunById('run_target_1');
  assert.equal(targetRun?.status, 'cancelled');
  assert.equal(targetRun?.assignmentState, 'revoked');
  assert.deepEqual(targetRun?.openInputRequestIds, []);
  assert.deepEqual(targetRun?.supersededInputRequestIds, ['inp_1']);
  assert.equal(targetRun?.podDraining, true);

  // Other org completely untouched
  const otherRun = store.getRunById('run_other_1');
  assert.equal(otherRun?.status, 'running');
  assert.equal(otherRun?.assignmentState, 'active');
  assert.equal(getExecutionStatus(store, 'org_other').state, 'approved');

  // Idempotent replay with same requestKey returns original stop
  const replay = await suspendExecution(store, {
    organizationId: 'org_target',
    reason: 'security emergency',
    requestKey: 'stop_key_1',
    operatorIdentity: 'op-stop-1',
    actorScope: 'managed_operator',
  });
  assert.equal(replay.stopId, stop.stopId);
  assert.equal(replay.idempotent, true);

  // Same requestKey on different org -> REQUEST_KEY_CONFLICT
  await assert.rejects(
    () =>
      suspendExecution(store, {
        organizationId: 'org_other',
        reason: 'conflict',
        requestKey: 'stop_key_1',
        operatorIdentity: 'op-stop-1',
        actorScope: 'managed_operator',
      }),
    (err: unknown) => err instanceof ExecutionApprovalError && err.code === 'REQUEST_KEY_CONFLICT',
  );

  // Fail-closed admission while suspended
  assert.throws(
    () => assertExecutionAdmitted(store, { organizationId: 'org_target', generation: 2 }),
    (err: unknown) => err instanceof ExecutionApprovalError && err.code === 'EXECUTION_SUSPENDED',
  );

  // Replacement pod UID under same name MUST NOT confirm retirement
  const unconfirmed = await reconcileExecutionStop(store, {
    organizationId: 'org_target',
    stopId: stop.stopId,
    observations: [
      {
        podName: 'runner-target-0',
        capturedPodUid: 'uid-original-1',
        observedPodUid: 'uid-replacement-999',
        containerTerminatedByKubelet: true,
      },
    ],
    operatorIdentity: 'op-stop-1',
    actorScope: 'managed_operator',
    now: new Date(Date.now() + 10_000),
  });
  assert.equal(unconfirmed.confirmationState, 'unconfirmed');

  // Re-enable MUST be rejected while stop is unconfirmed
  await assert.rejects(
    () =>
      reEnableExecution(store, {
        organizationId: 'org_target',
        reason: 'too early',
        operatorIdentity: 'op-stop-1',
        actorScope: 'managed_operator',
      }),
    (err: unknown) => err instanceof ExecutionApprovalError && err.code === 'STOP_UNCONFIRMED',
  );

  // Original pod UID kubelet termination confirms retirement
  const confirmed = await reconcileExecutionStop(store, {
    organizationId: 'org_target',
    stopId: stop.stopId,
    observations: [
      {
        podName: 'runner-target-0',
        capturedPodUid: 'uid-original-1',
        observedPodUid: 'uid-original-1',
        containerTerminatedByKubelet: true,
      },
    ],
    operatorIdentity: 'op-stop-1',
    actorScope: 'managed_operator',
  });
  assert.equal(confirmed.confirmationState, 'confirmed');

  // Re-enable advances generation and does NOT revive revoked assignments
  const reEnabled = await reEnableExecution(store, {
    organizationId: 'org_target',
    reason: 'cleared after retirement',
    operatorIdentity: 'op-stop-1',
    actorScope: 'managed_operator',
  });
  assert.equal(reEnabled.state, 'approved');
  assert.equal(reEnabled.generation, 3);
  assert.equal(store.getRunById('run_target_1')?.assignmentState, 'revoked');

  assert.throws(
    () =>
      assertExecutionAdmitted(store, {
        organizationId: 'org_target',
        generation: 3,
        assignmentState: 'revoked',
      }),
    (err: unknown) => err instanceof ExecutionApprovalError && err.code === 'ASSIGNMENT_REVOKED',
  );

  // Redacted audit events contain only metadata, never customer content
  const audits = listExecutionAuditEvents(store, 'org_target');
  assert.equal(audits.length, 4);
  for (const event of audits) {
    assert.ok(!('files' in event));
    assert.ok(!('messages' in event));
    assert.ok(!('prompts' in event));
    assert.ok(!('credentials' in event));
    assert.ok(!('rawToken' in event));
  }
});

test('managed and local installation-operator execution-stop handlers enforce strict scope separation', async () => {
  const store = createInMemoryExecutionApprovalStore();

  const managed = createManagedOperatorExecutionStopHandler({
    store,
    audience: 'https://core.internal/stop',
    expectedStopSubject: 'sa-stop-operator',
    provisionerSubject: 'sa-provisioner',
    getInstallationMode: async () => 'managed_shared',
    verifyWorkloadIdentity: async ({ token }) => {
      if (token === 'stop-token') return { subject: 'sa-stop-operator', purpose: 'execution_stop' };
      if (token === 'prov-token') return { subject: 'sa-provisioner', purpose: 'provisioning' };
      if (token === 'customer-token') return { subject: 'user-1', purpose: 'customer_session' };
      return null;
    },
  });

  // Provisioner identity MUST NOT invoke execution stop
  const provRes = await managed({
    action: 'suspend',
    organizationId: 'org_1',
    headers: { authorization: 'Bearer prov-token' },
    body: { reason: 'test', requestKey: 'k1' },
  });
  assert.equal(provRes.status, 403);
  assert.equal((provRes.body.error as { code: string }).code, 'PROVISIONER_IDENTITY_FORBIDDEN');

  // Customer session MUST NOT invoke execution stop
  const custRes = await managed({
    action: 'status',
    organizationId: 'org_1',
    headers: { authorization: 'Bearer customer-token' },
  });
  assert.equal(custRes.status, 403);

  // Content field rejected
  const contentRes = await managed({
    action: 'suspend',
    organizationId: 'org_1',
    headers: { authorization: 'Bearer stop-token' },
    body: { reason: 'test', requestKey: 'k2', messages: ['hello'] },
  });
  assert.equal(contentRes.status, 403);
  assert.equal((contentRes.body.error as { code: string }).code, 'CONTENT_ACCESS_FORBIDDEN');

  // Managed stop operator succeeds
  const okManaged = await managed({
    action: 'suspend',
    organizationId: 'org_1',
    headers: { authorization: 'Bearer stop-token' },
    body: { reason: 'incident-42', requestKey: 'k3' },
  });
  assert.equal(okManaged.status, 200);
  assert.equal(okManaged.body.state, 'suspended');

  // Local installation-operator route works in self_hosted mode with dedicated credential
  const localStore = createInMemoryExecutionApprovalStore();
  const local = createInstallationOperatorExecutionStopHandler({
    store: localStore,
    audience: 'local-installation',
    getInstallationMode: async () => 'self_hosted',
    verifyInstallationOperator: async ({ token }) => {
      if (token === 'local-op') return { subject: 'local-admin', purpose: 'execution_stop' };
      if (token === 'api-key') return { subject: 'svc', purpose: 'api_key' };
      return null;
    },
  });

  const apiKeyRes = await local({
    action: 'suspend',
    organizationId: 'org_local',
    headers: { authorization: 'Bearer api-key' },
    body: { reason: 'local test', requestKey: 'lk1' },
  });
  assert.equal(apiKeyRes.status, 403);

  const okLocal = await local({
    action: 'suspend',
    organizationId: 'org_local',
    headers: { authorization: 'Bearer local-op' },
    body: { reason: 'maintenance stop', requestKey: 'lk2' },
  });
  assert.equal(okLocal.status, 200);
  assert.equal(okLocal.body.state, 'suspended');
});
