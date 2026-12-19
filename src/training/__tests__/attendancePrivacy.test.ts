/**
 * Attendance is personal data about children (plan section 7, Q6). It lives
 * inside the training session record (`training_sessions.attendance`), so it
 * must go wherever the coach's data goes on "delete all cloud data" and on
 * account deletion. These checks pin that against the SQL that runs in the
 * cloud; the local half (clearAllUserData) is covered in
 * src/datastore/__tests__/SyncedDataStore.test.ts.
 *
 * @critical
 */
import fs from 'fs';
import path from 'path';

const dir = path.join(process.cwd(), 'supabase/migrations');
const strip = (raw: string) => raw.replace(/--.*$/gm, '').replace(/\s+/g, ' ');
const migrations = fs
  .readdirSync(dir)
  .filter((f) => /^\d{3}_.*\.sql$/.test(f))
  .sort()
  .map((f) => ({ file: f, sql: strip(fs.readFileSync(path.join(dir, f), 'utf8')) }));

/**
 * The body (bodies) of the last migration that (re)defines clear_all_user_data: the one in force.
 * A migration may define it more than once (086 picks the club-layer or the plain variant by
 * environment), and the body may be dollar-quoted with any tag ($$, $fn$): every variant is returned.
 */
function latestClearAllUserData(): { file: string; bodies: string[] } {
  const head = /CREATE OR REPLACE FUNCTION (public\.)?clear_all_user_data\(\)/gi;
  const defining = migrations.filter((m) => new RegExp(head.source, 'i').test(m.sql));
  const last = defining[defining.length - 1];
  const bodies: string[] = [];
  for (const match of last.sql.matchAll(head)) {
    const rest = last.sql.slice(match.index);
    const open = /AS (\$\w*\$)/.exec(rest);
    if (!open) continue;
    const from = open.index + open[0].length;
    bodies.push(rest.slice(from, rest.indexOf(open[1], from)));
  }
  return { file: last.file, bodies };
}

describe('attendance privacy: the cloud deletion paths', () => {
  it('"Delete all cloud data" (clear_all_user_data, also run by the delete-account function) removes the sessions and their attendance', () => {
    const { bodies } = latestClearAllUserData();
    expect(bodies.length).toBeGreaterThan(0);
    for (const body of bodies) {
      // Personal sessions go; since 077 a session owned by a club team
      // (club_team_id set) belongs to the team and is skipped (club plan C13, T10).
      expect(body).toMatch(/DELETE FROM (public\.)?training_sessions WHERE user_id = v_user_id( AND club_team_id IS NULL)?;/);
      expect(body).toMatch(/v_user_id := auth\.uid\(\);/);
    }
  });

  it('"Delete all cloud data" removes the drill library too', () => {
    const { bodies } = latestClearAllUserData();
    expect(bodies.length).toBeGreaterThan(0);
    for (const body of bodies) expect(body).toMatch(/DELETE FROM (public\.)?drills WHERE user_id = v_user_id( AND club_team_id IS NULL)?;/);
  });

  it('"Delete all cloud data" removes the Aktiivinen aika measurements (086)', () => {
    const { bodies } = latestClearAllUserData();
    expect(bodies.length).toBeGreaterThan(0);
    for (const body of bodies) expect(body).toMatch(/DELETE FROM (public\.)?active_time_records WHERE user_id = v_user_id;/);
  });

  it('account deletion cascades: drills rows go with the auth user', () => {
    const m071 = migrations.find((m) => m.file.startsWith('071_'))!;
    const table = m071.sql.slice(m071.sql.search(/CREATE TABLE IF NOT EXISTS drills/));
    expect(table).toMatch(/^CREATE TABLE IF NOT EXISTS drills \( user_id uuid NOT NULL REFERENCES auth\.users\(id\) ON DELETE CASCADE/);
  });

  it('attendance has no table of its own: it is a column of training_sessions', () => {
    const all = migrations.map((m) => m.sql).join(' ');
    expect(all).not.toMatch(/CREATE TABLE (IF NOT EXISTS )?(public\.)?\w*attendance\w*/i);
    expect(all).toMatch(/attendance jsonb NOT NULL DEFAULT '\[\]'::jsonb/);
  });

  it('account deletion cascades: training_sessions rows go with the auth user', () => {
    const m071 = migrations.find((m) => m.file.startsWith('071_'))!;
    const table = m071.sql.slice(m071.sql.search(/CREATE TABLE IF NOT EXISTS training_sessions/));
    expect(table).toMatch(/^CREATE TABLE IF NOT EXISTS training_sessions \( user_id uuid NOT NULL REFERENCES auth\.users\(id\) ON DELETE CASCADE/);
  });

  it('the delete-account function clears the data, then deletes the auth user', () => {
    const handler = fs.readFileSync(path.join(process.cwd(), 'supabase/functions/delete-account/handler.ts'), 'utf8');
    const clear = handler.indexOf("rpc('clear_all_user_data')");
    const del = handler.indexOf('auth.admin.deleteUser(');
    expect(clear).toBeGreaterThan(-1);
    expect(del).toBeGreaterThan(clear);
  });
});
