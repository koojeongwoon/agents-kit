import {useEffect, useRef, useState} from 'react';
import {applyManifestDeployment, observeManifestPrerequisites, planManifestDeployment, ensureClientCompatibility,
  type ClientSummary, type ManifestDeploymentPlan, type RegistryResource, type ResourceActionContext} from '../../api/deploy';
import {isSharedSkillPath} from '../../domain/resource-presentation';

interface ClientState {plan?: ManifestDeploymentPlan; error?: string; busy?: boolean;}
interface ClientOptions {surface?: string; clientVersion?: string;}
export function canApplyResourcePlan(plan: ManifestDeploymentPlan) {
  return plan.automatic && (!plan.readOnly || plan.kind === 'scoped-apply') && ['apply', 'scoped-apply'].includes(plan.kind)
    && (plan.kind !== 'scoped-apply' || plan.execution?.status === 'ready') && (!plan.execution || plan.execution.status === 'ready')
    && plan.dependencyProtection?.status !== 'blocked' && (!plan.dependencyTransition || plan.execution?.status === 'ready')
    && !plan.operations.some(operation => operation.previewOnly || [operation.target, ...(operation.previousTargets || [])].some(isSharedSkillPath));
}
function needsReview(plan: ManifestDeploymentPlan, assetId: string, clientId: string, surface?: string) {
  return plan.operations.some(operation => operation.operation !== 'SKIP' && (
    (operation.assetId && operation.assetId !== assetId) || operation.changes?.some(change => change.assetId !== assetId)
    || operation.affectedTargets?.some(target => target.clientId !== clientId || target.surface !== surface)
    || /DELETE|REMOVE|RESTORE|MIGRATE/.test(operation.operation)))
    || plan.skillDistributions?.some(distribution => distribution.exposure.readers.some(reader => reader.clientId !== clientId || reader.surface !== surface));
}
function status(state: ClientState | undefined, assetId: string) {
  if (!state || state.busy) return '확인 중…';
  if (state.error) return '확인 필요';
  const plan = state.plan;
  if (!plan || plan.kind === 'scoped-preview') return '확인 필요';
  const own = plan.operations.filter(operation => operation.assetId?.split(',').includes(assetId) || operation.changes?.some(change => change.assetId === assetId));
  const filesCurrent = own.length > 0 && own.every(operation => operation.operation === 'SKIP');
  const observationPending = plan.kind === 'scoped-apply' && plan.execution?.status === 'requires-observation'
    && plan.dependencyProtection?.status !== 'blocked' && plan.blocked.every(item => item.reason === 'DEPENDENCY_NATIVE_PREREQUISITES_UNVERIFIED');
  if (filesCurrent && (canApplyResourcePlan(plan) || observationPending)) return '적용됨';
  if (!canApplyResourcePlan(plan)) return '확인 필요';
  if (!own.length) return '적용 근거 없음';
  return own.some(operation => operation.operation === 'CREATE') ? '미적용' : '변경 있음';
}
const reasons: Record<string, string> = {
  MANIFEST_TARGET_DISABLED: '이 클라이언트가 적용 대상으로 등록되지 않았습니다.',
  INVALID_DEPLOYMENT_SELECTION: '이 리소스가 클라이언트의 적용 대상에 포함되지 않았습니다.',
  INVALID_SCOPED_DEPLOYMENT_SELECTION: '이 리소스가 클라이언트의 적용 대상에 포함되지 않았습니다.',
  CLIENT_VERSION_REQUIRED: '클라이언트 버전을 입력하세요.',
  CLIENT_PROFILE_UNVERIFIED: '이 버전의 적용 지원을 확인할 수 없습니다.',
  CLIENT_RESOURCE_PROFILE_UNVERIFIED: '이 리소스 옵션의 적용 지원을 확인할 수 없습니다.'
};
const errorText = (cause: unknown) => {
  const error = cause as {code?: string; message?: string};
  return reasons[error?.code || ''] || error?.message || '적용 상태를 확인하지 못했습니다.';
};

