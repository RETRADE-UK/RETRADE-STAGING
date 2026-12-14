'use strict';
const { PGlite } = require('@electric-sql/pglite');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const dir = require('node:path').join(__dirname, '../../supabase/migrations');
const files = fs.readdirSync(dir).filter(x => x.endsWith('_staging_account_partner_columns.sql'));
assert.equal(files.length, 1);
const sql = fs.readFileSync(dir + '/' + files[0], 'utf8');
const owner = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
async function test() {
  const db = new PGlite();
  const rows = async s => (await db.query(s)).rows;
  try {
    await db.exec(`
      CREATE ROLE authenticated;
      CREATE SCHEMA auth;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
        AS $$ SELECT current_setting('test.owner')::uuid $$;
      GRANT USAGE ON SCHEMA auth TO authenticated;
      CREATE TABLE public.accounts(id text PRIMARY KEY, user_id uuid NOT NULL,
        name text NOT NULL, default_split_percent numeric);
      ALTER TABLE public.accounts ENABLE ROW LEVEL SECURITY;
      GRANT SELECT, INSERT, UPDATE, DELETE ON public.accounts TO authenticated;
      CREATE POLICY accounts_owner_all ON public.accounts FOR ALL TO authenticated
        USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id);
      INSERT INTO public.accounts VALUES ('a','${owner}','Test A',40), ('b','${other}','Test B',NULL);
    `);
    const before = await rows('SELECT * FROM accounts ORDER BY id');
    await db.exec('BEGIN;\n' + sql + '\nROLLBACK;');
    assert.deepEqual(await rows('SELECT * FROM accounts ORDER BY id'), before);
    await db.exec('BEGIN;\n' + sql + '\nCOMMIT;');
    assert.deepEqual(await rows('SELECT * FROM accounts ORDER BY id'),
      before.map(row => ({...row, arrangement_model: null, payment_timing: null})));
    await db.exec(`SET ROLE authenticated; SET test.owner = '${owner}';`);
    assert.deepEqual(await rows('SELECT id FROM accounts'), [{id:'a'}]);
    assert.deepEqual(await rows("UPDATE accounts SET payment_timing='upfront' WHERE id='b' RETURNING id"), []);
    assert.deepEqual(await rows("DELETE FROM accounts WHERE id='b' RETURNING id"), []);
    await assert.rejects(db.exec(`UPDATE accounts SET user_id='${other}' WHERE id='a'`), {code:'42501'});
    await assert.rejects(db.exec(`INSERT INTO accounts VALUES ('c','${other}','Test C',10)`), {code:'42501'});
    for (const [model,timing] of [['fixed_cost','upfront'],['profit_share','on_sale']]) {
      const update = await db.query("UPDATE accounts SET arrangement_model=$1, payment_timing=$2 WHERE id='a' RETURNING id",[model,timing]);
      assert.deepEqual(update.rows, [{id:'a'}]);
    }
    for (const column of ['arrangement_model','payment_timing']) {
      await assert.rejects(db.exec(`UPDATE accounts SET ${column}='invalid'`), {code:'23514'});
    }
    await db.exec(`SET test.owner = '${other}';`);
    assert.deepEqual(await rows('SELECT id, payment_timing FROM accounts'), [{id:'b',payment_timing:null}]);
    console.log('PASS partner terms, rollback, legacy rows, checks and two-owner isolation (synthetic)');
  } finally { await db.close(); }
}
test().catch(e => { console.error(e.message); process.exitCode = 1; });
