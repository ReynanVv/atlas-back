import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import {setProgressScope} from '../src/improvements/progress-db.js'
const url=process.env.ATLAS_TEST_DATABASE_URL
test('Postgres RLS blocks unrelated records even without application WHERE clause',{skip:!url},async()=>{
  const parsed=new URL(url)
  assert.ok(['localhost','127.0.0.1'].includes(parsed.hostname)&&parsed.pathname==='/atlas_test')
  const {Client}=await import('pg')
  const db=new Client({connectionString:url})
  const student='10000000-0000-4000-8000-000000000001',other='10000000-0000-4000-8000-000000000002',trainer='10000000-0000-4000-8000-000000000003'
  const record='10000000-0000-4000-8000-000000000004',privateRecord='10000000-0000-4000-8000-000000000005'
  await db.connect()
  try{
    await db.query(`CREATE SCHEMA atlas_rls_fixture;
      SET search_path=atlas_rls_fixture,pg_catalog;
      CREATE TABLE atlas_trainer_students(trainer_id uuid,student_id uuid);
      CREATE TABLE atlas_progress_assessments(id uuid PRIMARY KEY,student_id uuid,shared_trainer_id uuid);
      CREATE TABLE atlas_progress_media(assessment_id uuid,kind text);
      CREATE TABLE atlas_progress_goals(id uuid,student_id uuid,created_by uuid,trainer_id uuid)`)
    await db.query('INSERT INTO atlas_trainer_students VALUES($1,$2)',[trainer,student])
    await db.query('INSERT INTO atlas_progress_assessments VALUES($1,$2,$3),($4,$5,NULL)',[record,student,trainer,privateRecord,other])
    await db.query("INSERT INTO atlas_progress_media VALUES($1,'photo'),($2,'photo')",[record,privateRecord])
    let sql=await fs.readFile(new URL('../migrations/20261215-progress-rls.sql',import.meta.url),'utf8')
    sql=sql.replace('search_path = public,','search_path = atlas_rls_fixture,').replace('ON SCHEMA public TO','ON SCHEMA atlas_rls_fixture TO')
    await db.query(sql)
    await db.query('BEGIN')
    await setProgressScope(db,{id:trainer,role:'trainer'})
    assert.deepEqual((await db.query('SELECT id FROM atlas_progress_assessments')).rows,[{id:record}])
    assert.deepEqual((await db.query('SELECT assessment_id FROM atlas_progress_media')).rows,[{assessment_id:record}])
    assert.equal((await db.query('UPDATE atlas_progress_assessments SET shared_trainer_id=NULL')).rowCount,0)
    await db.query('COMMIT')
    await db.query('BEGIN')
    await setProgressScope(db,{id:other,role:'student'})
    assert.deepEqual((await db.query('SELECT id FROM atlas_progress_assessments')).rows,[{id:privateRecord}])
    assert.equal((await db.query('DELETE FROM atlas_progress_assessments WHERE id=$1',[record])).rowCount,0)
    await db.query('ROLLBACK')
    await db.query('BEGIN')
    await db.query('SET LOCAL ROLE atlas_progress_runtime')
    assert.equal((await db.query('SELECT id FROM atlas_progress_assessments')).rowCount,0)
    await db.query('ROLLBACK')
  }finally{await db.end()}
})
