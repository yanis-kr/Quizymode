import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { operatorClientId } from './operator-client.mjs';

const repo = 'yanis-kr/Quizymode';
const api = 'https://container-service-1.g3tzw2psg9dm4.us-east-1.cs.amazonlightsail.com';
const label = 'source:feedback';
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const unsafe = /[@<>]|(?:https?|mailto|file):|[\w-]+(?:\.[\w-]+)*\.(?:com|net|org|io|dev)\b|\b(?:\d{1,3}\.){3}\d{1,3}\b|\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b|\b(?:bearer|password|secret|token)\s*[:=]/i;

export async function resolveAdminToken(env, fetchImpl = fetch) {
  if (env.QM_FEEDBACK_ADMIN_TOKEN) return env.QM_FEEDBACK_ADMIN_TOKEN;
  if (!env.QM_FEEDBACK_REFRESH_TOKEN) {
    throw new Error('Set QM_FEEDBACK_ADMIN_TOKEN or QM_FEEDBACK_REFRESH_TOKEN in the operator process.');
  }

  // This production public client allows REFRESH_TOKEN_AUTH. The operation
  // rejects rotating clients without consuming their refresh token.
  const response = await fetchImpl('https://cognito-idp.us-east-1.amazonaws.com/', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-amz-json-1.1',
      'X-Amz-Target': 'AWSCognitoIdentityProviderService.InitiateAuth',
    },
    body: JSON.stringify({
      AuthFlow: 'REFRESH_TOKEN_AUTH',
      ClientId: operatorClientId,
      AuthParameters: { REFRESH_TOKEN: env.QM_FEEDBACK_REFRESH_TOKEN },
    }),
    redirect: 'error',
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    throw new Error(`Cognito refresh failed (HTTP ${response.status}). Sign in again or supply a fresh ID token.`);
  }

  const result = await response.json();
  const token = result?.AuthenticationResult?.IdToken;
  if (typeof token !== 'string' || !token) throw new Error('Cognito did not return an ID token.');
  return token;
}

