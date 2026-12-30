import {useState} from 'react';
import {fetchGatewayStatus, type GatewayStatus} from '../../api/gateway';

const metadata = {
  recognized: '기업용 연결 정보 확인', unsupported: '기업용 연결 정보 없음',
  unavailable: 'Gateway 응답 없음', invalid: '연결 정보 불일치'
};
const configuration = {
  matched: '연결 주소 일치', missing: '연결 설정 없음', disabled: '연결 꺼짐',
  conflict: '같은 이름의 다른 연결', detected: '설정 발견 · 적용 미확인', unverified: '설정 미확인'
};
function guidance(client: GatewayStatus['clients'][number]) {
  if (client.reason === 'unsupported_surface') return '앱에서 MCP 연결을 별도로 확인하세요.';
  if (client.reason === 'unreviewed_build') return '검증된 CLI 빌드를 찾지 못했습니다. 호환성을 확인하세요.';
  if (client.reason === 'inventory_unavailable') return '설정을 읽지 못했습니다. 설치 상태를 확인하세요.';
  switch (client.configuration) {
    case 'matched': return '주소만 확인했습니다. 호출할 때 Gateway가 권한을 확인합니다.';
    case 'missing': return '관리자에게 회사 연결의 배포 여부를 문의하세요.';
    case 'disabled': return '회사 연결이 필요한 경우 MCP 설정에서 사용 여부를 확인하세요.';
    case 'conflict': return '기존 연결은 유지됩니다. 관리자와 연결 대상을 확인하세요.';
    default: return '연결 설정의 출처와 추가 옵션을 확인하세요.';
  }
}

export function GatewayStatusPanel() {
  const [result, setResult] = useState<GatewayStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  async function check() {
    setResult(null); setError(false); setLoading(true);
    try { setResult(await fetchGatewayStatus()); }
    catch { setError(true); }
    finally { setLoading(false); }
  }
  return (
    <section aria-label="회사 도구 연결" className="rounded-3xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900/60 dark:[&_.text-slate-500]:text-slate-300">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold">회사 도구 연결</h2>
          <p className="mt-1 text-xs leading-5 text-slate-500">Codex 공통 설정과 Tools Gateway의 공개 연결 정보를 확인합니다.<br />
            로그인하거나 설정을 바꾸지 않습니다.</p>
        </div>
        <button type="button" disabled={loading} onClick={check}
          className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold disabled:opacity-50 dark:border-slate-700">
          {loading ? '연결 확인 중…' : result ? '다시 점검' : '회사 연결 점검'}
        </button>
      </div>
      <div aria-live="polite">
        {error && <p role="alert" className="mt-3 text-sm text-amber-600">점검을 마치지 못했습니다. 잠시 후 다시 시도하세요.</p>}
        {result && <>
          <p className="mt-4 text-sm font-semibold">{metadata[result.metadata]}</p>
          {result.metadata === 'recognized' && <a className="mt-1 inline-block text-sm text-blue-600 underline dark:text-blue-300"
            href="https://tools-gateway.lynply.com/enterprise" target="_blank" rel="noreferrer">Gateway에서 내 도구와 차단 이력 확인</a>}
          {result.metadata !== 'recognized' && <p className="mt-1 text-xs text-slate-500">
            {result.metadata === 'unavailable' ? '네트워크를 확인한 뒤 다시 점검하세요.' : '관리자에게 Gateway 버전과 조직 설정을 문의하세요.'}
          </p>}
          <dl className="mt-4 grid gap-3 sm:grid-cols-2">
            {result.clients.map(client => <div key={client.surface} className="rounded-xl bg-slate-50 p-4 dark:bg-slate-800">
              <dt className="text-xs font-semibold text-slate-500">{client.surface === 'cli' ? 'Codex CLI' : 'Codex 데스크톱'}</dt>
              <dd className="mt-1 text-sm font-bold">{configuration[client.configuration]}</dd>
              <dd className="mt-1 text-xs leading-5 text-slate-500">{guidance(client)}</dd>
            </div>)}
          </dl>
          <p className="mt-4 text-xs leading-5 text-slate-500">이 점검으로 로그인, 기기 등록, 정책 적용 여부는 확인할 수 없습니다.
            기기 증명이 필요한 도구는 현재 사용할 수 없습니다.</p>
          <p className="mt-1 text-xs text-slate-500">점검 시각 {new Date(result.checkedAt).toLocaleString('ko-KR')}</p>
        </>}
      </div>
    </section>
  );
}
