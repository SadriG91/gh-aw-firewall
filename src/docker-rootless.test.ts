import { isRootlessDockerDaemon, securityOptionsAreRootless, sidecarUser } from './docker-rootless';
import { mockExecaFn } from './test-helpers/mock-execa.test-utils';

// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('execa', () => require('./test-helpers/mock-execa.test-utils').execaMockFactory());

describe('securityOptionsAreRootless', () => {
  it.each([
    [['name=seccomp,profile=builtin', 'name=rootless', 'name=cgroupns'], true],
    [['name=rootless,foo=bar'], true],
    [['name=seccomp,profile=default', 'name=selinux'], false],
    [['name=userns'], false],
    [['name=rootlessish'], false],
    [[], false],
    [null, false],
    [[42], false],
  ])('reads %j as rootless=%s', (options, expected) => {
    expect(securityOptionsAreRootless(options)).toBe(expected);
  });
});

describe('isRootlessDockerDaemon', () => {
  beforeEach(() => mockExecaFn.mockReset());

  it('asks docker info for SecurityOptions', async () => {
    mockExecaFn.mockResolvedValue({ exitCode: 0, stdout: '["name=seccomp,profile=builtin","name=rootless"]' });
    await expect(isRootlessDockerDaemon()).resolves.toBe(true);
    expect(mockExecaFn).toHaveBeenCalledWith('docker', ['info', '--format', '{{json .SecurityOptions}}'], expect.any(Object));
  });

  it.each([
    ['docker info fails', { exitCode: 1, stdout: '' }],
    ['the output is not JSON', { exitCode: 0, stdout: 'not json' }],
  ])('reads a rootful daemon when %s', async (_label, result) => {
    mockExecaFn.mockResolvedValue(result);
    await expect(isRootlessDockerDaemon()).resolves.toBe(false);
  });

  it('reads a rootful daemon when docker cannot be run', async () => {
    mockExecaFn.mockRejectedValue(new Error('spawn docker ENOENT'));
    await expect(isRootlessDockerDaemon()).resolves.toBe(false);
  });
});

describe('sidecarUser', () => {
  it.each([
    [undefined, '1001:1001'],
    [false, '1001:1001'],
    [true, '0:0'],
  ])('dockerRootless=%s runs the sidecar as %s', (rootless, user) => {
    expect(sidecarUser(rootless, '1001', '1001')).toBe(user);
  });
});
