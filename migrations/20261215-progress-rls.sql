-- Execute as table owner in the intended database after backup and staging validation.
-- Runtime connections use SET LOCAL ROLE only on progress-record endpoints.
BEGIN;
SET LOCAL search_path = public, pg_catalog;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='atlas_progress_runtime') THEN
    CREATE ROLE atlas_progress_runtime NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
  END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='atlas_progress_runtime'
     AND (rolsuper OR rolbypassrls OR rolcanlogin OR rolcreaterole OR rolcreatedb)) THEN
    RAISE EXCEPTION 'atlas_progress_runtime must be a restricted NOLOGIN role';
  END IF;
END $$;
GRANT USAGE ON SCHEMA public TO atlas_progress_runtime;
GRANT SELECT (trainer_id,student_id) ON atlas_trainer_students TO atlas_progress_runtime;
GRANT SELECT,INSERT,UPDATE,DELETE ON atlas_progress_assessments,atlas_progress_media,atlas_progress_goals TO atlas_progress_runtime;
ALTER TABLE atlas_progress_assessments ENABLE ROW LEVEL SECURITY;
ALTER TABLE atlas_progress_media ENABLE ROW LEVEL SECURITY;
ALTER TABLE atlas_progress_goals ENABLE ROW LEVEL SECURITY;
CREATE POLICY atlas_assessment_read ON atlas_progress_assessments FOR SELECT TO atlas_progress_runtime USING (
 (current_setting('atlas.actor_role',true)='student' AND student_id::text=current_setting('atlas.actor_id',true))
 OR (current_setting('atlas.actor_role',true)='trainer' AND shared_trainer_id::text=current_setting('atlas.actor_id',true)
  AND EXISTS(SELECT 1 FROM atlas_trainer_students l WHERE l.student_id=atlas_progress_assessments.student_id AND l.trainer_id=atlas_progress_assessments.shared_trainer_id))
);
CREATE POLICY atlas_assessment_insert ON atlas_progress_assessments FOR INSERT TO atlas_progress_runtime WITH CHECK (
 current_setting('atlas.actor_role',true)='student' AND student_id::text=current_setting('atlas.actor_id',true)
 AND (shared_trainer_id IS NULL OR EXISTS(SELECT 1 FROM atlas_trainer_students l WHERE l.student_id=atlas_progress_assessments.student_id AND l.trainer_id=atlas_progress_assessments.shared_trainer_id))
);
CREATE POLICY atlas_assessment_update ON atlas_progress_assessments FOR UPDATE TO atlas_progress_runtime
 USING (current_setting('atlas.actor_role',true)='student' AND student_id::text=current_setting('atlas.actor_id',true))
 WITH CHECK (current_setting('atlas.actor_role',true)='student' AND student_id::text=current_setting('atlas.actor_id',true)
 AND (shared_trainer_id IS NULL OR EXISTS(SELECT 1 FROM atlas_trainer_students l WHERE l.student_id=atlas_progress_assessments.student_id AND l.trainer_id=atlas_progress_assessments.shared_trainer_id)));
CREATE POLICY atlas_assessment_delete ON atlas_progress_assessments FOR DELETE TO atlas_progress_runtime
 USING (current_setting('atlas.actor_role',true)='student' AND student_id::text=current_setting('atlas.actor_id',true));
CREATE POLICY atlas_media_read ON atlas_progress_media FOR SELECT TO atlas_progress_runtime
 USING (EXISTS(SELECT 1 FROM atlas_progress_assessments a WHERE a.id=assessment_id));
CREATE POLICY atlas_media_insert ON atlas_progress_media FOR INSERT TO atlas_progress_runtime
 WITH CHECK (current_setting('atlas.actor_role',true)='student' AND EXISTS(SELECT 1 FROM atlas_progress_assessments a WHERE a.id=assessment_id AND a.student_id::text=current_setting('atlas.actor_id',true)));
CREATE POLICY atlas_media_delete ON atlas_progress_media FOR DELETE TO atlas_progress_runtime
 USING (current_setting('atlas.actor_role',true)='student' AND EXISTS(SELECT 1 FROM atlas_progress_assessments a WHERE a.id=assessment_id AND a.student_id::text=current_setting('atlas.actor_id',true)));
CREATE POLICY atlas_goal_read ON atlas_progress_goals FOR SELECT TO atlas_progress_runtime USING (
 (current_setting('atlas.actor_role',true)='student' AND student_id::text=current_setting('atlas.actor_id',true))
 OR (current_setting('atlas.actor_role',true)='trainer' AND trainer_id::text=current_setting('atlas.actor_id',true)
 AND EXISTS(SELECT 1 FROM atlas_trainer_students l WHERE l.student_id=atlas_progress_goals.student_id AND l.trainer_id=atlas_progress_goals.trainer_id))
);
CREATE POLICY atlas_goal_insert ON atlas_progress_goals FOR INSERT TO atlas_progress_runtime WITH CHECK (
 created_by::text=current_setting('atlas.actor_id',true) AND
 ((current_setting('atlas.actor_role',true)='student' AND student_id=created_by) OR (current_setting('atlas.actor_role',true)='trainer' AND trainer_id=created_by))
 AND (trainer_id IS NULL OR EXISTS(SELECT 1 FROM atlas_trainer_students l WHERE l.student_id=atlas_progress_goals.student_id AND l.trainer_id=atlas_progress_goals.trainer_id))
);
CREATE POLICY atlas_goal_update ON atlas_progress_goals FOR UPDATE TO atlas_progress_runtime USING (
 (current_setting('atlas.actor_role',true)='student' AND student_id::text=current_setting('atlas.actor_id',true))
 OR (current_setting('atlas.actor_role',true)='trainer' AND created_by::text=current_setting('atlas.actor_id',true) AND trainer_id=created_by
 AND EXISTS(SELECT 1 FROM atlas_trainer_students l WHERE l.student_id=atlas_progress_goals.student_id AND l.trainer_id=atlas_progress_goals.trainer_id))
) WITH CHECK (
 (current_setting('atlas.actor_role',true)='student' AND student_id::text=current_setting('atlas.actor_id',true))
 OR (current_setting('atlas.actor_role',true)='trainer' AND created_by::text=current_setting('atlas.actor_id',true) AND trainer_id=created_by
 AND EXISTS(SELECT 1 FROM atlas_trainer_students l WHERE l.student_id=atlas_progress_goals.student_id AND l.trainer_id=atlas_progress_goals.trainer_id))
);
CREATE POLICY atlas_goal_delete ON atlas_progress_goals FOR DELETE TO atlas_progress_runtime USING (
 (current_setting('atlas.actor_role',true)='student' AND student_id::text=current_setting('atlas.actor_id',true))
 OR (current_setting('atlas.actor_role',true)='trainer' AND created_by::text=current_setting('atlas.actor_id',true) AND trainer_id=created_by
 AND EXISTS(SELECT 1 FROM atlas_trainer_students l WHERE l.student_id=atlas_progress_goals.student_id AND l.trainer_id=atlas_progress_goals.trainer_id))
);
COMMIT;
-- Grant membership to the actual runtime login separately:
-- GRANT atlas_progress_runtime TO <runtime_login>;
-- Set ATLAS_PROGRESS_RLS=true only after grants and verification.
