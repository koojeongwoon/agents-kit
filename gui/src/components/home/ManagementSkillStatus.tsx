import {useEffect, useState} from 'react';
import {apiFetch} from '../../api/client';

interface Registration {id: string; target: string; status: string; code?: string; clients: {id: string; displayName: string; surfaces: string[]}[];}
interface Installation {schemaVersion: 1; status: string; target: string; code?: string; startupErrorCode?: string; clientSelectionRequired: false; registrations?: Registration[];}
const registrationState = (status: string) => status === 'installed' ? '등록됨' : status === 'not-installed' ? '미등록' : '확인 필요';
export function ManagementSkillStatus() {
  const [installation, setInstallation] = useState<Installation | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let current = true;
    apiFetch('/api/management-skill').then(async response => {
      const result = await response.json();
      if (!response.ok || result.schemaVersion !== 1 || result.clientSelectionRequired !== false || typeof result.target !== 'string') throw new Error('Installation status unavailable');
      if (current) setInstallation(result);
    }).catch(() => {if (current) setError(true);});
    return () => {current = false;};
  }, []);
  return <section aria-label="공용 관리 스킬" className="rounded-2xl border border-slate-200 p-6 dark:border-slate-800">
    <h2 className="font-bold">Agent Kit 관리 스킬</h2>
    <p className="mt-2 text-sm">{error ? '등록 상태를 조회하지 못했습니다.' : !installation ? '등록 상태 확인 중…' : installation.status === 'installed' ? '공용 전역 스킬 등록됨' : '관리 스킬 등록 확인 필요'}</p>
    <p className="mt-2 text-xs text-slate-500">클라이언트 선택 없이 각 공식 전역 경로에 자동 등록합니다. 경로를 공유하는 앱·CLI는 함께 사용할 수 있습니다.</p>
    {installation && <details className="mt-3 text-xs text-slate-500"><summary>등록 위치·세부 상태</summary>
      {installation.registrations?.length ? <ul className="mt-2 space-y-3">{installation.registrations.map(registration => <li key={registration.id}>
        <p>{registration.clients.map(client => client.displayName).join(' · ')} · {registrationState(registration.status)}</p>
        <p>{registration.clients.map(client => `${client.displayName}: ${client.surfaces.join(' · ')}`).join(' / ')}</p>
        <p className="break-all">{registration.target}</p>
        {registration.code && <p>{registration.code}</p>}
      </li>)}</ul> : <p className="mt-2 break-all">{installation.target}</p>}
      <p className="mt-3">스킬을 클라이언트에서 읽었는지와 실제 실행 여부는 별도 확인이 필요합니다. Claude Chat·Cowork는 계정 등록 방식으로 관리합니다.</p>
      {(installation.code || installation.startupErrorCode) && <p className="mt-2">{installation.code || installation.startupErrorCode} · 기존 파일을 보존했습니다. CLI의 setup으로 확인할 수 있습니다.</p>}
    </details>}
  </section>;
}
