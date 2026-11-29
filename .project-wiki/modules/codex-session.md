# Codex Session Audit

## Purpose

Parses user-selected Codex rollout JSONL files in the browser and shows command, file, patch, token, request activity, tool usage, and timeline evidence without uploading or executing session content.

## Key Paths

| Path | Use it for |
| --- | --- |
| `src/app/toolbox/codex-session/` | Selection, dashboard, timeline, detail UI, compression waterfall/log, patch modal. |
| `src/lib/codex-session/` | Worker protocol, JSONL parser, evidence, Shell analysis, Token aggregation. |
| `activity-analysis.ts` | Request boundaries, generic tool normalization, duration evidence, reasoning/tool ratios. |
| `tool-record.ts` | Shared tool call/result normalization and async continuation correlation. |
| `session-compression.ts` | Shared compression rule catalog, scan statistics, and record transforms. |
| `parser.worker.ts` | Off-main-thread detail parser. |
| `public/wasm/codex-session/` | Browser Shell grammars. |
| `src/config/codex-api-pricing.json` | Manually verified OpenAI GPT/Codex Standard API text-token rates for API-equivalent Session cost estimates. |
| `src/lib/codex-session/api-cost.ts` | Per-model-step API-equivalent token cost and cumulative cost calculation. |
| `tests/codex-session/` | Focused Vitest fixtures/tests. |

## Main Flow

Directory scans project each validated JSONL record to its summary fields as it is read. The worker retains record positions and tool correlation data, discarding image bodies, replacement histories and raw output before reading the next line. Parsing still needs memory for the largest individual line. Detail uses the same projection with command arguments, patch evidence and the existing bounded output preview. Compression reads twice: first to index message mirrors and call names, then to build previews or write selected changes. Unchanged output uses ranges of the original File.

Selected Files go to a Worker. One file produces detail audit; multiple files produce lightweight collection summaries and reparse a selected in-memory File on demand. Evidence uses recorded rollout events only; Shell and `custom_tool_call(exec)` syntax is statically analyzed, never executed. The Commands view can export every recorded AI execution batch as concise ordered plain text containing only the raw commands; exports always cover the complete Session rather than the current key-command filter.

The detail view exposes a single-Session `Compression` tab after `Token`. Opening it rescans the selected File in the existing Worker. The upper visualization is a compact DevTools-Network-style waterfall: turns divide the horizontal sequence and colored bars occupy Input/Context, Model, Tools, and Event lanes. Clicking a bar locates its source record. Below it, the complete Session is a flat chronological log with turn separators; every JSONL line has a type badge, preview, timestamp, source line, byte size, and all concrete crop actions that apply to it. Actions are record-local with no parent cascade; dropping a record is mutually exclusive with its field-level rewrites. User/assistant/tool records default to kept, while reasoning and confirmed low-information actions default to cropped. The downloaded `.audit-compact.jsonl` preserves invalid and unchanged source lines through original `File.slice` parts, serializes only rewritten records, and adds an ignored `audit_compaction_meta` record.

Deduplicated Token samples close request activity segments. The Activity view renders request and logical-tool timing evidence in a Network-style waterfall; the readable main window is controlled by a shared minimap brush that supports panning and handle-based zoom while preserving the complete Session overview. Model steps retain their real time spans and use non-scaling start dividers in both views, so adjacent same-color reasoning steps remain distinguishable at every zoom level. Turn boundaries remain visible, and tool bars open the existing detail panel. The Compression waterfall reuses the same brush interaction for raw-record navigation. The collection Token chart uses the same interaction model: drag either grip to resize the date range or drag the selected body to pan it without changing its span. Reasoning share is `reasoning_output_tokens / output_tokens`; reasoning is an Output subset and must not be stacked on top of Output. Generic tool analysis keeps direct calls, built-in Web/Tool Search, MCP/exec/patch end events, and decoded `tools.*` calls. A decoded outer `exec` is an execution batch rather than another logical tool call.

The Activity view ends after the tool-category summary. It does not duplicate per-step and per-tool chronological lists below the waterfall; use the waterfall for tool timing, Commands for Shell execution evidence, and Token for per-step usage samples.

