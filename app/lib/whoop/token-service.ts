/**
 * WHOOP Token Service
 *
 * Manages WHOOP OAuth tokens with encryption:
 * - Store encrypted tokens in database
 * - Retrieve and decrypt tokens
 * - Refresh expired access tokens
 * - Validate token expiration
 * - Check token validity
 * - Initialize connection on app startup
 * - Delete tokens on disconnect
 */

import { createServerClient } from '../auth/supabase-server';
import { encryptTokens, decryptTokens } from './encryption';
import { refreshAccessToken as refreshTokenAPI } from './api-client';
import type { WhoopTokens, TokenValidationResult } from '../types/whoop';
import type { SupabaseClient } from '@supabase/supabase-js';
import { isWhoopTimingOwner } from './timing-owner';

const RENEW_BEFORE_MS = 5 * 60_000;
const CLAIM_MS = 30_000;

class TokenError extends Error {}
class RenewalFailed extends TokenError {}

async function readGrant(client: SupabaseClient, userId: string) {
  const { data, error } = await client.from('whoop_tokens')
    .select('id,user_id,access_token_encrypted,refresh_token_encrypted,expires_at,scope,updated_at')
    .eq('user_id', userId).single();
  if (error || !data || data.user_id !== userId) {
    throw new TokenError('No WHOOP tokens found for user');
  }
  const tokens = decryptTokens(data.access_token_encrypted, data.refresh_token_encrypted);
  const expiresAt = new Date(data.expires_at);
  if (typeof data.expires_at !== 'string' || !Number.isFinite(expiresAt.getTime())
    || typeof tokens.accessToken !== 'string' || !tokens.accessToken
    || typeof tokens.refreshToken !== 'string' || !tokens.refreshToken) {
    throw new TokenError('Invalid stored WHOOP credentials');
  }
  return { row: data, tokens: { ...tokens, expiresAt, scope: data.scope } };
}

type Grant = Awaited<ReturnType<typeof readGrant>>;

// Postgres rechecks these conditions when a waiting UPDATE acquires the row.
// Never put token material in a PostgREST URL. A reconnect writes a new
// expiry and version, and a disconnect removes the row entirely.
function updateGrant(client: SupabaseClient, { row }: Grant, values: Record<string, string>) {
  const query = client.from('whoop_tokens').update(values)
    .eq('user_id', row.user_id).eq('id', row.id).eq('expires_at', row.expires_at);
  return row.updated_at === null
    ? query.is('updated_at', null)
    : query.eq('updated_at', row.updated_at);
}

async function awaitRotation(client: SupabaseClient, userId: string) {
  // Bound waiting for another instance. Never replay its single-use request.
  // Cover the ten-second exchange deadline plus time for persistence.
  for (const delay of [100, 250, 500, 1000, 1500, 2000, 2500, 2500, 2500, 2500]) {
    await new Promise(resolve => setTimeout(resolve, delay));
    const { tokens } = await readGrant(client, userId);
    if (tokens.expiresAt.getTime() - Date.now() >= RENEW_BEFORE_MS) return tokens;
  }
  throw new TokenError('WHOOP renewal in progress. Retry shortly.');
}

async function saveRotation(client: SupabaseClient, grant: Grant, rotated: WhoopTokens) {
  const encrypted = encryptTokens(rotated.accessToken, rotated.refreshToken);
  const values = {
    access_token_encrypted: encrypted.accessTokenEncrypted,
    refresh_token_encrypted: encrypted.refreshTokenEncrypted,
    expires_at: rotated.expiresAt.toISOString(),
    scope: rotated.scope,
    updated_at: new Date().toISOString(),
  };
  // WHOOP has already rotated. Resolve a lost acknowledgement or retry only
  // this exact conditional write, never a second exchange with the old grant.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { data, error } = await updateGrant(client, grant, values).select('user_id').single();
      if (!error && data?.user_id === grant.row.user_id) return;
    } catch { /* Read back before considering a retry. */ }
    const observed = await readGrant(client, grant.row.user_id).catch(() => null);
    // A database outage can affect readback too. The same version guard
    // still prevents a retry from replacing a newer grant or reconnect.
    if (!observed) continue;
    const { row } = observed;
    if (row.id !== grant.row.id) break;
    if (row.refresh_token_encrypted === values.refresh_token_encrypted
      && row.access_token_encrypted === values.access_token_encrypted) return;
    if (row.updated_at !== grant.row.updated_at || row.expires_at !== grant.row.expires_at
      || row.refresh_token_encrypted !== grant.row.refresh_token_encrypted) break;
  }
  throw new TokenError('WHOOP renewal could not be saved');
}

