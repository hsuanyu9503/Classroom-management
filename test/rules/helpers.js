// Rules 測試共用工具：Emulator 測試環境、身分、seed、受控寫入樣板的組裝。
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { Timestamp, doc, getDoc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { SEED_USERS, buildSeed } from '../../seed/data.js';

export { assertFails, assertSucceeds };

const emulatorConfig = JSON.parse(
  readFileSync(new URL('../../config/firebase-config.emulator.json', import.meta.url), 'utf8'),
);
const rules = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');

export const USERS = Object.fromEntries(SEED_USERS.map((u) => [u.key, u]));

export async function setupEnv(name) {
  return initializeTestEnvironment({
    projectId: `demo-cm-rules-${name}`,
    firestore: { rules, host: emulatorConfig.emulators.firestore.host, port: emulatorConfig.emulators.firestore.port },
  });
}

export async function loadSeed(env) {
  const { docs } = buildSeed({ now: Timestamp.now() });
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    for (let i = 0; i < docs.length; i += 400) {
      const batch = writeBatch(db);
      for (const { path, data } of docs.slice(i, i + 400)) batch.set(doc(db, path), data);
      await batch.commit();
    }
  });
}

/**
 * 以 Google 帳號（email 已驗證）登入的 Firestore。
 * @param {object} env
 * @param {{ uid: string, email: string }} person
 * @param {object} [tokenOverrides]  例如 { email_verified: false }
 */
export function dbAs(env, person, tokenOverrides = {}) {
  return env
    .authenticatedContext(person.uid, {
      email: person.email,
      email_verified: true,
      firebase: { sign_in_provider: 'google.com' },
      ...tokenOverrides,
    })
    .firestore();
}

export function dbAnon(env) {
  return env.unauthenticatedContext().firestore();
}

export async function readRaw(env, path) {
  let data = null;
  await env.withSecurityRulesDisabled(async (ctx) => {
    const snap = await getDoc(doc(ctx.firestore(), path));
    data = snap.exists() ? snap.data() : null;
  });
  return data;
}

export async function writeRaw(env, path, data) {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const batch = writeBatch(ctx.firestore());
    batch.set(doc(ctx.firestore(), path), data);
    await batch.commit();
  });
}

// ───────────── 受控寫入樣板 ─────────────

const ST = () => serverTimestamp();
const isSentinel = (v) => v !== null && typeof v === 'object' && v.constructor?.name?.includes('FieldValue');

function deepEqual(a, b) {
  if (a === b) return true;
  if (a instanceof Timestamp && b instanceof Timestamp) return a.isEqual(b);
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => deepEqual(x, b[i]));
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => deepEqual(a[k], b[k]));
  }
  return false;
}

export function changedFields(before, after) {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys].filter((k) => isSentinel(after[k]) || !deepEqual(before[k], after[k])).sort();
}

/**
 * 組出一次受控寫入：目標＋revision＋receipt＋event＋audit（＋附帶文件）。
 * @returns {{ opId: string, writes: { path: string, data: object }[] }}
 */
export function controlledWrite({
  actorUid,
  w,
  classId = null,
  commandType,
  targetType,
  targetId,
  targetPath,
  before,
  after,
  intent,
  extra = [],
  opId = randomUUID(),
}) {
  const expectedVersion = before ? before.version : 0;
  const newVersion = expectedVersion + 1;
  const target = { ...after, version: newVersion, lastOperationId: opId, updatedAt: ST(), updatedBy: actorUid };
  const writes = [
    { path: targetPath, data: target },
    {
      path: `${targetPath}/revisions/${newVersion}`,
      data: {
        revisionNo: newVersion,
        previousVersion: expectedVersion,
        newVersion,
        operationId: opId,
        principalId: actorUid,
        changedFields: before ? changedFields(before, target) : [],
        before: before ?? null,
        after: target,
        committedAt: ST(),
      },
    },
    {
      path: `workspaces/${w}/operationReceipts/${opId}`,
      data: {
        operationId: opId,
        principalId: actorUid,
        workspaceId: w,
        classId,
        commandType,
        targetType,
        targetId,
        expectedVersion,
        intent,
        status: 'committed',
        previousVersion: expectedVersion,
        currentVersion: newVersion,
        committedAt: ST(),
      },
    },
    {
      path: `workspaces/${w}/events/${opId}`,
      data: {
        operationId: opId,
        workspaceId: w,
        classId,
        eventType: commandType,
        sourceType: targetType,
        sourceId: targetId,
        sourceVersion: newVersion,
        occurredAt: ST(),
      },
    },
    {
      path: `workspaces/${w}/auditLog/${opId}`,
      data: {
        operationId: opId,
        workspaceId: w,
        classId,
        principalId: actorUid,
        action: commandType,
        resourceRef: targetId,
        decision: 'allow',
        at: ST(),
      },
    },
    ...extra.map((x) => (typeof x === 'function' ? x(opId) : x)),
  ];
  return { opId, writes };
}

export function commit(db, writes) {
  const batch = writeBatch(db);
  for (const { path, data } of writes) batch.set(doc(db, path), data);
  return batch.commit();
}

// 竄改工具：用於拒絕案例
export const tamper = {
  drop: (writes, re) => writes.filter((x) => !re.test(x.path)),
  patch: (writes, re, fn) => writes.map((x) => (re.test(x.path) ? { ...x, data: fn({ ...x.data }) } : x)),
  add: (writes, ...more) => [...writes, ...more],
};

export const RECEIPT = /\/operationReceipts\//;
export const EVENT = /\/events\//;
export const AUDIT = /\/auditLog\//;
export const REVISION = /\/revisions\//;
