# Running the pipeline

## Contents
1. Setup and the reviewer subagent
2. Paths: `run_workflow` tool, `invoke_subagent`, single session
3. Cost and batch size
4. Resume after interruption
5. Mode recipes

## 1. Setup and the reviewer subagent

- **Antigravity plugin / skill install**: In `screening_config.json`, set `"agent_type": "self"` (default, inherits the parent agent's configuration) or `"research"` (Antigravity's read-only, no-network sandbox subagent).
- **Standalone subagent registration (optional)**: For `--emit-prompts` runs without `run_workflow`, register `sr-screener/agents/screening_reviewer_agent.md` via `define_subagent` (with `EnableWriteTools: false`) and dispatch it via `invoke_subagent`, or use the built-in `"self"` / `"research"` type.
- Put `"self"` or `"research"` into `agent_type` in `screening_config.json` (legacy Claude names such as `academic-research-skills:screening-reviewer-agent` or `screening-reviewer-agent` are automatically mapped to `"self"` inside Antigravity `.workflow.py` templates; if you generate `--format claude` JS workflows, keep the Claude agent name).
- Python 3.9+ runs the scripts; `pip install openpyxl` gives an Excel log instead of CSV files.

## 2. Paths

### `run_workflow` tool (preferred at scale)

1. `build_workflow.py ta --jobs pilot|all|pending|recheck ...` writes a Python `.workflow.py` script under `<work>/runs/` (using `--format antigravity` by default; pass `--format claude` only if targeting legacy Claude JS `Workflow`) and prints its path, job count, planned agent calls and models.
2. Show the user that estimate. `run_workflow` runs only when the user has opted into multi-agent orchestration; a request such as "run the screening workflow" or confirming the cost check is enough.
3. `run_workflow(ScriptPath="<path>", Description="sr-screener <stage> <jobs>")`. Each batch runs Reviewer A and Reviewer B in parallel, materializes a minimal subset file to retry any missing IDs, sends advance-vs-exclude conflicts to the adjudicator in the same run, and writes every completed role's decision JSON atomically into `<work>/decisions/`.
4. When it finishes, merge from `<work>/decisions`:
   `python scripts/merge_decisions.py --work <work> --from <work>/decisions --config screening_config.json`
   (For legacy `--format claude` runs, pass the `journal.jsonl` folder under `~/.claude/projects/.../subagents/workflows/` instead.)
5. Never edit the generated script by hand; change `templates/prompts.md`, the protocol or the config and generate it again. Generated scripts are the audit trail of what each run used.

### `invoke_subagent` (no `run_workflow` tool)

1. Add `--emit-prompts <work>/prompts` to `build_workflow.py`; it writes one prompt file per call and `index.json` (label, prompt file, model).
2. For each entry: call `invoke_subagent` (using `TypeName="research"` or `"self"`, or a subagent defined from `agents/screening_reviewer_agent.md`) with the prompt `"Read the file <prompt_file> and follow its instructions exactly."` Run a few at a time.
3. Save each returned JSON as `<work>/decisions/<label with : replaced by _>.json` holding `{"label": "<full label from index.json, including @context_id>", "decisions": [...]}`. The suffix ties the return to this review and protocol/config revision; do not remove it.
4. `merge_decisions.py --from <work>/decisions` reads the folder. Conflicts and missing IDs come back through `--jobs pending --emit-prompts ...` the same way.

### Single session (no subagents)

Only `quick` mode is honest here: one model reading a record twice is not two independent reviewers. Screen small sets with the decision procedure in `references/reviewer_roles.md`, label the result single-reviewer triage, and have a person act as the second reviewer.

## 3. Cost and batch size

- Agent calls for title/abstract screening: about 2 x batches, plus one adjudication call per
  batch with conflicts, plus retries. With 50 records per batch, 10,000 records mean roughly
  400-500 calls.
- Measure, do not guess: after the pilot, scale its token use by
  (total batches / pilot batches).
- Each call reads the protocol and rules (identical for every batch, placed first so providers
  can cache them) plus one batch file. Long protocols cost on every call; keep them focused.
- The default batch (50 records, at most 90,000 characters, lines wrapped at 150 characters)
  fits one `read_file` call (capped at 800 lines per call; `read_limit` defaults to 800).
  Lower `max_records` if reviewers often return fewer decisions than records.
- Full text: two calls per report plus adjudications. Reports are long, so use the stronger
  model there (`FTA`/`FTB`) and expect far fewer calls than at title/abstract stage.

## 4. Resume after interruption

Usage limits, closed sessions and failed agents are normal on long runs:

1. `merge_decisions.py --from <all run folders>`: everything returned so far is kept; the
   earliest valid decision per record and role within the current review/revision wins.
   Bound results from other reviews or revisions are rejected even if batch and record IDs match.
2. `build_workflow.py ta --jobs pending` schedules only what is missing: whole batches when a
   reviewer never ran, ID subsets when a reviewer skipped records, and open conflicts. It checks
   the pilot gate whenever those jobs reach outside the batches recorded in `pilot_batches.json`.
   To finish an incomplete pilot, use `--jobs pilot --batches <pilot batches>`; pending jobs
   confined to those batches also remain available. Work folders from before pilot-batch
   recording must regenerate the pilot workflow to record its batches.
3. Repeat until the merge prints "complete". A record is never given a default label along the
   way.