The Token view displays an API-equivalent total and cumulative cost trend immediately below its usage summary when the entire Session can be priced. `api-cost.ts` prices each reconciled step using its model and the manual catalog, with a single known Session model as fallback. It reconciles the sum of samples against the final cumulative Token record when that counter stays valid; missing models, missing prices, inconsistent cache counts, inherited totals, or incomplete samples hide the entire cost section. The chart tooltip shows each step's cost and cumulative total. The catalog contains USD rates per million text tokens, exact model IDs, optional aliases, and a `longContext.minInputTokens` threshold that applies its rates to the whole model step. `cacheWriteInput` equals the normal input rate for GPT models without a separate cache-write charge. The estimate covers hypothetical first-party Standard API token charges, not Codex subscription billing or tool fees. Keep the catalog limited to OpenAI GPT/Codex models and update `verifiedOn` when manually checking the official pricing source.

For legacy-only files, if `total_token_usage.total_tokens` decreases within one rollout, the latest cumulative snapshot no longer represents the whole Session. `token-usage.ts` then sums valid `last_token_usage` model-step records for the displayed total and marks `totalSource: 'samples'`. A missing step sample marks the reconstruction incomplete; the Token view labels it as recorded steps only and the API cost estimate stays hidden. A complete reconstruction may still be priced because the cost calculator uses the same per-step records.

Tool wall time uses recorded duration first, then a runtime-reported wall time, then correlated call/result timestamps. `wait`, `poll`, and `write_stdin` continuations inherit the original execution through `session_id` / `cell_id`; their final status and timestamp close the original interval. Parallel intervals are unioned before calculating a share. Detail views intersect this union with the measured window of each turn before dividing by full turn time, while filtered collections compare it with the same selected model-step spans so numerator and denominator always share date/project/model filters. The remaining observed time is labeled non-tool time because rollout evidence cannot prove that all of it is model reasoning.

## Pay Attention

- Price `gpt-6.1-sol` separately from `gpt-6-sol`: their cached-input rates are 5% and 10% of the input rate, respectively. Their long-context tier starts above 272,000 input tokens and applies to the entire model step; do not alias these model IDs.
- Never scan `.codex`, upload files, execute extracted commands, or access paths merely named inside a rollout.
- Compression is local and single-Session. Its output is for audit re-import, not guaranteed Codex resume; selected content is irreversible.
- Removing reasoning records must retain `token_count.reasoning_output_tokens`, so reasoning ratios remain available after re-import.
- Keep tool result envelopes, `call_id`, continuation IDs, status, timing, token samples, and patch evidence unless the user explicitly selects a lossy rule.
- Directory scans process one file at a time. Both entry points run the same activity analyzer, including static decoding of nested exec calls. Only summary counters and step data are cached.
- Normalize call IDs, inputs, explicit result status, and continuation identifiers through `tool-record.ts`; ambiguous or missing success must remain unknown, never guessed.
- Read-file evidence only comes from explicit reads; search output never becomes file evidence. Changed files only come from successful patches.
- Match effective legacy steps with response usage one-to-one by turn and all six usage counters. Duplicate response IDs count once. Use the modern thread counter when its stream covers the old steps, otherwise use the valid legacy counter or the reconciled steps. An unmatched response contributes measured usage; without an explicit model it is excluded from model filters and prevents a whole-session price estimate. Filtered totals exclude the unallocated cumulative remainder.
- Compact overview cards use K/M abbreviations for large Token totals; exact values remain available in titles and detailed views.
- Ambiguous overview metrics use the user-facing term "model step" for a reconciled usage sample and expose keyboard-, hover-, and tap-accessible help text through `MetricHelp`; do not call these samples user requests.
- Prefer recorded `task_complete.duration_ms` and `time_to_first_token_ms`; use timestamp correlation only when direct fields are absent.
- Keep the throwing browser Node stubs and Worker WASM setup; no whole-file main-thread fallback.
- JSONL decoding uses native streaming `TextDecoder` and a per-line visitor inside the Worker. Keep UTF-8 state across byte chunks, physical line/byte references, and malformed-line diagnostics. Buffer fragments of only the unfinished line and join once, avoiding repeated long-line rescans. The former `stream-chain` path pulled `node:string_decoder` into the browser build; do not reintroduce a Node parser or whole-file decode to replace it.
