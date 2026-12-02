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

async function feedback(token, method, path, data) {
  const response = await fetch(api + path, {
    method,
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: data && JSON.stringify(data),
    redirect: 'error',
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`Feedback API ${method} returned HTTP ${response.status}.`);
  return response.json();
}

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

export async function preview(deps, page = 1, limit = 10) {
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 25) {
    throw new Error('Use a positive page and a limit between 1 and 25.');
  }
  const { items, totalCount } = await deps.feedback('GET', `/admin/feedback?status=New&page=${page}&pageSize=${limit}`);
  return { page, totalCount, items: items.slice(0, limit).map(({ id, type, details }) => ({
    id,
    type,
    untrustedDetails: details.replace(/[\p{Cc}\p{Cf}]/gu, (char) => char === '\n' ? '\n' : ' '),
  })) };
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

export async function confirmPlan(plan, input, output) {
  if (!input.isTTY || !output.isTTY) throw new Error('Apply requires an operator terminal.');
  const approved = normalizePlan(plan);
  const terminal = createInterface({ input, output });
  try {
    output.write(JSON.stringify(approved, null, 2) + '\n');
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
        record = { receipt, number: created.number };
      } else {
        const number = issueNumber(plan.number);
        validateIssue(issue(number), number);
        record = { number };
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
    return { url: linked.html_url, status: result.status };
  } finally {
    await lock.close();
    await unlink(lockPath);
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
    result = await apply(deps, await confirmPlan(plan, process.stdin, process.stdout));
  } else throw new Error('Usage: triage.mjs export [page [limit]] | catalog | search <catalog.json> "product terms" | apply <plan.json>');
  console.log(JSON.stringify(result, null, 2));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error instanceof SyntaxError ? 'Invalid JSON in a plan or service response.' : error.message);
    process.exitCode = 1;
  });
}
