import {afterEach, expect, it, vi} from 'vitest';
import {act, render, renderHook, screen} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {ClientCompatibilityStatus} from './ClientCompatibilityStatus';
import {useCompatibilityStatus, type CompatibilityStatusData} from '../../hooks/useCompatibilityStatus';
const status: CompatibilityStatusData = {schemaVersion: 1, enabled: true, checking: false, revision: 'build-one', clients: [
  {clientId: 'antigravity', installed: true, version: '1.5.99', features: [{capabilityId: 'skills-global', status: 'running'}]}
]};
afterEach(() => {vi.restoreAllMocks(); vi.useRealTimers();});
it('shows automatic progress and reveals feature states without a verification button', async () => {
  const user = userEvent.setup(); render(<ClientCompatibilityStatus status={status} />);
  expect(screen.getByRole('status')).toHaveTextContent('호환성 확인 중');
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
  await user.click(screen.getByText('클라이언트별 확인 상태'));
  expect(screen.getByText('skills-global · 검증 중')).toBeInTheDocument();
});
it('polls read-only status and exposes an activation revision without a manual refresh', async () => {
  vi.useFakeTimers();
  const fetch = vi.spyOn(window, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify(status)))
    .mockResolvedValue(new Response(JSON.stringify({...status, revision: 'build-two'})));
  const view = renderHook(() => useCompatibilityStatus());
  await act(async () => {await vi.advanceTimersByTimeAsync(0);});
  expect(view.result.current?.revision).toBe('build-one');
  await act(async () => {await vi.advanceTimersByTimeAsync(15000);});
  expect(view.result.current?.revision).toBe('build-two');
  expect(fetch).toHaveBeenCalledTimes(2); expect(fetch).toHaveBeenLastCalledWith('/api/compatibility', {});
  view.unmount(); await act(async () => {await vi.advanceTimersByTimeAsync(30000);}); expect(fetch).toHaveBeenCalledTimes(2);
});
