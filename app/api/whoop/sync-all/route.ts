import { NextRequest, NextResponse } from 'next/server';
import { createServiceRoleClient } from '@/app/lib/auth/supabase-server';
import * as syncService from '@/app/lib/whoop/sync-service';
import { isWhoopTimingOwner } from '@/app/lib/whoop/timing-owner';

/**
 * WHOOP Sync All Users Route
 *
 * Vercel Schedules sends an hourly GET for the fixed owner pilot.
 * Existing POST continues to process all connected users.
 *
 * POST /api/whoop/sync-all
 *
 * Security & data access:
 * - Authenticated via CRON_SECRET (Vercel Cron sends it as a Bearer token).
 * - Uses a service-role Supabase client because a cron has no user session;
 *   the cookie-scoped client would see zero rows under RLS and sync nobody.
 */
async function syncConnectedUsers(request: NextRequest, ownerOnly: boolean) {
  try {
    // 1. Verify this is a legitimate cron request
    const authHeader = request.headers.get('authorization');
    const cronSecret = process.env.CRON_SECRET;

    // GET always requires the existing bearer secret; POST keeps its prior policy.
    if (ownerOnly || process.env.NODE_ENV === 'production') {
      if (!cronSecret) {
        console.error('[WHOOP Sync All] CRON_SECRET not configured');
        return NextResponse.json(
          { error: 'Cron secret not configured' },
          { status: 500 }
        );
      }

      if (authHeader !== `Bearer ${cronSecret}`) {
        console.error('[WHOOP Sync All] Unauthorized cron request');
        return NextResponse.json(
          { error: 'Unauthorized' },
          { status: 401 }
        );
      }
    }

    console.log(ownerOnly
      ? '[WHOOP Sync All] Starting scheduled sync for the owner pilot'
      : '[WHOOP Sync All] Starting scheduled sync for all users');

    // 2. Get all users with WHOOP connected.
    // Service-role client: no user session on a cron, so RLS must be bypassed
    // to see every user's token row (and to write their synced data below).
    const supabase = createServiceRoleClient();

    const { data: tokens, error: tokensError } = await supabase
      .from('whoop_tokens')
      .select('user_id');

    if (tokensError) {
      console.error('[WHOOP Sync All] Failed to fetch connected users:', tokensError);
      return NextResponse.json(
        { error: 'Failed to fetch connected users' },
        { status: 500 }
      );
    }

    const selectedTokens = ownerOnly
      ? tokens?.filter(token => isWhoopTimingOwner(token?.user_id)).slice(0, 1)
      : tokens;

    if (!selectedTokens || selectedTokens.length === 0) {
      console.log('[WHOOP Sync All] No users with WHOOP connected');
      return NextResponse.json({
        success: true,
        message: 'No users to sync',
        usersSynced: 0,
      });
    }

    console.log(`[WHOOP Sync All] Found ${selectedTokens.length} users with WHOOP connected`);

    // 3. Sync each user (incremental sync)
    const results = {
      total: selectedTokens.length,
      successful: 0,
      failed: 0,
      errors: [] as string[],
    };

    for (const { user_id } of selectedTokens) {
      try {
        console.log(`[WHOOP Sync All] Syncing user: ${user_id}`);
        
        const result = ownerOnly
          ? await syncService.incrementalOwnerCronSync(user_id, supabase)
          : await syncService.incrementalSync(user_id, supabase);
        
        if (result.success) {
          results.successful++;
          console.log(`[WHOOP Sync All] User ${user_id} synced successfully:`, result.recordsSynced);
        } else {
          results.failed++;
          const errorMsg = `User ${user_id}: ${result.errors?.join(', ') || 'Unknown error'}`;
          results.errors.push(errorMsg);
          console.error(`[WHOOP Sync All] User ${user_id} sync failed:`, result.errors);
        }
      } catch (error) {
        results.failed++;
        const errorMsg = `User ${user_id}: ${error instanceof Error ? error.message : 'Unknown error'}`;
        results.errors.push(errorMsg);
        console.error(`[WHOOP Sync All] User ${user_id} sync error:`, error);
      }
    }

    console.log('[WHOOP Sync All] Sync completed:', results);

    // 4. Return summary
    const ownerSyncFailed = ownerOnly && results.failed > 0;
    return NextResponse.json({
      success: !ownerSyncFailed,
      message: 'Sync completed',
      results: {
        total: results.total,
        successful: results.successful,
        failed: results.failed,
        errors: results.errors.length > 0 ? results.errors : undefined,
      },
    }, { status: ownerSyncFailed ? 503 : 200 });

  } catch (error) {
    console.error('[WHOOP Sync All] Unexpected error:', error);
    
    return NextResponse.json({
      success: false,
      error: 'Unexpected error during sync',
      message: error instanceof Error ? error.message : 'Unknown error',
    }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  return syncConnectedUsers(request, false);
}

export async function GET(request: NextRequest) {
  const response = await syncConnectedUsers(request, true);
  response.headers.set('Cache-Control', 'no-store');
  return response;
}
