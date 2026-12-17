import { execFileSync } from 'node:child_process'
import { cp, mkdir, rm } from 'node:fs/promises'
import path from 'node:path'

const root = process.cwd()
const source = path.join(root, 'server')
const stage = path.join(root, '.stage', 'server')
const entries = ['client.js', 'package.json', 'package-lock.json', '.npmrc', 'src']

await rm(stage, { recursive: true, force: true })
await mkdir(stage, { recursive: true })
for (const entry of entries) {
  await cp(path.join(source, entry), path.join(stage, entry), { recursive: true })
}

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'
execFileSync(npm, ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], {
  cwd: stage,
  stdio: 'inherit',
})

console.log(`[stage-server] ready at ${stage}`)
