export async function ensureProgressRecordsSchema(pool){
  await pool.query(`
    CREATE TABLE IF NOT EXISTS atlas_progress_assessments (
      id UUID PRIMARY KEY, student_id UUID NOT NULL REFERENCES atlas_users(id) ON DELETE CASCADE,
      shared_trainer_id UUID REFERENCES atlas_users(id) ON DELETE SET NULL,
      measured_on DATE NOT NULL, weight NUMERIC(6,2), waist NUMERIC(6,2), hips NUMERIC(6,2),
      chest NUMERIC(6,2), arm NUMERIC(6,2), thigh NUMERIC(6,2),
      notes TEXT NOT NULL DEFAULT '', created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_atlas_progress_assessments_student ON atlas_progress_assessments(student_id, measured_on DESC);
    CREATE TABLE IF NOT EXISTS atlas_progress_media (
      assessment_id UUID NOT NULL REFERENCES atlas_progress_assessments(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK(kind IN ('photo','video')), mime TEXT NOT NULL,
      content BYTEA NOT NULL, PRIMARY KEY(assessment_id,kind)
    );
    ALTER TABLE atlas_progress_media ADD COLUMN IF NOT EXISTS object_key TEXT;
    ALTER TABLE atlas_progress_media ADD COLUMN IF NOT EXISTS object_bytes INTEGER;
    CREATE TABLE IF NOT EXISTS atlas_progress_goals (
      id UUID PRIMARY KEY, student_id UUID NOT NULL REFERENCES atlas_users(id) ON DELETE CASCADE,
      created_by UUID NOT NULL REFERENCES atlas_users(id) ON DELETE CASCADE,
      trainer_id UUID REFERENCES atlas_users(id) ON DELETE SET NULL,
      title TEXT NOT NULL, target TEXT NOT NULL, due_on DATE, completed BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_atlas_progress_goals_student ON atlas_progress_goals(student_id, created_at DESC);
  `)
}
