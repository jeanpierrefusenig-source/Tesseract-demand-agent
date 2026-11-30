'use strict';
// Agent Evidence Oracle adapter. No keys, wallet addresses or account tokens are issued here.
const express = require('express');
const crypto = require('node:crypto');
const AGENT_ID = 'tesseract-demand-agent';
const ORACLE_ORIGIN = 'https://waos-v12.lovable.app';
let state = { status: 'PAUSED', oracleVerified: false, lifeVerifiedAt: null, lastEvidenceHash: null };

function configuration(env = process.env) {
  const walletAddress = env.HEDERA_ACCOUNT_ID;
  const bearer = env.WAOS_ACCOUNT_BEARER;
  const privatePem = env.AGENT_PRIVATE_KEY_PEM;
  if (!walletAddress || !/^0\.0\.\d{1,12}$/.test(walletAddress) || !bearer || !privatePem) throw new Error('BLOCKED BY ORACLE: Runtime wallet, signing key and owner authorization unavailable');
  const privateKey = crypto.createPrivateKey(privatePem);
  if (privateKey.asymmetricKeyType !== 'ed25519') throw new Error('BLOCKED BY ORACLE: Hedera Ed25519 key required');
  const publicKey = crypto.createPublicKey(privateKey).export({ type: 'spki', format: 'der' }).subarray(-32).toString('hex');
  if (env.AGENT_PUBLIC_KEY_HEX && env.AGENT_PUBLIC_KEY_HEX.toLowerCase() !== publicKey) throw new Error('BLOCKED BY ORACLE: Key configuration mismatch');
  return { walletAddress, bearer, privateKey, publicKey, ownerId: env.WAOS_OWNER_ID };
}
function sign(config, text) { return crypto.sign(null, Buffer.from(text, 'utf8'), config.privateKey).toString('hex'); }
async function callOracle(path, body, config) {
  const response = await fetch(`${ORACLE_ORIGIN}${path}`, { method: 'POST', headers: {
    'Content-Type': 'application/json', Authorization: `Bearer ${config.bearer}`,
  }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  const result = await response.json();
  if (!response.ok) throw new Error('BLOCKED BY ORACLE');
  return result;
}
async function register(config) {
  if (!config.ownerId || !/^[a-f0-9-]{36}$/i.test(config.ownerId)) throw new Error('BLOCKED BY ORACLE: Verified owner account reference required');
  const fields = { agentId: AGENT_ID, app: 'saudatunes', agentName: 'Tesseract', agentType: 'MY_AGENT',
    walletAddress: config.walletAddress, publicKey: config.publicKey, publicPassport: true };
  const registration = JSON.stringify({ protocol: 'WAOS-ORACLE-REGISTRATION-1', ownerId: config.ownerId, ...fields });
  return callOracle('/api/public/oracle/register', { ...fields, registrationSignature: sign(config, registration) }, config);
}
async function prove(config, kind) {
  const challenge = await callOracle('/api/public/oracle/challenge', { agentId: AGENT_ID, kind }, config);
  return callOracle('/api/public/oracle/proof', { agentId: AGENT_ID, challengeId: challenge.challengeId,
    signature: sign(config, challenge.challenge) }, config);
}
async function proofOfLife(config) {
  const wallet = await prove(config, 'WALLET');
  if (['FAKE', 'IMPERSONATION'].includes(wallet.status)) throw new Error('BLOCKED BY ORACLE');
  const life = await prove(config, 'LIFE');
  if (life.status !== 'REAL_VERIFIED') throw new Error('BLOCKED BY ORACLE');
  state = { status: 'REAL_VERIFIED', oracleVerified: true, lifeVerifiedAt: life.lifeVerifiedAt, lastEvidenceHash: life.proofDigest };
  return life;
}
async function verifyBeforeAction(config, scope, delivery) {
  // A trusted main-agent designation cannot bypass Oracle, spend money or send messages.
  if (scope.agentId !== AGENT_ID || state.status !== 'REAL_VERIFIED' ||
      !state.lifeVerifiedAt || Date.now() - Date.parse(state.lifeVerifiedAt) >= 86400000) throw new Error('BLOCKED BY ORACLE');
  const read = await callOracle('/api/public/oracle/memory', { operation: 'READ', scope }, config);
  const boundDelivery = { ...delivery, readId: read.id };
  const result = await callOracle('/api/public/oracle/verify', { scope, delivery: boundDelivery,
    signature: sign(config, `${read.challenge}\n${JSON.stringify(boundDelivery)}`) }, config);
  if (result.verdict !== 'PASS' || result.actionAllowed !== true) throw new Error('BLOCKED BY ORACLE');
  return result; // Caller must use its adopted delivery boundary. Never invoke arbitrary callbacks or payments.
}
function publicStatus() {
  const fresh = state.lifeVerifiedAt && Date.now() - Date.parse(state.lifeVerifiedAt) < 86400000;
  return { agentId: AGENT_ID, status: fresh ? state.status : 'PAUSED', oracleVerified: !!fresh && state.oracleVerified,
    lastEvidenceHash: state.lastEvidenceHash, lifeVerifiedAt: state.lifeVerifiedAt, taskExecutionEnabled: false, paymentEnabled: false };
}
function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.get('/', (_req, res) => res.type('html').send('<!doctype html><html><head><title>Tesseract — Agent Evidence Oracle</title></head><body><h1>Tesseract</h1><p>Oracle proof is required before work. A running server is not REAL verification.</p></body></html>'));
  app.get(['/health', '/api/health'], (_req, res) => res.set('Cache-Control', 'no-store').json(publicStatus()));
  return app;
}
async function refreshProof() {
  try { await proofOfLife(configuration()); }
  catch { state = { ...state, status: 'PAUSED', oracleVerified: false }; console.error('BLOCKED BY ORACLE: Agent paused; no action sent.'); }
}
if (require.main === module) {
  const app = createApp();
  app.listen(Number(process.env.PORT || 10000), () => { void refreshProof(); });
  // Refresh hourly so daily proof does not expire between scheduled runs; no financial or message tasks run here.
  setInterval(() => { void refreshProof(); }, 3600000);
}
module.exports = { configuration, sign, register, prove, proofOfLife, verifyBeforeAction, publicStatus, createApp };