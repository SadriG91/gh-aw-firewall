import execa from 'execa';
import { getLocalDockerEnv } from './docker-host';
import { logger } from './logger';

/**
 * Reports whether `docker info` SecurityOptions describe a rootless daemon.
 * @internal Exported for testing
 */
export function securityOptionsAreRootless(securityOptions: unknown): boolean {
  return Array.isArray(securityOptions)
    && securityOptions.some(option => typeof option === 'string' && /^name=rootless(?:,|$)/.test(option));
}

/**
 * Reports whether the local Docker daemon runs rootless.
 *
 * A rootless daemon maps container root to the user running it and every other
 * container UID to a subordinate ID, so a container started with the runner's
 * UID writes files the runner cannot read. Any failure to ask reads as rootful,
 * which keeps today's behaviour.
 */
export async function isRootlessDockerDaemon(): Promise<boolean> {
  try {
    const result = await execa('docker', ['info', '--format', '{{json .SecurityOptions}}'], {
      env: getLocalDockerEnv(),
      reject: false,
      timeout: 10_000,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (result.exitCode !== 0) return false;
    return securityOptionsAreRootless(JSON.parse(result.stdout));
  } catch (error) {
    logger.debug('Could not determine whether the Docker daemon is rootless:', error);
    return false;
  }
}

/**
 * The compose `user` for an AWF sidecar that writes artifacts the runner reads
 * back. Under a rootless daemon the runner's own UID maps to a subordinate ID,
 * so the sidecar runs as container root instead; the sidecars already drop
 * every capability and set no-new-privileges.
 */
export function sidecarUser(dockerRootless: boolean | undefined, uid: string, gid: string): string {
  return dockerRootless ? '0:0' : `${uid}:${gid}`;
}