async function currentTokens(client: SupabaseClient, userId: string): Promise<WhoopTokens> {
  try {
    const grant = await readGrant(client, userId);
    const { row, tokens } = grant;
    if (tokens.expiresAt.getTime() - Date.now() >= RENEW_BEFORE_MS) return tokens;

    // A recently touched, still-expiring row is claimed, even across workers.
    // Leave the timestamp after failure to suppress simultaneous retries.
    if (row.updated_at && Date.now() - Date.parse(row.updated_at) < CLAIM_MS) {
      return await awaitRotation(client, userId);
    }
    const { data, error } = await updateGrant(client, grant, { updated_at: new Date().toISOString() })
      .select('user_id,updated_at,refresh_token_encrypted').maybeSingle();
    if (error) throw new TokenError('WHOOP renewal claim failed');
    if (!data) return await awaitRotation(client, userId);
    const claimTime = Date.parse(data.updated_at);
    if (data.user_id !== userId || data.refresh_token_encrypted !== row.refresh_token_encrypted
      || !Number.isFinite(claimTime) || Date.now() - claimTime >= CLAIM_MS - 10_000) {
      throw new TokenError('WHOOP renewal claim changed');
    }

    const rotated = await refreshTokenAPI(tokens.refreshToken).catch(() => {
      throw new RenewalFailed('Failed to refresh WHOOP access token');
    });
    if (!rotated || typeof rotated.accessToken !== 'string' || !rotated.accessToken
      || typeof rotated.refreshToken !== 'string' || !rotated.refreshToken || typeof rotated.scope !== 'string'
      || !(rotated.expiresAt instanceof Date) || !Number.isFinite(rotated.expiresAt.getTime())
      || rotated.expiresAt.getTime() <= Date.now()) {
      throw new TokenError('Invalid WHOOP renewal response');
    }
    await saveRotation(client, { ...grant, row: { ...row, updated_at: data.updated_at } }, rotated);
    return rotated;
  } catch (error) {
    if (error instanceof TokenError) throw error;
    // Do not propagate provider responses, encryption errors or database details.
    throw new TokenError('WHOOP token operation failed');
  }
}

export async function getOwnerCronAccessToken(userId: string, client: SupabaseClient): Promise<string> {
  if (!client || !isWhoopTimingOwner(userId)) {
    throw new Error('Invalid owner WHOOP cron token context');
  }
  return (await currentTokens(client, userId)).accessToken;
}

/**
 * Store WHOOP tokens for a user (encrypted)
 * Uses upsert pattern to handle both insert and update
 */
export async function storeTokens(
  userId: string,
  tokens: WhoopTokens
): Promise<void> {
  const supabase = await createServerClient();

  // Encrypt tokens before storage
  const { accessTokenEncrypted, refreshTokenEncrypted } = encryptTokens(
    tokens.accessToken,
    tokens.refreshToken
  );

  const { error } = await supabase
    .from('whoop_tokens')
    .upsert({
      user_id: userId,
      access_token_encrypted: accessTokenEncrypted,
      refresh_token_encrypted: refreshTokenEncrypted,
      expires_at: tokens.expiresAt.toISOString(),
      scope: tokens.scope,
      updated_at: new Date().toISOString(),
    }, {
      onConflict: 'user_id'
    });

  if (error) {
    throw new Error(`Failed to store WHOOP tokens: ${error.message}`);
  }
}

/**
 * Retrieve and decrypt WHOOP tokens for a user
 * Returns null if no tokens found
 *
 * Requirements: 3.1, 3.2
 */
export async function getTokens(userId: string): Promise<WhoopTokens | null> {
  const supabase = await createServerClient();

  const { data, error } = await supabase
    .from('whoop_tokens')
    .select('*')
    .eq('user_id', userId)
    .single();

  if (error) {
    if (error.code === 'PGRST116') {
      // No rows returned - user hasn't connected WHOOP
      return null;
    }
    throw new Error(`Failed to retrieve WHOOP tokens: ${error.message}`);
  }

  if (!data) {
    return null;
  }

  try {
    // Decrypt tokens
    const { accessToken, refreshToken } = decryptTokens(
      data.access_token_encrypted,
      data.refresh_token_encrypted
    );

    return {
      accessToken,
      refreshToken,
      expiresAt: new Date(data.expires_at),
      scope: data.scope,
    };
  } catch (decryptError) {
    // Decryption failed - tokens may be corrupted
    console.error('Failed to decrypt WHOOP tokens:', decryptError);
    // A temporary key or storage failure must not disconnect the account.
    return null;
  }
}

