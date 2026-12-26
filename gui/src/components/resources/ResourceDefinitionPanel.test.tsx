import {beforeEach, expect, it, vi} from 'vitest';
import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {ResourceDefinitionPanel} from './ResourceDefinitionPanel';
import {applyManifestEdit, fetchManifestResource, planManifestEdit} from '../../api/deploy';

vi.mock('../../api/deploy', async original => ({...await original<typeof import('../../api/deploy')>(),
  fetchManifestResource: vi.fn(), planManifestEdit: vi.fn(), applyManifestEdit: vi.fn()}));
const asset = {id: 'review', kind: 'agents', displayName: 'Review', scope: {type: 'project' as const, projectName: 'work', key: 'project:work'},
  nativeName: 'reviewer', definition: {schemaVersion: 1, description: 'Review code', instructions: 'Check changes', model: {preferred: 'keep-model'}},
  uses: {skills: [{schemaVersion: 1, kitId: 'shared', scope: {type: 'global'}, kind: 'skills', assetId: 'check'}]}};
beforeEach(() => {
  vi.clearAllMocks(); vi.mocked(fetchManifestResource).mockResolvedValue({resource: asset});
  vi.mocked(planManifestEdit).mockResolvedValue({planId: 'edit', expiresAt: '', preconditionHash: '', mutations: []});
  vi.mocked(applyManifestEdit).mockResolvedValue({success: true, hash: 'saved'});
});
it('saves a resource inline in one action and preserves the complete definition and qualified dependencies', async () => {
  const user = userEvent.setup(), saved = vi.fn(), dirty = vi.fn();
  render(<ResourceDefinitionPanel assetId="review" kind="agents" scope="project" projectName="work" projectPath="/work" onSaved={saved} onDirtyChange={dirty} />);
  const name = await screen.findByRole('textbox', {name: '리소스 이름'});
  expect(screen.getByText('세부 정의 · 도구·의존성·옵션').closest('details')).not.toHaveAttribute('open');
  await user.clear(name); await user.type(name, 'Updated review');
  expect(dirty).toHaveBeenLastCalledWith(true);
  await user.click(screen.getByRole('button', {name: '정의 저장'}));
  await waitFor(() => expect(saved).toHaveBeenCalledWith('review'));
  expect(planManifestEdit).toHaveBeenCalledWith({scope: 'project', projectName: 'work', projectPath: '/work',
    mutations: [{type: 'update', kind: 'agents', assetId: 'review', asset: {...asset, displayName: 'Updated review'}}]});
  expect(applyManifestEdit).toHaveBeenCalledWith('edit');
  expect(dirty).toHaveBeenLastCalledWith(false);
});
it('creates a resource in the chosen scope without staging or a second save action', async () => {
  const user = userEvent.setup(), saved = vi.fn();
  render(<ResourceDefinitionPanel kind="skills" scope="project" projectName="work" projectPath="/work" onSaved={saved} />);
  await user.type(await screen.findByRole('textbox', {name: '리소스 ID'}), 'check');
  await user.type(screen.getByRole('textbox', {name: '리소스 원본 위치'}), 'skills/check');
  await user.click(screen.getByRole('button', {name: '정의 저장'}));
  await waitFor(() => expect(saved).toHaveBeenCalledWith('check'));
  expect(planManifestEdit).toHaveBeenCalledWith(expect.objectContaining({mutations: [expect.objectContaining({type: 'create', assetId: 'check',
    asset: {id: 'check', kind: 'skills', source: 'skills/check', definition: {schemaVersion: 1, format: 'agent-skills'}, scope: {type: 'project', projectName: 'work'}}})]}));
});
it('does not apply an invalid identity change or a rejected plan', async () => {
  const user = userEvent.setup();
  render(<ResourceDefinitionPanel assetId="review" kind="agents" scope="project" projectName="work" onSaved={vi.fn()} />);
  const json = await screen.findByRole('textbox', {name: '리소스 전체 정의'});
  fireEvent.change(json, {target: {value: JSON.stringify({...asset, id: 'another'})}});
  await user.click(screen.getByRole('button', {name: '정의 저장'}));
  expect(screen.getByRole('alert')).toHaveTextContent('ID·종류·범위');
  expect(planManifestEdit).not.toHaveBeenCalled();
  fireEvent.change(json, {target: {value: JSON.stringify({...asset, displayName: 'New'})}});
  vi.mocked(planManifestEdit).mockRejectedValueOnce(new Error('다른 자원이 참조 중입니다.'));
  await user.click(screen.getByRole('button', {name: '정의 저장'}));
  expect(await screen.findByRole('alert')).toHaveTextContent('다른 자원이 참조 중');
  expect(applyManifestEdit).not.toHaveBeenCalled();
});
