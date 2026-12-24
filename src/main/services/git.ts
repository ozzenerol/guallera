import { execFile } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import type { GitStatus, Workspace } from '../../shared/types'

export async function getGitStatus(workspace: Workspace): Promise<GitStatus> {
  try {
    const root = realpathSync(resolve(workspace.rootPath))
    const [branchOutput, statusOutput] = await Promise.all([
      runGit(root, ['branch', '--show-current']),
      runGit(root, ['status', '--porcelain']),
    ])
    let branch = branchOutput.trim()
    if (!branch) {
      try {
        branch = (await runGit(root, ['rev-parse', '--short', 'HEAD'])).trim()
      } catch {
        branch = 'HEAD'
      }
    }
    return { branch, dirty: statusOutput.trim().length > 0 }
  } catch {
    // Workspaces do not have to be git repositories.
    return { branch: '', dirty: false }
  }
}

function runGit(cwd: string, args: string[]): Promise<string> {
  return new Promise((resolveOutput, reject) => {
    execFile(
      'git',
      args,
      { cwd, encoding: 'utf8', timeout: 5_000, maxBuffer: 1024 * 1024 },
      (error, stdout) => {
        if (error) {
          reject(error)
        } else {
          resolveOutput(stdout)
        }
      },
    )
  })
}
