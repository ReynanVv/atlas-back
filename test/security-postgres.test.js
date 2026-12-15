import test from 'node:test'
import assert from 'node:assert/strict'
import { inTransaction, assertExerciseAccess, assertTemplateAccess, assertStudentLink } from '../src/improvements/access.js'
import { lockInvitationByToken, consumeInvitation } from '../src/auth/invitations.js'

const testUrl = process.env.ATLAS_TEST_DATABASE_URL
test('Postgres: actual scoped references and competing invite consumers', {skip: !testUrl}, async () => {
  // Never run destructive fixture setup against an external or production database.
  const url = new URL(testUrl)
  assert.ok(['localhost','127.0.0.1'].includes(url.hostname) && url.pathname === '/atlas_test')
  const {Pool} = await import('pg')
  const pool = new Pool({connectionString:testUrl, max:4})
  const id = '10000000-0000-4000-8000-000000000001'
  const trainerB = '10000000-0000-4000-8000-000000000002'
  const student = '10000000-0000-4000-8000-000000000003'
  const item = '10000000-0000-4000-8000-000000000004'
  try {
    await pool.query(`
      CREATE TABLE atlas_exercises (id uuid PRIMARY KEY, owner_id uuid);
      CREATE TABLE atlas_workout_templates (id uuid PRIMARY KEY, trainer_id uuid NOT NULL);
      CREATE TABLE atlas_trainer_students (trainer_id uuid, student_id uuid);
      CREATE TABLE atlas_invitations (id uuid PRIMARY KEY, trainer_id uuid, student_email text, token_hash text UNIQUE, accepted_at timestamptz, expires_at timestamptz);
    `)
    await pool.query('INSERT INTO atlas_exercises VALUES ($1,$2)',[item,trainerB])
    await pool.query('INSERT INTO atlas_workout_templates VALUES ($1,$2)',[item,trainerB])
    await pool.query('INSERT INTO atlas_trainer_students VALUES ($1,$2)',[trainerB,student])
    await assert.rejects(assertExerciseAccess(pool,id,[{exercises:[{exerciseId:item}]}]),e=>e.statusCode===404)
    await assertExerciseAccess(pool,trainerB,[{exercises:[{exerciseId:item}]}])
    await assert.rejects(assertTemplateAccess(pool,id,item),e=>e.statusCode===404)
    await assertTemplateAccess(pool,trainerB,item)
    await assert.rejects(assertStudentLink(pool,id,student),e=>e.statusCode===404)
    await assertStudentLink(pool,trainerB,student)
    await pool.query("INSERT INTO atlas_invitations (id,trainer_id,token_hash,expires_at) VALUES ($1,$2,'hash',NOW()+INTERVAL '1 hour')",[item,id])
    const attempt = email => inTransaction(pool,async client=>{
      const invite=await lockInvitationByToken(client,'hash')
      await consumeInvitation(client,invite.id,email)
    })
    const results=await Promise.allSettled([attempt('a@example.test'),attempt('b@example.test')])
    assert.equal(results.filter(r=>r.status==='fulfilled').length,1)
    assert.equal(results.find(r=>r.status==='rejected').reason.statusCode,409)
    const {rows}=await pool.query('SELECT accepted_at, student_email FROM atlas_invitations WHERE id=$1',[item])
    assert.ok(rows[0].accepted_at)
    assert.ok(['a@example.test','b@example.test'].includes(rows[0].student_email))
  } finally {
    // The CI service database is disposable. Leave fixtures for inspection;
    // no DROP, TRUNCATE or deletion is needed.
    await pool.end()
  }
})
