import {beforeEach, expect, it, vi} from 'vitest';
import {act, render, screen, waitFor, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {ResourceApplicationPanel, canApplyResourcePlan} from './ResourceApplicationPanel';
import {applyManifestDeployment, observeManifestPrerequisites, planManifestDeployment, ensureClientCompatibility,
  type ClientSummary, type ManifestDeploymentPlan, type RegistryResource} from '../../api/deploy';
vi.mock('../../api/deploy', async original => ({...await original<typeof import('../../api/deploy')>(),
  planManifestDeployment: vi.fn(), applyManifestDeployment: vi.fn(), observeManifestPrerequisites: vi.fn(), ensureClientCompatibility: vi.fn()}));
const clients: ClientSummary[] = ['codex', 'claude'].map(id => ({id, displayName: id, defaultSurface: 'cli', detection: {commands: [id], userRoot: `~/.${id}`}, capabilities: []}));
const resource: RegistryResource = {id: 'review', kind: 'agents', displayName: 'Review', scope: {type: 'global'}, providedTools: [], requiredTools: [], references: []};
const plan: ManifestDeploymentPlan = {planId: 'apply-review', kind: 'apply', automatic: true, expiresAt: '2099-01-01', blocked: [],
  operations: [{assetId: 'review', clientId: 'codex', operation: 'CREATE', reason: 'PLANNED', target: '/home/.codex/agents/review.toml'}]};
beforeEach(() => {
  vi.clearAllMocks(); vi.mocked(planManifestDeployment).mockResolvedValue(plan);
  vi.mocked(ensureClientCompatibility).mockResolvedValue({});
  vi.mocked(applyManifestDeployment).mockResolvedValue({transactionId: 'applied', applied: []});
});
const mount = (props: Partial<Parameters<typeof ResourceApplicationPanel>[0]> = {}) => render(<ResourceApplicationPanel resource={resource} clients={clients} scope="global" onChanged={vi.fn()} {...props} />);
it('automatically compares the same resource for every client without applying or requiring status buttons', async () => {
  vi.mocked(planManifestDeployment).mockImplementation(async input => input.clientId === 'codex' ? plan : {...plan, operations: [{...plan.operations[0], operation: 'SKIP'}]});
  mount();
  expect(await screen.findByText('미적용')).toBeInTheDocument(); expect(await screen.findByText('적용됨')).toBeInTheDocument();
  expect(planManifestDeployment).toHaveBeenCalledTimes(2);
  expect(planManifestDeployment).toHaveBeenCalledWith(expect.objectContaining({clientId: 'claude', selectedAssetIds: ['review'], scope: 'global'}));
  expect(applyManifestDeployment).not.toHaveBeenCalled(); expect(observeManifestPrerequisites).not.toHaveBeenCalled();
  expect(screen.getByText(/실제 실행 여부는 별도 확인/)).toBeInTheDocument();
});
it('waits for automatic compatibility and replans before applying an updated client', async () => {
  const user = userEvent.setup();
  vi.mocked(planManifestDeployment).mockResolvedValue({...plan, automatic: false, blocked: [{operation: 'BLOCK', target: '', reason: 'CLIENT_PROFILE_UNVERIFIED'}]});
  vi.mocked(ensureClientCompatibility).mockImplementation(async () => {
    vi.mocked(planManifestDeployment).mockResolvedValue({...plan, operations: [{...plan.operations[0], operation: 'SKIP'}]}); return {};
  });
  mount(); await screen.findAllByText('확인 필요');
  await user.click(screen.getByRole('checkbox', {name: 'codex에 적용'}));
  await user.click(screen.getByRole('button', {name: '선택한 클라이언트에 적용'}));
  await waitFor(() => expect(applyManifestDeployment).toHaveBeenCalledOnce());
  expect(ensureClientCompatibility).toHaveBeenCalledExactlyOnceWith('codex', ['agents-global']);
  expect(await screen.findByText('적용됨')).toBeInTheDocument();
});
it('refreshes a passing compatibility revision without a manual status action', async () => {
  const view = mount({compatibilityRevision: 'before'}); await screen.findAllByText('미적용');
  vi.mocked(planManifestDeployment).mockResolvedValue({...plan, operations: [{...plan.operations[0], operation: 'SKIP'}]});
  view.rerender(<ResourceApplicationPanel resource={resource} clients={clients} scope="global" onChanged={vi.fn()} compatibilityRevision="after" />);
  expect(await screen.findAllByText('적용됨')).toHaveLength(2); expect(applyManifestDeployment).not.toHaveBeenCalled();
});
it('plans and applies only the selected resource and client in one action then refreshes its status', async () => {
  const user = userEvent.setup(), changed = vi.fn(); mount({onChanged: changed});
  await waitFor(() => expect(planManifestDeployment).toHaveBeenCalledTimes(2));
  await user.click(screen.getByRole('checkbox', {name: 'codex에 적용'}));
  vi.mocked(planManifestDeployment).mockResolvedValueOnce(plan).mockResolvedValueOnce({...plan, operations: [{...plan.operations[0], operation: 'SKIP'}]});
  await user.click(screen.getByRole('button', {name: '선택한 클라이언트에 적용'}));
  expect(await screen.findByText('적용됨')).toBeInTheDocument(); expect(changed).toHaveBeenCalledOnce();
  expect(applyManifestDeployment).toHaveBeenCalledExactlyOnceWith('apply-review');
  expect(planManifestDeployment).toHaveBeenLastCalledWith(expect.objectContaining({clientId: 'codex', selectedAssetIds: ['review']}));
  expect(screen.queryByRole('region', {name: '적용 전 확인'})).not.toBeInTheDocument();
});
it('reveals dependency effects and waits for confirmation before changing another resource', async () => {
  const user = userEvent.setup();
  const dependency = {...plan, operations: [...plan.operations, {...plan.operations[0], assetId: 'docs', target: '/home/.codex/config.toml'}]};
  vi.mocked(planManifestDeployment).mockResolvedValue(dependency); mount();
  await screen.findAllByText('미적용'); await user.click(screen.getByRole('checkbox', {name: 'codex에 적용'}));
  await user.click(screen.getByRole('button', {name: '선택한 클라이언트에 적용'}));
  const review = await screen.findByRole('region', {name: '적용 전 확인'});
  expect(within(review).getByText(/docs · CREATE/)).toBeInTheDocument(); expect(applyManifestDeployment).not.toHaveBeenCalled();
  await user.click(within(review).getByRole('button', {name: '확인한 내용 적용'}));
  await waitFor(() => expect(applyManifestDeployment).toHaveBeenCalledOnce());
});
it('continues the selected client queue through separate reviews for shared settings in other surfaces', async () => {
  const user = userEvent.setup(), changed = vi.fn();
  vi.mocked(planManifestDeployment).mockImplementation(async input => ({...plan, planId: `plan-${input.clientId}`,
    operations: [{...plan.operations[0], affectedTargets: [{clientId: input.clientId!, surface: 'desktop'}]}]}));
  mount({onChanged: changed}); await screen.findAllByText('미적용');
  await user.click(screen.getByRole('checkbox', {name: 'codex에 적용'})); await user.click(screen.getByRole('checkbox', {name: 'claude에 적용'}));
  await user.click(screen.getByRole('button', {name: '선택한 클라이언트에 적용'}));
  expect(await screen.findByText('이후 적용할 클라이언트: claude')).toBeInTheDocument();
  await user.click(screen.getByRole('button', {name: '확인한 내용 적용'}));
  await waitFor(() => expect(applyManifestDeployment).toHaveBeenCalledExactlyOnceWith('plan-codex'));
  await screen.findByRole('region', {name: '적용 전 확인'});
  expect(screen.getByRole('checkbox', {name: 'codex에 적용'})).not.toBeChecked();
  expect(changed).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', {name: '확인한 내용 적용'}));
  await waitFor(() => expect(applyManifestDeployment).toHaveBeenCalledTimes(2));
  expect(applyManifestDeployment).toHaveBeenLastCalledWith('plan-claude');
  await waitFor(() => expect(changed).toHaveBeenCalledOnce());
});
it('fails closed on an invalid status response instead of rendering or applying it', async () => {
  vi.mocked(planManifestDeployment).mockResolvedValue({automatic: true} as ManifestDeploymentPlan);
  mount();
  expect(await screen.findAllByRole('alert')).toHaveLength(2);
  expect(applyManifestDeployment).not.toHaveBeenCalled();
});
it('requires an explicit action for MCP provider discovery and keeps a blocked plan unapplied', async () => {
  const user = userEvent.setup(), blocked: ManifestDeploymentPlan = {...plan, automatic: false, kind: 'scoped-apply',
    execution: {schemaVersion: 1, status: 'requires-observation', scope: 'project', nativePrerequisiteCount: 1, providerDiscoveryRequired: true}};
  vi.mocked(planManifestDeployment).mockResolvedValue(blocked); mount();
  await screen.findAllByText('확인 필요'); await user.click(screen.getByRole('checkbox', {name: 'codex에 적용'}));
  await user.click(screen.getByRole('button', {name: '선택한 클라이언트에 적용'}));
  const review = await screen.findByRole('region', {name: '적용 전 확인'});
  expect(observeManifestPrerequisites).not.toHaveBeenCalled(); expect(within(review).getByRole('button', {name: '확인한 내용 적용'})).toBeDisabled();
  vi.mocked(observeManifestPrerequisites).mockResolvedValue({...blocked, automatic: true, execution: {...blocked.execution!, status: 'ready'}});
  await user.click(within(review).getByRole('button', {name: '필요한 MCP 도구 목록 확인'}));
  await waitFor(() => expect(observeManifestPrerequisites).toHaveBeenCalledWith({planId: 'apply-review', observeProviders: true}));
  expect(applyManifestDeployment).not.toHaveBeenCalled();
});
it('reports matching scoped files separately from the unobserved runtime prerequisite', async () => {
  const scoped: ManifestDeploymentPlan = {...plan, kind: 'scoped-apply', readOnly: true, automatic: false,
    operations: [{...plan.operations[0], assetId: 'review,other', operation: 'SKIP'}], blocked: [{operation: 'BLOCK', target: '', reason: 'DEPENDENCY_NATIVE_PREREQUISITES_UNVERIFIED'}],
    execution: {schemaVersion: 1, scope: 'project', status: 'requires-observation', nativePrerequisiteCount: 1, providerDiscoveryRequired: false}};
  vi.mocked(planManifestDeployment).mockResolvedValue(scoped); mount();
  expect(await screen.findAllByText('적용됨')).toHaveLength(2);
  expect(canApplyResourcePlan(scoped)).toBe(false);
  expect(canApplyResourcePlan({...scoped, automatic: true, execution: {...scoped.execution!, status: 'ready'}})).toBe(true);
  expect(applyManifestDeployment).not.toHaveBeenCalled();
});
it('preserves successful clients and reports partial failure when applying multiple clients', async () => {
  const user = userEvent.setup(), changed = vi.fn(); mount({onChanged: changed});
  await screen.findAllByText('미적용');
  await user.click(screen.getByRole('checkbox', {name: 'codex에 적용'})); await user.click(screen.getByRole('checkbox', {name: 'claude에 적용'}));
  vi.mocked(applyManifestDeployment).mockResolvedValueOnce({transactionId: 'codex-done', applied: []}).mockRejectedValueOnce(new Error('설정이 외부에서 변경되었습니다.'));
  await user.click(screen.getByRole('button', {name: '선택한 클라이언트에 적용'}));
  expect(await screen.findByRole('status')).toHaveTextContent('1개 클라이언트에 적용');
  expect(screen.getByRole('alert')).toHaveTextContent('외부에서 변경'); expect(changed).toHaveBeenCalledOnce();
});
it('does not apply a late plan after switching resources or show the old status in the new resource', async () => {
  let resolve!: (value: ManifestDeploymentPlan) => void;
  const pending = new Promise<ManifestDeploymentPlan>(done => {resolve = done;});
  const user = userEvent.setup(), view = mount(); await screen.findAllByText('미적용');
  vi.mocked(planManifestDeployment).mockReturnValueOnce(pending);
  await user.click(screen.getByRole('checkbox', {name: 'codex에 적용'})); await user.click(screen.getByRole('button', {name: '선택한 클라이언트에 적용'}));
  view.rerender(<ResourceApplicationPanel resource={{...resource, id: 'next'}} clients={clients} scope="global" onChanged={vi.fn()} />);
  await act(async () => resolve(plan)); expect(applyManifestDeployment).not.toHaveBeenCalled();
});
it('disables applying unsaved definitions and rejects preview, ownership, and shared-path plans', async () => {
  const user = userEvent.setup(); mount({definitionPending: true});
  await user.click(screen.getByRole('checkbox', {name: 'codex에 적용'}));
  expect(screen.getByRole('button', {name: '선택한 클라이언트에 적용'})).toBeDisabled();
  expect(canApplyResourcePlan({...plan, kind: 'scoped-preview'})).toBe(false);
  expect(canApplyResourcePlan({...plan, kind: 'scoped-apply'})).toBe(false);
  expect(canApplyResourcePlan({...plan, kind: 'rollback'})).toBe(false);
  expect(canApplyResourcePlan({...plan, readOnly: true})).toBe(false);
  expect(canApplyResourcePlan({...plan, dependencyProtection: {schemaVersion: 1, scope: 'global', status: 'blocked', registeredProjects: 1, issues: []}})).toBe(false);
  expect(canApplyResourcePlan({...plan, operations: [{...plan.operations[0], target: '/home/.agents/skills/review'}]})).toBe(false);
  expect(canApplyResourcePlan({...plan, operations: [{...plan.operations[0], previousTargets: ['/home/.agents/skills/review']}]})).toBe(false);
});
