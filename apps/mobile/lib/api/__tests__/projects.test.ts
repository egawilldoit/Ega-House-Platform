/**
 * Unit tests for the mobile project API wrappers (lib/api/projects.ts).
 * A fake @ega/api-client is injected through the test seam, so the suite
 * proves the wrappers delegate to the right client method, pass arguments
 * through, and normalize errors — with zero network access.
 */
import type {
  ApiResult,
  CreateProjectResponse,
  ProjectFormValues,
  ProjectIdentityReadModel,
  ProjectMutationResponse,
  ProjectStatus,
  ProjectsReadModel,
} from '@ega/api-client';
import { setMobileEgaApiClientForTesting } from '@/lib/api/ega';
import {
  archiveMobileProject,
  createMobileProject,
  getMobileProjectBySlug,
  listMobileProjects,
  unarchiveMobileProject,
  updateMobileProjectStatus,
} from '@/lib/api/projects';

const PROJECTS_READ_MODEL: ProjectsReadModel = {
  projects: [
    {
      id: 'p-1',
      name: 'Launch',
      slug: 'launch',
      description: null,
      status: 'active',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z',
      taskCount: 2,
      completedTaskCount: 1,
      progressPercent: 50,
      statusCounts: [{ status: 'done', count: 1 }],
      recentTasks: [],
    },
  ],
  summary: { total: 1, active: 1, completed: 0, archived: 0 },
};

const PROJECT_IDENTITY: ProjectIdentityReadModel = {
  project: {
    id: 'p-1',
    name: 'Launch',
    slug: 'launch',
    description: null,
    status: 'active',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
  },
  goals: [{ id: 'g-1', title: 'Ship v1', projectId: 'p-1', health: null, nextStep: null }],
};

const PROJECT_FORM_VALUES: ProjectFormValues = {
  name: 'Launch',
  slug: 'launch',
  description: '',
};

function makeFakeProjectsApi() {
  return {
    list: jest.fn(async (): Promise<ApiResult<ProjectsReadModel>> => ({ ok: true as const, data: PROJECTS_READ_MODEL })),
    getBySlug: jest.fn(async (): Promise<ApiResult<ProjectIdentityReadModel>> => ({ ok: true as const, data: PROJECT_IDENTITY })),
    create: jest.fn(async (): Promise<ApiResult<CreateProjectResponse>> => ({ ok: true as const, data: { ok: true, values: PROJECT_FORM_VALUES } })),
    updateStatus: jest.fn(async (): Promise<ApiResult<ProjectMutationResponse>> => ({ ok: true as const, data: { ok: true } })),
    archive: jest.fn(async (): Promise<ApiResult<ProjectMutationResponse>> => ({ ok: true as const, data: { ok: true } })),
    unarchive: jest.fn(async (): Promise<ApiResult<ProjectMutationResponse>> => ({ ok: true as const, data: { ok: true } })),
    remove: jest.fn(async (): Promise<ApiResult<{ ok: true }>> => ({ ok: true as const, data: { ok: true as const } })),
    getPurgePreview: jest.fn(),
    purge: jest.fn(),
  };
}