export async function feedback(token, method, path, data, fetchImpl = fetch) {
  const response = await fetchImpl(api + path, {
    method,
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: data && JSON.stringify(data),
    redirect: 'error',
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    // Only a known thank-you problem code is read from the body; nothing else from it reaches the message (#1030).
    const problem = await response.json().catch(() => null);
    const code = typeof problem?.title === 'string' && thankYouCode.test(problem.title) ? problem.title : undefined;
    throw Object.assign(new Error(`Feedback API ${method} returned HTTP ${response.status}.`), { status: response.status, code });
  }
  return response.json();
}

const thankYouCode = /^Admin\.Feedback\.ThankYou\.\w+$/;

function gh(args, input) {
  const env = { ...process.env };
  delete env.QM_FEEDBACK_ADMIN_TOKEN;
  delete env.QM_FEEDBACK_REFRESH_TOKEN;
  const command = args[0] === 'api' ? ['api', '--hostname', 'github.com', ...args.slice(1)] : args;
  const result = spawnSync('gh', command, { input, env, encoding: 'utf8', timeout: 45_000, maxBuffer: 32 * 1024 * 1024 });
  if (result.status !== 0) throw new Error('GitHub CLI request failed or timed out.');
  return JSON.parse(result.stdout);
}

function publicText(value, limit) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit ||
      unsafe.test(value.normalize('NFKC')) || /[^\S \n]|[\p{Cc}\p{Cf}]/u.test(value.replaceAll('\n', '')) ||
      /[\[\]\\`&]|(?:^|\s)#\d/.test(value)) {
    throw new Error('Use a short, sanitized paraphrase without personal identifiers or URLs.');
  }
  return value.trim();
}

// Conservative: only case, width, punctuation, symbols and spacing are ignored, so reworded reports stay separate.
function normalizeDetails(details) {
  return String(details ?? '').normalize('NFKC').toLowerCase()
    .replace(/[\p{P}\p{S}]/gu, '').replace(/\s+/gu, ' ').trim();
}

// Groups repeats by type, reported collection and normalized text. The collection id is a key only, never output.
export function groupSubmissions(items) {
  const groups = new Map();
  for (const { id, type, collectionId, details } of items) {
    const key = JSON.stringify([type, collectionId ?? null, normalizeDetails(details)]);
    if (!groups.has(key)) groups.set(key, { group: groups.size + 1, type, count: 0, ids: [] });
    const group = groups.get(key);
    group.count++;
    group.ids.push(id);
  }
  return [...groups.values()];
}

export async function preview(deps, page = 1, limit = 10) {
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 25) {
    throw new Error('Use a positive page and a limit between 1 and 25.');
  }
  const { items, totalCount } = await deps.feedback('GET', `/admin/feedback?status=New&page=${page}&pageSize=${limit}`);
  const bounded = items.slice(0, limit);
  return {
    page,
    totalCount,
    groups: groupSubmissions(bounded),
    items: bounded.map(({ id, type, details }) => ({
      id,
      type,
      untrustedDetails: details.replace(/[\p{Cc}\p{Cf}]/gu, (char) => char === '\n' ? '\n' : ' '),
    })),
  };
}

export function catalog(deps) {
  const pages = deps.gh(['api', '--paginate', '--slurp', 'repos/' + repo + '/issues?state=all&per_page=100']);
  return pages.flat().filter((item) => !item.pull_request)
    .map(({ number, title, state, html_url: url, body }) => ({ number, title, state, url, body }));
}

export function search(issues, terms) {
  if (typeof terms !== 'string' || !/^[a-zA-Z0-9 -]{3,100}$/.test(terms) || !/[a-zA-Z0-9]/.test(terms)) {
    throw new Error('Use product terms separated by spaces.');
  }
  const words = terms.trim().toLowerCase().split(/ +/);
  return issues.map(({ number, title, state, url }) => ({
      number, title, state, url,
      score: words.filter((word) => title.toLowerCase().includes(word)).length,
    }))
    .filter(({ score }) => score > 0)
    .sort((left, right) => right.score - left.score)
    .slice(0, 20)
    .map(({ number, title, state, url }) => ({ number, title, state, url }));
}

async function readRecord(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function saveRecord(path, record) {
  const temporary = path + '.tmp';
  await writeFile(temporary, JSON.stringify(record), { mode: 0o600, flush: true });
  await rename(temporary, path);
}

function issueNumber(value) {
  if (!Number.isSafeInteger(value) || value < 1) throw new Error('Supply a positive GitHub issue number.');
  return value;
}

export function normalizePlan(plan) {
  if (!plan || typeof plan.id !== 'string' || !uuid.test(plan.id)) throw new Error('Invalid apply plan.');
  const id = plan.id.toLowerCase();
  const action = plan.action;
  const approved = { id, action };
  if (action === 'create') {
    approved.title = publicText(plan.title, 120);
    if (approved.title.includes('\n')) throw new Error('Use a single-line issue title.');
    approved.body = publicText(plan.body, 4000);
  } else if (action === 'link' || action === 'resume') {
    approved.number = issueNumber(plan.number);
  } else {
    throw new Error('Invalid apply plan.');
  }
  if (Object.keys(plan).some((key) => !Object.hasOwn(approved, key))) throw new Error('Unexpected field in apply plan.');
  return approved;
}

// Wording of the thank-you: a created issue was opened, a matched one linked; resume reuses the saved choice.
function recordKind(record) {
  if (record?.kind === 'opened' || record?.kind === 'linked') return record.kind;
  return record?.receipt ? 'opened' : 'linked';
}

export async function thankYouKind(plan, state) {
  if (plan.action === 'create') return 'opened';
  if (plan.action === 'link') return 'linked';
  const record = state ? await readRecord(join(state, plan.id + '.json')) : null;
  return record ? recordKind(record) : 'unknown';
}

export async function confirmPlan(plan, input, output, state) {
  if (!input.isTTY || !output.isTTY) throw new Error('Apply requires an operator terminal.');
  const approved = normalizePlan(plan);
  const terminal = createInterface({ input, output });
  try {
    // The recipient is never part of the plan: the server resolves it from the stored submitter account.
    const shown = { ...approved, thankYou: { kind: await thankYouKind(approved, state) } };
    output.write(JSON.stringify(shown, null, 2) + '\n');
    if (await terminal.question('Verify the exact plan above. Type APPLY to proceed: ') !== 'APPLY') {
      throw new Error('Apply was cancelled.');
    }
    return approved;
  } finally {
    terminal.close();
  }
}

export async function apply(deps, plan) {
  plan = normalizePlan(plan);
  const id = plan.id;
  const path = join(deps.state, id + '.json');
  const lockPath = path + '.lock';
  await mkdir(deps.state, { recursive: true, mode: 0o700 });
  let lock;
  try {
    lock = await open(lockPath, 'wx', 0o600);
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error('This submission already has an apply lock.');
    throw error;
  }

  try {
    const endpoint = '/admin/feedback/' + id;
    const row = await deps.feedback('GET', endpoint);
    let record = await readRecord(path);
    if (row?.id?.toLowerCase() !== id ||
        (row.status !== 'New' && !(row.status === 'Reviewed' && record?.number))) {
      throw new Error('The selected feedback is no longer New.');
    }

    const issue = (number) => deps.gh(['api', `repos/${repo}/issues/${issueNumber(number)}`]);
    const validateIssue = (candidate, number) => {
      if (candidate?.number !== number || candidate.pull_request ||
          candidate.html_url !== `https://github.com/${repo}/issues/${number}`) {
        throw new Error('The linked GitHub issue could not be verified.');
      }
    };

    if (record?.number && (plan.action !== 'resume' ||
        plan.number !== record.number)) {
      throw new Error('A saved issue link already exists. Review the saved issue and use resume.');
    }

    if (record && !record.number) {
      if (plan.action !== 'resume' || !plan.number) {
        throw new Error(`Creation outcome unknown. Find marker ${record.receipt} on GitHub and resume with the verified issue number.`);
      }
      const candidate = issue(plan.number);
      validateIssue(candidate, plan.number);
      if (!candidate.body?.endsWith(`<!-- qm-feedback-receipt: ${record.receipt} -->`)) {
        throw new Error('The issue does not have the recorded creation marker.');
      }
      record.number = plan.number;
      await saveRecord(path, record);
    } else if (!record) {
      if (plan.action === 'resume') throw new Error('No saved operation for this submission.');
      if (plan.action === 'create') {
        const { title, body } = plan;
        const receipt = randomUUID();
        const available = deps.gh(['api', `repos/${repo}/labels/${label}`]);
        if (available.name !== label) throw new Error('The provenance label is unavailable.');
        // Persist intent before the POST. Never replay a create with an uncertain outcome.
        await saveRecord(path, { receipt });
        const created = deps.gh(['api', '--method', 'POST', `repos/${repo}/issues`, '--input', '-'],
          JSON.stringify({ title, body: body + `\n\n<!-- qm-feedback-receipt: ${receipt} -->`, labels: [label] }));
        validateIssue(created, issueNumber(created.number));
        record = { receipt, number: created.number, kind: 'opened' };
      } else {
        const number = issueNumber(plan.number);
        validateIssue(issue(number), number);
        record = { number, kind: 'linked' };
      }
      await saveRecord(path, record);
    }

    const number = record.number;
    let linked = issue(number);
    validateIssue(linked, number);
    const hasLabel = (candidate) => candidate.labels?.some((item) => item.name === label);
    if (!hasLabel(linked)) {
      deps.gh(['api', '--method', 'POST', `repos/${repo}/issues/${number}/labels`, '--input', '-'],
        JSON.stringify({ labels: [label] }));
      linked = issue(number);
      validateIssue(linked, number);
      if (!hasLabel(linked)) throw new Error('The issue provenance label could not be verified.');
    }

    const current = await deps.feedback('GET', endpoint);
    if (current?.id?.toLowerCase() !== id) throw new Error('Feedback identity could not be verified.');
    if (current.status === 'New') await deps.feedback('PUT', endpoint + '/status', { status: 'Reviewed' });
    const result = await deps.feedback('GET', endpoint);
    if (result?.id?.toLowerCase() !== id || result.status !== 'Reviewed') {
      throw new Error('Feedback status could not be verified as Reviewed.');
    }
    const thankYou = await sendThankYou(deps, path, record, endpoint);
    return { url: linked.html_url, status: result.status, thankYou };
  } finally {
    await lock.close();
    await unlink(lockPath);
  }
}

