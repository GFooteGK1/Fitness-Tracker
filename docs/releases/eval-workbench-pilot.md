# Socius Eval Workbench release evidence pilot

This pilot is scoped to SociusFit. It supplements the existing [release authority](../decisions/ADR-0055-routine-production-release-authority.md). It grants no release, data, credential, or recovery permissions and does not change GitHub branch protection, Vercel deployment, or the release monitor.

## Prepare and verify one receipt per release candidate

1. Write the goal and must-pass conditions. An improvement uses a recent verified baseline and comparable before/after cases; a replacement meets the incumbent standard; a genuinely new capability meets explicit acceptance criteria. Explore reversibly while sharpening the standard, then lock it before final evaluation.
2. Use Eval Workbench to record the exact tested PR head and base, the standard and when it was locked, the observed outcome, required security and correctness checks, evidence links, and what remains unverified. An independent check is required for the risk flags below. The check must inspect the original evidence, not the builder's recap.
3. Determine all affected clients, including clients sharing the API or card resource. Record separate outcomes. For ChatGPT iPhone, use a short redacted recording or an automated run on a real device. Record app version and expected vs. actual behavior in the linked evidence. A resized browser or Safari cannot substitute. A verified surface may ship by itself only when the change is isolated from the unverified surface. Do not omit an affected client to obtain a pass.
4. Record the current healthy production commit and deployment ID, confirm eligibility and compatibility of that fallback, and cite the proven rollback procedure. Freshly rehearse rollback against the candidate in isolation when touching production data, permissions, or the rollback procedure. Do not rehearse in production.
5. From the checkout, pass the receipt and independently sourced live GitHub PR head, base and current healthy production SHA to the checker:

```sh
node scripts/release/validate-release-evidence.mjs /path/to/receipt.json HEAD_SHA BASE_SHA CURRENT_PRODUCTION_SHA
node --test scripts/release/validate-release-evidence.node-test.mjs
```

Use the checker before an autonomous merge. An absent or incomplete receipt is a hold. A passing check means the receipt meets the machine-checkable requirements; it does not authenticate links, prove the risk and affected-client declarations, confer approval, or replace existing CI, preview and fallback checks. Inspect the original evidence and refresh the receipt when head, base, or production changes. Verify deployment and smoke results after merge separately. Report these states individually; an engineering deployment receipt is not an end-to-end acceptance result.

The test fixture in the adjacent checker test is the v1 receipt example. Replace all synthetic values with verified evidence, store only redacted or access-controlled evidence, and never commit athlete data or credentials. Track one real pilot release's meaningful catches, elapsed verification time, and intervention required before proposing wider adoption.
