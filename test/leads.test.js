import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, addUser } from './helpers.js';
import { digestWindow } from '../server/lib/digest.js';

test('health check responds', async () => {
  const t = await startTestServer();
  const res = await t.request('/api/health');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { ok: true });
  await t.close();
});

test('enquiry form creates a lead and sends a thank-you email', async () => {
  const t = await startTestServer();
  const res = await t.request('/api/leads', {
    method: 'POST',
    body: { name: 'Test Person', email: 'test@mail.example', message: 'Hello' },
  });
  assert.equal(res.status, 201);
  assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM leads').get().n, 1);
  assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM outbox').get().n, 1);
  await t.close();
});

test('enquiry form rejects a missing email', async () => {
  const t = await startTestServer();
  const res = await t.request('/api/leads', { method: 'POST', body: { name: 'A', message: 'Hi' } });
  assert.equal(res.status, 400);
  await t.close();
});

test('admin can list leads', async () => {
  const t = await startTestServer();
  addUser(t.db, { id: 1, role: 'admin', team: 'sales' });
  await t.request('/api/leads', { method: 'POST', body: { name: 'A', email: 'a@mail.example', message: 'Hi' } });
  const res = await t.request('/api/leads', { userId: 1 });
  assert.equal(res.status, 200);
  assert.equal(res.body.length, 1);
  await t.close();
});

test('manager cannot see accounts leads', async () => {
  const t = await startTestServer();
  try {
    addUser(t.db, { id: 2, role: 'manager', team: 'sales' });
    addUser(t.db, { id: 3, role: 'manager', team: 'accounts' });

    t.db.prepare("INSERT INTO leads (name, email, message, team) VALUES ('Sales Lead', 's@mail.example', 'Hi', 'sales')").run();
    const accountsLead = t.db
      .prepare("INSERT INTO leads (name, email, message, team) VALUES ('Accounts Lead', 'a@mail.example', 'Hi', 'accounts')")
      .run();

    const list = await t.request('/api/leads', { userId: 2 });
    assert.equal(list.status, 200);
    assert.equal(list.body.length, 1);
    assert.equal(list.body[0].team, 'sales');

    const detail = await t.request(`/api/leads/${accountsLead.lastInsertRowid}`, { userId: 2 });
    assert.equal(detail.status, 404);
  } finally {
    await t.close();
  }
});




test('notes written before migration 003 still show their text', async () => {
  const { openDb, migrate } = await import('../server/db.js');
  const db = openDb(':memory:');
  db.exec('CREATE TABLE schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
  for (const file of ['001_init.sql', '002_notes.sql']) {
    const { readFileSync } = await import('node:fs');
    db.exec(readFileSync(`server/migrations/${file}`, 'utf8'));
    db.prepare('INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)').run(file, 'x');
  }
  db.prepare("INSERT INTO users (id, name, email, role, team) VALUES (1, 'A', 'a@mail.example', 'admin', 'sales')").run();
  db.prepare("INSERT INTO leads (id, name, email, message, team) VALUES (1, 'L', 'l@mail.example', 'm', 'sales')").run();
  db.prepare("INSERT INTO notes (lead_id, author_id, body) VALUES (1, 1, 'old note text')").run();

  migrate(db);

  const note = db.prepare('SELECT content FROM notes WHERE lead_id = 1').get();
  assert.equal(note.content, 'old note text');
});

test('the same enquiry submitted twice creates one lead and one email', async () => {
  const t = await startTestServer();
  try {
    const body = { name: 'Pat', email: 'pat@mail.example', message: 'Hi', submission_id: 'form-abc-1' };
    await t.request('/api/leads', { method: 'POST', body });
    await t.request('/api/leads', { method: 'POST', body });

    assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM leads').get().n, 1);
    assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM outbox').get().n, 1);
  } finally {
    await t.close();
  }
});


test('daily summary window starts at IST midnight, whatever the server timezone', () => {
  // 03:30 UTC on 25 Dec is 09:00 IST on 25 Dec. The summary covers 24 Dec IST.
  const { start, end } = digestWindow(new Date('2026-12-25T03:30:00Z'));
  assert.equal(start.toISOString(), '2026-12-23T18:30:00.000Z');
  assert.equal(end.toISOString(), '2026-12-24T18:29:59.999Z');
});