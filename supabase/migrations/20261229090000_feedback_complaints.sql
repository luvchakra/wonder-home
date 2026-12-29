-- Feedback / complaints (story 16-015, the owner 2026-12-29: "make it
-- feedback/complaints ... add an option for complaints").
--
-- One more kind, 'complaint'. The check is replaced by a wider one, so every
-- row already stored passes it and nothing stored changes. Safe with the code
-- that is live before it (which never sends the new kind); the new code needs
-- it, so it runs on live before the merge.
--
-- Rollback, once no row is a complaint: the same statement without 'complaint'.

alter table public.app_feedback
  drop constraint if exists app_feedback_kind_check,
  add constraint app_feedback_kind_check check (kind in ('feature', 'idea', 'issue', 'complaint', 'comment'));