## 5. Mode recipes

**protocol**: follow `agents/protocol_architect_agent.md`; ends with the user's confirmation.

**quick**: no scripts. Apply the decision procedure to each record and answer with the table in
`references/reviewer_roles.md`. Offer the full pipeline if more records follow.

**pilot**: `prepare_records.py`, then `build_workflow.py ta --jobs pilot` (a spread of batches
plus every seed batch; `--pilot-n` or `--batches` to change). The team labels the same records
independently in `pilot_labels.csv`. Workflow, `merge_decisions.py --pilot-labels
pilot_labels.csv`, then the QC Auditor's pilot report. Amend, re-pilot, and continue only when
every labelled record has been compared, the AI misses none of the records the team advanced,
and the user gives the go-ahead. The workflow generator records the selected batches in
`pilot_batches.json` so pilot retries can be distinguished from screening the remaining batches.

**ta-screen**: `build_workflow.py ta --jobs all`, which refuses to start without a passing
`pilot_check.json`; `--jobs pending` also checks this gate for jobs outside the pilot (the pilot
batches can stay in: their decisions are already merged, so rerunning them only costs a little).
Then merge, `--jobs pending` until screening is complete,
`--jobs recheck` for the required QC recheck of joint exclusions, merge again until it prints
"complete", `overrides.csv` for the team's decisions, `build_outputs.py`.

**ft-screen**: `prepare_fulltext.py --pdf-dir PDFS` (name PDFs by record ID when possible;
missing ones are "reports not retrieved"; pass the same `--config` used for title/abstract).
Preparation waits for every title/abstract screening, adjudication and QC decision. Write the full-text
protocol, then
`build_workflow.py ft --jobs all`, Workflow, `merge_decisions.py --stage ft`, `--jobs pending`
until complete, `build_outputs.py --stage ft`. A full-text merge or report also remains incomplete
while title/abstract decisions or QC rechecks are pending; it cannot produce final counts or methods text.
It also checks that the current advances equal retrieved plus not-retrieved, with no overlap or
duplicates. Changing a TA decision invalidates `ft_preparation.json`: prepare again, regenerate
the FT workflow and merge results for that retrieval revision before reporting.

### Review identity and protocol amendments

`prepare_records.py` creates a distinct review ID even when two reviews use identical record IDs.
The workflow builder registers a protocol/config/dataset revision in `review_state.json`. Agent
labels and emitted prompt indexes carry its `@context_id`; the merger checks this identity before
using any decision. `decision_audit.json` retains accepted and rejected results.

Configuration identity is specific to each stage: effective exclusion codes and prompt wording,
core criteria, A/B personas, that stage's role models and agent type. Title/abstract also binds
conflict policy, QC selection/policy and batch reading limits. Full text uses its own exclusion
codes when supplied, otherwise the title/abstract codes. Updating reporting fields (`model_labels`,
`review_title`, language flags or labels unused in prompts) preserves decisions and a passing pilot.
Preparation options (`seeds`, `batching`, `dedup`) do not reset an existing prepared dataset; actual
changes to prepared records or batch membership change its dataset identity. Full-text-only model
or code edits preserve title/abstract decisions and require a new full-text revision only.

After editing the confirmed protocol or screening settings, regenerate a pilot workflow on the recorded
batches. This archives the previous stage decisions, agreement and QC state in
`revision_history.json` and starts a new revision. Old exclusions cannot overrule new decisions.
Re-screen the current revision; review state is reset conservatively because an amendment can
change eligibility throughout the dataset. A merge can also activate the revision explicitly with
`--protocol <confirmed protocol>`; changed screening inputs without regeneration refuse to merge.

For an existing revision made with the older whole-config hash, first use the original unchanged
config to regenerate its workflow (or read/build outputs). This upgrades the identity while keeping
context IDs, decisions and pilot validity. If the old config has already changed, regeneration
refuses to clear decisions: restore the original config for the upgrade, then apply the edits.

Pilot scope stays fixed across retries/amendments. Widening it requires `--pilot-override
"<reason>"`; the override is recorded. Generated workflows reject runtime `screen`, `adj`,
`recheck` or FT `items` replacements: regenerate to change jobs and re-check the gate.
A passing `pilot_check.json` authorizes only its recorded revision and unchanged human-label file.

For work folders made before identities existed, first regenerate the workflow (or merge with
`--protocol`) to register the current revision. Verify old files belong to this review and protocol,
then explicitly import unbound files with `--legacy-import-reason "<reason>"`. The audit records
the reason; this flag never accepts a result already bound to another review/revision. Re-run the
human-label comparison before starting the remaining batches.

**adjudicate** (a human screening set with conflicts): export the conflicting records with
titles and abstracts (Rayyan or Covidence CSV/RIS), `prepare_records.py` into a new work
folder, `build_workflow.py ta --jobs recheck-all`, Workflow, `merge_decisions.py --audit`.
`audit_report.csv` holds an independent AI third opinion per record for the team to weigh; it
does not decide.
For a new audit work folder, explicitly record why the team requested an audit outside a pilot
with `--pilot-override "<reason>"` when generating `recheck-all`; the normal scope gate still applies.

**audit** (double-check exclusions): the same recipe on the excluded set.
`audit_report.csv` lists first the records the senior reviewer would advance.

**report**: `build_outputs.py` (and `--stage ft`), then the Reporter card.