function makeWave2Apis() {
  return {
    tasks: {
      list: jest.fn(), get: jest.fn(), create: jest.fn(), update: jest.fn(), archive: jest.fn(), unarchive: jest.fn(),
      createReminder: jest.fn(), cancelReminder: jest.fn(), setRecurrence: jest.fn(), clearRecurrence: jest.fn(), pin: jest.fn(), unpin: jest.fn(), listComments: jest.fn(), createComment: jest.fn(), updateComment: jest.fn(), deleteComment: jest.fn(), toggleCommentReaction: jest.fn(),
    },
    inbox: {
      list: jest.fn(), get: jest.fn(), create: jest.fn(), update: jest.fn(), archive: jest.fn(), restore: jest.fn(), convert: jest.fn(),
    },
    today: {
      assignBlockTask: jest.fn(),
      unassignBlockTask: jest.fn(),
      updateBlockStatus: jest.fn(),
      createMeeting: jest.fn(),
      get: jest.fn(), plan: jest.fn(), remove: jest.fn(), updateStatus: jest.fn(), clearCompleted: jest.fn(),
    },
    operator: {
      create: jest.fn(), revise: jest.fn(), approve: jest.fn(), apply: jest.fn(), dismiss: jest.fn(), get: jest.fn(), list: jest.fn(),
    },
    weeklyReview: {
      get: jest.fn(),
    },
    healthSnapshot: {
      getSnapshot: jest.fn(),
    },
    friction: {
      radar: jest.fn(),
    },
    timeContext: {
      get: jest.fn(),
      set: jest.fn(),
    },
    notifications: {
      list: jest.fn(), unreadCount: jest.fn(), markRead: jest.fn(), markOpened: jest.fn(), markAllRead: jest.fn(), registerDevice: jest.fn(), unregisterDevice: jest.fn(), preferences: jest.fn(), updatePreferences: jest.fn(), settings: jest.fn(), updateSettings: jest.fn(),
    },
    expenses: {
      list: jest.fn(), create: jest.fn(), get: jest.fn(), update: jest.fn(), remove: jest.fn(),
    },
    money: { state: jest.fn(), closeDay: jest.fn(), rolloverPreview: jest.fn(), rollover: jest.fn(), createPeriod: jest.fn(), updateSettings: jest.fn(), listMovements: jest.fn(), createMovement: jest.fn(), getMovement: jest.fn(), updateMovement: jest.fn(), getBudgetPlan: jest.fn(), saveBudgetPlan: jest.fn(), setAllocation: jest.fn(), recordCoffeeVisit: jest.fn(), listCoffeeVisits: jest.fn(), deleteCoffeeVisit: jest.fn(), getCoffeeWindow: jest.fn(), classifyExpense: jest.fn() },
    obligations: { list: jest.fn(), create: jest.fn(), summary: jest.fn(), get: jest.fn(), update: jest.fn(), transition: jest.fn(), pay: jest.fn(), correctPayment: jest.fn(), undoPayment: jest.fn(), listTemplates: jest.fn(), createTemplate: jest.fn(), getTemplate: jest.fn(), updateTemplate: jest.fn(), generate: jest.fn() },
    checkins: { get: jest.fn(), save: jest.fn() },
  };
}

describe('mobile project API wrappers', () => {
  let fakeProjects: ReturnType<typeof makeFakeProjectsApi>;

  beforeEach(() => {
    fakeProjects = makeFakeProjectsApi();
    setMobileEgaApiClientForTesting({
      health: jest.fn(),
      auth: {
        login: jest.fn(),
        refresh: jest.fn(),
        logout: jest.fn(),
      },
      timer: {
        switch: jest.fn(),
        workspace: jest.fn(),
        start: jest.fn(),
        stop: jest.fn(),
      },
      projects: fakeProjects,
      goals: {
        list: jest.fn(),
        create: jest.fn(),
        updateStatus: jest.fn(),
        updateHealth: jest.fn(),
        updateNextStep: jest.fn(),
        archive: jest.fn(),
        unarchive: jest.fn(),
      },
      ...makeWave2Apis(),
    });
  });

  afterEach(() => {
    setMobileEgaApiClientForTesting(null);
  });

  it('listMobileProjects delegates to projects.list and returns the read model', async () => {
    const result = await listMobileProjects('archived');
    expect(fakeProjects.list).toHaveBeenCalledWith('archived');
    expect(result).toEqual(PROJECTS_READ_MODEL);
  });

  it('listMobileProjects forwards an omitted view', async () => {
    await listMobileProjects();
    expect(fakeProjects.list).toHaveBeenCalledWith(undefined);
  });

  it('getMobileProjectBySlug delegates to projects.getBySlug', async () => {
    const result = await getMobileProjectBySlug('launch');
    expect(fakeProjects.getBySlug).toHaveBeenCalledWith('launch');
    expect(result).toEqual(PROJECT_IDENTITY);
  });

  it('createMobileProject delegates and returns the echoed form values', async () => {
    const input = { name: 'Launch', slug: 'launch', description: null };
    const result = await createMobileProject(input);
    expect(fakeProjects.create).toHaveBeenCalledWith(input);
    expect(result).toEqual(PROJECT_FORM_VALUES);
  });

  it('updateMobileProjectStatus delegates with the id and status', async () => {
    const status: ProjectStatus = 'done';
    await updateMobileProjectStatus('p-1', status);
    expect(fakeProjects.updateStatus).toHaveBeenCalledWith('p-1', status);
  });

  it('archive and unarchive delegate to their endpoints', async () => {
    await archiveMobileProject('p-1');
    await unarchiveMobileProject('p-1');
    expect(fakeProjects.archive).toHaveBeenCalledWith('p-1');
    expect(fakeProjects.unarchive).toHaveBeenCalledWith('p-1');
  });

  it('throws the server message when the client returns an error', async () => {
    fakeProjects.list.mockResolvedValueOnce({
      ok: false as const,
      error: { code: 'UNAUTHENTICATED', message: 'Authentication required.', status: 401 },
    } as ApiResult<ProjectsReadModel>);
    await expect(listMobileProjects()).rejects.toThrow('Authentication required.');
  });
});