const reconcileHint = 'Thank-you delivery is uncertain. Check the outcome, then run reconcile-thanks <id> sent|resend.';

// Only after the issue, its label and the Reviewed read-back are verified. Never repeats a send that may have happened.
async function sendThankYou(deps, path, record, endpoint) {
  const kind = recordKind(record);
  const state = record.thankYou?.state;
  if (state === 'Sent' || state === 'Skipped') return record.thankYou;
  if (state === 'Ambiguous' || state === 'requested') throw new Error(reconcileHint);
  return postThankYou(deps, path, record, endpoint, { issueNumber: record.number, kind });
}

// 409 codes that prove nothing was sent by this request: the local record keeps its previous state (#1030).
const keepPreviousOn409 = {
  'Admin.Feedback.ThankYou.NotReviewed': 'The submission is not Reviewed on the server; nothing was sent.',
  'Admin.Feedback.ThankYou.IssueMismatch': 'The server holds a thank-you for a different issue number; nothing was sent.',
  'Admin.Feedback.ThankYou.ReconcileTooEarly': 'The send may still be in progress on the server. Reconcile again after 15 minutes.',
  'Admin.Feedback.ThankYou.ReconcileRaced': 'The thank-you state changed on the server during the reconcile; nothing was sent. Check it and reconcile again.',
};

