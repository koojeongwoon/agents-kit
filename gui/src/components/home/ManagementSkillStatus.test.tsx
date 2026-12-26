import {afterEach, expect, it, vi} from 'vitest';
import {render, screen, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {ManagementSkillStatus} from './ManagementSkillStatus';
afterEach(() => vi.restoreAllMocks());
it('shows the shared installation without asking for client selection or mutating anything', async () => {
  const fetch = vi.spyOn(window, 'fetch').mockResolvedValue(new Response(JSON.stringify({schemaVersion: 1, status: 'installed', target: '/home/.agents/skills/agent-kit', clientSelectionRequired: false})));
  render(<ManagementSkillStatus />);
  expect(await screen.findByText('공용 전역 스킬 등록됨')).toBeInTheDocument();
  expect(fetch).toHaveBeenCalledExactlyOnceWith('/api/management-skill', {});
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});
it('reports an ownership conflict as requiring attention and preserves the existing skill', async () => {
  vi.spyOn(window, 'fetch').mockResolvedValue(new Response(JSON.stringify({schemaVersion: 1, status: 'blocked', code: 'MANAGEMENT_SKILL_MODIFIED', target: '/home/.agents/skills/agent-kit', clientSelectionRequired: false})));
  render(<ManagementSkillStatus />);
  expect(await screen.findByText('관리 스킬 등록 확인 필요')).toBeInTheDocument();
  expect(screen.getByText(/기존 파일을 보존했습니다/)).toBeInTheDocument();
});
it('groups shared paths and reveals app and CLI readers only in installation details', async () => {
  const user = userEvent.setup();
  const registrations = [
    {id: 'codex', target: '/home/.agents/skills/agent-kit', status: 'installed', clients: [
      {id: 'codex', displayName: 'Codex', surfaces: ['CLI', '데스크톱 로컬', 'IDE 확장']},
      {id: 'gemini-cli', displayName: 'Gemini CLI', surfaces: ['CLI']}]},
    {id: 'claude-code', target: '/home/.claude/skills/agent-kit', status: 'installed', clients: [
      {id: 'claude-code', displayName: 'Claude Code', surfaces: ['CLI', '데스크톱 Code 로컬']}]},
    {id: 'antigravity', target: '/home/.gemini/config/skills/agent-kit', status: 'installed', clients: [
      {id: 'antigravity', displayName: 'Antigravity', surfaces: ['앱', 'CLI', 'IDE']}]}];
  vi.spyOn(window, 'fetch').mockResolvedValue(new Response(JSON.stringify({schemaVersion: 1, status: 'installed', target: registrations[0].target, registrations, clientSelectionRequired: false})));
  render(<ManagementSkillStatus />);
  await screen.findByText('공용 전역 스킬 등록됨');
  expect(screen.getByText('등록 위치·세부 상태').closest('details')).not.toHaveAttribute('open');
  await user.click(screen.getByText('등록 위치·세부 상태'));
  expect(screen.getByText('등록 위치·세부 상태').closest('details')).toHaveAttribute('open');
  const groups = within(screen.getByRole('list')).getAllByRole('listitem');
  expect(groups).toHaveLength(3);
  expect(within(groups[0]).getByText('Codex · Gemini CLI · 등록됨')).toBeInTheDocument();
  expect(within(groups[1]).getByText(/데스크톱 Code 로컬/)).toBeInTheDocument();
  expect(within(groups[2]).getByText('Antigravity: 앱 · CLI · IDE')).toBeInTheDocument();
  expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  expect(screen.getByText(/Claude Chat·Cowork는 계정 등록/)).toBeInTheDocument();
});
it('does not report a partial installation as completely registered', async () => {
  vi.spyOn(window, 'fetch').mockResolvedValue(new Response(JSON.stringify({schemaVersion: 1, status: 'partial', target: '/home/.agents/skills/agent-kit', clientSelectionRequired: false})));
  render(<ManagementSkillStatus />);
  expect(await screen.findByText('관리 스킬 등록 확인 필요')).toBeInTheDocument();
  expect(screen.queryByText('공용 전역 스킬 등록됨')).not.toBeInTheDocument();
});
