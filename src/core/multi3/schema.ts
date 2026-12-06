export const M3_SCHEMA_VERSION = 1;

export const M3_SCHEMA = `
CREATE TABLE IF NOT EXISTS m3_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  root_path TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS requirements (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  original_text TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS requirement_versions (
  id TEXT PRIMARY KEY,
  requirement_id TEXT NOT NULL REFERENCES requirements(id),
  version INTEGER NOT NULL,
  content_hash TEXT NOT NULL,
  content_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('DRAFT','FROZEN','SUPERSEDED')),
  created_at INTEGER NOT NULL,
  UNIQUE(requirement_id, version)
);
CREATE UNIQUE INDEX IF NOT EXISTS one_frozen_requirement
  ON requirement_versions(requirement_id) WHERE status='FROZEN';

CREATE TABLE IF NOT EXISTS plans (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  requirement_version_id TEXT NOT NULL REFERENCES requirement_versions(id),
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS plan_versions (
  id TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL REFERENCES plans(id),
  version INTEGER NOT NULL,
  content_hash TEXT NOT NULL,
  snapshot_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('DRAFT','PROPOSED','APPROVED','ACTIVE','SUPERSEDED','REJECTED')),
  created_at INTEGER NOT NULL,
  UNIQUE(plan_id, version)
);
CREATE UNIQUE INDEX IF NOT EXISTS one_active_plan
  ON plan_versions(plan_id) WHERE status='ACTIVE';

CREATE TABLE IF NOT EXISTS boss_identities (
  boss_id TEXT PRIMARY KEY,
  public_key_pem TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('ACTIVE','REVOKED')),
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS boss_sessions (
  session_id TEXT PRIMARY KEY,
  boss_id TEXT NOT NULL REFERENCES boss_identities(boss_id),
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER
);

CREATE TABLE IF NOT EXISTS boss_approvals (
  approval_id TEXT PRIMARY KEY,
  boss_id TEXT NOT NULL REFERENCES boss_identities(boss_id),
  session_id TEXT NOT NULL REFERENCES boss_sessions(session_id),
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  target_hash TEXT NOT NULL,
  purpose TEXT NOT NULL,
  decision TEXT NOT NULL CHECK(decision IN ('APPROVED','REJECTED')),
  nonce TEXT NOT NULL UNIQUE,
  issued_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  signature TEXT NOT NULL,
  consumed_at INTEGER
);

CREATE TABLE IF NOT EXISTS plan_approvals (
  id TEXT PRIMARY KEY,
  plan_version_id TEXT NOT NULL REFERENCES plan_versions(id),
  approval_id TEXT NOT NULL UNIQUE REFERENCES boss_approvals(approval_id),
  expected_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS agents (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT NOT NULL,
  exam_status TEXT NOT NULL CHECK(exam_status IN ('PASSED','FAILED','PENDING')),
  permissions_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS project_agents (
  project_id TEXT NOT NULL REFERENCES projects(id),
  agent_id TEXT NOT NULL REFERENCES agents(id),
  PRIMARY KEY(project_id, agent_id)
);

CREATE TABLE IF NOT EXISTS plan_tasks (
  id TEXT PRIMARY KEY,
  plan_version_id TEXT NOT NULL REFERENCES plan_versions(id),
  task_key TEXT NOT NULL,
  title TEXT NOT NULL,
  owner_agent_id TEXT NOT NULL REFERENCES agents(id),
  acceptance_json TEXT NOT NULL,
  output_artifacts_json TEXT NOT NULL,
  estimated_effort INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'PENDING',
  UNIQUE(plan_version_id, task_key)
);

CREATE TABLE IF NOT EXISTS task_dependencies (
  task_id TEXT NOT NULL REFERENCES plan_tasks(id),
  depends_on_task_id TEXT NOT NULL REFERENCES plan_tasks(id),
  PRIMARY KEY(task_id, depends_on_task_id),
  CHECK(task_id <> depends_on_task_id)
);

CREATE TABLE IF NOT EXISTS expected_artifacts (
  id TEXT PRIMARY KEY,
  plan_version_id TEXT NOT NULL REFERENCES plan_versions(id),
  path TEXT NOT NULL,
  required INTEGER NOT NULL DEFAULT 1,
  min_size INTEGER NOT NULL DEFAULT 1,
  sha256 TEXT,
  UNIQUE(plan_version_id, path)
);

CREATE TABLE IF NOT EXISTS audit_events (
  id TEXT PRIMARY KEY,
  project_id TEXT,
  correlation_id TEXT NOT NULL,
  actor_type TEXT NOT NULL,
  actor_id TEXT,
  action TEXT NOT NULL,
  target_type TEXT,
  target_id TEXT,
  before_hash TEXT,
  after_hash TEXT,
  result TEXT NOT NULL,
  prev_hash TEXT NOT NULL,
  event_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS outbox (
  id TEXT PRIMARY KEY,
  aggregate_type TEXT NOT NULL,
  aggregate_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  published_at INTEGER,
  created_at INTEGER NOT NULL
);

-- Approved plan content is immutable. Changes require a new plan version.
CREATE TRIGGER IF NOT EXISTS plan_task_no_update
BEFORE UPDATE OF plan_version_id, task_key, title, owner_agent_id, acceptance_json, output_artifacts_json ON plan_tasks
WHEN (SELECT status FROM plan_versions WHERE id=OLD.plan_version_id) IN ('APPROVED','ACTIVE')
BEGIN SELECT RAISE(ABORT, 'PLAN_CONTENT_IMMUTABLE'); END;

CREATE TRIGGER IF NOT EXISTS plan_task_no_delete
BEFORE DELETE ON plan_tasks
WHEN (SELECT status FROM plan_versions WHERE id=OLD.plan_version_id) IN ('APPROVED','ACTIVE')
BEGIN SELECT RAISE(ABORT, 'PLAN_CONTENT_IMMUTABLE'); END;

CREATE TRIGGER IF NOT EXISTS dependency_no_update
BEFORE UPDATE ON task_dependencies
WHEN (SELECT status FROM plan_versions WHERE id=(SELECT plan_version_id FROM plan_tasks WHERE id=OLD.task_id)) IN ('APPROVED','ACTIVE')
BEGIN SELECT RAISE(ABORT, 'PLAN_CONTENT_IMMUTABLE'); END;

CREATE TRIGGER IF NOT EXISTS dependency_no_delete
BEFORE DELETE ON task_dependencies
WHEN (SELECT status FROM plan_versions WHERE id=(SELECT plan_version_id FROM plan_tasks WHERE id=OLD.task_id)) IN ('APPROVED','ACTIVE')
BEGIN SELECT RAISE(ABORT, 'PLAN_CONTENT_IMMUTABLE'); END;

CREATE TRIGGER IF NOT EXISTS expected_artifact_no_update
BEFORE UPDATE ON expected_artifacts
WHEN (SELECT status FROM plan_versions WHERE id=OLD.plan_version_id) IN ('APPROVED','ACTIVE')
BEGIN SELECT RAISE(ABORT, 'PLAN_CONTENT_IMMUTABLE'); END;

CREATE TRIGGER IF NOT EXISTS expected_artifact_no_delete
BEFORE DELETE ON expected_artifacts
WHEN (SELECT status FROM plan_versions WHERE id=OLD.plan_version_id) IN ('APPROVED','ACTIVE')
BEGIN SELECT RAISE(ABORT, 'PLAN_CONTENT_IMMUTABLE'); END;

CREATE TRIGGER IF NOT EXISTS audit_no_update
BEFORE UPDATE ON audit_events
BEGIN SELECT RAISE(ABORT, 'AUDIT_APPEND_ONLY'); END;

CREATE TRIGGER IF NOT EXISTS audit_no_delete
BEFORE DELETE ON audit_events
BEGIN SELECT RAISE(ABORT, 'AUDIT_APPEND_ONLY'); END;

CREATE TRIGGER IF NOT EXISTS plan_approval_required
BEFORE UPDATE OF status ON plan_versions
WHEN NEW.status IN ('APPROVED','ACTIVE') AND NOT EXISTS (
  SELECT 1 FROM plan_approvals pa WHERE pa.plan_version_id=NEW.id AND pa.expected_hash=NEW.content_hash
)
BEGIN SELECT RAISE(ABORT, 'PLAN_APPROVAL_REQUIRED'); END;

CREATE TRIGGER IF NOT EXISTS plan_task_no_insert
BEFORE INSERT ON plan_tasks
WHEN (SELECT status FROM plan_versions WHERE id=NEW.plan_version_id) IN ('APPROVED','ACTIVE')
BEGIN SELECT RAISE(ABORT, 'PLAN_CONTENT_IMMUTABLE'); END;

CREATE TRIGGER IF NOT EXISTS dependency_no_insert
BEFORE INSERT ON task_dependencies
WHEN (SELECT status FROM plan_versions WHERE id=(SELECT plan_version_id FROM plan_tasks WHERE id=NEW.task_id)) IN ('APPROVED','ACTIVE')
BEGIN SELECT RAISE(ABORT, 'PLAN_CONTENT_IMMUTABLE'); END;

CREATE TRIGGER IF NOT EXISTS expected_artifact_no_insert
BEFORE INSERT ON expected_artifacts
WHEN (SELECT status FROM plan_versions WHERE id=NEW.plan_version_id) IN ('APPROVED','ACTIVE')
BEGIN SELECT RAISE(ABORT, 'PLAN_CONTENT_IMMUTABLE'); END;

INSERT OR IGNORE INTO m3_meta(key,value) VALUES('schema_version','${M3_SCHEMA_VERSION}');

CREATE TABLE IF NOT EXISTS task_runs (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES plan_tasks(id),
  attempt INTEGER NOT NULL,
  status TEXT NOT NULL,
  developer_agent_id TEXT NOT NULL REFERENCES agents(id),
  fencing_token INTEGER NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  started_at INTEGER,
  ended_at INTEGER
);
CREATE TABLE IF NOT EXISTS task_leases (
  task_id TEXT PRIMARY KEY REFERENCES plan_tasks(id),
  owner TEXT NOT NULL,
  fencing_token INTEGER NOT NULL,
  lease_expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS task_evidence (
  id TEXT PRIMARY KEY,
  task_run_id TEXT NOT NULL REFERENCES task_runs(id),
  kind TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS reviewer_assignments (
  id TEXT PRIMARY KEY,
  plan_version_id TEXT NOT NULL REFERENCES plan_versions(id),
  task_id TEXT NOT NULL REFERENCES plan_tasks(id),
  reviewer_agent_id TEXT NOT NULL REFERENCES agents(id),
  status TEXT NOT NULL,
  UNIQUE(plan_version_id, task_id)
);
CREATE TABLE IF NOT EXISTS reviews (
  id TEXT PRIMARY KEY,
  task_run_id TEXT NOT NULL REFERENCES task_runs(id),
  reviewer_agent_id TEXT NOT NULL REFERENCES agents(id),
  developer_agent_id TEXT NOT NULL REFERENCES agents(id),
  independent INTEGER NOT NULL,
  decision TEXT NOT NULL,
  findings_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS expected_artifacts (
  id TEXT PRIMARY KEY,
  plan_version_id TEXT NOT NULL REFERENCES plan_versions(id),
  path TEXT NOT NULL,
  required INTEGER NOT NULL DEFAULT 1,
  min_size INTEGER NOT NULL DEFAULT 1,
  UNIQUE(plan_version_id, path)
);
CREATE TABLE IF NOT EXISTS deliveries (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  plan_version_id TEXT NOT NULL REFERENCES plan_versions(id),
  status TEXT NOT NULL,
  evidence_json TEXT NOT NULL,
  accepted_by TEXT,
  accepted_at INTEGER,
  accepted_approval_id TEXT
);
CREATE TABLE IF NOT EXISTS actual_artifacts (
  id TEXT PRIMARY KEY,
  delivery_id TEXT NOT NULL REFERENCES deliveries(id),
  path TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  size INTEGER NOT NULL,
  verified_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS delivery_waivers (
  id TEXT PRIMARY KEY,
  plan_version_id TEXT NOT NULL REFERENCES plan_versions(id),
  artifact_path TEXT NOT NULL,
  reason TEXT NOT NULL,
  boss_approval_id TEXT NOT NULL REFERENCES boss_approvals(approval_id),
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS agent_exams (
  id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL REFERENCES agents(id),
  role TEXT NOT NULL,
  score INTEGER NOT NULL,
  passed INTEGER NOT NULL,
  evidence_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS agent_availability (
  agent_id TEXT PRIMARY KEY REFERENCES agents(id),
  available INTEGER NOT NULL DEFAULT 1,
  max_load INTEGER NOT NULL DEFAULT 2
);
CREATE TABLE IF NOT EXISTS assignment_decisions (
  id TEXT PRIMARY KEY,
  plan_version_id TEXT NOT NULL REFERENCES plan_versions(id),
  task_id TEXT NOT NULL REFERENCES plan_tasks(id),
  agent_id TEXT NOT NULL REFERENCES agents(id),
  reason_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS runtime_runs (
  id TEXT PRIMARY KEY,
  task_run_id TEXT NOT NULL REFERENCES task_runs(id),
  runtime_id TEXT NOT NULL,
  provider TEXT,
  model TEXT,
  status TEXT NOT NULL,
  result_json TEXT,
  error_code TEXT,
  started_at INTEGER,
  ended_at INTEGER
);

CREATE TRIGGER IF NOT EXISTS requirement_no_update BEFORE UPDATE ON requirements
BEGIN SELECT RAISE(ABORT,'REQUIREMENT_IMMUTABLE'); END;
CREATE TRIGGER IF NOT EXISTS requirement_no_delete BEFORE DELETE ON requirements
BEGIN SELECT RAISE(ABORT,'REQUIREMENT_IMMUTABLE'); END;
CREATE TRIGGER IF NOT EXISTS requirement_version_no_update BEFORE UPDATE OF requirement_id, version, content_hash, content_json ON requirement_versions
BEGIN SELECT RAISE(ABORT,'REQUIREMENT_VERSION_IMMUTABLE'); END;
CREATE TRIGGER IF NOT EXISTS requirement_version_no_delete BEFORE DELETE ON requirement_versions
BEGIN SELECT RAISE(ABORT,'REQUIREMENT_VERSION_IMMUTABLE'); END;

CREATE TABLE IF NOT EXISTS file_reservations (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  path_norm TEXT NOT NULL,
  owner_task_id TEXT NOT NULL REFERENCES plan_tasks(id),
  status TEXT NOT NULL CHECK(status IN ('HELD','RELEASED')),
  lease_expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_reservations_held ON file_reservations(project_id,status,path_norm);

CREATE TABLE IF NOT EXISTS migration_batches (
  id TEXT PRIMARY KEY,
  source_path TEXT NOT NULL,
  source_hash TEXT NOT NULL,
  status TEXT NOT NULL,
  dry_run INTEGER NOT NULL,
  counts_json TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  finished_at INTEGER
);
CREATE TABLE IF NOT EXISTS migration_records (
  batch_id TEXT NOT NULL REFERENCES migration_batches(id),
  entity_type TEXT NOT NULL,
  source_id TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  mapped_id TEXT,
  PRIMARY KEY(batch_id, entity_type, source_id)
);

CREATE TABLE IF NOT EXISTS test_results (
  id TEXT PRIMARY KEY,
  task_run_id TEXT REFERENCES task_runs(id),
  command TEXT NOT NULL,
  cwd TEXT NOT NULL,
  exit_code INTEGER NOT NULL,
  passed INTEGER NOT NULL,
  stdout TEXT NOT NULL,
  stderr TEXT NOT NULL,
  duration_ms INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS continuation_records (
  id TEXT PRIMARY KEY,
  source_task_id TEXT NOT NULL REFERENCES plan_tasks(id),
  agent_id TEXT NOT NULL REFERENCES agents(id),
  used_tokens INTEGER,
  limit_tokens INTEGER,
  percent REAL,
  status TEXT NOT NULL,
  snapshot_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE(source_task_id)
);
CREATE TABLE IF NOT EXISTS continuation_contexts (
  record_id TEXT PRIMARY KEY REFERENCES continuation_records(id),
  context_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS agent_experiences (
  id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL REFERENCES agents(id),
  role TEXT NOT NULL,
  task_type TEXT NOT NULL,
  outcome TEXT NOT NULL,
  duration_ms INTEGER,
  cost_usd REAL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS project_summaries (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  summary_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS requirement_change_requests (
  id TEXT PRIMARY KEY,
  requirement_id TEXT NOT NULL REFERENCES requirements(id),
  requested_by TEXT NOT NULL,
  reason TEXT NOT NULL,
  proposed_json TEXT NOT NULL,
  proposed_hash TEXT NOT NULL,
  status TEXT NOT NULL,
  decided_by TEXT,
  created_at INTEGER NOT NULL,
  decided_at INTEGER
);

CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS chat_messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id),
  sender_type TEXT NOT NULL,
  sender_id TEXT,
  content TEXT NOT NULL,
  mentioned_agent_ids_json TEXT NOT NULL,
  request_id TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS chat_dispatches (
  id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL REFERENCES chat_messages(id),
  requested_agent_id TEXT NOT NULL,
  plan_version_id TEXT REFERENCES plan_versions(id),
  plan_task_id TEXT REFERENCES plan_tasks(id),
  actual_agent_id TEXT,
  provider TEXT,
  model TEXT,
  status TEXT NOT NULL,
  error TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE(message_id, requested_agent_id)
);
CREATE TRIGGER IF NOT EXISTS chat_message_no_update BEFORE UPDATE ON chat_messages
BEGIN SELECT RAISE(ABORT,'CHAT_MESSAGE_IMMUTABLE'); END;
CREATE TRIGGER IF NOT EXISTS chat_message_no_delete BEFORE DELETE ON chat_messages
BEGIN SELECT RAISE(ABORT,'CHAT_MESSAGE_IMMUTABLE'); END;

CREATE TABLE IF NOT EXISTS file_access_log (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  agent_id TEXT NOT NULL REFERENCES agents(id),
  operation TEXT NOT NULL,
  path TEXT NOT NULL,
  allowed INTEGER NOT NULL,
  reason TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS defects (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  task_id TEXT REFERENCES plan_tasks(id),
  title TEXT NOT NULL,
  severity TEXT NOT NULL,
  status TEXT NOT NULL,
  found_by TEXT NOT NULL,
  assigned_to TEXT,
  created_at INTEGER NOT NULL,
  closed_at INTEGER
);
CREATE TABLE IF NOT EXISTS defect_events (
  id TEXT PRIMARY KEY,
  defect_id TEXT NOT NULL REFERENCES defects(id),
  from_status TEXT,
  to_status TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  note TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS outbox_attempts (
  id TEXT PRIMARY KEY,
  outbox_id TEXT NOT NULL,
  attempt INTEGER NOT NULL,
  status TEXT NOT NULL,
  error TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS outbox_dead_letters (
  outbox_id TEXT PRIMARY KEY,
  reason TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS handoff_records (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES plan_tasks(id),
  plan_version_id TEXT NOT NULL REFERENCES plan_versions(id),
  from_agent_id TEXT NOT NULL REFERENCES agents(id),
  to_agent_id TEXT NOT NULL REFERENCES agents(id),
  content_hash TEXT NOT NULL,
  approval_id TEXT NOT NULL REFERENCES boss_approvals(approval_id),
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS project_meta (
  project_id TEXT PRIMARY KEY REFERENCES projects(id),
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  updated_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS one_dispatch_per_plan_task ON chat_dispatches(plan_task_id) WHERE plan_task_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS brain_proposals (
  id TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL REFERENCES plans(id),
  requirement_version_id TEXT NOT NULL REFERENCES requirement_versions(id),
  engine TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS plugins (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  version TEXT NOT NULL,
  description TEXT NOT NULL,
  manifest_json TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  installed_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS plugin_permissions (
  plugin_id TEXT NOT NULL REFERENCES plugins(id),
  permission TEXT NOT NULL,
  PRIMARY KEY(plugin_id, permission)
);
CREATE TABLE IF NOT EXISTS plugin_runs (
  id TEXT PRIMARY KEY,
  plugin_id TEXT NOT NULL REFERENCES plugins(id),
  status TEXT NOT NULL,
  input_json TEXT NOT NULL,
  output_json TEXT,
  error TEXT,
  started_at INTEGER NOT NULL,
  ended_at INTEGER
);

CREATE TABLE IF NOT EXISTS plugin_exams (
  id TEXT PRIMARY KEY,
  plugin_id TEXT NOT NULL REFERENCES plugins(id),
  plugin_version TEXT NOT NULL,
  file_hash TEXT NOT NULL,
  permissions_json TEXT NOT NULL,
  rules_version TEXT NOT NULL,
  score REAL NOT NULL,
  passed INTEGER NOT NULL,
  evidence_json TEXT NOT NULL,
  credential TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS agent_plugin_exams (
  id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  model_version TEXT NOT NULL,
  credential_id TEXT NOT NULL,
  plugin_id TEXT NOT NULL REFERENCES plugins(id),
  plugin_version TEXT NOT NULL,
  plugin_hash TEXT NOT NULL,
  permissions_json TEXT NOT NULL,
  rules_version TEXT NOT NULL,
  score REAL NOT NULL,
  passed INTEGER NOT NULL,
  evidence_json TEXT NOT NULL,
  credential TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- Additive migration; legacy exam rows remain as historical evidence.
CREATE TABLE IF NOT EXISTS plugin_epochs (plugin_id TEXT PRIMARY KEY, generation INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS plugin_roots (project_id TEXT PRIMARY KEY REFERENCES projects(id), directory TEXT NOT NULL UNIQUE);
CREATE TABLE IF NOT EXISTS plugin_sessions (
 token_hash TEXT PRIMARY KEY, agent_id TEXT NOT NULL, project_id TEXT NOT NULL, credential_id TEXT NOT NULL,
 task_run_id TEXT, expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS plugin_grants (
 run_id TEXT PRIMARY KEY REFERENCES plugin_runs(id), nonce_hash TEXT NOT NULL UNIQUE, session_hash TEXT NOT NULL,
 project_id TEXT NOT NULL, agent_id TEXT NOT NULL, package_version TEXT NOT NULL, package_hash TEXT NOT NULL,
 generation INTEGER NOT NULL, permission TEXT NOT NULL, request_hash TEXT NOT NULL,
 expires_at INTEGER NOT NULL, consumed_at INTEGER, budget_id TEXT NOT NULL, repo_root TEXT NOT NULL, owner_pid INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS plugin_locks (resource TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES plugin_runs(id));
CREATE TABLE IF NOT EXISTS plugin_challenges (
 id TEXT PRIMARY KEY, session_hash TEXT NOT NULL, plugin_id TEXT NOT NULL, exam_id TEXT NOT NULL,
 scenario TEXT NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER
);
CREATE TRIGGER IF NOT EXISTS plugin_epoch_update AFTER UPDATE OF manifest_json, enabled ON plugins
WHEN OLD.manifest_json <> NEW.manifest_json OR (OLD.enabled=1 AND NEW.enabled=0)
BEGIN
 INSERT INTO plugin_epochs VALUES(NEW.id,1) ON CONFLICT(plugin_id) DO UPDATE SET generation=generation+1;
 UPDATE plugin_runs SET status='CANCEL_REQUESTED' WHERE plugin_id=NEW.id AND status IN ('AUTHORIZED','RUNNING');
END;
CREATE TABLE IF NOT EXISTS mcp_servers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  tools_json TEXT NOT NULL,
  permissions_json TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS mcp_calls (
  id TEXT PRIMARY KEY,
  server_id TEXT NOT NULL REFERENCES mcp_servers(id),
  tool TEXT NOT NULL,
  status TEXT NOT NULL,
  args_json TEXT NOT NULL,
  result_json TEXT,
  error TEXT,
  started_at INTEGER NOT NULL,
  ended_at INTEGER
);

CREATE TABLE IF NOT EXISTS plugin_usage (
  id TEXT PRIMARY KEY,
  plugin_id TEXT NOT NULL REFERENCES plugins(id),
  run_id TEXT NOT NULL,
  cost_usd REAL NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS mcp_sessions (
  server_id TEXT PRIMARY KEY REFERENCES mcp_servers(id),
  protocol_version TEXT NOT NULL,
  initialized_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS plugin_assignments (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  plugin_id TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS project_modes (
  project_id TEXT PRIMARY KEY REFERENCES projects(id),
  mode TEXT NOT NULL,
  baseline_json TEXT NOT NULL,
  approval_id TEXT,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS rework_requests (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES plan_tasks(id),
  task_run_id TEXT NOT NULL REFERENCES task_runs(id),
  review_id TEXT NOT NULL REFERENCES reviews(id),
  findings_json TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS rework_plan_versions (
  rework_id TEXT PRIMARY KEY REFERENCES rework_requests(id),
  plan_version_id TEXT NOT NULL REFERENCES plan_versions(id),
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS legacy_usage (
  id TEXT PRIMARY KEY,
  agent_id TEXT,
  provider TEXT,
  model TEXT,
  task_id TEXT,
  run_id TEXT,
  input_tokens INTEGER,
  output_tokens INTEGER,
  created_at INTEGER
);

CREATE TABLE IF NOT EXISTS legacy_events (
  id TEXT PRIMARY KEY,
  type TEXT,
  payload_json TEXT,
  created_at INTEGER
);

CREATE TABLE IF NOT EXISTS legacy_reviews (
  id TEXT PRIMARY KEY,
  task_id TEXT,
  reviewer_agent_id TEXT,
  developer_agent_id TEXT,
  approved INTEGER,
  reason TEXT,
  payload_json TEXT NOT NULL,
  created_at INTEGER
);

CREATE TABLE IF NOT EXISTS state_registry (
  object_type TEXT NOT NULL,
  object_id TEXT NOT NULL,
  status TEXT NOT NULL,
  version INTEGER NOT NULL,
  project_id TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(object_type, object_id)
);

CREATE TABLE IF NOT EXISTS agent_profiles (
  agent_id TEXT PRIMARY KEY REFERENCES agents(id),
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  model_version TEXT NOT NULL,
  developer_score INTEGER NOT NULL,
  tester_score INTEGER NOT NULL,
  reviewer_score INTEGER NOT NULL,
  documenter_score INTEGER NOT NULL,
  role TEXT NOT NULL,
  permissions_json TEXT NOT NULL,
  exam_status TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS agent_profile_history (
  id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL,
  snapshot_json TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS exam_credentials (
  credential_id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL REFERENCES agents(id),
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  model_version TEXT NOT NULL,
  role TEXT NOT NULL,
  scope TEXT NOT NULL,
  score INTEGER NOT NULL,
  issued_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  signature TEXT NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0,
  consumed_at INTEGER,
  consumed_by TEXT
);

CREATE TABLE IF NOT EXISTS task_run_credentials (
  task_run_id TEXT PRIMARY KEY REFERENCES task_runs(id),
  credential_id TEXT NOT NULL REFERENCES exam_credentials(credential_id)
);

CREATE TABLE IF NOT EXISTS state_registry_history (
  id TEXT PRIMARY KEY,
  object_type TEXT NOT NULL,
  object_id TEXT NOT NULL,
  status TEXT NOT NULL,
  from_status TEXT,
  version INTEGER NOT NULL,
  project_id TEXT,
  prev_hash TEXT,
  entry_hash TEXT,
  recorded_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS runtime_settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS budget_reservations (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  estimated_usd REAL NOT NULL,
  actual_usd REAL,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  settled_at INTEGER
);

CREATE TABLE IF NOT EXISTS model_prices (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  model_version TEXT NOT NULL,
  input_per_1k_usd REAL NOT NULL,
  output_per_1k_usd REAL NOT NULL,
  cached_per_1k_usd REAL NOT NULL DEFAULT 0,
  effective_at INTEGER NOT NULL,
  version INTEGER NOT NULL,
  UNIQUE(provider, model, model_version, version)
);
`;
