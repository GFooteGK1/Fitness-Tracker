import { mcpHostBridgeScript } from './activity-app-ui'
import { sociusCardStyles, sociusThemeStyles } from './socius-card-styles'

export const legacyNutritionWriteResourceUri = 'ui://socius/nutrition-change-v1.html'
export const nutritionWriteResource = {
  uri: 'ui://socius/nutrition-change-v2.html',
  name: 'Review Nutrition change',
  mimeType: 'text/html;profile=mcp-app',
} as const

export const nutritionWriteResourceContents = {
  ...nutritionWriteResource,
  _meta: { ui: { csp: { connectDomains: [], resourceDomains: [] } },
    'openai/ui': { availableDisplayModes: ['inline'] } },
  text: String.raw`<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Review Nutrition change</title>
<style>
${sociusThemeStyles}
${sociusCardStyles}
* { box-sizing: border-box; }
body { margin: 0; background: var(--background); color: var(--foreground); font: 1rem/1.5 system-ui, sans-serif; }
main { padding: .75rem; overflow-wrap: anywhere; }
main > .socius-card { margin: 0; }
#status:not([data-error]) { color: var(--muted); }
h1 { font-size: 1.2rem; margin: 0 0 .5rem; }
p { margin: .35rem 0; }
ul { margin: .5rem 0; padding-inline-start: 1.5rem; }
button { min-height: 44px; min-width: 44px; width: 100%; max-width: 20rem; margin-top: .75rem; padding: .55rem 1rem;
  border: 1px solid transparent; border-radius: .7rem; background: var(--accent); color: var(--action-text);
  font: inherit; font-weight: 650; touch-action: manipulation; cursor: pointer; }
button:disabled { opacity: .55; }
</style></head>
<body><main><section class="socius-card" aria-labelledby="title">
<h1 id="title">Review Nutrition change</h1>
<ul id="details" aria-label="Proposed values" hidden></ul>
<button type="button" id="confirm" disabled hidden>Confirm and save</button>
<p id="status" role="status">Loading the proposed change…</p>
</section></main>
<script>
${mcpHostBridgeScript}
const button = document.getElementById('confirm');
const details = document.getElementById('details');
const status = document.getElementById('status');
let proposal = null;
let ready = false;
let pending = false;
const resize = new ResizeObserver(() => {
  if (ready) host.notify('ui/notifications/size-changed', { height: Math.ceil(document.body.getBoundingClientRect().height) });
});
const host = createMcpHostBridge({
  onToolResult(result) {
    if (pending) return;
    const review = result?.structuredContent?.review;
    const token = result?._meta?.nutritionProposal;
    proposal = typeof token === 'string' && typeof review?.title === 'string' && Array.isArray(review?.lines)
      && review.lines.length && review.lines.every(line => typeof line === 'string') ? token : null;
    document.getElementById('title').textContent = proposal ? review.title : 'Review Nutrition change';
    details.replaceChildren();
    if (proposal) for (const line of review.lines) {
      const item = document.createElement('li');
      item.textContent = line;
      details.append(item);
    }
    details.hidden = !proposal;
    button.hidden = !proposal;
    button.disabled = !proposal || !ready;
    button.textContent = 'Confirm and save';
    status.toggleAttribute('data-error', !proposal);
    status.textContent = proposal ? 'Review these values before saving.' : 'This proposal is unavailable.';
  },
  onClosed() { resize.disconnect(); button.disabled = true; },
});
button.addEventListener('click', async event => {
  if (!event.isTrusted || !ready || !proposal || pending || host.closed) return;
  pending = true;
  button.disabled = true;
  status.removeAttribute('data-error');
  status.textContent = 'Saving…';
  try {
    const result = await host.request('tools/call', { name: 'confirm_socius_nutrition_change', arguments: { proposal } });
    if (result?.isError) throw new Error('Unconfirmed save');
    const receipt = result?.structuredContent;
    status.toggleAttribute('data-error', receipt?.status !== 'saved');
    if (receipt?.status === 'saved') {
      proposal = null;
      status.textContent = 'Saved and verified.';
    } else if (receipt?.status === 'already_exists') {
      proposal = null;
      status.textContent = 'This weigh-in already exists and has changed. Review the saved entry before logging another.';
    } else if (receipt?.status === 'conflict' || receipt?.status === 'expired') {
      proposal = null;
      status.textContent = receipt.status === 'conflict'
        ? 'The saved record changed. Ask Socius for a new review before saving.' : 'This proposal expired. Check the saved values before requesting another change.';
    } else {
      throw new Error('Unconfirmed save');
    }
  } catch {
    status.dataset.error = '';
    status.textContent = 'Could not verify the save. Retry this same proposal.';
    button.textContent = 'Retry this save';
  } finally {
    pending = false;
    button.hidden = !proposal;
    button.disabled = !proposal || host.closed;
  }
});
host.initialize('socius-nutrition-change', 'inline').then(() => {
  if (host.closed) return;
  ready = true;
  button.disabled = !proposal;
  resize.observe(document.body);
}).catch(() => { status.dataset.error = ''; status.textContent = 'Could not open the review. Ask Socius to show it again.'; });
</script></body></html>`,
}