export function ResourceApplicationPanel({resource, clients, scope, projectName = '', projectPath = '', revision = 0, compatibilityRevision, definitionPending = false, onChanged}: {
  resource: RegistryResource; clients: ClientSummary[]; revision?: number; onChanged: () => void;
  definitionPending?: boolean;
  compatibilityRevision?: string;
} & ResourceActionContext) {
  const [states, setStates] = useState<Record<string, ClientState>>({});
  const [options, setOptions] = useState<Record<string, ClientOptions>>({});
  const [selected, setSelected] = useState<string[]>([]);
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [failures, setFailures] = useState<Record<string, string>>({});
  const [review, setReview] = useState<{clientId: string; plan: ManifestDeploymentPlan; remaining: string[]} | null>(null);
  const generation = useRef(0);
  const clientRequests = useRef<Record<string, number>>({});
  const clientKey = JSON.stringify(clients.map(client => [client.id, client.defaultSurface]));
  useEffect(() => {setFailures({}); setMessage(''); setSelected([]);}, [resource.id, scope, projectName, projectPath]);
  const context = {scope, projectName, projectPath};
  const request = (clientId: string) => ({...context, clientId, selectedAssetIds: [resource.id],
    surface: options[clientId]?.surface || clients.find(client => client.id === clientId)?.defaultSurface,
    clientVersion: options[clientId]?.clientVersion?.trim() || undefined});
  const loadPlan = async (clientId: string) => {
    const plan = await planManifestDeployment(request(clientId));
    if (!plan || typeof plan.planId !== 'string' || typeof plan.automatic !== 'boolean' || !Array.isArray(plan.operations) || !Array.isArray(plan.blocked)) {
      throw new Error('적용 상태 응답을 확인할 수 없습니다. 다시 조회하세요.');
    }
    return plan;
  };
  useEffect(() => {
    const current = ++generation.current;
    const requests = Object.fromEntries(clients.map(client => [client.id, (clientRequests.current[client.id] || 0) + 1]));
    clientRequests.current = {...requests};
    setStates({}); setReview(null);
    setBusy(false);
    if (scope === 'project' && !projectPath.trim()) {
      setStates(Object.fromEntries(clients.map(client => [client.id, {error: '프로젝트 경로를 선택하면 적용 상태를 확인합니다.'}])));
      return () => {generation.current++;};
    }
    const timer = window.setTimeout(() => {
      clients.forEach(client => {
        if (clientRequests.current[client.id] !== requests[client.id]) return;
        loadPlan(client.id).then(plan => {
          if (generation.current === current && clientRequests.current[client.id] === requests[client.id]) setStates(previous => ({...previous, [client.id]: {plan}}));
        }).catch(cause => {
          if (generation.current === current && clientRequests.current[client.id] === requests[client.id]) setStates(previous => ({...previous, [client.id]: {error: errorText(cause)}}));
        });
      });
    }, 200);
    return () => {window.clearTimeout(timer); generation.current++;};
  }, [resource.id, scope, projectName, projectPath, revision, compatibilityRevision, refresh, clientKey, JSON.stringify(options)]);

  const apply = async (clientIds: string[], approved?: {clientId: string; plan: ManifestDeploymentPlan}) => {
    if (busy || definitionPending) return;
    const current = generation.current;
    clientIds.forEach(clientId => {clientRequests.current[clientId] = (clientRequests.current[clientId] || 0) + 1;});
    setBusy(true); setMessage(''); setReview(null);
    let applied = 0;
    let waitingForReview = false;
    try {
      for (const [index, clientId] of clientIds.entries()) {
        if (generation.current !== current) break;
        setFailures(previous => {const next = {...previous}; delete next[clientId]; return next;});
        setStates(previous => ({...previous, [clientId]: {...previous[clientId], busy: true}}));
        try {
          let plan = approved?.clientId === clientId ? approved.plan : await loadPlan(clientId);
          if (generation.current !== current) break;
          if (approved?.clientId !== clientId && plan.blocked.some(item => ['CLIENT_VERSION_REQUIRED', 'CLIENT_PROFILE_UNVERIFIED', 'CLIENT_BINARY_UNVERIFIED'].includes(item.reason))) {
            await ensureClientCompatibility(clientId, [`${resource.kind === 'mcpServers' ? 'mcp' : resource.kind}-${scope}`]);
            if (generation.current !== current) break;
            plan = await loadPlan(clientId);
          }
          if (plan.execution?.status === 'requires-observation' && !plan.execution.providerDiscoveryRequired) {
            plan = await observeManifestPrerequisites({planId: plan.planId, observeProviders: false});
            if (generation.current !== current) break;
          }
          setStates(previous => ({...previous, [clientId]: {plan}}));
          if (!canApplyResourcePlan(plan) || (approved?.clientId !== clientId && needsReview(plan, resource.id, clientId, request(clientId).surface))) {
            waitingForReview = true; setReview({clientId, plan, remaining: clientIds.slice(index + 1)}); break;
          }
          await applyManifestDeployment(plan.planId);
          applied++;
          if (generation.current !== current) break;
          setSelected(previous => previous.filter(id => id !== clientId));
          const updated = await loadPlan(clientId);
          if (generation.current === current) setStates(previous => ({...previous, [clientId]: {plan: updated}}));
        } catch (cause) {
          if (generation.current === current) {
            setStates(previous => ({...previous, [clientId]: {error: errorText(cause)}}));
            setFailures(previous => ({...previous, [clientId]: errorText(cause)}));
          }
        }
      }
      if (generation.current === current && applied) {
        setMessage(`${applied}개 클라이언트에 적용했습니다.`); if (!waitingForReview) onChanged();
      }
    } finally {if (generation.current === current) setBusy(false);}
  };
  const inspectProviders = async () => {
    if (!review || busy) return;
    const current = generation.current; setBusy(true);
    try {
      const plan = await observeManifestPrerequisites({planId: review.plan.planId, observeProviders: true});
      if (generation.current === current) {setReview({...review, plan}); setStates(previous => ({...previous, [review.clientId]: {plan}}));}
    } catch (cause) {if (generation.current === current) setStates(previous => ({...previous, [review.clientId]: {error: errorText(cause)}}));}
    finally {if (generation.current === current) setBusy(false);}
  };
  return <section aria-label="클라이언트 적용" className="resource-application">
    <div className="resource-section-heading"><div><h3>클라이언트 적용</h3><p>{definitionPending ? '작성 중인 정의를 먼저 저장하세요.' : '사용할 클라이언트를 선택하고 적용하세요.'}</p></div><button className="resource-primary" disabled={busy || definitionPending || !selected.length || (scope === 'project' && !projectPath.trim())} onClick={() => void apply(selected)}>{busy ? '확인·적용 중…' : '선택한 클라이언트에 적용'}</button></div>
    {message && <p role="status">{message}</p>}
    <div className="resource-client-list">{clients.map(client => {
      const state = failures[client.id] ? {...states[client.id], error: failures[client.id]} : states[client.id];
      const label = failures[client.id] ? '적용 실패' : status(state, resource.id);
      return <div className="resource-client" key={client.id}>
        <label><input type="checkbox" aria-label={`${client.displayName}에 적용`} checked={selected.includes(client.id)} disabled={busy} onChange={event => setSelected(previous => event.target.checked ? [...previous, client.id] : previous.filter(id => id !== client.id))} /><strong>{client.displayName}</strong></label>
        <span className={`resource-state${label === '적용됨' ? ' resource-state-applied' : ''}`}>{label}</span>
        <details className="resource-inline-details" open={failures[client.id] ? true : undefined}><summary>상태·설정 상세</summary>
          {state?.error && <p role="alert">{state.error}</p>}
          {client.surfaces && <label>실행 환경<select aria-label={`${client.displayName} 실행 환경`} disabled={busy} value={options[client.id]?.surface || client.defaultSurface} onChange={event => setOptions(previous => ({...previous, [client.id]: {surface: event.target.value}}))}>{client.surfaces.map(surface => <option key={surface.id} value={surface.id}>{surface.displayName}</option>)}</select></label>}
          <label>버전<input aria-label={`${client.displayName} 버전`} disabled={busy} placeholder="자동 확인" value={options[client.id]?.clientVersion || ''} onChange={event => setOptions(previous => ({...previous, [client.id]: {...previous[client.id], clientVersion: event.target.value}}))} /></label>
          {state?.plan?.blocked.map((item, index) => <p key={index}>{reasons[item.reason] || item.reason}</p>)}
          {state?.plan?.execution?.status === 'requires-observation' && <p>파일 비교와 별도로 클라이언트 실행 전제를 확인해야 합니다.</p>}
          {state?.plan?.operations.map((item, index) => <p className="resource-operation" key={index}>{item.assetId || resource.id} · {item.operation} · {item.target}</p>)}
        </details>
      </div>;
    })}</div>
    {review && <section className="resource-review" aria-label="적용 전 확인"><h4>추가 확인이 필요합니다</h4>
      <p>{clients.find(client => client.id === review.clientId)?.displayName || review.clientId} · 이 리소스의 의존 자원과 같은 설정을 사용하는 환경도 함께 확인하세요.</p>
      {review.plan.blocked.map((item, index) => <p key={index}>{reasons[item.reason] || item.reason}</p>)}
      {review.plan.operations.map((item, index) => <p className="resource-operation" key={index}>{item.assetId || resource.id} · {item.operation} · {item.target}{item.affectedTargets?.length ? ` · ${item.affectedTargets.map(target => `${target.clientId}/${target.surface}`).join(', ')}` : ''}</p>)}
      {review.plan.skillDistributions?.map(distribution => <p key={`${distribution.assetId}:${distribution.clientId}`}>{distribution.assetId} · 함께 읽는 환경: {distribution.exposure.readers.map(reader => `${reader.clientId}/${reader.surface || ''}`).join(', ')}</p>)}
      {review.plan.execution?.providerDiscoveryRequired && <button disabled={busy} onClick={() => void inspectProviders()}>필요한 MCP 도구 목록 확인</button>}
      {review.remaining.length > 0 && <p>이후 적용할 클라이언트: {review.remaining.map(id => clients.find(client => client.id === id)?.displayName || id).join(', ')}</p>}
      <button disabled={busy} onClick={() => {setReview(null);onChanged();}}>닫기</button>
      <button className="resource-primary" disabled={busy || definitionPending || !canApplyResourcePlan(review.plan)} onClick={() => void apply([review.clientId, ...review.remaining], review)}>확인한 내용 적용</button>
    </section>}
    <p className="resource-hint">적용 상태는 현재 정의와 파일·설정을 비교한 결과입니다. 클라이언트의 실제 실행 여부는 별도 확인이 필요합니다.</p>
    <details className="resource-inline-details"><summary>상태 다시 확인</summary><button disabled={busy} onClick={() => {setFailures({});setRefresh(value => value + 1);}}>적용 상태 새로고침</button></details>
  </section>;
}
