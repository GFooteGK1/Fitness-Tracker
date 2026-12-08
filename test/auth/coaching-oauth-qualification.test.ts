import { describe, expect, it } from 'vitest'
import { coachingOAuthDiscovery } from '../../app/lib/auth/coaching-oauth'

const production = 'https://auolnfwetmfcwhtvakzy.supabase.co'
const isolation = 'https://rwcbrkirzwjrfrvmfvxk.supabase.co'
const environment = {
  SOCIUS_MCP_ENABLED: 'true',
  SOCIUS_MCP_ORIGIN: 'https://www.sociusfit.com',
  NEXT_PUBLIC_SUPABASE_URL: isolation,
  VERCEL_ENV: 'preview',
  VERCEL_PROJECT_ID: 'prj_5jRJfMjTjvzKYdZnYZA3dxtnbe5f',
  VERCEL_BRANCH_URL: 'socius-monthly-review-qualification-test.vercel.app',
}

describe('isolated monthly review OAuth discovery', () => {
  it('binds the designated staging preview to its own Supabase issuer and exact branch resource', () => {
    expect(coachingOAuthDiscovery(environment)).toMatchObject({
      issuer: `${isolation}/auth/v1`,
      resource: `https://${environment.VERCEL_BRANCH_URL}/api/mcp`,
    })
  })

  it.each([
    { NEXT_PUBLIC_SUPABASE_URL: production },
    { VERCEL_ENV: 'production' },
    { VERCEL_PROJECT_ID: 'other-project' },
    { VERCEL_BRANCH_URL: 'www.sociusfit.com' },
    { VERCEL_BRANCH_URL: 'preview.vercel.app/path' },
    { SOCIUS_MCP_ENABLED: 'false' },
  ])('rejects the staging setup when its boundary does not match %j', patch => {
    expect(() => coachingOAuthDiscovery({ ...environment, ...patch })).toThrow('Socius connection is not configured')
  })

  it('preserves only the pinned production issuer for the existing connection', () => {
    const env = { ...environment, VERCEL_PROJECT_ID: 'original', VERCEL_ENV: 'production' }
    expect(() => coachingOAuthDiscovery(env)).toThrow('Socius connection is not configured')
    expect(coachingOAuthDiscovery({ ...env, NEXT_PUBLIC_SUPABASE_URL: production })).toMatchObject({
      issuer: `${production}/auth/v1`,
      resource: 'https://www.sociusfit.com/api/mcp',
    })
  })
})