async function postThankYou(deps, path, record, endpoint, body) {
  // Persist intent first: a crash or lost response must not lead to an automatic resend.
  const previous = record.thankYou;
  record.kind = body.kind;
  record.thankYou = { state: 'requested' };
  await saveRecord(path, record);
  let response;
  try {
    response = await deps.feedback('POST', endpoint + '/thank-you', body);
  } catch (error) {
    // A 409 names its reason in the problem code; nothing is retried automatically.
    const code = error?.status === 409 ? error.code : undefined;
    const keepMessage = code && keepPreviousOn409[code];
    // NothingToReconcile never proves a delivery (the row may be Failed, unclaimed or for another issue; a row already
    // Sent for this issue answers 200 AlreadySent instead), so it keeps the previous state for sent and resend alike.
    const nothingToReconcile = code === 'Admin.Feedback.ThankYou.NothingToReconcile';
    if (keepMessage || nothingToReconcile) {
      if (previous === undefined) delete record.thankYou;
      else record.thankYou = previous;
      await saveRecord(path, record);
      throw new Error(keepMessage ?? 'The server has no uncertain thank-you to reconcile; nothing was sent. Check its state before acting again.');
    }
    // NeedsReconcile, any other 409 and any other thrown POST are uncertain here.
    response = null;
  }
  const outcome = response?.outcome;
  const known = { Sent: 'Sent', AlreadySent: 'Sent', Skipped: 'Skipped', Failed: 'Failed', Ambiguous: 'Ambiguous' };
  record.thankYou = known[outcome]
    ? { state: known[outcome], ...(typeof response.reason === 'string' ? { reason: response.reason } : {}) }
    : { state: 'Ambiguous' };
  await saveRecord(path, record);
  return record.thankYou.state === 'Ambiguous' ? { ...record.thankYou, next: reconcileHint } : record.thankYou;
}

// Operator decision for an uncertain thank-you: 'sent' records it as delivered, 'resend' allows exactly one new send.
export async function reconcileThanks(deps, id, choice) {
  if (typeof id !== 'string' || !uuid.test(id) || (choice !== 'sent' && choice !== 'resend')) {
    throw new Error('Usage: reconcile-thanks <id> sent|resend');
  }
  id = id.toLowerCase();
  const path = join(deps.state, id + '.json');
  const lockPath = path + '.lock';
  await mkdir(deps.state, { recursive: true, mode: 0o700 });
  let lock;
  try {
    lock = await open(lockPath, 'wx', 0o600);
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error('This submission already has an apply lock.');
    throw error;
  }

  try {
    const record = await readRecord(path);
    const state = record?.thankYou?.state;
    if (!record?.number || (state !== 'Ambiguous' && state !== 'requested')) {
      throw new Error('There is no uncertain thank-you to reconcile for this submission.');
    }
    return await postThankYou(deps, path, record, '/admin/feedback/' + id, {
      issueNumber: issueNumber(record.number),
      kind: recordKind(record),
      reconcile: choice === 'sent' ? 'markSent' : 'allowResend',
    });
  } finally {
    await lock.close();
    await unlink(lockPath);
  }
}

export async function confirmReconcile(id, choice, input, output) {
  if (!input.isTTY || !output.isTTY) throw new Error('Reconcile requires an operator terminal.');
  const terminal = createInterface({ input, output });
  try {
    output.write(JSON.stringify({ id, thankYou: choice === 'sent' ? 'mark as sent, no email' : 'allow one resend' }, null, 2) + '\n');
    if (await terminal.question('Type RECONCILE to proceed: ') !== 'RECONCILE') throw new Error('Reconcile was cancelled.');
  } finally {
    terminal.close();
  }
}

async function main() {
  let adminToken;
  const operatorFeedback = async (method, path, data) => {
    adminToken ??= await resolveAdminToken(process.env);
    return feedback(adminToken, method, path, data);
  };
  const deps = { feedback: operatorFeedback, gh, state: join(homedir(), '.quizymode', 'feedback-triage') };
  const [mode, ...args] = process.argv.slice(2);
  let result;
  if (mode === 'export' && args.length <= 2) result = await preview(deps, ...args.map(Number));
  else if (mode === 'catalog' && args.length === 0) result = catalog(deps);
  else if (mode === 'search' && args.length === 2) result = search(JSON.parse(await readFile(args[0], 'utf8')), args[1]);
  else if (mode === 'apply' && args.length === 1) {
    const plan = JSON.parse(await readFile(args[0], 'utf8'));
    result = await apply(deps, await confirmPlan(plan, process.stdin, process.stdout, deps.state));
  } else if (mode === 'reconcile-thanks' && args.length === 2) {
    await confirmReconcile(args[0], args[1], process.stdin, process.stdout);
    result = await reconcileThanks(deps, args[0], args[1]);
  } else throw new Error('Usage: triage.mjs export [page [limit]] | catalog | search <catalog.json> "product terms" | apply <plan.json> | reconcile-thanks <id> sent|resend');
  console.log(JSON.stringify(result, null, 2));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error instanceof SyntaxError ? 'Invalid JSON in a plan or service response.' : error.message);
    process.exitCode = 1;
  });
}
