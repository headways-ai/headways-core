import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export type CommandRunner = (
  file: string,
  args: string[],
  options?: { env?: NodeJS.ProcessEnv },
) => Promise<void>;

export const execCommand: CommandRunner = async (file, args, options = {}) => {
  await execFileAsync(file, args, {
    env: options.env ?? process.env,
    maxBuffer: 32 * 1024 * 1024,
  });
};
