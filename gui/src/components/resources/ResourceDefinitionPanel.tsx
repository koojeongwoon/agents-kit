import {useEffect, useState} from 'react';
import {applyManifestEdit, fetchManifestResource, planManifestEdit, type ManifestResource, type ResourceActionContext} from '../../api/deploy';

interface ResourceDefinitionPanelProps extends ResourceActionContext {
  assetId?: string;
  kind: string;
  onSaved: (assetId: string) => void;
  onDirtyChange?: (dirty: boolean) => void;
  onClose?: () => void;
}

export function ResourceDefinitionPanel({assetId, kind, scope, projectName = '', projectPath = '', onSaved, onClose, onDirtyChange}: ResourceDefinitionPanelProps) {
  const [original, setOriginal] = useState<Record<string, any> | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  useEffect(() => {
    let current = true;
    setOriginal(null); setText(''); setError(''); setMessage(''); setBusy(true);
    const load = assetId
      ? fetchManifestResource({assetId, scope, projectName, projectPath}).then(result => result.resource)
      : Promise.resolve({id: '', kind, scope: {type: scope, ...(scope === 'project' ? {projectName} : {})},
          ...(kind === 'skills' || kind === 'instructions' ? {source: '', definition: {schemaVersion: 1, format: kind === 'skills' ? 'agent-skills' : 'markdown'}}
            : kind === 'agents' ? {definition: {schemaVersion: 1, permissions: 'client-default', description: '', instructions: ''}}
            : kind === 'mcpServers' ? {command: '', args: []}
            : {enables: {agents: [], skills: [], workflows: []}, policy: {allow: {capabilities: []}, deny: {capabilities: []}}})});
    load.then(resource => {
      if (current) {setOriginal(resource); setText(JSON.stringify(resource, null, 2));}
    }).catch(cause => {if (current) setError(cause instanceof Error ? cause.message : '정의를 불러오지 못했습니다.');})
      .finally(() => {if (current) setBusy(false);});
    return () => {current = false;};
  }, [assetId, kind, scope, projectName, projectPath]);
  useEffect(() => {onDirtyChange?.(!!original && text !== JSON.stringify(original, null, 2));}, [original, text, onDirtyChange]);

  let draft: Record<string, any> | null = null;
  try {const parsed = JSON.parse(text); if (parsed && !Array.isArray(parsed) && typeof parsed === 'object') draft = parsed;} catch { /* Show invalid JSON when saving. */ }
  const change = (values: Record<string, unknown>) => {
    if (!draft) return;
    setText(JSON.stringify({...draft, ...values}, null, 2)); setMessage(''); setError('');
  };
  const save = async () => {
    if (!draft || !original) {setError('올바른 JSON 형식의 리소스 정의가 필요합니다.'); return;}
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(draft.id || '')) {setError('ID는 영문 소문자·숫자·하이픈으로 입력하세요.'); return;}
    if (draft.kind !== kind || JSON.stringify(draft.scope) !== JSON.stringify(original.scope) || (assetId && draft.id !== assetId)) {
      setError('리소스 ID·종류·범위는 고급 정의에서 변경할 수 없습니다.'); return;
    }
    setBusy(true); setError(''); setMessage('');
    try {
      const plan = await planManifestEdit({scope, projectName, projectPath, mutations: [{type: assetId ? 'update' : 'create', kind,
        assetId: draft.id, asset: draft as ManifestResource}]});
      await applyManifestEdit(plan.planId);
      setOriginal(draft); setMessage('정의를 저장했습니다. 아래에서 클라이언트에 적용하세요.'); onSaved(draft.id);
    } catch (cause) {setError(cause instanceof Error ? cause.message : '정의를 저장하지 못했습니다.');}
    finally {setBusy(false);}
  };
  const fields = draft || original;
  const fileSource = typeof fields?.source === 'string';
  return <section aria-label="리소스 정의" className="resource-definition">
    <div className="resource-section-heading"><div><h3>{assetId ? '정의' : '새 리소스 정의'}</h3><p>한 번 저장한 정의를 여러 클라이언트에 적용합니다.</p></div>{onClose && <button disabled={busy} onClick={onClose}>취소</button>}</div>
    {error && <p role="alert">{error}</p>}{message && <p role="status">{message}</p>}
    {!original && busy && <p role="status">정의를 불러오는 중…</p>}
    {fields && <fieldset disabled={busy || !draft} className="resource-definition-fields">
      {!assetId && <label>ID<input aria-label="리소스 ID" value={fields.id || ''} onChange={event => change({id: event.target.value})} placeholder="예: review" /></label>}
      <label>이름<input aria-label="리소스 이름" value={fields.displayName || ''} onChange={event => change({displayName: event.target.value})} placeholder={fields.id || '리소스 이름'} /></label>
      {fileSource && <label>원본 위치<input aria-label="리소스 원본 위치" value={fields.source || ''} onChange={event => change({source: event.target.value})} placeholder={kind === 'skills' ? 'skills/review' : `${kind}/review.md`} /></label>}
      {kind === 'mcpServers' && !fields.definition && <>
        <label>실행 명령<input aria-label="MCP 실행 명령" value={fields.command || ''} onChange={event => change({command: event.target.value})} placeholder="npx" /></label>
        <label>인수 · 한 줄에 하나<textarea aria-label="MCP 실행 인수" rows={3} value={(fields.args || []).join('\n')} onChange={event => change({args: event.target.value.split('\n')})} placeholder="-y&#10;@example/mcp-server" /></label>
        <label>원격 주소<input aria-label="MCP 원격 주소" value={fields.url || ''} onChange={event => change({url: event.target.value})} placeholder="https://…" /></label>
      </>}
      {kind === 'mcpServers' && fields.definition && <>
        {fields.definition.transport === 'stdio' && <>
          <label>실행 명령 ID<input aria-label="MCP 실행 명령 ID" value={fields.definition.executableId || ''} onChange={event => change({definition: {...fields.definition, executableId: event.target.value}})} /></label>
          <label>인수 · 한 줄에 하나<textarea aria-label="MCP 실행 인수" rows={3} value={(fields.definition.args || []).join('\n')} onChange={event => change({definition: {...fields.definition, args: event.target.value.split('\n')}})} /></label>
        </>}
        {fields.definition.transport === 'http' && <label>원격 주소 ID<input aria-label="MCP 원격 주소 ID" value={fields.definition.endpointId || ''} onChange={event => change({definition: {...fields.definition, endpointId: event.target.value}})} /></label>}
      </>}
      {fields.definition && typeof fields.definition === 'object' && <>
        {'description' in fields.definition && <label>설명<input aria-label="리소스 설명" value={fields.definition.description || ''} onChange={event => change({definition: {...fields.definition, description: event.target.value}})} /></label>}
        {typeof fields.definition.instructions === 'string' && <label className="resource-field-wide">지침<textarea aria-label="리소스 지침" rows={6} value={fields.definition.instructions} onChange={event => change({definition: {...fields.definition, instructions: event.target.value}})} /></label>}
      </>}
    </fieldset>}
    {original && <>
      <details className="resource-inline-details"><summary>세부 정의 · 도구·의존성·옵션</summary><textarea aria-label="리소스 전체 정의" disabled={busy} rows={14} value={text} onChange={event => {setText(event.target.value); setMessage('');}} /></details>
      <button className="resource-primary" disabled={busy || text === JSON.stringify(original, null, 2)} onClick={() => void save()}>{busy ? '저장 중…' : '정의 저장'}</button>
    </>}
  </section>;
}
