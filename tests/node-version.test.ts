import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

const workflow = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8')

test('runs CI on the Node major documented for Vercel', () => {
  const deploymentGuide = readFileSync(new URL('../docs/DEPLOY.md', import.meta.url), 'utf8')
  const ciMajor = workflow.match(/^\s+node-version:\s*['"]?(\d+)/m)?.[1]
  const vercelMajor = deploymentGuide.match(/\*\*Node\.js Version\*\* is \*\*(\d+)\.x\*\*/)?.[1]

  expect(vercelMajor).toBeDefined()
  expect(ciMajor).toBe(vercelMajor)
})

test('runs the same CI workflow on pull requests and pushes to main', () => {
  expect(workflow).toMatch(/^on:\r?\n  pull_request:\r?\n  push:\r?\n    branches:\r?\n      - main\s*$/m)
})