/**
 * Delete all WHOOP tokens for a user
 * Called when user disconnects WHOOP
 */
export async function deleteTokens(userId: string): Promise<void> {
  const supabase = await createServerClient();

  const { error } = await supabase
    .from('whoop_tokens')
    .delete()
    .eq('user_id', userId);

  if (error) {
    throw new Error(`Failed to delete WHOOP tokens: ${error.message}`);
  }

  // Also clear sync status
  await supabase
    .from('whoop_sync_status')
    .update({
      status: 'idle',
      last_sync_at: null,
      next_sync_at: null,
      error_message: null,
    })
    .eq('user_id', userId);
}

/**
 * Refresh an expired access token using the refresh token
 * Automatically stores the new tokens
 */
export async function refreshAccessToken(userId: string): Promise<WhoopTokens> {
  const client = await createServerClient();
  try {
    return await currentTokens(client, userId);
  } catch (error) {
    if (error instanceof RenewalFailed) {
      await client.from('whoop_sync_status').upsert({
        user_id: userId,
        status: 'error',
        error_message: 'WHOOP renewal failed. Retry sync shortly.',
        updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id' });
    }
    throw error;
  }
}

/**
 * Validate tokens and check expiration status
 * Returns validation result with recommendations
 */
export async function validateTokens(
  userId: string
): Promise<TokenValidationResult> {
  const tokens = await getTokens(userId);

  if (!tokens) {
    return {
      valid: false,
      needsRefresh: false,
      expired: true,
    };
  }

  const now = new Date();
  const expiresAt = new Date(tokens.expiresAt);
  const timeUntilExpiry = expiresAt.getTime() - now.getTime();

  // Token is expired
  if (timeUntilExpiry <= 0) {
    return {
      valid: false,
      needsRefresh: true,
      expired: true,
    };
  }

  // Token expires in less than 5 minutes - should refresh proactively
  if (timeUntilExpiry < RENEW_BEFORE_MS) {
    return {
      valid: true,
      needsRefresh: true,
      expired: false,
    };
  }

  // Token is valid and not expiring soon
  return {
    valid: true,
    needsRefresh: false,
    expired: false,
  };
}

/**
 * Get valid access token, refreshing if necessary
 * This is a convenience function for API calls
 */
export async function getValidAccessToken(userId: string): Promise<string> {
  return (await currentTokens(await createServerClient(), userId)).accessToken;
}

/**
 * Retrieve and decrypt WHOOP tokens for a user
 * Alias for getTokens() to match design document naming
 * Returns null if no tokens found
 *
 * Requirements: 3.1, 3.2
 */
export async function retrieveTokens(userId: string): Promise<WhoopTokens | null> {
  return getTokens(userId);
}

/**
 * Check if user has valid WHOOP tokens
 * Returns true if tokens exist and are valid (not expired)
 *
 * Requirements: 3.1, 3.2
 */
export async function hasValidTokens(userId: string): Promise<boolean> {
  try {
    const validation = await validateTokens(userId);
    return validation.valid;
  } catch (error) {
    console.error('Error checking token validity:', error);
    return false;
  }
}

/**
 * Initialize WHOOP connection on app startup
 * Retrieves tokens, validates them, and attempts refresh if needed
 * Returns true if connection is successfully initialized
 *
 * Requirements: 3.1, 3.2, 3.3
 */
export async function initializeConnection(userId: string): Promise<boolean> {
  try {
    const validation = await validateTokens(userId);

    if (!validation.valid) {
      // Tokens are expired and can't be used
      if (validation.needsRefresh) {
        // Try to refresh the tokens
        try {
          await refreshAccessToken(userId);
          return true;
        } catch (refreshError) {
          console.error('Failed to refresh tokens during initialization:', refreshError);
          return false;
        }
      }
      return false;
    }

    // Tokens are valid
    if (validation.needsRefresh) {
      // Proactively refresh tokens that are expiring soon
      try {
        await refreshAccessToken(userId);
      } catch (refreshError) {
        // Log but don't fail - current tokens are still valid
        console.warn('Proactive token refresh failed during initialization:', refreshError);
      }
    }

    return true;
  } catch (error) {
    console.error('Error initializing WHOOP connection:', error);
    return false;
  }
}
