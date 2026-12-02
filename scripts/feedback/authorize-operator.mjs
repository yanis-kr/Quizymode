import { spawnSync } from 'node:child_process';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { operatorClientId } from './operator-client.mjs';

const domain = 'https://auth.quizymode.com';
const callback = 'http://localhost:8765/feedback-callback';
const store = join(homedir(), '.quizymode', 'feedback-operator.dpapi');
class EnrollmentError extends Error {}

function receiveCode(login, state) {
  return new Promise((resolve, reject) => {
    const server = createServer((request, response) => {
      const url = URL.parse(request.url, callback);
      const returnedState = Buffer.from(url?.searchParams.get('state') ?? '');
      const valid = request.method === 'GET' && request.headers.host === 'localhost:8765' &&
        url?.origin === 'http://localhost:8765' && url.pathname === '/feedback-callback' &&
        returnedState.length === state.length && timingSafeEqual(returnedState, Buffer.from(state));
      if (!valid) {
        response.writeHead(400).end('Invalid approval callback.');
        return;
      }

      const code = url.searchParams.get('code');
      // Drop the authorization code from the browser address bar immediately.
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }).end("<script>history.replaceState(null, '', '/')</script>Sign-in returned. Check the operator terminal.");
      clearTimeout(timeout);
      server.close();
      if (code) resolve(code);
      else reject(new EnrollmentError('Cognito sign-in did not return an authorization code.'));
    });

    const timeout = setTimeout(() => {
      server.close();
      reject(new EnrollmentError('Cognito sign-in timed out.'));
    }, 5 * 60_000);
    server.on('error', () => {
      clearTimeout(timeout);
      reject(new EnrollmentError('Could not listen on the operator loopback port.'));
    });
    server.listen(8765, '127.0.0.1', () => {
      console.log('Open this sign-in link in the operator browser and sign in to the feedback-operator account:');
      console.log(login.href);
    });
  });
}

async function authorize() {
  if (process.platform !== 'win32') throw new EnrollmentError('This credential bootstrap requires Windows DPAPI.');
  const shell = spawnSync('pwsh.exe', ['-NoProfile', '-NonInteractive', '-Command', 'exit 0'], { timeout: 10_000 });
  if (shell.status !== 0) throw new EnrollmentError('Install PowerShell 7 or use a trusted operator machine that has it.');
  const verifier = randomBytes(32).toString('base64url');
  const state = randomBytes(32).toString('base64url');
  const login = new URL('/oauth2/authorize', domain);
  login.search = new URLSearchParams({
    client_id: operatorClientId,
    response_type: 'code',
    redirect_uri: callback,
    scope: 'openid',
    state,
    code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
  });
  const code = await receiveCode(login, state);
  const response = await fetch(new URL('/oauth2/token', domain), {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: operatorClientId,
      redirect_uri: callback,
      code,
      code_verifier: verifier,
    }),
    redirect: 'error',
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new EnrollmentError(`Cognito token exchange failed (HTTP ${response.status}).`);
  const result = await response.json();
  const claims = JSON.parse(Buffer.from(result.id_token.split('.')[1], 'base64url').toString('utf8'));
  if (claims.aud !== operatorClientId || claims.token_use !== 'id' ||
      !Array.isArray(claims['cognito:groups']) || !claims['cognito:groups'].includes('FeedbackOperators') ||
      typeof result.refresh_token !== 'string' || !result.refresh_token) {
    throw new EnrollmentError('The signed-in account is missing the feedback-operator entitlement.');
  }

  const protectedToken = spawnSync('pwsh.exe', ['-NoProfile', '-NonInteractive', '-Command',
    '$token = [Console]::In.ReadToEnd(); ConvertFrom-SecureString (ConvertTo-SecureString $token -AsPlainText -Force)',
  ], { input: result.refresh_token, encoding: 'utf8', timeout: 10_000 });
  if (protectedToken.status !== 0 || !protectedToken.stdout.trim()) {
    throw new EnrollmentError('Windows could not protect the refresh token.');
  }
  await mkdir(join(homedir(), '.quizymode'), { recursive: true });
  await writeFile(store, protectedToken.stdout.trim(), { mode: 0o600, flag: 'wx' });
  console.log('Saved the feedback refresh credential with Windows DPAPI.');
}

authorize().catch((error) => {
  console.error(error instanceof EnrollmentError ? error.message : 'Feedback operator enrollment failed during the local token or credential step.');
  process.exitCode = 1;
});
