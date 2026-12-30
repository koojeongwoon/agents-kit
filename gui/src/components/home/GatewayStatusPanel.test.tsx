import {fireEvent, render, screen} from '@testing-library/react';
import {expect, it, vi} from 'vitest';
import {GatewayStatusPanel} from './GatewayStatusPanel';
import {fetchGatewayStatus} from '../../api/gateway';

vi.mock('../../api/gateway', () => ({fetchGatewayStatus: vi.fn()}));

it('requires an explicit check and keeps app, configuration and authorization separate', async () => {
  const read = vi.mocked(fetchGatewayStatus);
  read.mockResolvedValueOnce({schemaVersion: 1, connectionId: 'tools-gateway', checkedAt: Date.now(), metadata: 'recognized',
    clients: [{surface: 'cli', configuration: 'conflict', reason: 'native_config'},
      {surface: 'desktop', configuration: 'detected', reason: 'unsupported_surface'}],
    deviceRequiredTools: 'blocked', authentication: 'unverified', policyEnforcement: 'unverified', deviceRegistration: 'unverified'
  }).mockRejectedValueOnce(new Error('private error'));
  render(<GatewayStatusPanel />);
  expect(read).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', {name: '회사 연결 점검'}));
  expect(await screen.findByText('같은 이름의 다른 연결')).toBeInTheDocument();
  expect(screen.getByText('설정 발견 · 적용 미확인')).toBeInTheDocument();
  expect(screen.getByText(/기기 증명이 필요한 도구/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', {name: '다시 점검'}));
  expect(await screen.findByRole('alert')).toHaveTextContent('점검을 마치지 못했습니다');
  expect(screen.queryByText(/private|기업용 연결 정보 확인/)).not.toBeInTheDocument();
});
