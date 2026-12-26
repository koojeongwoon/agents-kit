import type {CompatibilityStatusData} from '../../hooks/useCompatibilityStatus';

const labels: Record<string, string> = {supported: '지원됨', passed: '자동 검증 통과', running: '검증 중', pending: '자동 확인 대기',
  failed: '검증 실패', 'waiting-auth': '클라이언트 로그인 대기', 'recovery-required': '복원 확인 필요', 'not-installed': '설치되지 않음'};
export function ClientCompatibilityStatus({status}: {status?: CompatibilityStatusData}) {
  if (!status) return null;
  const running = status.clients.some(client => client.features.some(feature => feature.status === 'running'));
  const attention = status.code || status.clients.some(client => client.features.some(feature => feature.status === 'recovery-required'));
  return <section aria-label="자동 호환성 확인" className="mb-5 rounded-2xl border border-slate-200 px-5 py-3 text-sm dark:border-slate-800">
    <p role="status">{attention ? '클라이언트 호환성 복원 확인 필요' : !status.enabled ? '클라이언트 자동 호환성 확인 준비 중' : running ? '클라이언트 업데이트 호환성 확인 중…' : '클라이언트 자동 호환성 확인 사용 중'}</p>
    <details className="mt-2 text-xs text-slate-500"><summary>클라이언트별 확인 상태</summary>
      <p className="mt-2">업데이트를 감지해 기능별로 검증하고, 통과한 기능을 자동 활성화합니다. 검증에는 기존 클라이언트 로그인을 사용합니다.</p>
      <ul className="mt-2 space-y-3">{status.clients.map(client => <li key={client.clientId}>
        <p>{client.clientId} {client.version || (client.installed ? '새 버전 확인 중' : '미설치')}</p>
        <ul>{client.features.map(feature => <li key={feature.capabilityId}>{feature.capabilityId} · {labels[feature.status] || feature.status}
          {feature.reason && feature.status !== 'passed' && ` · ${feature.reason}`}
          {feature.nextRetryAt && ` · 자동 재시도 ${new Date(feature.nextRetryAt).toLocaleString()}`}
        </li>)}</ul>
      </li>)}</ul>
      {status.code && <p>{status.code}</p>}
    </details>
  </section>;
}
